export type CoordinationKind = 'message' | 'handoff' | 'review' | 'blocker';
export type CoordinationStatus = 'requested' | 'pending' | 'delivered' | 'accepted' | 'completed' | 'rejected' | 'declined' | 'cancelled';
export type ArtifactKind = 'branch' | 'commit' | 'file' | 'pull_request' | 'issue' | 'url' | 'other';
export type ArtifactReference = { kind: ArtifactKind; title: string; reference: string };

/** What an agent sends to another one, or to the user when it has no recipient. */
export type CoordinationItem = {
  id: string;
  projectId: string;
  kind: CoordinationKind;
  senderId: string;
  recipientId: string | null;
  requestedBy: 'user' | 'agent' | 'system';
  content: string;
  artifacts: ArtifactReference[];
  uncommittedChanges: number | null;
  status: CoordinationStatus;
  /** What the last change of status said: a result, or the reason. */
  note: string;
  createdAt: string;
  updatedAt: string;
};

/** An issue that only this agent works on. */
export type TaskClaim = { id: string; projectId: string; agentId: string; issue: number; claimedAt: string };

export type ItemAction = 'approve' | 'decline' | 'cancel' | 'complete' | 'resend' | 'deliver';
