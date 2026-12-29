// What: one live terminal drawn with xterm.js and streamed over bb's
// terminal socket; it fills its parent.
//
// Design notes:
// - Theme and font follow bb's own terminal: `--background`/`--foreground`,
//   `--ansi-0..15` and `--font-terminal`, resolved to concrete colors through
//   a probe element because xterm cannot read CSS variables.
// - Output is written and then acknowledged (`ack(seq + 1)`) from xterm's
//   write callback, so bb's flow control paces a flood to what renders.
// - Keys: Cmd/Meta combos stay with the app (bb's shortcuts); Ctrl+Shift+C
//   copies the selection and Ctrl+Shift+V pastes, as in Linux terminals.
//   Everything else goes to the shell.
// - OSC 7 (the shell reporting its folder) is read here and reported to the
//   store; the shell must emit it (fish does by default; bash/zsh need a
//   prompt hook).
import { useEffect, useRef, useState } from "react";
import { Terminal, type ITheme } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
import "@xterm/xterm/css/xterm.css";
import { useBbNavigate } from "@get-bb/plugin-sdk/app";
import { parseOsc7 } from "./paths";
import { bytesToBase64, TerminalSocket, type ConnectionState } from "./terminal-socket";
import { rememberSize, reportCwd } from "./store";
import { attachTouchScroll } from "./touch-scroll";

const FALLBACK_FONT =
  '"JetBrainsMono Nerd Font Mono", "MesloLGS NF", "Symbols Nerd Font Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace';

function readTheme(): ITheme {
  const probe = document.createElement("span");
  probe.style.position = "absolute";
  probe.style.visibility = "hidden";
  document.body.appendChild(probe);
  const root = getComputedStyle(document.documentElement);
  const color = (name: string): string | undefined => {
    const value = root.getPropertyValue(name).trim();
    if (!value) return undefined;
    probe.style.color = value;
    return getComputedStyle(probe).color;
  };
  const ansi = (i: number) => color(`--ansi-${i}`);
  const theme: ITheme = {
    background: color("--background"),
    foreground: color("--foreground"),
    cursor: color("--foreground"),
    cursorAccent: color("--background"),
    selectionBackground: color("--muted"),
    selectionInactiveBackground: color("--muted"),
    black: ansi(0),
    red: ansi(1),
    green: ansi(2),
    yellow: ansi(3),
    blue: ansi(4),
    magenta: ansi(5),
    cyan: ansi(6),
    white: ansi(7),
    brightBlack: ansi(8),
    brightRed: ansi(9),
    brightGreen: ansi(10),
    brightYellow: ansi(11),
    brightBlue: ansi(12),
    brightMagenta: ansi(13),
    brightCyan: ansi(14),
    brightWhite: ansi(15),
  };
  probe.remove();
  return theme;
}

function readFont(): string {
  return getComputedStyle(document.documentElement).getPropertyValue("--font-terminal").trim() || FALLBACK_FONT;
}

const encoder = new TextEncoder();

export type ViewEnd = { kind: "exited"; exitCode: number | null } | { kind: "error"; code: string; message?: string };

export function XtermView({
  terminalId,
  onEnd,
}: {
  terminalId: string;
  onEnd: (end: ViewEnd) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const navigate = useBbNavigate();
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;
  const onEndRef = useRef(onEnd);
  onEndRef.current = onEnd;
  const [connection, setConnection] = useState<ConnectionState>("connecting");

  useEffect(() => {
    const element = host.current;
    if (!element) return;
    const term = new Terminal({
      allowProposedApi: true,
      cursorBlink: true,
      fontFamily: readFont(),
      fontSize: 12,
      scrollback: 10_000,
      theme: readTheme(),
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.loadAddon(new WebLinksAddon((_event, uri) => navigateRef.current.openUrl(uri)));
    term.open(element);

    const socket = new TerminalSocket({
      terminalId,
      onOutput: (bytes, seq) => term.write(bytes, () => socket.ack(seq + 1)),
      onExited: (exitCode) => onEndRef.current({ kind: "exited", exitCode }),
      onError: (code, message) => onEndRef.current({ kind: "error", code, message }),
      onState: setConnection,
    });

    const osc7 = term.parser.registerOscHandler(7, (data) => {
      const cwd = parseOsc7(data);
      if (cwd) reportCwd(terminalId, cwd);
      return true;
    });
    term.attachCustomKeyEventHandler((event) => {
      if (event.type !== "keydown") return !event.metaKey;
      if (event.metaKey) return false;
      if (event.ctrlKey && event.shiftKey && event.code === "KeyC") {
        const selection = term.getSelection();
        if (selection) void navigator.clipboard.writeText(selection);
        event.preventDefault();
        return false;
      }
      // WHY: returning false without preventDefault lets the browser fire a
      // paste event into xterm's textarea, which xterm turns into input.
      if (event.ctrlKey && event.shiftKey && event.code === "KeyV") return false;
      return true;
    });
    const dataSub = term.onData((data) => socket.input(bytesToBase64(encoder.encode(data))));
    const binarySub = term.onBinary((data) => {
      const bytes = new Uint8Array(data.length);
      for (let i = 0; i < data.length; i += 1) bytes[i] = data.charCodeAt(i) & 0xff;
      socket.input(bytesToBase64(bytes));
    });
    const resizeSub = term.onResize(({ cols, rows }) => {
      socket.resize(cols, rows);
      rememberSize(cols, rows);
    });

    let frame = 0;
    const refit = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (element.clientWidth > 0 && element.clientHeight > 0) fit.fit();
      });
    };
    const observer = new ResizeObserver(refit);
    observer.observe(element);
    if (element.clientWidth > 0) fit.fit();
    socket.resize(term.cols, term.rows);
    socket.start();
    term.focus();

    const disposeTouchScroll = attachTouchScroll(
      element,
      () => (term.element?.clientHeight || element.clientHeight) / Math.max(1, term.rows),
      (lines) => term.scrollLines(lines),
    );

    const onVisibility = () => socket.setVisible(document.visibilityState === "visible");
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      disposeTouchScroll();
      cancelAnimationFrame(frame);
      observer.disconnect();
      osc7.dispose();
      dataSub.dispose();
      binarySub.dispose();
      resizeSub.dispose();
      socket.dispose();
      term.dispose();
    };
  }, [terminalId]);

  return (
    <div className="relative h-full min-h-0 w-full overscroll-contain bg-background">
      <div ref={host} className="absolute inset-0 touch-pan-x px-3 py-2" />
      {connection === "reconnecting" ? (
        <div
          role="status"
          className="absolute right-3 top-2 rounded border border-border bg-card px-2 py-0.5 text-xs text-muted-foreground"
        >
          Reconnecting…
        </div>
      ) : null}
    </div>
  );
}
