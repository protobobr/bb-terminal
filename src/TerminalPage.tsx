// What: the Terminals page body — the open terminal filling the main area
// (as a conversation does), or, with none selected, an All machines grid
// where each machine card lists its open shells as a one-tap tree and hides
// custom starting-folder selection behind an optional folder drawer.
//
// Design notes:
// - The terminal view is keyed by id and renders even when the store has not
//   loaded it (or no longer lists it after it exited), so a deep link opens
//   at once and an exit stays readable with its banner.
// - An exited or vanished shell shows a banner with Restart (same folder and
//   size, new id) and Close.
// - Showing open shells directly inside each machine card lets mobile users
//   (where the sidebar is tucked away) drop straight into any shell in one tap.
import { useState, type FormEvent } from "react";
import {
  experimental_machineIconName,
  useBbNavigate,
  type ExperimentalPageTitle,
  type PluginNavPanelProps,
} from "@get-bb/plugin-sdk/app";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { folderName, shortenHome } from "./paths";
import { PANEL_PATH, terminalIdFromSubPath, useBindStore, useNowMinute } from "./shared";
import {
  closeTerminal,
  createTerminal,
  findTerminal,
  folderOf,
  refresh,
  restartTerminal,
  useStore,
  type MachineGroup,
  type StoreState,
  type TerminalSession,
} from "./store";
import { describeTerminalActivity, formatMachineSubtitle, formatRelativeAge, formatStartTime } from "./time";
import { XtermView, type ViewEnd } from "./XtermView";

export function TerminalPage({ subPath }: PluginNavPanelProps) {
  useBindStore();
  const terminalId = terminalIdFromSubPath(subPath);
  return terminalId === null ? <Overview /> : <TerminalScreen key={terminalId} terminalId={terminalId} />;
}

/** Window and header title: "<machine> · <folder>" for an open terminal. */
export function useTerminalPageTitle({ subPath }: PluginNavPanelProps): ExperimentalPageTitle | null {
  useBindStore();
  const state = useStore();
  const terminalId = terminalIdFromSubPath(subPath);
  if (terminalId === null) return null;
  const found = findTerminal(state, terminalId);
  if (!found) return null;
  const folder = shortenHome(folderOf(state, found.terminal));
  return { title: `${found.group.machine.name} · ${folder}` };
}

function TerminalScreen({ terminalId }: { terminalId: string }) {
  const navigate = useBbNavigate();
  const [end, setEnd] = useState<ViewEnd | null>(null);
  const [busy, setBusy] = useState(false);
  const onEnd = (next: ViewEnd) => {
    setEnd(next);
    void refresh();
  };
  const restart = async () => {
    setBusy(true);
    try {
      const session = await restartTerminal(terminalId);
      navigate.toPluginPanel(PANEL_PATH, { subPath: session.id, replace: true });
    } catch (cause) {
      setEnd({ kind: "error", code: "restart_failed", message: cause instanceof Error ? cause.message : String(cause) });
    } finally {
      setBusy(false);
    }
  };
  const close = async () => {
    setBusy(true);
    await closeTerminal(terminalId, true).catch(() => undefined);
    navigate.toPluginPanel(PANEL_PATH, { replace: true });
  };
  return (
    <div className="flex h-full min-h-0 flex-1 flex-col">
      {end ? (
        <div
          role="status"
          className="flex shrink-0 items-center gap-3 border-b border-border bg-card px-4 py-2 text-sm"
        >
          <span className="min-w-0 flex-1 truncate text-muted-foreground">{describeEnd(end)}</span>
          {end.kind === "exited" || end.code === "terminal_exited" || end.code === "terminal_not_running" ? (
            <Button size="sm" variant="outline" disabled={busy} onClick={restart}>
              <Icon name="RotateCcw" className="size-4" />
              Restart
            </Button>
          ) : null}
          <Button size="sm" variant="ghost" disabled={busy} onClick={close}>
            Close
          </Button>
        </div>
      ) : null}
      <div className="min-h-0 flex-1">
        <XtermView terminalId={terminalId} onEnd={onEnd} />
      </div>
    </div>
  );
}

