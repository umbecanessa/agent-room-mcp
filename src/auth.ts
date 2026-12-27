import { timingSafeEqual } from "node:crypto";

export interface AuthConfig {
  /** Per-agent map: agent name -> token. When set it wins over sharedToken. */
  agents: Map<string, string> | null;
  /** Single shared token, used only when the agents map is not set. */
  sharedToken: string | null;
}

/**
 * Reads AGENT_ROOM_AGENTS / AGENT_ROOM_TOKEN from the environment.
 * Throws on invalid AGENT_ROOM_AGENTS (fail closed). Returns null when no
 * authentication is configured.
 */
export function loadAuthConfig(
  env: NodeJS.ProcessEnv = process.env,
): AuthConfig | null {
  const agentsRaw = env.AGENT_ROOM_AGENTS?.trim();
  const shared = env.AGENT_ROOM_TOKEN?.trim() || null;

  if (agentsRaw) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(agentsRaw);
    } catch {
      throw new Error(
        "AGENT_ROOM_AGENTS is not valid JSON. Set it to an object like " +
          '{"agent-name":"a-token-of-at-least-16-chars"}.',
      );
    }
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      throw new Error(
        "AGENT_ROOM_AGENTS must be a JSON object mapping agent name to token.",
      );
    }

    const agents = new Map<string, string>();
    for (const [name, token] of Object.entries(
      parsed as Record<string, unknown>,
    )) {
      if (!name.trim()) {
        throw new Error("AGENT_ROOM_AGENTS contains an empty agent name.");
      }
      if (typeof token !== "string" || token.length < 16) {
        throw new Error(
          `AGENT_ROOM_AGENTS: token for "${name}" must be a string of at least 16 characters.`,
        );
      }
      agents.set(name, token);
    }
    if (agents.size === 0) {
      throw new Error("AGENT_ROOM_AGENTS must map at least one agent to a token.");
    }
    return { agents, sharedToken: shared };
  }

  if (shared) return { agents: null, sharedToken: shared };
  return null;
}

/** Constant-time compare that tolerates unequal lengths without throwing. */
export function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) {
    // Still touch a fixed-size comparison so timing does not leak the length
    // difference in an obvious way; result is decided by length + timingSafeEqual.
    const pad = Buffer.alloc(bufA.length);
    timingSafeEqual(bufA, bufA.length === bufB.length ? bufB : pad);
    return false;
  }
  return timingSafeEqual(bufA, bufB);
}

/** Extract the bearer token from an Authorization header value. */
export function bearerFromHeader(header: string | undefined): string | null {
  if (!header) return null;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match ? match[1]!.trim() : null;
}

/**
 * Resolve the caller's identity from its bearer token.
 * Returns:
 *  - null when authentication is disabled (caller identity is free text)
 *  - { ok: false } when the token is missing or unknown
 *  - { ok: true, agent } with the owning agent name (or undefined for a
 *    shared token, where names stay free text)
 */
export function authenticate(
  config: AuthConfig | null,
  header: string | undefined,
): { ok: boolean; agent?: string } {
  if (!config) return { ok: true };

  const token = bearerFromHeader(header);
  if (!token) return { ok: false };

  if (config.agents) {
    for (const [agent, known] of config.agents) {
      if (safeEqual(token, known)) return { ok: true, agent };
    }
    return { ok: false };
  }

  if (config.sharedToken && safeEqual(token, config.sharedToken)) {
    return { ok: true };
  }
  return { ok: false };
}
