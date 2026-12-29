export type CoordinationKind = 'message' | 'handoff' | 'review' | 'blocker';
export type CoordinationStatus = 'requested' | 'pending' | 'delivered' | 'accepted' | 'completed' | 'needs_changes' | 'rejected' | 'declined' | 'cancelled';
export type ArtifactKind = 'branch' | 'commit' | 'file' | 'pull_request' | 'issue' | 'url' | 'other';
export type ArtifactReference = { kind: ArtifactKind; title: string; reference: string };

/** What an agent sends to another one, or to the user when it has no recipient. */
export type CoordinationItem = {
  id: string;
  projectId: string;
  kind: CoordinationKind;
  senderId: string;
  recipientId: string | null;
  /** `relationship`: a relationship of the user sent it on its own, when a turn ended. */
  requestedBy: 'user' | 'agent' | 'system' | 'relationship';
  content: string;
  artifacts: ArtifactReference[];
  uncommittedChanges: number | null;
  /** What the sender was asked in its last turn, and what it answered: the work to look at. */
  senderRequest: string;
  senderResponse: string;
  /** The relationship that sent it, while it exists. */
  relationshipId: string | null;
  /** The work that it belongs to: what followed from one message of the user. */
  chainId?: string | null;
  status: CoordinationStatus;
  /** What the last change of status said: a result, or the reason. */
  note: string;
  createdAt: string;
  updatedAt: string;
};

/** An arrow that lasts: each time its source ends a turn well, its target gets its last answer. */
export type Relationship = {
  id: string;
  projectId: string;
  kind: 'message' | 'handoff' | 'review';
  sourceId: string;
  targetId: string;
  instructions: string;
  /** With it, the work goes back until it is right, at most this many times in the same work. */
  maxRounds?: number | null;
  paused: boolean;
  createdAt: string;
};

/** An issue that only this agent works on. */
/** `title` and `url` are what GitHub said when it was claimed, or empty. */
export type TaskClaim = { id: string; projectId: string; agentId: string; issue: number; title: string; url: string; claimedAt: string };

export type ItemAction = 'approve' | 'decline' | 'cancel' | 'complete' | 'resend' | 'deliver';
