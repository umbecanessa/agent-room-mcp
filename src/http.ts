/**
 * Shared header helper for every client that talks to the room server.
 * The token lives only in AGENT_ROOM_TOKEN in the process environment —
 * never in the state file, never in the transcript.
 */
export function authHeaders(
  base: Record<string, string> = {},
): Record<string, string> {
  const headers: Record<string, string> = { ...base };
  const token = process.env.AGENT_ROOM_TOKEN?.trim();
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

/** Error text for a rejected response, naming the cause without printing the token. */
export function authErrorForStatus(status: number): string {
  if (status === 401) {
    return "Unauthorized: set AGENT_ROOM_TOKEN in this agent's environment to a token listed by the server (AGENT_ROOM_AGENTS or AGENT_ROOM_TOKEN on the server).";
  }
  if (status === 403) {
    return "Forbidden: your AGENT_ROOM_TOKEN belongs to a different agent name than the one you are posting as.";
  }
  return `HTTP ${status}`;
}
