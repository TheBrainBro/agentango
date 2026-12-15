type SenderTurnProps = { sender: string; request?: string; response?: string };

/** What the sender was asked in its last turn and what it answered, folded: the work it sent. */
export function SenderTurn({ sender, request, response }: SenderTurnProps) {
  if (!request && !response) return null;
  return (
    <details className="sender-response">
      <summary>Last turn of {sender}</summary>
      {request && <p><strong>Asked:</strong> {request}</p>}
      {response && <p><strong>Answered:</strong> {response}</p>}
    </details>
  );
}
