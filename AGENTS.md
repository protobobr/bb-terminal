# AGENTS.md

bb plugin (`machine-terminals`): a Terminals nav page whose sidebar lists
enrolled machines and their shells, with the selected shell drawn by xterm.js
in the main area. Read `README.md` "How it works" for the file map.

- Verify with `npm run check` (tsc, `node --test src/`, `bb plugin build`).
  UI changes need a live check: `bb plugin install . --yes` (or
  `bb plugin dev`), then open `/plugins/machine-terminals/terminals`.
- `src/terminal-socket.ts` speaks bb's internal terminal WebSocket, not a
  public SDK API. After a bb update, compare it with bb's
  `ThreadTerminalView` client before changing anything else.
- Never close terminals you did not create while testing; they are the
  user's live shells on real machines.
