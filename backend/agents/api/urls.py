from django.urls import path

from agents.api.brainbro_sign_in import brainbro_callback_view
from agents.mcp.brainbro_proxy import brainbro_mcp_view
from agents.mcp.views import mcp_view

from .views import (
    ActiveEnvironmentGraphView,
    ActiveEnvironmentGraphYamlView,
    AgentChangesView,
    AgentClaimListView,
    AgentCommandsView,
    AgentDetailView,
    AgentFileDiffView,
    AgentGitHubView,
    AgentListView,
    AgentPromotionListView,
    AgentPromotionReviewView,
    AgentWorkspaceRemovalView,
    AgentWorkspaceRestoreView,
    AgentWorkspaceView,
    ApprovalListView,
    ApprovalResolutionView,
    AttachmentDetailView,
    BrainBroCheckView,
    BrainBroCollectionsView,
    BrainBroSignInView,
    BrainBroView,
    CoordinationItemListView,
    CoordinationItemView,
    CsrfView,
    EnvironmentGraphImportView,
    EnvironmentGraphListView,
    EnvironmentGraphSuggestionsView,
    EventListView,
    MessageListView,
    ProjectBootstrapView,
    ProjectDetailView,
    ProjectIconDetectionView,
    ProjectIconView,
    ProjectListView,
    ProjectMemoryView,
    PromotionDecisionView,
    PromotionOpenView,
    ProviderListView,
    QuestionResolutionView,
    QueuedMessageWithdrawView,
    RelationshipDetailView,
    RelationshipListView,
    RepositoryDetailView,
    RepositoryListView,
    RepositoryWorktreesView,
    SessionCancelView,
    SessionDetailView,
    SessionInstructionView,
    SessionListView,
    SessionReopenView,
    SessionResumeView,
    SessionStopView,
    TaskClaimReleaseView,
    UsageView,
    event_stream_view,
)

