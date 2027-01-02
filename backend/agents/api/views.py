import logging
from uuid import UUID

from django.conf import settings
from django.core.exceptions import ValidationError
from django.db import transaction
from django.db.models import Count, F, JSONField, OuterRef, Q, RowRange, Subquery, Window
from django.http import FileResponse, Http404, StreamingHttpResponse
from django.middleware.csrf import get_token
from django.shortcuts import get_object_or_404
from django.utils.dateparse import parse_datetime
from django.utils.timezone import is_aware
from rest_framework import serializers, status
from rest_framework.exceptions import PermissionDenied
from rest_framework.response import Response
from rest_framework.views import APIView

from agents.api.brainbro_sign_in import callback_url
from agents.api.errors import error_response
from agents.api.pagination import page_limit, positive_cursor
from agents.api.security import validate_local_origin
from agents.api.serializers import (
    AgentSerializer,
    ApprovalSerializer,
    ArtifactReferenceSerializer,
    CoordinationItemSerializer,
    EnvironmentGraphSerializer,
    EventSerializer,
    KnowledgeEntrySerializer,
    MessageSerializer,
    ProjectSerializer,
    PromotionSerializer,
    QuestionSerializer,
    RelationshipSerializer,
    RepositorySerializer,
    SessionSerializer,
    SessionSummarySerializer,
    TaskClaimSerializer,
)
from agents.models import (
    ACTIVE_PROMOTION_STATUSES,
    Agent,
    Approval,
    ApprovalMode,
    Attachment,
    CoordinationActor,
    CoordinationItem,
    CoordinationKind,
    CoordinationStatus,
    EnvironmentGraph,
    Event,
    KnowledgeEntry,
    KnowledgeKind,
    Message,
    Project,
    ProjectEventCursor,
    ProjectIconSource,
    Promotion,
    Question,
    Relationship,
    Repository,
    Session,
    TaskClaim,
    Template,
    WorkspaceMode,
)
from agents.runtime import (
    agent_commands,
    apply_preferences,
    close_conversation,
    close_idle_sessions,
    deliver_waiting_soon,
    deliver_work,
    provider_catalog,
    reopen_session,
    resolve_approval,
    resolve_question,
    restore_workspace,
    resume_session,
    send_instruction,
    start_session,
    stop_session,
)
from agents.services.agent_lifecycle import (
    archive_agent,
    delete_agent,
    delete_agent_worktree,
)
from agents.services.attachments import IMAGE_TYPES, attachment_path, received_attachments
from agents.services.brainbro import (
    BrainBroError,
    account,
    check_connection,
    clean_url,
    list_collections,
    project_memory,
    save_project_memory,
)
from agents.services.brainbro_auth import (
    call_with_credentials,
    connect_with_token,
    disconnect,
    start_sign_in,
)
from agents.services.changes import agent_changes, agent_file_diff
from agents.services.coordination import (
    MAX_CONTENT_LENGTH,
    OPEN,
    change_item,
    create_item,
    describe_work,
    is_waiting_blocker,
    last_turn_of,
    release_issue,
    settle_waiting,
)
from agents.services.dictation import asset_path, dictation_status, start_download
from agents.services.environment_graphs import (
    active_graph,
    graph_yaml,
    parse_yaml,
    protected_branches,
    save_graph,
    suggestions,
)
from agents.services.event_stream import stream_events
from agents.services.github import github_account
from agents.services.github_sync import agent_github, reserve_issue
from agents.services.knowledge import MAX_ENTRIES as MAX_KNOWLEDGE_ENTRIES
from agents.services.knowledge import delete_entry, save_entry, search_entries
from agents.services.project_icons import (
    detect_icon,
    detect_missing_icons,
    forget_detected_icon,
    icon_path,
    remove_icon,
    upload_icon,
)
from agents.services.project_lifecycle import (
    create_project_with_codebase,
    delete_project,
    update_project,
)
from agents.services.promotions import (
    MAX_NOTE_LENGTH,
    MAX_SUMMARY_LENGTH,
    agent_promotions,
    decide_promotion,
    open_promotion,
    request_promotion,
)
from agents.services.queued_messages import withdraw_message
from agents.services.relationships import (
    change_relationship,
    create_relationship,
    delete_relationship,
)
from agents.services.templates import check_group, list_templates, save_template
from agents.services.timing import log_shown
from agents.services.usage import usage_summary
from agents.services.waiting import waiting_in
from agents.services.workspace import (
    describe_removal,
    describe_repository,
    require_worktree_support,
    workspace_status,
)

logger = logging.getLogger(__name__)

# How much of each conversation the interface loads at first.
BOOTSTRAP_EVENTS = 500
# How many of the handoffs, messages and others that ended.
BOOTSTRAP_ENDED_ITEMS = 100


def current_sessions(project_id, agents):
    """The conversation that each agent shows: the open one, or the last one that ended."""
    sessions = Session.objects.for_project(project_id).order_by(
        F("ended_at").desc(nulls_first=True), "-started_at", "id"
    )
    current = {}
    for session in sessions.filter(agent__in=agents):
        current.setdefault(session.agent_id, session)
    return list(current.values())


def latest_events(project_id, sessions):
    """The last events of each session, with the results of their tools.

    Results come with their calls, and do not take the place of older history."""
    later_events = Window(
        Count("id", filter=~Q(type="tool.completed")),
        partition_by=F("session_id"),
        order_by="session_sequence",
        frame=RowRange(start=1),
    )
    return (
        Event.objects.for_project(project_id)
        .filter(session__in=sessions)
        .annotate(later_events=later_events)
        .filter(later_events__lt=BOOTSTRAP_EVENTS)
        .order_by("project_sequence")
    )


def coordination_items(project_id):
    """Everything that is open, and the last ones that ended."""
    items = CoordinationItem.objects.for_project(project_id).order_by("-updated_at", "id")
    # A message that was delivered has nothing left to do.
    ended = ~Q(status__in=OPEN) | Q(
        kind=CoordinationKind.MESSAGE, status=CoordinationStatus.DELIVERED
    )
    return [*items.exclude(ended), *items.filter(ended)[:BOOTSTRAP_ENDED_ITEMS]]


class CommandSerializer(serializers.Serializer):
    commandId = serializers.UUIDField(source="command_id")


class InstructionSerializer(CommandSerializer):
    # Empty when the message only has files, which come apart in a multipart request.
    instruction = serializers.CharField(allow_blank=True)


