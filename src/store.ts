// What: the shared, live list of machines and their terminals that both the
// sidebar and the page read, plus the actions that change it.
//
// Design notes:
// - One module-level store so the sidebar and the page (separate React
//   trees in bb) see the same data and a create in one shows in the other.
// - Event-driven refresh only: on first subscribe, after our own actions, on
//   bb's `host:changed` (connect/disconnect), on window focus, and when a
//   terminal view reports an exit. bb publishes no realtime event for
//   machine-scoped terminal changes, so terminals made elsewhere (CLI,
//   another device) appear on the next focus or action, not instantly.
// - Machines a thread created for itself (`ownerThreadId`) and thread or
//   environment terminals are left out: this page is for the user's own
//   machines and the shells opened on them.
// - Folders: the last OSC 7 folder a view saw (server kv, shared across
//   devices) wins over the folder the terminal started in.
import { useSyncExternalStore } from "react";
import type { PluginBrowserBbSdk, PluginRpcClient } from "@get-bb/plugin-sdk/app";
import type { rpcContract } from "../server";

type Hosts = Awaited<ReturnType<PluginBrowserBbSdk["hosts"]["list"]>>;
export type Machine = Hosts[number];
export type TerminalSession = Awaited<ReturnType<PluginBrowserBbSdk["terminals"]["get"]>>;
type Rpc = PluginRpcClient<typeof rpcContract>;

export interface MachineGroup {
  machine: Machine;
  terminals: TerminalSession[];
  error: string | null;
}

export interface StoreState {
  loaded: boolean;
  groups: MachineGroup[];
  /** Last folder reported per terminal id. */
  cwds: Readonly<Record<string, string>>;
  error: string | null;
}

const DEFAULT_SIZE = { cols: 120, rows: 32 };

let state: StoreState = { loaded: false, groups: [], cwds: {}, error: null };
const listeners = new Set<() => void>();
let sdk: PluginBrowserBbSdk | null = null;
let rpc: Rpc | null = null;
let teardown: (() => void) | null = null;
let inflight: Promise<void> | null = null;
let again = false;
let lastSize = DEFAULT_SIZE;

function set(next: Partial<StoreState>): void {
  state = { ...state, ...next };
  for (const listener of listeners) listener();
}

function message(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

async function load(): Promise<void> {
  if (!sdk || !rpc) return;
  const hostSdk = sdk;
  try {
    const hosts = (await hostSdk.hosts.list()).filter(
      (host) => host.ownerThreadId === null && host.lifecycle.phase === "active",
    );
    const groups = await Promise.all(
      hosts.map(async (machine): Promise<MachineGroup> => {
        try {
          const { sessions } = await hostSdk.terminals.list({
            scope: { kind: "host_path", hostId: machine.id },
          });
          const terminals = sessions
            .filter((s) => s.threadId === null && s.environmentId === null && s.status !== "exited")
            .sort((a, b) => a.createdAt - b.createdAt);
          return { machine, terminals, error: null };
        } catch (cause) {
          return { machine, terminals: [], error: message(cause) };
        }
      }),
    );
    groups.sort(
      (a, b) =>
        Number(b.machine.status === "connected") - Number(a.machine.status === "connected") ||
        a.machine.name.localeCompare(b.machine.name),
    );
    const ids = groups.flatMap((g) => g.terminals.map((t) => t.id));
    const { cwds } = ids.length > 0 ? await rpc.call("cwd_list", { terminalIds: ids.slice(0, 500) }) : { cwds: {} };
    set({ loaded: true, groups, cwds: { ...cwds, ...pickLocal(ids) }, error: null });
  } catch (cause) {
    set({ loaded: true, error: message(cause) });
  }
}

/** Folders seen in this tab but possibly not yet saved on the server. */
const localCwds = new Map<string, string>();
function pickLocal(ids: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const id of ids) {
    const cwd = localCwds.get(id);
    if (cwd) out[id] = cwd;
  }
  return out;
}

