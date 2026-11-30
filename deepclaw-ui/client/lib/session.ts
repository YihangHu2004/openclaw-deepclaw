export function eventMatchesActiveSession(
  payload: unknown,
  sessionId: string | null,
  sessionKey: string | null,
): boolean {
  if (!payload || typeof payload !== 'object') return false;
  const value = payload as {
    sessionKey?: unknown; sessionId?: unknown;
    session?: { key?: unknown; id?: unknown };
    message?: { sessionKey?: unknown; sessionId?: unknown };
  };
  const eventSession = value.sessionKey ?? value.sessionId
    ?? value.session?.key ?? value.session?.id
    ?? value.message?.sessionKey ?? value.message?.sessionId;
  if (typeof eventSession !== 'string' || eventSession.length === 0) return false;
  return eventSession === sessionKey || eventSession === sessionId;
}
