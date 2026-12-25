// What: a client for bb's terminal WebSocket (`/ws/terminals/<id>`): live
// output, input, resize, flow-control acks and reconnect with replay.
//
// Why: the Plugin SDK exposes terminal output only as a pull API
// (`terminals.output({ sinceSeq })`), which would mean polling for every
// keystroke echo. bb's own terminal view streams over this socket instead.
//
// Design notes / gotchas:
// - DECISION: this socket is bb's internal protocol, not a public SDK
//   surface (rejected: polling `terminals.output`, laggy and never idle). It
//   mirrors bb 0.52's ThreadTerminalView client; a bb update that changes the
//   protocol breaks this file first. Every server message is shape-checked
//   and an unknown one is ignored rather than trusted.
// - The URL is same-origin, as bb's client builds it, so the app's own
//   cookies authenticate it.
// - `sinceSeq` makes a reconnect resume after the last chunk written, so
//   nothing repeats; the first connect asks for seq 0 and gets bb's retained
//   scrollback.
// - Heartbeat: ping every 15 s, drop the socket after 45 s without a pong.

export type ServerMessage =
  | { type: "attached"; replayStartSeq: number }
  | { type: "output"; chunk: { seq: number; dataBase64: string } }
  | { type: "exited"; exitCode: number | null }
  | { type: "error"; code: string; message?: string }
  | { type: "pong" };

export type ConnectionState = "connecting" | "attached" | "reconnecting" | "closed";

export interface TerminalSocketOptions {
  terminalId: string;
  onOutput(bytes: Uint8Array, seq: number): void;
  onExited(exitCode: number | null): void;
  onError(code: string, message: string | undefined): void;
  onState(state: ConnectionState): void;
}

const OPEN = 1;
const HEARTBEAT_MS = 15_000;
const HEARTBEAT_TIMEOUT_MS = 45_000;
const RECONNECT_DELAYS_MS = [100, 250, 500, 1000, 2000];
const INPUT_QUEUE_MAX = 1 << 20;
const ENDING_ERRORS = new Set(["terminal_exited", "terminal_not_found", "terminal_not_running"]);

export function parseServerMessage(raw: unknown): ServerMessage | null {
  if (typeof raw !== "string") return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null) return null;
  const m = value as Record<string, unknown>;
  switch (m.type) {
    case "attached":
      return typeof m.replayStartSeq === "number"
        ? { type: "attached", replayStartSeq: m.replayStartSeq }
        : null;
    case "output": {
      const chunk = m.chunk as Record<string, unknown> | undefined;
      return chunk && typeof chunk.seq === "number" && typeof chunk.dataBase64 === "string"
        ? { type: "output", chunk: { seq: chunk.seq, dataBase64: chunk.dataBase64 } }
        : null;
    }
    case "exited":
      return { type: "exited", exitCode: typeof m.exitCode === "number" ? m.exitCode : null };
    case "error":
      return typeof m.code === "string"
        ? { type: "error", code: m.code, message: typeof m.message === "string" ? m.message : undefined }
        : null;
    case "pong":
      return { type: "pong" };
    default:
      return null;
  }
}

export function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

function socketUrl(terminalId: string, sinceSeq: number): string {
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  const url = new URL(`${protocol}//${window.location.host}/ws/terminals/${encodeURIComponent(terminalId)}`);
  url.searchParams.set("sinceSeq", String(sinceSeq));
  url.searchParams.set("outputAcks", "1");
  return url.toString();
}

export class TerminalSocket {
  private socket: WebSocket | null = null;
  private nextSeq = 0;
  private ended = false;
  private disposed = false;
  private attempt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private lastPongAt = 0;
  private lastResize: { cols: number; rows: number } | null = null;
  private visible = true;
  private pending: string[] = [];
  private pendingBytes = 0;

  constructor(private readonly options: TerminalSocketOptions) {}

  start(): void {
    this.connect("connecting");
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.clearTimers();
    const socket = this.socket;
    this.socket = null;
    if (socket) {
      socket.onopen = socket.onmessage = socket.onclose = socket.onerror = null;
      socket.close();
    }
  }