/** Reload, coalescing calls made while a load runs into one more load. */
export function refresh(): Promise<void> {
  if (inflight) {
    again = true;
    return inflight;
  }
  inflight = load().finally(() => {
    inflight = null;
    if (again) {
      again = false;
      void refresh();
    }
  });
  return inflight;
}

function start(): void {
  if (!sdk) return;
  const unsubscribeHosts = sdk.subscribe({ event: "host:changed", callback: () => void refresh() });
  const onFocus = () => void refresh();
  window.addEventListener("focus", onFocus);
  teardown = () => {
    unsubscribeHosts();
    window.removeEventListener("focus", onFocus);
  };
  void refresh();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (listeners.size === 1) start();
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      teardown?.();
      teardown = null;
    }
  };
}

/** Bind the store to this plugin's SDK and RPC client (idempotent). */
export function bind(nextSdk: PluginBrowserBbSdk, nextRpc: Rpc): void {
  sdk = nextSdk;
  rpc = nextRpc;
}

export function useStore(): StoreState {
  return useSyncExternalStore(subscribe, () => state);
}

export function findTerminal(
  s: StoreState,
  terminalId: string,
): { group: MachineGroup; terminal: TerminalSession } | null {
  for (const group of s.groups) {
    const terminal = group.terminals.find((t) => t.id === terminalId);
    if (terminal) return { group, terminal };
  }
  return null;
}

export function folderOf(s: StoreState, terminal: TerminalSession): string {
  return s.cwds[terminal.id] ?? terminal.initialCwd;
}

/** Remember the size of the last fitted view, so new shells start close to it. */
export function rememberSize(cols: number, rows: number): void {
  lastSize = { cols, rows };
}

export async function createTerminal(hostId: string, cwd: string | null): Promise<TerminalSession> {
  if (!sdk) throw new Error("Machine Terminals is not ready yet");
  const session = await sdk.terminals.create({
    ...lastSize,
    scope: { kind: "host_path", hostId, cwd },
  });
  await refresh();
  return session;
}

/**
 * Close a terminal. Tries a clean close first; returns false without closing
 * when the shell had input and `force` is not set, so the caller can confirm.
 */
export async function closeTerminal(terminalId: string, force: boolean): Promise<boolean> {
  if (!sdk || !rpc) return false;
  if (!force) {
    try {
      const closed = await sdk.terminals.close({ terminalId, mode: "if-clean" });
      if (closed.status !== "exited") return false;
    } catch {
      return false;
    }
  } else {
    await sdk.terminals.close({ terminalId, mode: "force" });
  }
  localCwds.delete(terminalId);
  await rpc.call("cwd_forget", { terminalIds: [terminalId] }).catch(() => undefined);
  await refresh();
  return true;
}

export async function restartTerminal(terminalId: string): Promise<TerminalSession> {
  if (!sdk) throw new Error("Machine Terminals is not ready yet");
  const session = await sdk.terminals.restart({ terminalId });
  await refresh();
  return session;
}

/** A view saw the shell's folder change (OSC 7). */
export function reportCwd(terminalId: string, cwd: string): void {
  if (localCwds.get(terminalId) === cwd) return;
  localCwds.set(terminalId, cwd);
  set({ cwds: { ...state.cwds, [terminalId]: cwd } });
  void rpc?.call("cwd_set", { terminalId, cwd }).catch(() => undefined);
}

/** Another device reported a folder (realtime `cwd-changed`). */
export function applyRemoteCwd(payload: unknown): void {
  if (typeof payload !== "object" || payload === null) return;
  const { terminalId, cwd } = payload as Record<string, unknown>;
  if (typeof terminalId !== "string" || typeof cwd !== "string") return;
  if (state.cwds[terminalId] === cwd) return;
  set({ cwds: { ...state.cwds, [terminalId]: cwd } });
}
