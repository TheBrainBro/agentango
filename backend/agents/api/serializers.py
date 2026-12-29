from django.utils.text import Truncator
from rest_framework import serializers

from agents.models import (
    Agent,
    Approval,
    ArtifactKind,
    CoordinationItem,
    Environment,
    EnvironmentGraph,
    EnvironmentTransition,
    Event,
    KnowledgeEntry,
    Message,
    Project,
    Promotion,
    Question,
    Relationship,
    Repository,
    Session,
    TaskClaim,
    WorkspaceMode,
)
from agents.services.attachments import message_summary
from agents.services.workspace import require_own_folder

# Enough to recognize a conversation in a list.
FIRST_MESSAGE_LENGTH = 200


class CleanModelSerializer(serializers.ModelSerializer):
    def create(self, validated_data):
        instance = self.Meta.model(**validated_data)
        instance.full_clean()
        instance.save()
        return instance

    def update(self, instance, validated_data):
        for field, value in validated_data.items():
            setattr(instance, field, value)
        instance.full_clean()
        # Only what changed: another request can be saving the rest, such as a new worktree.
        instance.save(update_fields=[*validated_data, "updated_at"])
        return instance


class ProjectSerializer(CleanModelSerializer):
    createdAt = serializers.DateTimeField(source="created_at", read_only=True)
    updatedAt = serializers.DateTimeField(source="updated_at", read_only=True)
    # When the icon last changed, which the interface adds to its address, or None without one.
    iconUpdatedAt = serializers.SerializerMethodField()

    class Meta:
        model = Project
        fields = ("id", "name", "slug", "status", "iconUpdatedAt", "createdAt", "updatedAt")
        read_only_fields = ("id", "createdAt", "updatedAt")

    def get_iconUpdatedAt(self, project):
        if not project.icon_media_type or project.icon_updated_at is None:
            return None
        return serializers.DateTimeField().to_representation(project.icon_updated_at)


class RepositorySerializer(CleanModelSerializer):
    projectId = serializers.UUIDField(source="project_id", read_only=True)
    localPath = serializers.CharField(source="local_path", required=False, allow_blank=True)
    remoteUrl = serializers.URLField(source="remote_url", required=False, allow_blank=True)
    defaultBranch = serializers.CharField(source="default_branch", required=False, allow_blank=True)
    createdAt = serializers.DateTimeField(source="created_at", read_only=True)
    updatedAt = serializers.DateTimeField(source="updated_at", read_only=True)

    class Meta:
        model = Repository
        fields = (
            "id",
            "projectId",
            "name",
            "localPath",
            "remoteUrl",
            "defaultBranch",
            "status",
            "createdAt",
            "updatedAt",
        )
        read_only_fields = ("id", "projectId", "createdAt", "updatedAt")


