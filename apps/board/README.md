# Board service

A small service on the Mac beside the installed T3 Code, which stays the official build. It keeps the
boards that agents put cards on, and it serves this checkout's web client, so the phone shows the same
client as the desktop app.

- It listens on `127.0.0.1:4199` only. The iPhone app reaches it through T3 Code's own tunnel when a
  `http://localhost:4199` link in a chat is tapped, also over T3 Connect.
- `/open?k=<key>` signs the phone in. The key is in `~/.t3-board/key`, readable by this user only.
- A mobile app built from this checkout has a button for it in every chat, so no link is needed. It
  reads the key through T3 Code, which gives files only to a session with the `filesystem:read` scope.
- Everything the client asks its T3 server for is passed on to T3 Code, which still decides who may do
  what. The service has no accounts of its own.

## Use

```sh
vp run --filter @t3tools/web build
vp run --filter @t3tools/board build
node apps/board/dist/board.mjs install   # prints the link for the phone
node apps/board/dist/board.mjs link      # prints it again
node apps/board/dist/board.mjs uninstall # add --with-boards to delete its data too
```

`install` puts a copy of the service in `~/.t3-board/app` and a launch agent named `local.t3-board`
that keeps it running. Run it again to update the service. The web client is served straight from
`apps/web/dist`, so a new web build reaches the phone on the next page load.

The desktop app shows the same client once you pick `apps/web/dist` in **View → Use Custom
Frontend…**.

## Boards

Every session, a main thread with its subagents, has one board. This checkout's client shows it around
the agent graph and as a list of cards. T3 Code decides who may use it: looking takes the
`orchestration:read` scope, changing it `orchestration:operate`.

Agents reach it through the `board_*` tools of `board.mjs mcp`. After `install`, add that once under
**Settings → Tools → MCP servers**:

| Field     | Value                                            |
| --------- | ------------------------------------------------ |
| Name      | `board`                                          |
| Command   | `node`                                           |
| Arguments | `/Users/<you>/.t3-board/app/board.mjs` and `mcp` |

It has to be a command and not a URL: only a server that T3 Code starts itself is told which thread it
works for, and that is how a card knows its author. A thread that was already open gets the tools after
**Restart agent session** in the command palette. Muse Code and Pi take no servers from T3 Code, so
their agents have no board. Antigravity gives its ready-made subagents no tools from other servers: only
those of a type its agent made with `define_subagent` and `EnableMCPTools: true` can use the board.

Subagents that a provider runs by itself, such as Claude's `Agent`, share their parent's servers, so
the tools cannot see which of them is calling. They look for the call in T3 Code's database, which they
only read. If an update of T3 Code changes its tables, nothing breaks, but such cards hang next to the
parent again: then `callingThread.ts` needs the new names.

Pages from agents run in a sandbox without the client's sign-in, storage or files. A page given by its
file carries the styles, scripts and images next to it.

### Automations

No automation uses a board until its prompt says so. The thread an automation starts is a session of its
own, with a board of its own. To show something in a session that is already running, name one of its
thread ids in the prompt, and the agent passes it to the tools as `session`.