function describeEnd(end: ViewEnd): string {
  if (end.kind === "exited") {
    return end.exitCode === null ? "The shell exited." : `The shell exited with code ${end.exitCode}.`;
  }
  if (end.code === "terminal_not_found") return "This terminal no longer exists.";
  if (end.code === "terminal_exited" || end.code === "terminal_not_running") return "The shell is not running.";
  return end.message ?? `Terminal error: ${end.code}`;
}

function Overview() {
  const state = useStore();
  const now = useNowMinute();
  return (
    <div className="flex h-full min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto my-auto box-border w-full max-w-3xl px-4 py-6 md:px-8 md:py-8">
        <header className="mb-5">
          <h1 className="text-lg font-semibold tracking-tight">All machines</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Jump into a running shell or start a new one.
          </p>
        </header>
        {!state.loaded ? (
          <p className="text-sm text-muted-foreground">Loading machines…</p>
        ) : state.error ? (
          <p role="alert" className="text-sm text-destructive">
            {state.error}
          </p>
        ) : state.groups.length === 0 ? (
          <p className="text-sm text-muted-foreground">No machines are enrolled.</p>
        ) : (
          <div className="grid grid-cols-1 items-start gap-3 sm:grid-cols-2">
            {state.groups.map((group) => (
              <MachineCard key={group.machine.id} group={group} state={state} now={now} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function MachineCard({ group, state, now }: { group: MachineGroup; state: StoreState; now: number }) {
  const navigate = useBbNavigate();
  const [showFolder, setShowFolder] = useState(false);
  const [cwd, setCwd] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { machine } = group;
  const connected = machine.status === "connected";
  const hasTerminals = group.terminals.length > 0;
  const showTrunkStub = hasTerminals && !showFolder && !(error ?? group.error);

  const open = async (startingFolder: string | null) => {
    setBusy(true);
    setError(null);
    try {
      const session = await createTerminal(machine.id, startingFolder);
      navigate.toPluginPanel(PANEL_PATH, { subPath: session.id });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  const submitCustomFolder = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = cwd.trim();
    void open(trimmed === "" ? null : trimmed);
  };

  return (
    <section
      className={cn(
        "overflow-hidden rounded-xl border border-border bg-card transition-colors",
        connected ? "hover:border-foreground/20" : "opacity-60",
      )}
    >
      <header className="flex items-center justify-between gap-2.5 px-3.5 py-3">
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <div className="relative size-9 shrink-0">
            <div className="relative z-10 flex size-9 items-center justify-center rounded-lg border border-border bg-muted/40">
              <Icon name={experimental_machineIconName(machine)} className="size-[18px] text-foreground" />
            </div>
            <span
              aria-hidden
              className={cn(
                "absolute -bottom-0.5 -right-0.5 z-20 size-2.5 rounded-full border-2 border-card",
                connected ? "bg-emerald-500" : "bg-muted-foreground/50",
              )}
            />
            {showTrunkStub ? (
              <span
                aria-hidden
                className="absolute left-[18px] top-9 h-3.5 w-[1.5px] -translate-x-1/2 bg-foreground/15"
              />
            ) : null}
          </div>
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-sm font-semibold leading-tight">{machine.name}</h2>
            <p className="mt-0.5 truncate text-xs leading-tight text-muted-foreground">
              {formatMachineSubtitle(machine, group.terminals.length, now)}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-7.5 px-2.5 text-xs"
            disabled={!connected || busy}
            onClick={() => void open(null)}
          >
            {connected ? <Icon name="Plus" className="size-3.5" /> : null}
            {connected ? "New" : "Offline"}
          </Button>
          {connected ? (
            <Button
              type="button"
              variant={showFolder ? "secondary" : "outline"}
              size="sm"
              className="size-7.5 shrink-0 px-0"
              aria-label={`Start in custom folder on ${machine.name}`}
              aria-expanded={showFolder}
              disabled={busy}
              onClick={() => setShowFolder((openDrawer) => !openDrawer)}
            >
              <Icon name="Folder" className="size-3.5" />
            </Button>
          ) : null}
        </div>
      </header>

      {connected && showFolder ? (
        <form
          onSubmit={submitCustomFolder}
          className="space-y-1.5 border-t border-dashed border-border bg-muted/30 px-3.5 py-2.5"
        >
          <label className="block text-[11px] text-muted-foreground" htmlFor={`cwd-${machine.id}`}>
            Starting folder (optional)
          </label>
          <div className="flex items-center gap-1.5">
            <Input
              id={`cwd-${machine.id}`}
              value={cwd}
              onChange={(event) => setCwd(event.target.value)}
              placeholder="~/Development/…"
              autoFocus
              className="h-8 font-mono text-xs"
            />
            <Button type="submit" size="sm" className="h-8 px-2.5 text-xs" disabled={busy}>
              Open
            </Button>
          </div>
        </form>
      ) : null}

      {error ?? group.error ? (
        <p role="alert" className="px-3.5 pb-2.5 text-xs text-destructive">
          {error ?? group.error}
        </p>
      ) : null}

      {hasTerminals ? (
        <ul className={cn("pb-1.5", showFolder && "border-t border-border pt-1")}>
          {group.terminals.map((terminal, idx) => (
            <OverviewTerminalRow
              key={terminal.id}
              terminal={terminal}
              folder={folderOf(state, terminal)}
              isLast={idx === group.terminals.length - 1}
              now={now}
            />
          ))}
        </ul>
      ) : null}
    </section>
  );
}

function OverviewTerminalRow({
  terminal,
  folder,
  isLast,
  now,
}: {
  terminal: TerminalSession;
  folder: string;
  isLast: boolean;
  now: number;
}) {
  const navigate = useBbNavigate();
  const activity = describeTerminalActivity(terminal, now);
  const age = formatRelativeAge(terminal.createdAt, now);
  const startedAt = formatStartTime(terminal.createdAt, now);
  const name = folderName(folder);
  const shortPath = shortenHome(folder);
  const sameAsName = shortPath === name;

  return (
    <li>
      <button
        type="button"
        onClick={() => navigate.toPluginPanel(PANEL_PATH, { subPath: terminal.id })}
        className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left transition-colors hover:bg-accent/60"
      >
        <span className="-my-2 flex shrink-0 items-center self-stretch">
          <span className="relative w-8 shrink-0 self-stretch" aria-hidden>
            <span
              className={cn(
                "absolute left-[18px] top-0 w-[1.5px] -translate-x-1/2 bg-foreground/15",
                isLast ? "bottom-1/2" : "bottom-0",
              )}
            />
            <span className="absolute left-[18px] top-[calc(50%-8px)] -ml-[0.75px] h-[9px] w-3.5 rounded-bl-[6px] border-b-[1.5px] border-l-[1.5px] border-foreground/15" />
          </span>
          <span
            aria-hidden
            className={cn(
              "flex size-6 shrink-0 items-center justify-center rounded-md border",
              activity.active
                ? "border-emerald-500/30 bg-emerald-500/12 text-emerald-600 dark:text-emerald-400"
                : "border-border bg-muted/50 text-muted-foreground",
            )}
          >
            <Icon name="Terminal" className="size-3" />
          </span>
        </span>

        <span className="min-w-0 flex-1">
          <span className="flex items-center justify-between gap-2">
            <span className="truncate text-[13.5px] font-medium leading-snug">{name}</span>
            <span className="shrink-0 text-[11.5px] tabular-nums text-muted-foreground">
              {activity.active ? age : activity.label}
            </span>
          </span>
          <span className="mt-0.5 flex items-baseline justify-between gap-2 text-[11px] text-muted-foreground">
            {sameAsName ? (
              <span className="min-w-0 truncate">{activity.label}</span>
            ) : (
              <span className="min-w-0 truncate font-mono" dir="rtl">
                <bdi>{shortPath}</bdi>
              </span>
            )}
            <span className="shrink-0 tabular-nums text-muted-foreground/75">{startedAt}</span>
          </span>
        </span>

        <Icon name="ChevronRight" className="size-3.5 shrink-0 text-muted-foreground/60" />
      </button>
    </li>
  );
}
