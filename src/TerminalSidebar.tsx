// What: the sidebar that replaces the thread list on the Terminals page —
// collapsible machine section headers with flush, conversation-style shell cards.
//
// Design notes:
// - Machine headers mirror bb's section dividers (`icon Name ─── + ^`), with
//   offline machines collapsed by default and zero indentation on shell rows.
// - Each shell card shows live status (Running / Idle), relative age since
//   start, folder name, home-shortened path, and start clock time.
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
import { PANEL_PATH, terminalIdFromSubPath, useBindStore, useNowMinute } from "./shared";
import { describeTerminalActivity, formatMachineSubtitle, formatRelativeAge, formatStartTime } from "./time";

export function TerminalSidebar({ subPath }: PluginNavPanelProps) {
  useBindStore();
  const state = useStore();
  const now = useNowMinute();
  const activeId = terminalIdFromSubPath(subPath);
  const navigate = useBbNavigate();
  return (
    <nav aria-label="Machine terminals" className="flex h-full min-h-0 flex-col">
      <div className="px-2.5 pt-2">
        <button
          type="button"
          onClick={() => navigate.toPluginPanel(PANEL_PATH)}
          className={cn(
            "flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-sm font-medium hover:bg-sidebar-accent",
            activeId === null && "bg-sidebar-accent",
          )}
        >
          <Icon name="GridView" className="size-4 text-muted-foreground" />
          All machines
        </button>
      </div>
      <div className="mt-2 min-h-0 flex-1 space-y-2 overflow-y-auto px-2.5 pb-4">
        {!state.loaded ? (
          <p className="px-2.5 py-2 text-sm text-muted-foreground">Loading machines…</p>
        ) : state.error ? (
          <p role="alert" className="px-2.5 py-2 text-sm text-destructive">
            {state.error}
          </p>
        ) : state.groups.length === 0 ? (
          <p className="px-2.5 py-2 text-sm text-muted-foreground">No machines are enrolled.</p>
        ) : (
          state.groups.map((group) => (
            <MachineSection key={group.machine.id} group={group} state={state} activeId={activeId} now={now} />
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
  now,
}: {
  group: MachineGroup;
  state: StoreState;
  activeId: string | null;
  now: number;
}) {
  const navigate = useBbNavigate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // WHY: null follows connection state (online expanded, offline collapsed)
  // until the user explicitly toggles this section.
  const [collapsedOverride, setCollapsedOverride] = useState<boolean | null>(null);
  const { machine } = group;
  const connected = machine.status === "connected";
  const collapsed = collapsedOverride ?? !connected;
  const count = group.terminals.length;

  const toggle = () => setCollapsedOverride(!collapsed);

  const open = async () => {
    setBusy(true);
    setError(null);
    setCollapsedOverride(false);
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
    <section>
      <div className="flex items-center gap-1.5 px-1 py-1 text-xs text-muted-foreground">
        <button
          type="button"
          aria-expanded={!collapsed}
          onClick={toggle}
          className="flex min-w-0 items-center gap-1.5 rounded-md px-1.5 py-0.5 font-medium hover:bg-sidebar-accent hover:text-foreground"
        >
          <Icon
            name={experimental_machineIconName(machine)}
            className={cn("size-3.5 shrink-0", connected ? "text-foreground/80" : "text-muted-foreground/70")}
          />
          <span className="truncate">{machine.name}</span>
          {connected ? (
            count > 0 ? (
              <span className="text-[11px] font-normal tabular-nums text-muted-foreground/75">{count}</span>
            ) : null
          ) : (
            <span className="text-[11px] font-normal text-muted-foreground/75">offline</span>
          )}
        </button>
        <span aria-hidden className="h-px flex-1 bg-border" />
        <div className="flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            aria-label={`New terminal on ${machine.name}`}
            title={connected ? `New terminal on ${machine.name}` : `${machine.name} is offline`}
            disabled={!connected || busy}
            onClick={open}
            className="flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-sidebar-accent hover:text-foreground disabled:opacity-35"
          >
            <Icon name="Plus" className="size-3.5" />
          </button>
          <button
            type="button"
            aria-label={collapsed ? `Expand ${machine.name}` : `Collapse ${machine.name}`}
            title={collapsed ? `Expand ${machine.name}` : `Collapse ${machine.name}`}
            onClick={toggle}
            className="flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-sidebar-accent hover:text-foreground"
          >
            <Icon
              name="ChevronUp"
              className={cn("size-3.5 transition-transform duration-150", collapsed && "rotate-180")}
            />
          </button>
        </div>
      </div>

      {error ?? group.error ? (
        <p role="alert" className="px-2.5 pb-1 text-xs text-destructive">
          {error ?? group.error}
        </p>
      ) : null}

      {!collapsed ? (
        count > 0 ? (
          <ul className="mt-0.5 space-y-0.5">
            {group.terminals.map((terminal) => (
              <TerminalRow
                key={terminal.id}
                terminal={terminal}
                folder={folderOf(state, terminal)}
                active={terminal.id === activeId}
                now={now}
              />
            ))}
          </ul>
        ) : (
          <p className="px-2.5 py-1.5 text-xs text-muted-foreground/75">
            {connected ? "No open shells" : formatMachineSubtitle(machine, 0, now)}
          </p>
        )
      ) : null}
    </section>
  );
}

function TerminalRow({
  terminal,
  folder,
  active,
  now,
}: {
  terminal: TerminalSession;
  folder: string;
  active: boolean;
  now: number;
}) {
  const navigate = useBbNavigate();
  const activity = describeTerminalActivity(terminal, now);
  const age = formatRelativeAge(terminal.createdAt, now);
  const startedAt = formatStartTime(terminal.createdAt, now);
  const shortPath = shortenHome(folder);

  const close = async () => {
    const closed = await closeTerminal(terminal.id, false);
    if (!closed) {
      if (!window.confirm(`Close the shell in ${shortPath}? Anything running in it stops.`)) return;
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
          "flex w-full flex-col gap-0.5 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-sidebar-accent/70",
          active && "bg-sidebar-accent",
        )}
      >
        <span className="flex items-center justify-between gap-2 text-[11.5px] text-muted-foreground">
          <span className="flex min-w-0 items-center gap-1.5">
            <span
              aria-hidden
              className={cn(
                "size-1.5 shrink-0 rounded-full",
                activity.active ? "bg-emerald-500" : "bg-muted-foreground/50",
              )}
            />
            <span className="truncate">{activity.label}</span>
          </span>
          <span className="shrink-0 tabular-nums transition-opacity group-hover/row:opacity-0 group-focus-within/row:opacity-0">
            {age}
          </span>
        </span>
        <span className={cn("block truncate text-[13.5px] leading-snug", active ? "font-semibold" : "font-medium")}>
          {folderName(folder)}
        </span>
        <span className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
          <span className="min-w-0 truncate font-mono" dir="rtl">
            {/* WHY: rtl truncates the start of a long path, keeping its tail visible. */}
            <bdi>{shortPath}</bdi>
          </span>
          <span className="shrink-0 tabular-nums text-muted-foreground/75">{startedAt}</span>
        </span>
      </button>
      <button
        type="button"
        aria-label={`Close terminal in ${shortPath}`}
        title="Close terminal"
        onClick={close}
        className="absolute right-1.5 top-1.5 flex size-6 items-center justify-center rounded-md bg-card/90 text-muted-foreground opacity-0 shadow-xs transition-opacity hover:bg-background hover:text-foreground focus-visible:opacity-100 group-hover/row:opacity-100"
      >
        <Icon name="X" className="size-3.5" />
      </button>
    </li>
  );
}