  /** Bytes typed or pasted, already base64-encoded. */
  input(dataBase64: string): void {
    const payload = JSON.stringify({ type: "input", dataBase64 });
    if (this.pending.length === 0 && this.send(payload)) return;
    if (this.pendingBytes + payload.length > INPUT_QUEUE_MAX) return;
    this.pending.push(payload);
    this.pendingBytes += payload.length;
  }

  resize(cols: number, rows: number): void {
    if (this.lastResize?.cols === cols && this.lastResize.rows === rows) return;
    this.lastResize = { cols, rows };
    this.send(JSON.stringify({ type: "resize", cols, rows }));
  }

  /** Tell bb the chunk before `nextSeq` is on screen, so it keeps sending. */
  ack(nextSeq: number): void {
    this.send(JSON.stringify({ type: "ack", nextSeq }));
  }

  setVisible(visible: boolean): void {
    if (this.visible === visible) return;
    this.visible = visible;
    this.send(JSON.stringify({ type: "visibility", visible }));
  }

  private send(payload: string): boolean {
    const socket = this.socket;
    if (!socket || socket.readyState !== OPEN) return false;
    try {
      socket.send(payload);
      return true;
    } catch {
      return false;
    }
  }

  private connect(state: ConnectionState): void {
    if (this.disposed || this.ended) return;
    this.options.onState(state);
    let socket: WebSocket;
    try {
      socket = new WebSocket(socketUrl(this.options.terminalId, this.nextSeq));
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.socket = socket;
    socket.onopen = () => this.handleOpen(socket);
    socket.onmessage = (event) => this.handleMessage(socket, event.data);
    socket.onerror = () => undefined;
    socket.onclose = () => this.handleClose(socket);
  }

  private handleOpen(socket: WebSocket): void {
    if (this.socket !== socket) return;
    this.lastPongAt = Date.now();
    this.heartbeatTimer = setInterval(() => {
      if (this.socket !== socket) return;
      if (Date.now() - this.lastPongAt > HEARTBEAT_TIMEOUT_MS) socket.close(4000, "heartbeat-timeout");
      else this.send(JSON.stringify({ type: "ping" }));
    }, HEARTBEAT_MS);
    if (this.lastResize) this.send(JSON.stringify({ type: "resize", ...this.lastResize }));
    if (!this.visible) this.send(JSON.stringify({ type: "visibility", visible: false }));
    while (this.pending.length > 0 && this.send(this.pending[0])) {
      this.pendingBytes -= this.pending.shift()!.length;
    }
  }

  private handleMessage(socket: WebSocket, raw: unknown): void {
    if (this.socket !== socket || this.disposed) return;
    const message = parseServerMessage(raw);
    if (!message) return;
    switch (message.type) {
      case "pong":
        this.lastPongAt = Date.now();
        return;
      case "attached":
        this.attempt = 0;
        // WHY: bb trimmed scrollback older than replayStartSeq; skip the gap.
        if (message.replayStartSeq > this.nextSeq) this.nextSeq = message.replayStartSeq;
        this.options.onState("attached");
        return;
      case "output":
        if (message.chunk.seq < this.nextSeq) return;
        this.nextSeq = message.chunk.seq + 1;
        this.options.onOutput(base64ToBytes(message.chunk.dataBase64), message.chunk.seq);
        return;
      case "exited":
        this.ended = true;
        this.options.onExited(message.exitCode);
        return;
      case "error":
        if (ENDING_ERRORS.has(message.code)) this.ended = true;
        this.options.onError(message.code, message.message);
        return;
    }
  }

  private handleClose(socket: WebSocket): void {
    if (this.socket !== socket) return;
    this.socket = null;
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = null;
    if (this.disposed || this.ended) this.options.onState("closed");
    else this.scheduleReconnect();
  }

  private scheduleReconnect(): void {
    if (this.disposed || this.ended || this.reconnectTimer) return;
    this.options.onState("reconnecting");
    const delay = RECONNECT_DELAYS_MS[Math.min(this.attempt, RECONNECT_DELAYS_MS.length - 1)];
    this.attempt += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect("reconnecting");
    }, delay);
  }

  private clearTimers(): void {
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    this.reconnectTimer = null;
    this.heartbeatTimer = null;
  }
}
