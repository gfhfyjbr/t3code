# Board service

A small service on the Mac beside the installed T3 Code. It serves this checkout's web client, so the
phone shows the same client as the desktop app, while T3 Code itself stays the official build.

- It listens on `127.0.0.1:4199` only. The iPhone app reaches it through T3 Code's own tunnel when a
  `http://localhost:4199` link in a chat is tapped, also over T3 Connect.
- `/open?k=<key>` signs the phone in. The key is in `~/.t3-board/key`, readable by this user only.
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