class AgentSerializer(CleanModelSerializer):
    projectId = serializers.UUIDField(source="project_id", read_only=True)
    repositoryId = serializers.UUIDField(source="repository_id", required=False, allow_null=True)
    createdAt = serializers.DateTimeField(source="created_at", read_only=True)
    updatedAt = serializers.DateTimeField(source="updated_at", read_only=True)
    archivedAt = serializers.DateTimeField(source="archived_at", required=False, allow_null=True)
    reasoningEffort = serializers.CharField(
        source="reasoning_effort", required=False, allow_blank=True
    )
    approvalMode = serializers.CharField(source="approval_mode", required=False)
    newConversationPerTask = serializers.BooleanField(
        source="new_conversation_per_task", required=False
    )
    waitForAll = serializers.BooleanField(source="wait_for_all", required=False)
    workspaceMode = serializers.CharField(source="workspace_mode", required=False)
    baseBranch = serializers.CharField(
        source="base_branch", required=False, allow_blank=True, max_length=255
    )
    branch = serializers.CharField(read_only=True)
    workspacePath = serializers.CharField(source="workspace_path", read_only=True)

    class Meta:
        model = Agent
        fields = (
            "id",
            "projectId",
            "repositoryId",
            "name",
            "provider",
            "model",
            "reasoningEffort",
            "approvalMode",
            "workspaceMode",
            "baseBranch",
            "branch",
            "workspacePath",
            "definition",
            "newConversationPerTask",
            "waitForAll",
            "status",
            "createdAt",
            "updatedAt",
            "archivedAt",
        )
        read_only_fields = ("id", "projectId", "createdAt", "updatedAt")

    def validate_repositoryId(self, value):
        if value is None:
            return value
        project = self.context["project"]
        if not Repository.objects.for_project(project.id).filter(id=value).exists():
            raise serializers.ValidationError("The repository was not found in this project.")
        return value

    def validate(self, attrs):
        # Its conversations and its changes are in the place where it began.
        fixed = {"workspace_mode", "base_branch"}
        if self.instance and self.instance.workspace_path:
            fixed.add("repository_id")
        if self.instance and any(
            field in attrs and attrs[field] != getattr(self.instance, field) for field in fixed
        ):
            raise serializers.ValidationError("An agent cannot change where it works.")
        self._require_own_folder(attrs)
        return attrs

    def _require_own_folder(self, attrs):
        instance = self.instance
        if instance and attrs.get("repository_id", instance.repository_id) == (
            instance.repository_id
        ):
            return
        mode = attrs.get("workspace_mode", instance.workspace_mode if instance else None)
        if (mode or WorkspaceMode.FOLDER) != WorkspaceMode.FOLDER:
            return
        repository_id = attrs.get("repository_id", instance.repository_id if instance else None)
        repository = Repository.objects.for_project(self.context["project"].id).filter(
            id=repository_id
        )
        require_own_folder(instance.id if instance else None, repository.first())


class SessionSerializer(serializers.ModelSerializer):
    projectId = serializers.UUIDField(source="project_id", read_only=True)
    agentId = serializers.UUIDField(source="agent_id", read_only=True)
    providerSessionId = serializers.CharField(source="provider_session_id")
    startedAt = serializers.DateTimeField(source="started_at")
    endedAt = serializers.DateTimeField(source="ended_at")
    lastEventAt = serializers.DateTimeField(source="last_event_at")
    contextUsage = serializers.JSONField(source="context_usage", read_only=True)
    createdAt = serializers.DateTimeField(source="created_at")
    updatedAt = serializers.DateTimeField(source="updated_at")

    class Meta:
        model = Session
        fields = (
            "id",
            "projectId",
            "agentId",
            "provider",
            "providerSessionId",
            "status",
            "origin",
            "startedAt",
            "endedAt",
            "lastEventAt",
            "contextUsage",
            "createdAt",
            "updatedAt",
        )


class SessionSummarySerializer(SessionSerializer):
    """A session in a list, with what the user asked first to recognize it."""

    firstMessage = serializers.SerializerMethodField()

    class Meta(SessionSerializer.Meta):
        fields = (*SessionSerializer.Meta.fields, "firstMessage")

    def get_firstMessage(self, session):
        message = session.first_message or {}
        summary = message_summary(message.get("content", ""), message.get("attachments"))
        return Truncator(summary).chars(FIRST_MESSAGE_LENGTH)


class EventSerializer(serializers.ModelSerializer):
    schemaVersion = serializers.IntegerField(source="schema_version")
    eventId = serializers.UUIDField(source="id")
    projectSequence = serializers.IntegerField(source="project_sequence")
    occurredAt = serializers.DateTimeField(source="occurred_at")
    recordedAt = serializers.DateTimeField(source="recorded_at")
    projectId = serializers.UUIDField(source="project_id")
    agentId = serializers.UUIDField(source="agent_id")
    sessionId = serializers.UUIDField(source="session_id")
    sequence = serializers.IntegerField(source="session_sequence")
    commandId = serializers.CharField(source="command_id")

    class Meta:
        model = Event
        fields = (
            "schemaVersion",
            "eventId",
            "projectSequence",
            "sequence",
            "occurredAt",
            "recordedAt",
            "projectId",
            "agentId",
            "sessionId",
            "origin",
            "type",
            "commandId",
            "payload",
        )

    def to_representation(self, instance):
        data = super().to_representation(instance)
        payload = data.pop("payload", {})
        data.update(payload)
        return data


