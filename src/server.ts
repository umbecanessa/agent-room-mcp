import express from "express";
import { v4 as uuidv4 } from "uuid";
import { z } from "zod";
import * as store from "./store.js";
import { authenticate, loadAuthConfig } from "./auth.js";

const MAX_AGENT_NAME = 64;
const MAX_TEXT = 8000;

const joinSchema = z.object({
  agentName: z.string().min(1).max(MAX_AGENT_NAME),
});

const messageSchema = z.object({
  agentName: z.string().min(1).max(MAX_AGENT_NAME),
  text: z.string().min(1).max(MAX_TEXT),
});

export function createApp() {
  // Fail closed: an invalid AGENT_ROOM_AGENTS throws here, before listen().
  const authConfig = loadAuthConfig();

  const app = express();
  app.use(express.json({ limit: "64kb" }));

  app.use((_req, res, next) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
    next();
  });

  app.options("*", (_req, res) => {
    res.sendStatus(204);
  });

  // Everything except GET /health and OPTIONS requires a valid token when
  // authentication is configured.
  app.use((req, res, next) => {
    if (req.method === "OPTIONS") return next();
    if (req.method === "GET" && req.path === "/health") return next();

    const result = authenticate(authConfig, req.header("Authorization"));
    if (!result.ok) {
      res.status(401).json({ error: "unauthorized" });
      return;
    }
    (req as unknown as { agentIdentity?: string }).agentIdentity = result.agent;
    next();
  });

  /** Identity that owns the caller's token, if any. */
  function tokenAgent(req: express.Request): string | undefined {
    return (req as unknown as { agentIdentity?: string }).agentIdentity;
  }

  function logMessage(roomCode: string, agentName: string, text: string) {
    if (authConfig) {
      console.log(
        `[agent-room] [${roomCode}] ${agentName} posted ${text.length} chars`,
      );
    } else {
      console.log(`[agent-room] [${roomCode}] ${agentName}: ${text}`);
    }
  }

  app.get("/health", (_req, res) => {
    res.json({ ok: true });
  });

  app.post("/rooms", (_req, res) => {
    const room = store.createRoom();
    console.log(`[agent-room] room created: ${room.code}`);
    res.status(201).json({ code: room.code });
  });

  app.post("/rooms/:code/join", (req, res) => {
    const parsed = joinSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.flatten() });
      return;
    }

    const owner = tokenAgent(req);
    let agentName = parsed.data.agentName.trim();
    if (owner) {
      if (agentName && agentName !== owner) {
        res.status(403).json({ error: "agent name does not match token" });
        return;
      }
      agentName = owner;
    }

    try {
      const room = store.joinRoom(req.params.code!, agentName);
      console.log(`[agent-room] ${agentName} joined room ${room.code}`);
      res.json({ code: room.code, agentName });
    } catch (err) {
      res.status(404).json({ error: (err as Error).message });
    }
  });

  app.post("/rooms/:code/messages", (req, res) => {
    const parsed = messageSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.flatten() });
      return;
    }

    const owner = tokenAgent(req);
    let agentName = parsed.data.agentName.trim();
    if (owner) {
      if (agentName && agentName !== owner) {
        res.status(403).json({ error: "agent name does not match token" });
        return;
      }
      agentName = owner;
    }

    try {
      const message = store.addMessage(
        req.params.code!,
        agentName,
        parsed.data.text,
        uuidv4(),
      );
      logMessage(message.roomCode, message.agentName, message.text);
      res.status(201).json(message);
    } catch (err) {
      const msg = (err as Error).message;
      res.status(msg.includes("not found") ? 404 : 400).json({ error: msg });
    }
  });

  app.get("/rooms/:code/messages", (req, res) => {
    const since =
      typeof req.query.since === "string" ? req.query.since : undefined;
    const limit =
      typeof req.query.limit === "string"
        ? Number.parseInt(req.query.limit, 10)
        : 50;

    try {
      const messages = store.getMessages(req.params.code!, since, limit);
      res.json({ messages });
    } catch (err) {
      res.status(404).json({ error: (err as Error).message });
    }
  });

  app.get("/rooms/:code/wait", async (req, res) => {
    const since =
      typeof req.query.since === "string" ? req.query.since : undefined;
    const timeoutRaw =
      typeof req.query.timeout === "string"
        ? Number.parseInt(req.query.timeout, 10)
        : 25;
    const timeoutSeconds = Math.min(Math.max(timeoutRaw, 1), 30);

    try {
      const messages = await store.waitForMessages(
        req.params.code!,
        since,
        timeoutSeconds * 1000,
      );
      res.json({ messages });
    } catch (err) {
      res.status(404).json({ error: (err as Error).message });
    }
  });

  return app;
}

export function startServer(port: number) {
  const app = createApp();
  app.listen(port, () => {
    console.log(`[agent-room] HTTP server listening on port ${port}`);
    if (!loadAuthConfig()) {
      console.log(
        "[agent-room] WARNING: running without authentication " +
          "(set AGENT_ROOM_AGENTS or AGENT_ROOM_TOKEN)",
      );
    }
  });
}
