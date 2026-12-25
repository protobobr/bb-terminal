// What: the sidebar that replaces the thread list on the Terminals page —
// machines as groups (like projects), their shells as rows (like threads).
//
// Design notes:
// - A row shows the shell's folder name and its full (home-shortened) path;
//   the group header shows the machine, its connection state, and "+" to
//   open a new shell in the machine's home folder.
// - The open terminal is the page's subPath; rows navigate with
//   toPluginPanel so back/forward and deep links work.
// - Closing asks bb for a clean close first and confirms only when the
//   shell has had input, so an idle shell closes in one click.
import { useState } from "react";
import { experimental_machineIconName, useBbNavigate, type PluginNavPanelProps } from "@get-bb/plugin-sdk/app";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import { folderName, shortenHome } from "./paths";
import {
  closeTerminal,
  createTerminal,
  folderOf,
  useStore,
  type MachineGroup,
  type StoreState,
  type TerminalSession,
} from "./store";
import { PANEL_PATH, terminalIdFromSubPath, useBindStore } from "./shared";

export function TerminalSidebar({ subPath }: PluginNavPanelProps) {
  useBindStore();
  const state = useStore();
  const activeId = terminalIdFromSubPath(subPath);
  const navigate = useBbNavigate();
  return (
    <nav aria-label="Machine terminals" className="flex h-full min-h-0 flex-col">
      <button
        type="button"
        onClick={() => navigate.toPluginPanel(PANEL_PATH)}
        className={cn(
          "mx-2 mt-2 flex items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-sidebar-accent",
          activeId === null && "bg-sidebar-accent font-medium",
        )}
      >
        <Icon name="GridView" className="size-4 text-muted-foreground" />
        All machines
      </button>
      <div className="mt-2 min-h-0 flex-1 overflow-y-auto pb-3">
        {!state.loaded ? (
          <p className="px-4 py-2 text-sm text-muted-foreground">Loading machines…</p>
        ) : state.error ? (
          <p role="alert" className="px-4 py-2 text-sm text-destructive">
            {state.error}
          </p>
        ) : state.groups.length === 0 ? (
          <p className="px-4 py-2 text-sm text-muted-foreground">No machines are enrolled.</p>
        ) : (
          state.groups.map((group) => (
            <MachineSection key={group.machine.id} group={group} state={state} activeId={activeId} />
          ))
        )}
      </div>
    </nav>
  );
}

function MachineSection({
  group,
  state,
  activeId,
}: {
  group: MachineGroup;
  state: StoreState;
  activeId: string | null;
}) {
  const navigate = useBbNavigate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { machine } = group;
  const connected = machine.status === "connected";
  const open = async () => {
    setBusy(true);
    setError(null);
    try {
      const session = await createTerminal(machine.id, null);
      navigate.toPluginPanel(PANEL_PATH, { subPath: session.id });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="mt-1 px-2">
      <div className="group/machine flex items-center gap-2 px-2 py-1.5">
        <Icon
          name={experimental_machineIconName(machine)}
          className={cn("size-4 shrink-0", connected ? "text-foreground" : "text-muted-foreground")}
        />
        <span className={cn("min-w-0 flex-1 truncate text-sm font-medium", !connected && "text-muted-foreground")}>
          {machine.name}
        </span>
        {connected ? null : <span className="text-xs text-muted-foreground">offline</span>}
        <button
          type="button"
          aria-label={`New terminal on ${machine.name}`}
          title={`New terminal on ${machine.name}`}
          disabled={!connected || busy}
          onClick={open}
          className="flex size-6 items-center justify-center rounded text-muted-foreground hover:bg-sidebar-accent hover:text-foreground disabled:opacity-40"
        >
          <Icon name="Plus" className="size-4" />
        </button>
      </div>
      {error ?? group.error ? (
        <p role="alert" className="px-2 pb-1 text-xs text-destructive">
          {error ?? group.error}
        </p>
      ) : null}
      <ul>
        {group.terminals.map((terminal) => (
          <TerminalRow
            key={terminal.id}
            terminal={terminal}
            folder={folderOf(state, terminal)}
            active={terminal.id === activeId}
          />
        ))}
      </ul>
    </section>
  );
}

function TerminalRow({
  terminal,
  folder,
  active,
}: {
  terminal: TerminalSession;
  folder: string;
  active: boolean;
}) {
  const navigate = useBbNavigate();
  const running = terminal.status === "running" || terminal.status === "starting";
  const close = async () => {
    const closed = await closeTerminal(terminal.id, false);
    if (!closed) {
      if (!window.confirm(`Close the shell in ${shortenHome(folder)}? Anything running in it stops.`)) return;
      await closeTerminal(terminal.id, true);
    }
    if (active) navigate.toPluginPanel(PANEL_PATH, { replace: true });
  };
  return (
    <li className="group/row relative">
      <button
        type="button"
        aria-current={active ? "page" : undefined}
        onClick={() => navigate.toPluginPanel(PANEL_PATH, { subPath: terminal.id })}
        className={cn(
          "flex w-full items-start gap-2 rounded-md py-1.5 pl-8 pr-8 text-left hover:bg-sidebar-accent",
          active && "bg-sidebar-accent",
        )}
      >
        <span
          aria-hidden
          className={cn(
            "mt-1.5 size-1.5 shrink-0 rounded-full",
            running ? "bg-emerald-500" : "bg-muted-foreground/50",
          )}
        />
        <span className="min-w-0 flex-1">
          <span className={cn("block truncate text-sm", active && "font-medium")}>{folderName(folder)}</span>
          <span className="block truncate text-xs text-muted-foreground" dir="rtl">
            {/* WHY: rtl truncates the start of a long path, keeping its tail visible. */}
            <bdi>{shortenHome(folder)}</bdi>
          </span>
        </span>
      </button>
      <button
        type="button"
        aria-label={`Close terminal in ${shortenHome(folder)}`}
        title="Close terminal"
        onClick={close}
        className="absolute right-1.5 top-1.5 flex size-6 items-center justify-center rounded text-muted-foreground opacity-0 hover:bg-background hover:text-foreground focus-visible:opacity-100 group-hover/row:opacity-100"
      >
        <Icon name="X" className="size-3.5" />
      </button>
    </li>
  );
}