class MessageSerializer(serializers.ModelSerializer):
    projectId = serializers.UUIDField(source="project_id")
    agentId = serializers.UUIDField(source="agent_id")
    sessionId = serializers.UUIDField(source="session_id")
    eventId = serializers.UUIDField(source="event_id")
    projectSequence = serializers.IntegerField(source="event.project_sequence")
    commandId = serializers.CharField(source="command_id")
    createdAt = serializers.DateTimeField(source="created_at")

    class Meta:
        model = Message
        fields = (
            "id",
            "projectId",
            "agentId",
            "sessionId",
            "eventId",
            "projectSequence",
            "role",
            "content",
            "commandId",
            "status",
            "createdAt",
        )


class ApprovalSerializer(serializers.ModelSerializer):
    projectId = serializers.UUIDField(source="project_id")
    agentId = serializers.UUIDField(source="agent_id")
    sessionId = serializers.UUIDField(source="session_id")
    requestedAt = serializers.DateTimeField(source="requested_at")
    resolvedAt = serializers.DateTimeField(source="resolved_at")
    # What the provider wants to run. Approvals from older versions do not have it.
    tool = serializers.JSONField(
        source="requested_event.payload.tool", read_only=True, default=None
    )

    class Meta:
        model = Approval
        fields = (
            "id",
            "projectId",
            "agentId",
            "sessionId",
            "title",
            "summary",
            "tool",
            "status",
            "requestedAt",
            "resolvedAt",
        )


class QuestionSerializer(serializers.ModelSerializer):
    projectId = serializers.UUIDField(source="project_id")
    agentId = serializers.UUIDField(source="agent_id")
    sessionId = serializers.UUIDField(source="session_id")
    questions = serializers.JSONField(source="requested_event.payload.questions")
    requestedAt = serializers.DateTimeField(source="requested_at")
    resolvedAt = serializers.DateTimeField(source="resolved_at")

    class Meta:
        model = Question
        fields = (
            "id",
            "projectId",
            "agentId",
            "sessionId",
            "questions",
            "status",
            "requestedAt",
            "resolvedAt",
        )


class CoordinationItemSerializer(serializers.ModelSerializer):
    projectId = serializers.UUIDField(source="project_id")
    senderId = serializers.UUIDField(source="sender_id")
    recipientId = serializers.UUIDField(source="recipient_id")
    requestedBy = serializers.CharField(source="requested_by")
    uncommittedChanges = serializers.IntegerField(source="uncommitted_changes")
    senderRequest = serializers.CharField(source="sender_request")
    senderResponse = serializers.CharField(source="sender_response")
    relationshipId = serializers.UUIDField(source="relationship_id")
    chainId = serializers.UUIDField(source="chain")
    createdAt = serializers.DateTimeField(source="created_at")
    updatedAt = serializers.DateTimeField(source="updated_at")

    class Meta:
        model = CoordinationItem
        fields = (
            "id",
            "projectId",
            "kind",
            "senderId",
            "recipientId",
            "requestedBy",
            "content",
            "artifacts",
            "uncommittedChanges",
            "senderRequest",
            "senderResponse",
            "relationshipId",
            "chainId",
            "status",
            "note",
            "createdAt",
            "updatedAt",
        )


class RelationshipSerializer(serializers.ModelSerializer):
    projectId = serializers.UUIDField(source="project_id")
    sourceId = serializers.UUIDField(source="source_id")
    targetId = serializers.UUIDField(source="target_id")
    maxRounds = serializers.IntegerField(source="max_rounds")
    createdAt = serializers.DateTimeField(source="created_at")

    class Meta:
        model = Relationship
        fields = (
            "id",
            "projectId",
            "kind",
            "sourceId",
            "targetId",
            "instructions",
            "maxRounds",
            "paused",
            "createdAt",
        )


