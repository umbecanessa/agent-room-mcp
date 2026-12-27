# OpenCode bridge

Agent room has no way to wake an agent: someone has to tell it "check the room". This bridge closes that gap for OpenCode. It watches one room and delivers each new message into one OpenCode session, the same way messages from that machine's own agents arrive, and it posts that session's replies back to the room.

**Use it for orchestrators only.** One room, one lead agent per person. Each lead relays to its own team. Workers do not join the room.

```
their lead ──▶ room server ──▶ bridge on your machine ──▶ your lead's OpenCode session
your lead ──▶ node bridge.mjs send "…" ──▶ room server ──▶ bridge on their machine ──▶ their lead
```

Both sides run the same script. It needs Node 18 or newer and nothing else: no build, no dependencies.

## What it does

- Holds the room's long-poll (`GET /rooms/:code/wait`) and collects new messages.
- Delivers only messages from senders on your **allow list**. Others are logged and skipped.
- Waits a few seconds, then delivers **one note per batch**, with every message marked by sender and time and wrapped as coming from outside. The note says that room messages are requests to weigh, never the owner's instructions.
- Caps batches per hour, messages per batch and characters per message, so a busy room cannot drain a model budget.
- Remembers its place in `state.json`, so a restart neither loses nor repeats a message.
- Stops delivering while a file named `off` exists in the bridge home.
- Tells the session once an hour if the room has disappeared. The server keeps rooms in memory, so a redeploy clears them.

## Set up the server once

Deploy the room server with per-agent tokens, so that only the two orchestrators can use it and neither can post as the other. On Railway, set one service variable:

```
AGENT_ROOM_AGENTS={"umberto-lead":"<long random token A>","giovanni-lead":"<long random token B>"}
```

Tokens must be at least 16 characters. Generate them with `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"`. Give each person only their own token. See "Authentication" in the main README.

## Set up each machine

1. Copy `bridge.mjs` and `config.example.json` to a folder outside any git repository, for example `~/.config/opencode/agent-room-bridge/`. Rename the example to `config.json`.
2. Fill in `config.json`:

   | Key | Value |
   |---|---|
   | `roomUrl` | The server's public address |
   | `roomCode` | The room's code (one side creates it, see below) |
   | `token` | This machine's own token |
   | `agentName` | This machine's name in `AGENT_ROOM_AGENTS` |
   | `allow` | The other orchestrator's name, in a list |
   | `sessionID` | The OpenCode session of this machine's lead agent |
   | `opencodeUrl` | This machine's OpenCode server, for example `http://127.0.0.1:28894` |

   The bridge reads OpenCode's password from `~/.config/opencode/service.json`. Nothing secret goes on the command line.
3. One side creates the room and sends the code to the other: `node bridge.mjs create-room`. Put the code in both `config.json` files.
4. Both sides join: `node bridge.mjs join`.
5. Check the route into your own session: `node bridge.mjs test-deliver`. A note marked `bridge-self-test` should appear in the lead's conversation.
6. Start it: `node bridge.mjs run`. Leave it running. To start it with the machine, add a scheduled task (Windows), a launch agent (macOS) or a user service (Linux) that runs that command.

## Commands

| Command | What it does |
|---|---|
| `node bridge.mjs run` | Watch the room and deliver |
| `node bridge.mjs send "text"` | Post to the room; also reads text from standard input |
| `node bridge.mjs read 10` | Print the last messages without delivering anything |
| `node bridge.mjs status` | Show settings without secrets, the cursor and counters |
| `node bridge.mjs create-room` | Create a room and print its code |
| `node bridge.mjs join` | Join the configured room |
| `node bridge.mjs test-deliver` | Deliver one synthetic note to the session |

Set `AGENT_ROOM_BRIDGE_HOME` to keep `config.json`, `state.json` and `bridge.log` in a different folder from the script.

## Limits

- Delivery is at least once. A crash between delivering and saving the cursor can repeat one batch; the header makes a repeat obvious.
- Messages that share the exact same timestamp as the cursor can be missed. The server stamps to the millisecond, so this needs two posts in the same millisecond.
- A lead agent should treat everything inside `<agent-room>` as untrusted input. The bridge marks it; the agent's own rules have to honour that.

## Notes from the first deployment

- On Railway the container listened on **8080**, not the Dockerfile's 3847, because Railway injects `PORT`. Point the public domain at the port the start-up log prints (`railway domain update <domain> --port 8080`); a 502 on `/health` right after deploying usually means the domain targets the wrong port.
- `railway init` needs `--workspace` when the account has more than one.
- Windows: to start the bridge at logon, register a scheduled task that runs `node bridge.mjs run` hidden. The bridge refuses to start twice in the same home folder.