urlpatterns = [
    path("csrf/", CsrfView.as_view()),
    path("providers/", ProviderListView.as_view()),
    path("events/stream/", event_stream_view),
    path("mcp/", mcp_view),
    path("settings/brainbro/", BrainBroView.as_view()),
    path("settings/brainbro/check/", BrainBroCheckView.as_view()),
    path("settings/brainbro/collections/", BrainBroCollectionsView.as_view()),
    path("settings/brainbro/sign-in/", BrainBroSignInView.as_view()),
    path("settings/brainbro/sign-in/callback/", brainbro_callback_view, name="brainbro-callback"),
    path("brainbro/mcp/", brainbro_mcp_view),
    path("projects/", ProjectListView.as_view()),
    path("projects/<uuid:project_id>/", ProjectDetailView.as_view()),
    path("projects/<uuid:project_id>/bootstrap/", ProjectBootstrapView.as_view()),
    path("projects/<uuid:project_id>/memory/", ProjectMemoryView.as_view()),
    path("projects/<uuid:project_id>/icon/", ProjectIconView.as_view()),
    path("projects/<uuid:project_id>/icon/detect/", ProjectIconDetectionView.as_view()),
    path("projects/<uuid:project_id>/repositories/", RepositoryListView.as_view()),
    path(
        "projects/<uuid:project_id>/repositories/<uuid:repository_id>/",
        RepositoryDetailView.as_view(),
    ),
    path(
        "projects/<uuid:project_id>/repositories/<uuid:repository_id>/worktrees/",
        RepositoryWorktreesView.as_view(),
    ),
    path("projects/<uuid:project_id>/agents/", AgentListView.as_view()),
    path("projects/<uuid:project_id>/agents/<uuid:agent_id>/", AgentDetailView.as_view()),
    path(
        "projects/<uuid:project_id>/agents/<uuid:agent_id>/commands/",
        AgentCommandsView.as_view(),
    ),
    path(
        "projects/<uuid:project_id>/agents/<uuid:agent_id>/workspace/",
        AgentWorkspaceView.as_view(),
    ),
    path(
        "projects/<uuid:project_id>/agents/<uuid:agent_id>/workspace/removal/",
        AgentWorkspaceRemovalView.as_view(),
    ),
    path(
        "projects/<uuid:project_id>/agents/<uuid:agent_id>/workspace/restore/",
        AgentWorkspaceRestoreView.as_view(),
    ),
    path(
        "projects/<uuid:project_id>/agents/<uuid:agent_id>/claims/",
        AgentClaimListView.as_view(),
    ),
    path(
        "projects/<uuid:project_id>/agents/<uuid:agent_id>/github/refresh/",
        AgentGitHubView.as_view(),
    ),
    path(
        "projects/<uuid:project_id>/agents/<uuid:agent_id>/promotions/",
        AgentPromotionListView.as_view(),
    ),
    path(
        "projects/<uuid:project_id>/agents/<uuid:agent_id>/promotions/refresh/",
        AgentPromotionReviewView.as_view(),
    ),
    path(
        "projects/<uuid:project_id>/promotions/<uuid:promotion_id>/approve/",
        PromotionDecisionView.as_view(approve=True),
    ),
    path(
        "projects/<uuid:project_id>/promotions/<uuid:promotion_id>/reject/",
        PromotionDecisionView.as_view(approve=False),
    ),
    path(
        "projects/<uuid:project_id>/promotions/<uuid:promotion_id>/open/",
        PromotionOpenView.as_view(),
    ),
    path(
        "projects/<uuid:project_id>/agents/<uuid:agent_id>/changes/",
        AgentChangesView.as_view(),
    ),
    path(
        "projects/<uuid:project_id>/agents/<uuid:agent_id>/changes/file/",
        AgentFileDiffView.as_view(),
    ),
    path("projects/<uuid:project_id>/sessions/", SessionListView.as_view()),
    path(
        "projects/<uuid:project_id>/sessions/<uuid:session_id>/",
        SessionDetailView.as_view(),
    ),
    path(
        "projects/<uuid:project_id>/sessions/<uuid:session_id>/instructions/",
        SessionInstructionView.as_view(),
    ),
    path(
        "projects/<uuid:project_id>/sessions/<uuid:session_id>/resume/",
        SessionResumeView.as_view(),
    ),
    path(
        "projects/<uuid:project_id>/attachments/<uuid:attachment_id>/",
        AttachmentDetailView.as_view(),
    ),
    path(
        "projects/<uuid:project_id>/sessions/<uuid:session_id>/reopen/",
        SessionReopenView.as_view(),
    ),
    path(
        "projects/<uuid:project_id>/sessions/<uuid:session_id>/stop/",
        SessionStopView.as_view(),
    ),
    path(
        "projects/<uuid:project_id>/sessions/<uuid:session_id>/messages/<uuid:event_id>/withdraw/",
        QueuedMessageWithdrawView.as_view(),
    ),
    path(
        "projects/<uuid:project_id>/sessions/<uuid:session_id>/cancel/",
        SessionCancelView.as_view(),
    ),
    path("projects/<uuid:project_id>/events/", EventListView.as_view()),
    path("projects/<uuid:project_id>/messages/", MessageListView.as_view()),
    path("projects/<uuid:project_id>/approvals/", ApprovalListView.as_view()),
    path(
        "projects/<uuid:project_id>/approvals/<uuid:approval_id>/resolve/",
        ApprovalResolutionView.as_view(),
    ),
    path(
        "projects/<uuid:project_id>/questions/<uuid:question_id>/resolve/",
        QuestionResolutionView.as_view(),
    ),
    path("projects/<uuid:project_id>/coordination/", CoordinationItemListView.as_view()),
    path(
        "projects/<uuid:project_id>/coordination/<uuid:item_id>/",
        CoordinationItemView.as_view(),
    ),
    path("projects/<uuid:project_id>/relationships/", RelationshipListView.as_view()),
    path(
        "projects/<uuid:project_id>/relationships/<uuid:relationship_id>/",
        RelationshipDetailView.as_view(),
    ),
    path(
        "projects/<uuid:project_id>/claims/<uuid:claim_id>/release/",
        TaskClaimReleaseView.as_view(),
    ),
    path("projects/<uuid:project_id>/usage/", UsageView.as_view()),
    path(
        "projects/<uuid:project_id>/environment-graphs/",
        EnvironmentGraphListView.as_view(),
    ),
    path(
        "projects/<uuid:project_id>/environment-graphs/active/",
        ActiveEnvironmentGraphView.as_view(),
    ),
    path(
        "projects/<uuid:project_id>/environment-graphs/active/yaml/",
        ActiveEnvironmentGraphYamlView.as_view(),
    ),
    path(
        "projects/<uuid:project_id>/environment-graphs/import/",
        EnvironmentGraphImportView.as_view(),
    ),
    path(
        "projects/<uuid:project_id>/environment-graphs/suggestions/",
        EnvironmentGraphSuggestionsView.as_view(),
    ),
]