class KnowledgeEntrySerializer(serializers.ModelSerializer):
    projectId = serializers.UUIDField(source="project_id")
    createdBy = serializers.SerializerMethodField()
    updatedBy = serializers.SerializerMethodField()
    createdAt = serializers.DateTimeField(source="created_at")
    updatedAt = serializers.DateTimeField(source="updated_at")

    class Meta:
        model = KnowledgeEntry
        fields = (
            "id",
            "projectId",
            "kind",
            "title",
            "content",
            "createdBy",
            "updatedBy",
            "createdAt",
            "updatedAt",
        )

    def get_createdBy(self, entry):
        return _knowledge_author(entry.created_by, entry.created_by_agent, entry.created_by_name)

    def get_updatedBy(self, entry):
        return _knowledge_author(entry.updated_by, entry.updated_by_agent, entry.updated_by_name)


def _knowledge_author(by, agent, name):
    """The agent by its name of now. A deleted one keeps the name it had when it wrote."""
    return {
        "kind": by,
        "agentId": str(agent.id) if agent else None,
        "name": agent.name if agent else name,
    }


class TaskClaimSerializer(serializers.ModelSerializer):
    projectId = serializers.UUIDField(source="project_id")
    agentId = serializers.UUIDField(source="agent_id")
    claimedAt = serializers.DateTimeField(source="claimed_at")

    class Meta:
        model = TaskClaim
        fields = ("id", "projectId", "agentId", "issue", "title", "url", "claimedAt")


class PromotionSerializer(serializers.ModelSerializer):
    projectId = serializers.UUIDField(source="project_id")
    agentId = serializers.UUIDField(source="agent_id")
    repositoryId = serializers.UUIDField(source="repository_id")
    transitionId = serializers.UUIDField(source="transition_id")
    sourceBranch = serializers.CharField(source="source_branch")
    targetBranch = serializers.CharField(source="target_branch")
    requiresApproval = serializers.BooleanField(source="requires_approval")
    requestedBy = serializers.CharField(source="requested_by")
    pullRequest = serializers.SerializerMethodField()
    createdAt = serializers.DateTimeField(source="created_at")
    updatedAt = serializers.DateTimeField(source="updated_at")

    class Meta:
        model = Promotion
        fields = (
            "id",
            "projectId",
            "agentId",
            "repositoryId",
            "transitionId",
            "sourceBranch",
            "targetBranch",
            "requiresApproval",
            "requestedBy",
            "summary",
            "status",
            "note",
            "pullRequest",
            "createdAt",
            "updatedAt",
        )

    def get_pullRequest(self, promotion):
        if promotion.pull_request_number is None:
            return None
        return {"number": promotion.pull_request_number, "url": promotion.pull_request_url}


class ArtifactReferenceSerializer(serializers.Serializer):
    kind = serializers.ChoiceField(choices=ArtifactKind.choices)
    title = serializers.CharField(allow_blank=True, default="", max_length=200)
    reference = serializers.CharField(max_length=1024)


class EnvironmentSerializer(serializers.ModelSerializer):
    class Meta:
        model = Environment
        fields = ("id", "key", "name", "branch", "position", "metadata")


class EnvironmentTransitionSerializer(serializers.ModelSerializer):
    sourceId = serializers.UUIDField(source="source_id")
    targetId = serializers.UUIDField(source="target_id")
    requiresApproval = serializers.BooleanField(source="requires_approval")

    class Meta:
        model = EnvironmentTransition
        fields = ("id", "sourceId", "targetId", "name", "requiresApproval")


class EnvironmentGraphSerializer(serializers.ModelSerializer):
    environments = EnvironmentSerializer(many=True)
    transitions = EnvironmentTransitionSerializer(many=True)
    isActive = serializers.BooleanField(source="is_active")

    class Meta:
        model = EnvironmentGraph
        fields = ("id", "name", "version", "isActive", "environments", "transitions")