class StartSessionSerializer(InstructionSerializer):
    agentId = serializers.UUIDField(source="agent_id")


class ApprovalResolutionSerializer(CommandSerializer):
    resolution = serializers.ChoiceField(choices=("approved", "rejected"))


class QuestionResolutionSerializer(CommandSerializer):
    resolution = serializers.ChoiceField(choices=("answered", "skipped"))
    # A list for each question, in the same order.
    answers = serializers.ListField(
        child=serializers.ListField(child=serializers.CharField(allow_blank=True)), required=False
    )


def project_or_404(project_id):
    return get_object_or_404(Project, id=project_id)


def filtered(queryset, request, fields):
    for query_name, model_field in fields.items():
        value = request.query_params.get(query_name)
        if value:
            queryset = queryset.filter(**{model_field: value})
    return queryset


class CsrfView(APIView):
    authentication_classes = []

    def get(self, request):
        validate_local_origin(request)
        return Response({"csrfToken": get_token(request)})


class ProviderListView(APIView):
    def get(self, request):
        return Response({"results": provider_catalog()})


class GitHubAccountView(APIView):
    """Asks the GitHub CLI each time, so a new sign-in shows at once."""

    def get(self, request):
        return Response(github_account())


class DictationView(APIView):
    """Whether the speech model of dictation is here. POST downloads it, once per machine."""

    def get(self, request):
        return Response(dictation_status())

    def post(self, request):
        return Response(start_download())


class DictationFileView(APIView):
    """A file of the speech model. Its name changes with its content."""

    def get(self, request, file_name):
        path = asset_path(file_name)
        if path is None:
            raise Http404("There is no such dictation file.")
        content_type = "application/wasm" if path.suffix == ".wasm" else "application/octet-stream"
        response = FileResponse(path.open("rb"), content_type=content_type)
        response["X-Content-Type-Options"] = "nosniff"
        response["Cache-Control"] = "private, max-age=31536000, immutable"
        return response


class ProjectFolderSerializer(serializers.Serializer):
    localPath = serializers.CharField(source="local_path", required=False, max_length=1024)


class ProjectListView(APIView):
    def get(self, request):
        projects = list(Project.objects.all().order_by("name", "id")[: page_limit(request)])
        if detect_missing_icons(projects):
            projects = list(Project.objects.all().order_by("name", "id")[: page_limit(request)])
        return Response({"results": ProjectSerializer(projects, many=True).data})

    def post(self, request):
        serializer = ProjectSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        folder = ProjectFolderSerializer(data=request.data)
        folder.is_valid(raise_exception=True)
        if "local_path" in folder.validated_data:
            project = create_project_with_codebase(
                Project(**serializer.validated_data), folder.validated_data["local_path"]
            )
        else:
            project = serializer.save()
        if detect_missing_icons([project]):
            project.refresh_from_db()
        return Response(ProjectSerializer(project).data, status=status.HTTP_201_CREATED)


