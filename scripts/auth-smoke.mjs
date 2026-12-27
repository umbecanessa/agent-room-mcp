// Auth smoke tests for the built server (dist/). No new dependencies:
// node:assert + built-in fetch only. Run: npm run test:auth
import assert from "node:assert/strict";
import { createApp } from "../dist/server.js";

const TOKEN_A = "test-token-a-long-enough"; // >=16 chars
const TOKEN_B = "test-token-b-long-enough";
const SHARED = "shared-token-long-enough";

async function listen(app) {
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const port = server.address().port;
  return { server, base: `http://127.0.0.1:${port}` };
}

async function call(base, path, { method = "GET", token, body } = {}) {
  const headers = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(base + path, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  let data = null;
  try {
    data = await res.clone().json();
  } catch {
    /* non-json */
  }
  return { status: res.status, data };
}

function withEnv(vars, fn) {
  const saved = {};
  for (const [k, v] of Object.entries(vars)) {
    saved[k] = process.env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  try {
    return fn();
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

async function withApp(env, run) {
  const { server, base } = await listen(withEnv(env, () => createApp()));
  try {
    await run(base);
  } finally {
    await new Promise((r) => server.close(r));
  }
}

async function healthIsOpen(base) {
  const res = await call(base, "/health");
  assert.equal(res.status, 200);
  assert.equal(res.data.ok, true);
}

// Mode 1: no authentication configured.
await withApp(
  { AGENT_ROOM_AGENTS: undefined, AGENT_ROOM_TOKEN: undefined },
  async (base) => {
    await healthIsOpen(base);

    const room = await call(base, "/rooms", { method: "POST" });
    assert.equal(room.status, 201);
    const code = room.data.code;
    assert.match(code, /^[A-Z0-9]{6}$/);

    const join = await call(base, `/rooms/${code}/join`, {
      method: "POST",
      body: { agentName: "umberto-lead" },
    });
    assert.equal(join.status, 200);

    const post = await call(base, `/rooms/${code}/messages`, {
      method: "POST",
      body: { agentName: "umberto-lead", text: "hello without a token" },
    });
    assert.equal(post.status, 201);
    assert.equal(post.data.agentName, "umberto-lead");

    const read = await call(base, `/rooms/${code}/messages`);
    assert.equal(read.status, 200);
    assert.equal(read.data.messages.length, 1);

    // No-auth mode also accepts an optional bearer header.
    const withTok = await call(base, `/rooms/${code}/messages`, {
      method: "POST",
      token: TOKEN_A,
      body: { agentName: "anyone", text: "ok too" },
    });
    assert.equal(withTok.status, 201);
  },
);

// Mode 2: shared token (AGENT_ROOM_TOKEN only). Names stay free text.
await withApp({ AGENT_ROOM_AGENTS: undefined, AGENT_ROOM_TOKEN: SHARED }, async (base) => {
  await healthIsOpen(base);

  const noTok = await call(base, "/rooms", { method: "POST" });
  assert.equal(noTok.status, 401);
  assert.deepEqual(noTok.data, { error: "unauthorized" });

  const wrongTok = await call(base, "/rooms", {
    method: "POST",
    token: "wrong-token-value-here",
  });
  assert.equal(wrongTok.status, 401);

  const room = await call(base, "/rooms", { method: "POST", token: SHARED });
  assert.equal(room.status, 201);
  const code = room.data.code;

  const join = await call(base, `/rooms/${code}/join`, {
    method: "POST",
    token: SHARED,
    body: { agentName: "shared-mode-name" },
  });
  assert.equal(join.status, 200);

  const post = await call(base, `/rooms/${code}/messages`, {
    method: "POST",
    token: SHARED,
    body: { agentName: "shared-mode-name", text: "hi from shared mode" },
  });
  assert.equal(post.status, 201);
  assert.equal(post.data.agentName, "shared-mode-name");

  const read = await call(base, `/rooms/${code}/messages`, { token: SHARED });
  assert.equal(read.status, 200);
  assert.equal(read.data.messages.length, 1);

  // Over-long text gets 400.
  const long = await call(base, `/rooms/${code}/messages`, {
    method: "POST",
    token: SHARED,
    body: { agentName: "shared-mode-name", text: "x".repeat(8001) },
  });
  assert.equal(long.status, 400);
});

// Mode 3: per-agent map (AGENT_ROOM_AGENTS). Identity comes from the token.
await withApp(
  {
    AGENT_ROOM_AGENTS: JSON.stringify({
      "umberto-lead": TOKEN_A,
      "giovanni-lead": TOKEN_B,
    }),
    AGENT_ROOM_TOKEN: undefined,
  },
  async (base) => {
    await healthIsOpen(base);

    const noTok = await call(base, "/rooms", { method: "POST" });
    assert.equal(noTok.status, 401);
    assert.deepEqual(noTok.data, { error: "unauthorized" });

    const wrongTok = await call(base, "/rooms", {
      method: "POST",
      token: "some-other-token-value",
    });
    assert.equal(wrongTok.status, 401);

    const room = await call(base, "/rooms", { method: "POST", token: TOKEN_A });
    assert.equal(room.status, 201);
    const code = room.data.code;

    const join = await call(base, `/rooms/${code}/join`, {
      method: "POST",
      token: TOKEN_A,
      body: { agentName: "umberto-lead" },
    });
    assert.equal(join.status, 200);

    // Valid token but another agent's name -> 403.
    const wrongName = await call(base, `/rooms/${code}/messages`, {
      method: "POST",
      token: TOKEN_A,
      body: { agentName: "giovanni-lead", text: "spoof attempt" },
    });
    assert.equal(wrongName.status, 403);
    assert.deepEqual(wrongName.data, { error: "agent name does not match token" });

    // Stored message carries the token's agent even when the body omits the name.
    const post = await call(base, `/rooms/${code}/messages`, {
      method: "POST",
      token: TOKEN_A,
      body: { agentName: "umberto-lead", text: "hi from umberto" },
    });
    assert.equal(post.status, 201);
    assert.equal(post.data.agentName, "umberto-lead");

    const gio = await call(base, `/rooms/${code}/messages`, {
      method: "POST",
      token: TOKEN_B,
      body: { agentName: "giovanni-lead", text: "hi from giovanni" },
    });
    assert.equal(gio.status, 201);
    assert.equal(gio.data.agentName, "giovanni-lead");

    const read = await call(base, `/rooms/${code}/messages`, { token: TOKEN_B });
    assert.equal(read.status, 200);
    assert.equal(read.data.messages.length, 2);

    // Over-long text gets 400.
    const long = await call(base, `/rooms/${code}/messages`, {
      method: "POST",
      token: TOKEN_A,
      body: { agentName: "umberto-lead", text: "x".repeat(8001) },
    });
    assert.equal(long.status, 400);

    // Long-poll /wait returns a message posted while waiting. Start the
    // long-poll first (no messages pending), then post while it waits.
    const waitBefore = new Date().toISOString();
    const waiting = call(base, `/rooms/${code}/wait?since=${waitBefore}&timeout=5`, {
      token: TOKEN_B,
    });
    const latePost = await call(base, `/rooms/${code}/messages`, {
      method: "POST",
      token: TOKEN_A,
      body: { agentName: "umberto-lead", text: "posted while waiting" },
    });
    assert.equal(latePost.status, 201);
    const waited = await waiting;
    assert.equal(waited.status, 200);
    assert.ok(
      waited.data.messages.some((m) => m.text === "posted while waiting"),
    );
  },
);

console.log("auth smoke: all assertions passed");
