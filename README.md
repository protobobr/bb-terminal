# Machine Terminals for bb

Shells on every machine connected to your bb server, without SSH. A
**Terminals** page in bb's sidebar lists your machines the way bb lists
projects, and their open shells the way it lists threads. Pick one, and it
fills the main area the way a conversation does.

- **Sidebar:** collapsible machine section headers (offline machines start
  collapsed) with flush shell cards showing live status (`Running` / `Idle`),
  age, folder name, path, and start time. **+** on a machine opens a new shell
  in its home folder; **×** on a row closes it (with a confirmation if the
  shell has been used).
- **Main area:** the selected shell, live. Its scrollback comes back when
  you reopen it, from any device.
- **All machines:** machine cards with one-click **New**, an optional folder
  drawer for starting somewhere specific, and each machine's open shells
  nested directly underneath in a one-tap tree (especially handy on mobile
  where the sidebar is hidden).
- The header and the row follow the shell's current folder when the shell
  reports it (OSC 7). fish does this by default; for bash or zsh, add an
  OSC 7 prompt hook.

Shells are bb terminals (`bb terminal list --machine <name>`), so they keep
running when you close the page or the app, and agents can see them too.

## Install

```sh
bb plugin install https://github.com/mturilin/bb-terminal
```

Or, from a checkout: `npm install && bb plugin build && bb plugin install . --yes`.

Requires bb 0.52 or later. Only machines enrolled in bb (running its host
daemon) appear; anything else still needs SSH.

## How it works

| Piece | File |
| --- | --- |
| Page registration | `app.tsx` |
| Sidebar (machines → shells) | `src/TerminalSidebar.tsx` |
| Main area and overview | `src/TerminalPage.tsx` |
| xterm.js view | `src/XtermView.tsx` |
| Live stream | `src/terminal-socket.ts` |
| Shared machine/terminal list | `src/store.ts` |
| Time and status formatting | `src/time.ts` |
| Last-known folder per shell | `server.ts` (plugin kv) |

Creating, listing, restarting and closing shells use the public Plugin SDK
(`useSdk().terminals`, `useSdk().hosts`). The live stream is different: the
SDK only offers output through polling, so `src/terminal-socket.ts` talks to
bb's own terminal WebSocket (`/ws/terminals/<id>`), the same one bb's
built-in terminal uses. That protocol is internal to bb and may change in a
bb update; if terminals stop streaming after an update, look there first.

## Develop

```sh
npm install
npm run check        # typecheck, unit tests, build
bb plugin dev        # rebuild and reload on save (after `bb plugin install .`)
```

## License

MIT