class ProjectDetailView(APIView):
    def get(self, request, project_id):
        return Response(ProjectSerializer(project_or_404(project_id)).data)

    def patch(self, request, project_id):
        project = project_or_404(project_id)
        serializer = ProjectSerializer(project, data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        folder = ProjectFolderSerializer(data=request.data)
        folder.is_valid(raise_exception=True)
        project = update_project(
            project_id=project_id, **serializer.validated_data, **folder.validated_data
        )
        if detect_missing_icons([project]):
            project.refresh_from_db()
        return Response(ProjectSerializer(project).data)

    def delete(self, request, project_id):
        project_or_404(project_id)
        close_idle_sessions(project_id=project_id)
        delete_project(project_id=project_id)
        return Response(status=status.HTTP_204_NO_CONTENT)


class ProjectIconView(APIView):
    """The icon of a project: read it, upload one or go back to the initials."""

    def get(self, request, project_id):
        project = project_or_404(project_id)
        if not project.icon_media_type:
            raise Http404("This project has no icon.")
        try:
            file = icon_path(project.id).open("rb")
        except FileNotFoundError:
            raise Http404("The file of this icon is gone.") from None
        response = FileResponse(file, content_type=project.icon_media_type)
        response["X-Content-Type-Options"] = "nosniff"
        # An SVG can carry scripts: they never run, even when the file is opened on its own.
        response["Content-Security-Policy"] = (
            "default-src 'none'; style-src 'unsafe-inline'; sandbox"
        )
        # Its address changes with the icon.
        response["Cache-Control"] = "private, max-age=31536000, immutable"
        return response

    def put(self, request, project_id):
        project_or_404(project_id)
        file = request.FILES.get("icon")
        if file is None:
            raise ValidationError({"icon": "Choose an image."})
        upload_icon(project_id, file)
        return Response(ProjectSerializer(project_or_404(project_id)).data)

    def delete(self, request, project_id):
        project_or_404(project_id)
        remove_icon(project_id)
        return Response(ProjectSerializer(project_or_404(project_id)).data)


class ProjectIconDetectionView(APIView):
    """Look for the icon in the folder of the project again, replacing the current one."""

    def post(self, request, project_id):
        project_or_404(project_id)
        if not detect_icon(project_id, replace_upload=True):
            return error_response(
                "icon_not_found",
                "No icon was found in the folder of this project.",
                status_code=status.HTTP_404_NOT_FOUND,
            )
        return Response(ProjectSerializer(project_or_404(project_id)).data)


class BrainBroInputSerializer(serializers.Serializer):
    url = serializers.CharField(required=False, allow_blank=True, max_length=2048)
    token = serializers.CharField(
        required=False, allow_blank=True, max_length=500, trim_whitespace=True
    )


def brainbro_state():
    """What the interface may know: never a token."""
    connected = account()
    if connected is None:
        return {
            "connected": False,
            "url": "",
            "auth": None,
            "hasToken": False,
            "signedOut": False,
            "updatedAt": None,
        }
    return {
        "connected": True,
        "url": connected.url,
        "auth": connected.auth,
        "hasToken": bool(connected.token),
        "signedOut": connected.signed_out,
        "updatedAt": serializers.DateTimeField().to_representation(connected.updated_at),
    }


def brainbro_unavailable(error):
    return error_response(
        "brainbro_unavailable", str(error), status_code=status.HTTP_502_BAD_GATEWAY
    )


class BrainBroView(APIView):
    """The BrainBro of Agentango, for every project."""

    def get(self, request):
        return Response(brainbro_state())

    def put(self, request):
        data = BrainBroInputSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        connect_with_token(
            url=data.validated_data.get("url", ""), token=data.validated_data.get("token")
        )
        return Response(brainbro_state())

    def delete(self, request):
        # `revoked`: BrainBro ended the sign-in, so it no longer lists Agentango.
        return Response({"revoked": disconnect()})


class BrainBroSignInView(APIView):
    """Start a sign-in with OAuth: the page of BrainBro where the user allows Agentango."""

    def post(self, request):
        data = BrainBroInputSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        try:
            address = start_sign_in(data.validated_data.get("url", ""), callback_url(request))
        except BrainBroError as error:
            return brainbro_unavailable(error)
        return Response({"authorizationUrl": address})


class BrainBroCheckView(APIView):
    """Ask BrainBro for its tools with the address and personal token given, or with what is
    saved."""

    def post(self, request):
        data = BrainBroInputSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        saved = account()
        given_url = data.validated_data.get("url")
        token = data.validated_data.get("token")
        try:
            if saved is not None and not token and (not given_url or given_url == saved.url):
                return Response(call_with_credentials(check_connection))
            url = clean_url(given_url or (saved.url if saved else ""))
            if not token:
                raise ValidationError({"token": "Enter a personal token of BrainBro."})
            return Response(check_connection(url, token))
        except BrainBroError as error:
            return brainbro_unavailable(error)


class BrainBroCollectionsView(APIView):
    """The collections of the saved BrainBro, for a project to choose one."""

    def get(self, request):
        saved = account()
        if saved is None:
            raise ValidationError({"brainbro": "Connect BrainBro in Settings first."})
        try:
            return Response({"results": call_with_credentials(list_collections)})
        except BrainBroError as error:
            return brainbro_unavailable(error)


class ProjectMemoryInputSerializer(serializers.Serializer):
    enabled = serializers.BooleanField()
    collectionId = serializers.CharField(required=False, allow_blank=True, max_length=100)
    collectionName = serializers.CharField(required=False, allow_blank=True, max_length=500)


def project_memory_state(project_id):
    chosen = project_memory(project_id)
    return {
        "enabled": chosen.enabled,
        "collectionId": chosen.collection_id or None,
        "collectionName": chosen.collection_name or None,
        "connected": brainbro_usable(),
    }


def brainbro_usable():
    connected = account()
    return connected is not None and not connected.signed_out


class ProjectMemoryView(APIView):
    """Whether the agents of the project use BrainBro, and in which collection."""

    def get(self, request, project_id):
        project_or_404(project_id)
        return Response(project_memory_state(project_id))

    def put(self, request, project_id):
        project_or_404(project_id)
        data = ProjectMemoryInputSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        save_project_memory(
            project_id=project_id,
            enabled=data.validated_data["enabled"],
            collection_id=data.validated_data.get("collectionId", ""),
            collection_name=data.validated_data.get("collectionName", ""),
        )
        return Response(project_memory_state(project_id))


class ProjectBootstrapView(APIView):
    def get(self, request, project_id):
        with transaction.atomic():
            project = project_or_404(project_id)
            repositories = list(Repository.objects.for_project(project.id).order_by("name", "id"))
            agents = list(
                Agent.objects.for_project(project.id)
                .exclude(status="archived")
                .order_by("name", "id")
            )
            sessions = current_sessions(project.id, agents)
            approvals = list(
                Approval.objects.for_project(project.id)
                .filter(status="pending")
                .select_related("requested_event")
                .order_by("requested_at", "id")
            )
            questions = list(
                Question.objects.for_project(project.id)
                .filter(status="pending")
                .select_related("requested_event")
                .order_by("requested_at", "id")
            )
            project_cursor = ProjectEventCursor.objects.filter(project=project).first()
            cursor = project_cursor.next_sequence - 1 if project_cursor else 0
            events = list(latest_events(project.id, sessions))
            coordination = coordination_items(project.id)
            claims = list(
                TaskClaim.objects.for_project(project.id).filter(released_at__isnull=True)
            )
            relationships = list(Relationship.objects.for_project(project.id))
            promotions = list(
                Promotion.objects.for_project(project.id).filter(
                    status__in=ACTIVE_PROMOTION_STATUSES
                )
            )
        return Response(
            {
                "project": ProjectSerializer(project).data,
                "repositories": RepositorySerializer(repositories, many=True).data,
                "agents": AgentSerializer(agents, many=True).data,
                "sessions": SessionSerializer(sessions, many=True).data,
                "approvals": ApprovalSerializer(approvals, many=True).data,
                "questions": QuestionSerializer(questions, many=True).data,
                "events": EventSerializer(events, many=True).data,
                "coordination": CoordinationItemSerializer(coordination, many=True).data,
                "claims": TaskClaimSerializer(claims, many=True).data,
                "relationships": RelationshipSerializer(relationships, many=True).data,
                "promotions": PromotionSerializer(promotions, many=True).data,
                "cursor": cursor,
            }
        )


class RepositoryListView(APIView):
    def get(self, request, project_id):
        project_or_404(project_id)
        queryset = filtered(
            Repository.objects.for_project(project_id), request, {"status": "status"}
        ).order_by("name", "id")[: page_limit(request)]
        return Response({"results": RepositorySerializer(queryset, many=True).data})

    def post(self, request, project_id):
        project = project_or_404(project_id)
        serializer = RepositorySerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        repository = serializer.save(project=project)
        # A project without a folder had nowhere to find its icon.
        if project.icon_source == ProjectIconSource.NONE:
            forget_detected_icon(project)
            detect_missing_icons([project])
        return Response(RepositorySerializer(repository).data, status=status.HTTP_201_CREATED)


class RepositoryDetailView(APIView):
    def get(self, request, project_id, repository_id):
        repository = get_object_or_404(Repository.objects.for_project(project_id), id=repository_id)
        return Response(RepositorySerializer(repository).data)


class RepositoryWorktreesView(APIView):
    """What New agent needs to offer a worktree."""

    def get(self, request, project_id, repository_id):
        repository = get_object_or_404(Repository.objects.for_project(project_id), id=repository_id)
        return Response(describe_repository(repository))


class AgentDeletionSerializer(serializers.Serializer):
    deleteWorktree = serializers.BooleanField(source="delete_worktree", default=False)


class AgentListView(APIView):
    def get(self, request, project_id):
        project_or_404(project_id)
        queryset = (
            filtered(
                Agent.objects.for_project(project_id),
                request,
                {"status": "status", "repositoryId": "repository_id"},
            )
            .exclude(status="archived")
            .order_by("name", "id")[: page_limit(request)]
        )
        return Response({"results": AgentSerializer(queryset, many=True).data})

    def post(self, request, project_id):
        project = project_or_404(project_id)
        serializer = AgentSerializer(data=request.data, context={"project": project})
        serializer.is_valid(raise_exception=True)
        if serializer.validated_data.get("workspace_mode") == WorkspaceMode.WORKTREE:
            repository_id = serializer.validated_data.get("repository_id")
            require_worktree_support(
                Repository.objects.for_project(project_id).filter(id=repository_id).first(),
                serializer.validated_data.get("base_branch", ""),
            )
        agent = serializer.save(project=project)
        return Response(AgentSerializer(agent).data, status=status.HTTP_201_CREATED)


class AgentDetailView(APIView):
    def get_object(self, project_id, agent_id):
        return get_object_or_404(Agent.objects.for_project(project_id), id=agent_id)

    def get(self, request, project_id, agent_id):
        return Response(AgentSerializer(self.get_object(project_id, agent_id)).data)

    def patch(self, request, project_id, agent_id):
        if request.data.get("status") == "archived":
            self.get_object(project_id, agent_id)
            close_idle_sessions(project_id=project_id, agent_id=agent_id)
            agent = archive_agent(project_id=project_id, agent_id=agent_id)
            return Response(AgentSerializer(agent).data)
        project = project_or_404(project_id)
        agent = self.get_object(project_id, agent_id)
        serializer = AgentSerializer(
            agent, data=request.data, partial=True, context={"project": project}
        )
        serializer.is_valid(raise_exception=True)
        agent = serializer.save()
        if serializer.validated_data.keys() & {"model", "reasoning_effort", "approval_mode"}:
            apply_preferences(agent)
        if serializer.validated_data.get("wait_for_all") is False:
            # What it held starts now. A problem to start it is not an error of the request.
            try:
                deliver_work(project_id=project_id, agent_id=agent.id)
            except ValidationError:
                logger.warning("Work still waits for agent %s", agent.id, exc_info=True)
        return Response(AgentSerializer(agent).data)

    def delete(self, request, project_id, agent_id):
        agent = self.get_object(project_id, agent_id)
        options = AgentDeletionSerializer(data=request.query_params)
        options.is_valid(raise_exception=True)
        delete_worktree = options.validated_data["delete_worktree"]
        if delete_worktree:
            # Before its conversation closes, because the agent stays if this is not possible.
            removal = describe_removal(agent)
            if not removal["available"]:
                raise ValidationError({"workspace": removal["reason"]})
        close_idle_sessions(project_id=project_id, agent_id=agent_id)
        if delete_worktree:
            delete_agent_worktree(project_id=project_id, agent_id=agent_id)
        delete_agent(project_id=project_id, agent_id=agent_id)
        return Response(status=status.HTTP_204_NO_CONTENT)


class AgentWorkspaceView(APIView):
    def get(self, request, project_id, agent_id):
        agents = Agent.objects.for_project(project_id).select_related("repository")
        return Response(workspace_status(get_object_or_404(agents, id=agent_id)))


class AgentCommandsView(APIView):
    def get(self, request, project_id, agent_id):
        agent = get_object_or_404(Agent.objects.for_project(project_id), id=agent_id)
        return Response({"results": agent_commands(project_id=project_id, agent_id=agent.id)})


class AgentWorkspaceRemovalView(APIView):
    """What the user needs to know before deleting the folder of an agent."""

    def get(self, request, project_id, agent_id):
        agents = Agent.objects.for_project(project_id).select_related("repository")
        return Response(describe_removal(get_object_or_404(agents, id=agent_id)))


class AgentWorkspaceRestoreView(APIView):
    def post(self, request, project_id, agent_id):
        get_object_or_404(Agent.objects.for_project(project_id), id=agent_id)
        return Response(
            workspace_status(restore_workspace(project_id=project_id, agent_id=agent_id))
        )


class SessionListView(APIView):
    def get(self, request, project_id):
        project_or_404(project_id)
        messages = Message.objects.filter(session=OuterRef("pk"), role="user")
        first_message = messages.order_by("event__session_sequence").values("event__payload")[:1]
        queryset = filtered(
            Session.objects.for_project(project_id),
            request,
            {"agentId": "agent_id", "status": "status"},
        ).order_by("-started_at", "id")[: page_limit(request)]
        queryset = queryset.annotate(
            first_message=Subquery(first_message, output_field=JSONField())
        )
        return Response({"results": SessionSummarySerializer(queryset, many=True).data})

    def post(self, request, project_id):
        project_or_404(project_id)
        serializer = StartSessionSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        agent = get_object_or_404(
            Agent.objects.for_project(project_id), id=serializer.validated_data["agent_id"]
        )
        with _attachments(request, project_id, agent.id, serializer) as attachments:
            session = start_session(
                project_id=project_id, attachments=attachments, **serializer.validated_data
            )
        return Response(SessionSerializer(session).data, status=status.HTTP_201_CREATED)


class SessionDetailView(APIView):
    def get(self, request, project_id, session_id):
        session = get_object_or_404(Session.objects.for_project(project_id), id=session_id)
        return Response(SessionSerializer(session).data)


class SessionInstructionView(APIView):
    def post(self, request, project_id, session_id):
        session = get_object_or_404(Session.objects.for_project(project_id), id=session_id)
        serializer = InstructionSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        with _attachments(request, project_id, session.agent_id, serializer) as attachments:
            send_instruction(
                project_id=project_id,
                agent_id=session.agent_id,
                session_id=session.id,
                attachments=attachments,
                **serializer.validated_data,
            )
        return Response(status=status.HTTP_202_ACCEPTED)


class SessionResumeView(APIView):
    def post(self, request, project_id, session_id):
        session = get_object_or_404(Session.objects.for_project(project_id), id=session_id)
        serializer = InstructionSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        with _attachments(request, project_id, session.agent_id, serializer) as attachments:
            resumed = resume_session(
                project_id=project_id,
                agent_id=session.agent_id,
                session_id=session.id,
                attachments=attachments,
                **serializer.validated_data,
            )
        return Response(SessionSerializer(resumed).data, status=status.HTTP_202_ACCEPTED)


def _attachments(request, project_id, agent_id, serializer):
    """The files sent with the instruction, in a multipart request. They go if it fails."""
    files = request.FILES.getlist("attachments")
    if not serializer.validated_data["instruction"] and not files:
        raise serializers.ValidationError({"instruction": ["Write a message or attach a file."]})
    return received_attachments(
        files,
        project_id=project_id,
        agent_id=agent_id,
        instruction=serializer.validated_data["instruction"],
    )


class AttachmentDetailView(APIView):
    """A file that the user sent. Images show in the page, other files download."""

    def get(self, request, project_id, attachment_id):
        attachment = get_object_or_404(Attachment.objects.for_project(project_id), id=attachment_id)
        try:
            file = attachment_path(attachment).open("rb")
        except FileNotFoundError:
            raise Http404("This file is gone.") from None
        response = FileResponse(
            file,
            content_type=attachment.media_type,
            as_attachment=attachment.media_type not in IMAGE_TYPES,
            filename=attachment.name,
        )
        response["X-Content-Type-Options"] = "nosniff"
        # It never changes.
        response["Cache-Control"] = "private, max-age=31536000, immutable"
        return response


class SessionReopenView(APIView):
    def post(self, request, project_id, session_id):
        session = get_object_or_404(Session.objects.for_project(project_id), id=session_id)
        reopened = reopen_session(
            project_id=project_id, agent_id=session.agent_id, session_id=session.id
        )
        return Response(SessionSerializer(reopened).data)


class SessionStopView(APIView):
    def post(self, request, project_id, session_id):
        session = get_object_or_404(Session.objects.for_project(project_id), id=session_id)
        stop_session(project_id=project_id, agent_id=session.agent_id, session_id=session.id)
        return Response(status=status.HTTP_202_ACCEPTED)


class QueuedMessageWithdrawView(APIView):
    """Take back a message that waits for its turn. It is identified by its `message.created`
    event."""

    def post(self, request, project_id, session_id, event_id):
        session = get_object_or_404(Session.objects.for_project(project_id), id=session_id)
        serializer = CommandSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        withdraw_message(
            project_id=project_id,
            agent_id=session.agent_id,
            session_id=session.id,
            event_id=event_id,
            **serializer.validated_data,
        )
        return Response(status=status.HTTP_202_ACCEPTED)


class SessionCancelView(APIView):
    def post(self, request, project_id, session_id):
        session = get_object_or_404(Session.objects.for_project(project_id), id=session_id)
        serializer = CommandSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        close_conversation(
            project_id=project_id,
            agent_id=session.agent_id,
            session_id=session.id,
            **serializer.validated_data,
        )
        return Response(status=status.HTTP_202_ACCEPTED)


class ApprovalResolutionView(APIView):
    def post(self, request, project_id, approval_id):
        approval = get_object_or_404(
            Approval.objects.for_project(project_id), id=approval_id, status="pending"
        )
        serializer = ApprovalResolutionSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        resolve_approval(
            project_id=project_id,
            agent_id=approval.agent_id,
            session_id=approval.session_id,
            approval_id=approval.id,
            **serializer.validated_data,
        )
        return Response(status=status.HTTP_202_ACCEPTED)


class QuestionResolutionView(APIView):
    def post(self, request, project_id, question_id):
        question = get_object_or_404(
            Question.objects.for_project(project_id), id=question_id, status="pending"
        )
        serializer = QuestionResolutionSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        resolve_question(
            project_id=project_id,
            agent_id=question.agent_id,
            session_id=question.session_id,
            question_id=question.id,
            **serializer.validated_data,
        )
        return Response(status=status.HTTP_202_ACCEPTED)


class NewCoordinationItemSerializer(serializers.Serializer):
    """What the user sends in the name of an agent."""

    commandId = serializers.UUIDField(source="item_id")
    kind = serializers.ChoiceField(
        choices=(CoordinationKind.MESSAGE, CoordinationKind.HANDOFF, CoordinationKind.REVIEW)
    )
    senderId = serializers.UUIDField(source="sender_id")
    recipientId = serializers.UUIDField(source="recipient_id")
    content = serializers.CharField()
    artifacts = ArtifactReferenceSerializer(many=True, default=list)


# Where each action of the user takes an item. The protocol says when it can.
ITEM_ACTIONS = {
    "approve": CoordinationStatus.PENDING,
    "decline": CoordinationStatus.DECLINED,
    "cancel": CoordinationStatus.CANCELLED,
    "complete": CoordinationStatus.COMPLETED,
    "resend": CoordinationStatus.PENDING,
    # It already waits, and the user wants to know why.
    "deliver": None,
}


class ItemActionSerializer(serializers.Serializer):
    action = serializers.ChoiceField(choices=tuple(ITEM_ACTIONS))
    note = serializers.CharField(required=False, allow_blank=True, default="")


def delivered_response(item, status_code=status.HTTP_200_OK, now=False):
    """Give the item to its agent if it is free, and that one first when the user asked for it
    `now`, even if its agent waits for more work. It is already saved, so a problem to start the
    agent is not an error of the request."""
    problem = None
    if item.status == CoordinationStatus.PENDING and item.kind != CoordinationKind.MESSAGE:
        try:
            deliver_work(
                project_id=item.project_id,
                agent_id=item.recipient_id,
                by_user=True,
                item_id=item.id if now else None,
            )
        except ValidationError as error:
            problem = " ".join(error.messages)
        item.refresh_from_db()
    data = {"item": CoordinationItemSerializer(item).data, "problem": problem}
    return Response(data, status=status_code)


class CoordinationItemListView(APIView):
    def post(self, request, project_id):
        project_or_404(project_id)
        serializer = NewCoordinationItemSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        sender = get_object_or_404(Agent.objects.for_project(project_id), id=data["sender_id"])
        artifacts, changes, request, response = [], None, "", ""
        if data["kind"] != CoordinationKind.MESSAGE:
            artifacts, changes = describe_work(project_id=project_id, agent_id=sender.id)
            # The work can be only in the answer, which the recipient cannot see otherwise.
            request, response = last_turn_of(sender.id)
        item = create_item(
            project_id=project_id,
            requested_by=CoordinationActor.USER,
            uncommitted_changes=changes,
            sender_request=request,
            sender_response=response,
            **{**data, "artifacts": [*artifacts, *data["artifacts"]]},
        )
        return delivered_response(item, status.HTTP_201_CREATED)


class CoordinationItemView(APIView):
    def post(self, request, project_id, item_id):
        item = get_object_or_404(CoordinationItem.objects.for_project(project_id), id=item_id)
        serializer = ItemActionSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        action = serializer.validated_data["action"]
        if is_waiting_blocker(item) and action in ("deliver", "complete", "cancel"):
            return self._settle_waiting(item, start=action != "cancel")
        new_status = ITEM_ACTIONS[action]
        if new_status is not None:
            item = change_item(
                project_id=project_id,
                item_id=item.id,
                status=new_status,
                by=CoordinationActor.USER,
                note=serializer.validated_data["note"],
            )
        if item.chain and new_status in (CoordinationStatus.CANCELLED, CoordinationStatus.DECLINED):
            # Other agents can wait for this work.
            deliver_waiting_soon(project_id, {item.chain})
        return delivered_response(item, now=action == "deliver")

    def _settle_waiting(self, blocker, start):
        """Start the agent that waits with the work that arrived, or stop waiting."""
        blocker = settle_waiting(project_id=blocker.project_id, blocker_id=blocker.id, start=start)
        problem = None
        if start:
            try:
                deliver_work(
                    project_id=blocker.project_id, agent_id=blocker.sender_id, by_user=True
                )
            except ValidationError as error:
                problem = " ".join(error.messages)
        data = {"item": CoordinationItemSerializer(blocker).data, "problem": problem}
        return Response(data)


class NewRelationshipSerializer(serializers.Serializer):
    kind = serializers.ChoiceField(choices=Relationship.KINDS)
    sourceId = serializers.UUIDField(source="source_id")
    targetId = serializers.UUIDField(source="target_id")
    instructions = serializers.CharField()
    maxRounds = serializers.IntegerField(source="max_rounds", required=False, allow_null=True)


class RelationshipChangeSerializer(serializers.Serializer):
    instructions = serializers.CharField(required=False)
    maxRounds = serializers.IntegerField(source="max_rounds", required=False, allow_null=True)
    paused = serializers.BooleanField(required=False)


class WaitingListView(APIView):
    """The agents that wait for more work, so the canvas can say for what."""

    def get(self, request, project_id):
        project_or_404(project_id)
        return Response({"results": waiting_in(project_id)})


class RelationshipListView(APIView):
    def post(self, request, project_id):
        project_or_404(project_id)
        serializer = NewRelationshipSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        relationship = create_relationship(project_id=project_id, **serializer.validated_data)
        return Response(RelationshipSerializer(relationship).data, status=status.HTTP_201_CREATED)


class RelationshipDetailView(APIView):
    def patch(self, request, project_id, relationship_id):
        get_object_or_404(Relationship.objects.for_project(project_id), id=relationship_id)
        serializer = RelationshipChangeSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        relationship = change_relationship(
            project_id=project_id, relationship_id=relationship_id, **serializer.validated_data
        )
        return Response(RelationshipSerializer(relationship).data)

    def delete(self, request, project_id, relationship_id):
        get_object_or_404(Relationship.objects.for_project(project_id), id=relationship_id)
        delete_relationship(project_id=project_id, relationship_id=relationship_id)
        return Response(status=status.HTTP_204_NO_CONTENT)


class TemplateAgentSerializer(serializers.Serializer):
    """An agent of a template. Without a provider, the user chooses it each time."""

    key = serializers.CharField(max_length=64)
    name = serializers.CharField(max_length=200)
    provider = serializers.CharField(max_length=100, required=False, allow_blank=True)
    model = serializers.CharField(max_length=100, required=False, allow_blank=True)
    reasoningEffort = serializers.CharField(max_length=32, required=False, allow_blank=True)
    approvalMode = serializers.ChoiceField(choices=ApprovalMode.choices, required=False)
    newConversationPerTask = serializers.BooleanField(required=False)
    x = serializers.FloatField(default=0)
    y = serializers.FloatField(default=0)


class TemplateRelationshipSerializer(serializers.Serializer):
    source = serializers.CharField(max_length=64)
    target = serializers.CharField(max_length=64)
    kind = serializers.ChoiceField(choices=Relationship.KINDS)
    instructions = serializers.CharField(max_length=MAX_CONTENT_LENGTH)
    maxRounds = serializers.IntegerField(required=False, allow_null=True, default=None)


class AgentGroupSerializer(serializers.Serializer):
    agents = TemplateAgentSerializer(many=True)
    relationships = TemplateRelationshipSerializer(many=True, default=list)


class NewTemplateSerializer(AgentGroupSerializer):
    name = serializers.CharField(max_length=100)
    description = serializers.CharField(max_length=300, allow_blank=True, default="")


class NewAgentGroupSerializer(AgentGroupSerializer):
    repositoryId = serializers.UUIDField()
    baseBranch = serializers.CharField(max_length=255, allow_blank=True, default="")


class TemplateListView(APIView):
    """The templates are for every project."""

    def get(self, request):
        return Response({"results": list_templates()})

    def post(self, request):
        serializer = NewTemplateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        template = save_template(**serializer.validated_data)
        return Response(template, status=status.HTTP_201_CREATED)


class TemplateDetailView(APIView):
    def delete(self, request, template_id):
        get_object_or_404(Template, id=template_id).delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


class AgentGroupView(APIView):
    """Create the agents of a template and their relationships, all of them or none."""

    def post(self, request, project_id):
        project = project_or_404(project_id)
        serializer = NewAgentGroupSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        check_group(data["agents"], data["relationships"])
        repository = get_object_or_404(
            Repository.objects.for_project(project_id), id=data["repositoryId"]
        )
        # They work at the same time, so each one needs its own folder.
        require_worktree_support(repository, data["baseBranch"])
        with transaction.atomic():
            agents = {}
            for agent in data["agents"]:
                fields = {key: agent[key] for key in agent if key not in ("key", "x", "y")}
                new = AgentSerializer(
                    data={
                        **fields,
                        "repositoryId": str(repository.id),
                        "workspaceMode": WorkspaceMode.WORKTREE,
                        "baseBranch": data["baseBranch"],
                    },
                    context={"project": project},
                )
                new.is_valid(raise_exception=True)
                agents[agent["key"]] = new.save(project=project)
            relationships = [
                create_relationship(
                    project_id=project_id,
                    kind=relationship["kind"],
                    source_id=agents[relationship["source"]].id,
                    target_id=agents[relationship["target"]].id,
                    instructions=relationship["instructions"],
                    max_rounds=relationship["maxRounds"],
                )
                for relationship in data["relationships"]
            ]
            for agent in agents.values():
                # A review relationship changes its target.
                agent.refresh_from_db()
        return Response(
            {
                # In the order of the request.
                "agents": AgentSerializer(agents.values(), many=True).data,
                "relationships": RelationshipSerializer(relationships, many=True).data,
            },
            status=status.HTTP_201_CREATED,
        )


class KnowledgeEntryInputSerializer(serializers.Serializer):
    kind = serializers.ChoiceField(choices=KnowledgeKind.choices)
    # The rules and their messages are in `services/knowledge.py`.
    title = serializers.CharField(allow_blank=True, trim_whitespace=False)
    content = serializers.CharField(allow_blank=True, trim_whitespace=False)


class KnowledgeListView(APIView):
    """The knowledge of the project, the latest first. With `query`, what has its words."""

    def get(self, request, project_id):
        project_or_404(project_id)
        kind = request.query_params.get("kind") or None
        if kind and kind not in KnowledgeKind.values:
            raise ValidationError({"kind": "Choose decision, finding, convention or pitfall."})
        entries = search_entries(
            project_id=project_id,
            query=request.query_params.get("query", ""),
            kind=kind,
            limit=MAX_KNOWLEDGE_ENTRIES,
        )
        return Response({"results": KnowledgeEntrySerializer(entries, many=True).data})

    def post(self, request, project_id):
        project_or_404(project_id)
        serializer = KnowledgeEntryInputSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        entry = save_entry(project_id=project_id, **serializer.validated_data)
        return Response(KnowledgeEntrySerializer(entry).data, status=status.HTTP_201_CREATED)


class KnowledgeDetailView(APIView):
    """The user edits or deletes any entry, also what an agent wrote."""

    def patch(self, request, project_id, entry_id):
        entry = get_object_or_404(KnowledgeEntry.objects.for_project(project_id), id=entry_id)
        serializer = KnowledgeEntryInputSerializer(data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        fields = {
            "kind": entry.kind,
            "title": entry.title,
            "content": entry.content,
            **serializer.validated_data,
        }
        entry = save_entry(project_id=project_id, entry_id=entry.id, **fields)
        return Response(KnowledgeEntrySerializer(entry).data)

    def delete(self, request, project_id, entry_id):
        entry = get_object_or_404(KnowledgeEntry.objects.for_project(project_id), id=entry_id)
        delete_entry(project_id=project_id, entry_id=entry.id)
        return Response(status=status.HTTP_204_NO_CONTENT)


class ClaimIssueSerializer(serializers.Serializer):
    issue = serializers.IntegerField(min_value=1, max_value=2**31 - 1)


class AgentClaimListView(APIView):
    """The user gives an issue to an agent. GitHub confirms that it exists, if it can."""

    def post(self, request, project_id, agent_id):
        agent = get_object_or_404(Agent.objects.for_project(project_id), id=agent_id)
        serializer = ClaimIssueSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        claim, warning = reserve_issue(
            project_id=project_id,
            agent_id=agent.id,
            issue=serializer.validated_data["issue"],
            by=CoordinationActor.USER,
        )
        return Response(
            {"claim": TaskClaimSerializer(claim).data, "warning": warning},
            status=status.HTTP_201_CREATED,
        )


class AgentGitHubView(APIView):
    """Ask GitHub again for the pull request and checks of an agent. A change is recorded as an
    event, so it is a POST."""

    def post(self, request, project_id, agent_id):
        agent = get_object_or_404(Agent.objects.for_project(project_id), id=agent_id)
        return Response(agent_github(project_id=project_id, agent_id=agent.id))


class AgentPromotionReviewView(APIView):
    """Ask GitHub what each promotion of the codebase of an agent would move. A pull request of a
    promotion that was merged or closed is recorded as an event, so it is a POST."""

    def post(self, request, project_id, agent_id):
        agent = get_object_or_404(Agent.objects.for_project(project_id), id=agent_id)
        review = agent_promotions(project_id=project_id, agent_id=agent.id)
        for item in review["transitions"]:
            promotion = item["promotion"]
            item["promotion"] = PromotionSerializer(promotion).data if promotion else None
        return Response(review)


class NewPromotionSerializer(serializers.Serializer):
    transitionId = serializers.UUIDField()
    summary = serializers.CharField(
        allow_blank=True, default="", max_length=MAX_SUMMARY_LENGTH, trim_whitespace=True
    )


def _promotion_response(promotion, problem, status_code=status.HTTP_200_OK, **extra):
    return Response(
        {"promotion": PromotionSerializer(promotion).data, "problem": problem, **extra},
        status=status_code,
    )


class AgentPromotionListView(APIView):
    """The user asks to promote a transition for the codebase of an agent."""

    def post(self, request, project_id, agent_id):
        agent = get_object_or_404(Agent.objects.for_project(project_id), id=agent_id)
        serializer = NewPromotionSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        promotion, created, problem = request_promotion(
            project_id=project_id,
            agent_id=agent.id,
            transition_id=serializer.validated_data["transitionId"],
            by=CoordinationActor.USER,
            summary=serializer.validated_data["summary"],
        )
        return _promotion_response(
            promotion,
            problem,
            status.HTTP_201_CREATED if created else status.HTTP_200_OK,
            created=created,
        )


class PromotionDecisionSerializer(serializers.Serializer):
    note = serializers.CharField(
        allow_blank=True, default="", max_length=MAX_NOTE_LENGTH, trim_whitespace=True
    )


class PromotionDecisionView(APIView):
    """The user approves or rejects a promotion. Approving opens its pull request."""

    approve = True

    def post(self, request, project_id, promotion_id):
        get_object_or_404(Promotion.objects.for_project(project_id), id=promotion_id)
        serializer = PromotionDecisionSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        promotion, problem = decide_promotion(
            project_id=project_id,
            promotion_id=promotion_id,
            approve=self.approve,
            note=serializer.validated_data["note"],
        )
        return _promotion_response(promotion, problem)


class PromotionOpenView(APIView):
    """Try again to open the pull request of an approved promotion."""

    def post(self, request, project_id, promotion_id):
        get_object_or_404(Promotion.objects.for_project(project_id), id=promotion_id)
        promotion, problem = open_promotion(project_id=project_id, promotion_id=promotion_id)
        return _promotion_response(promotion, problem)


class AgentChangesView(APIView):
    def get(self, request, project_id, agent_id):
        agents = Agent.objects.for_project(project_id).select_related("repository")
        return Response(agent_changes(get_object_or_404(agents, id=agent_id)))


class AgentFileDiffView(APIView):
    def get(self, request, project_id, agent_id):
        agents = Agent.objects.for_project(project_id).select_related("repository")
        agent = get_object_or_404(agents, id=agent_id)
        path = request.query_params.get("path", "")
        if not path:
            raise ValidationError({"path": "Say which file."})
        return Response(agent_file_diff(agent, path))


class TaskClaimReleaseView(APIView):
    def post(self, request, project_id, claim_id):
        claim = get_object_or_404(TaskClaim.objects.for_project(project_id), id=claim_id)
        release_issue(
            project_id=project_id,
            agent_id=claim.agent_id,
            issue=claim.issue,
            by=CoordinationActor.USER,
        )
        return Response(status=status.HTTP_204_NO_CONTENT)


class EventListView(APIView):
    def get(self, request, project_id):
        project_or_404(project_id)
        after = positive_cursor(request, "afterProjectSequence") or 0
        limit = page_limit(request)
        queryset = Event.objects.for_project(project_id).filter(project_sequence__gt=after)
        queryset = filtered(
            queryset,
            request,
            {"agentId": "agent_id", "sessionId": "session_id", "type": "type"},
        ).order_by("project_sequence")[:limit]
        events = list(queryset)
        return Response(
            {
                "results": EventSerializer(events, many=True).data,
                "nextCursor": events[-1].project_sequence if events else after,
            }
        )


class MessageListView(APIView):
    def get(self, request, project_id):
        project_or_404(project_id)
        after = positive_cursor(request, "afterProjectSequence") or 0
        queryset = (
            Message.objects.for_project(project_id)
            .select_related("event")
            .filter(event__project_sequence__gt=after)
        )
        queryset = filtered(
            queryset, request, {"agentId": "agent_id", "sessionId": "session_id"}
        ).order_by("event__project_sequence")[: page_limit(request)]
        return Response({"results": MessageSerializer(queryset, many=True).data})


class ApprovalListView(APIView):
    def get(self, request, project_id):
        project_or_404(project_id)
        queryset = Approval.objects.for_project(project_id).select_related("requested_event")
        if request.query_params.get("pending") == "true":
            queryset = queryset.filter(status="pending")
        queryset = filtered(
            queryset, request, {"agentId": "agent_id", "sessionId": "session_id"}
        ).order_by("-requested_at", "id")[: page_limit(request)]
        return Response({"results": ApprovalSerializer(queryset, many=True).data})


class UsageView(APIView):
    def get(self, request, project_id):
        project_or_404(project_id)
        return Response(usage_summary(project_id, since=_since(request)))


def _since(request):
    raw = request.query_params.get("since")
    if not raw:
        return None
    try:
        since = parse_datetime(raw)
    except ValueError:
        since = None
    if since is None or not is_aware(since):
        raise serializers.ValidationError({"since": "Use an ISO 8601 time with its time zone."})
    return since


class EnvironmentGraphListView(APIView):
    def get(self, request, project_id):
        project_or_404(project_id)
        queryset = (
            EnvironmentGraph.objects.for_project(project_id)
            .prefetch_related("environments", "transitions")
            .order_by("name", "version")[: page_limit(request)]
        )
        return Response({"results": EnvironmentGraphSerializer(queryset, many=True).data})


def _active_graph_response(project_id, graph):
    return Response(
        {
            "graph": EnvironmentGraphSerializer(graph).data if graph else None,
            "protectedBranches": protected_branches(project_id),
        }
    )


class ActiveEnvironmentGraphView(APIView):
    def get(self, request, project_id):
        project_or_404(project_id)
        return _active_graph_response(project_id, active_graph(project_id))

    def put(self, request, project_id):
        project_or_404(project_id)
        return _active_graph_response(project_id, save_graph(project_id, request.data))


class ActiveEnvironmentGraphYamlView(APIView):
    def get(self, request, project_id):
        project_or_404(project_id)
        graph = active_graph(project_id)
        if graph is None:
            raise Http404("The project has no environments yet.")
        return Response({"yaml": graph_yaml(graph)})


class EnvironmentGraphYamlSerializer(serializers.Serializer):
    yaml = serializers.CharField(allow_blank=False, trim_whitespace=False)


class EnvironmentGraphImportView(APIView):
    """Read a graph from YAML, for the editor. Nothing is saved."""

    def post(self, request, project_id):
        project_or_404(project_id)
        serializer = EnvironmentGraphYamlSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        return Response({"graph": parse_yaml(serializer.validated_data["yaml"], project_id)})


class EnvironmentGraphSuggestionsView(APIView):
    def get(self, request, project_id):
        project_or_404(project_id)
        return Response({"results": suggestions(project_id)})


def stream_cursors(request):
    """Read `after=<project id>:<project sequence>`, once for each project."""
    cursors = {}
    for value in request.GET.getlist("after"):
        raw_project_id, _, raw_sequence = value.partition(":")
        project_id, sequence = UUID(raw_project_id), int(raw_sequence)
        if sequence < 0 or project_id in cursors:
            raise ValueError
        cursors[project_id] = sequence
    if not cursors:
        raise ValueError
    return cursors


async def event_stream_view(request):
    if request.method != "GET":
        return StreamingHttpResponse(status=405)
    try:
        validate_local_origin(request)
    except PermissionDenied:
        return StreamingHttpResponse(status=403)
    try:
        cursors = stream_cursors(request)
    except ValueError:
        return StreamingHttpResponse(status=400)
    response = StreamingHttpResponse(stream_events(cursors), content_type="text/event-stream")
    response["Cache-Control"] = "no-cache, no-transform"
    response["X-Accel-Buffering"] = "no"
    return response


class TimingSampleSerializer(serializers.Serializer):
    projectId = serializers.UUIDField(source="project_id")
    projectSequence = serializers.IntegerField(source="project_sequence", min_value=1)
    type = serializers.CharField(max_length=64)
    receivedMs = serializers.IntegerField(source="received_ms")
    shownMs = serializers.IntegerField(source="shown_ms")


class TimingReportSerializer(serializers.Serializer):
    samples = TimingSampleSerializer(many=True, max_length=200)


class TimingReportView(APIView):
    """What the interface measured for each event, written in the log with `AGENTANGO_TIMING=1`."""

    def post(self, request):
        if not settings.AGENTANGO_TIMING:
            raise Http404
        serializer = TimingReportSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        for sample in serializer.validated_data["samples"]:
            log_shown(sample)
        return Response(status=status.HTTP_204_NO_CONTENT)
