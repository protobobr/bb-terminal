// What: the Terminals page body — the open terminal filling the main area
// (as a conversation does), or, with none selected, an overview of machines
// with a "new terminal" form per machine.
//
// Design notes:
// - The terminal view is keyed by id and renders even when the store has not
//   loaded it (or no longer lists it after it exited), so a deep link opens
//   at once and an exit stays readable with its banner.
// - An exited or vanished shell shows a banner with Restart (same folder and
//   size, new id) and Close.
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
import { folderName, shortenHome } from "./paths";
import { PANEL_PATH, terminalIdFromSubPath, useBindStore } from "./shared";
import {
  closeTerminal,
  createTerminal,
  findTerminal,
  folderOf,
  refresh,
  restartTerminal,
  useStore,
  type MachineGroup,
} from "./store";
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
  return (
    <div className="h-full min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto box-border w-full max-w-3xl space-y-4 px-4 pb-4 pt-3 md:px-5 md:pt-4">
        <p className="text-sm text-muted-foreground">
          Shells on your enrolled machines. They keep running when you leave this page, close the app, or
          switch devices; pick one in the sidebar to reattach.
        </p>
        {!state.loaded ? (
          <p className="text-sm text-muted-foreground">Loading machines…</p>
        ) : state.error ? (
          <p role="alert" className="text-sm text-destructive">
            {state.error}
          </p>
        ) : (
          state.groups.map((group) => <MachineCard key={group.machine.id} group={group} />)
        )}
      </div>
    </div>
  );
}

function MachineCard({ group }: { group: MachineGroup }) {
  const navigate = useBbNavigate();
  const state = useStore();
  const [cwd, setCwd] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { machine } = group;
  const connected = machine.status === "connected";
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const session = await createTerminal(machine.id, cwd.trim() === "" ? null : cwd.trim());
      navigate.toPluginPanel(PANEL_PATH, { subPath: session.id });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };
  const count = group.terminals.length;
  return (
    <section className="rounded-lg border border-border bg-card p-4">
      <header className="flex items-center gap-2">
        <Icon name={experimental_machineIconName(machine)} className="size-4" />
        <h2 className="min-w-0 flex-1 truncate text-sm font-medium">{machine.name}</h2>
        <span className="text-xs text-muted-foreground">
          {connected ? `${count} ${count === 1 ? "terminal" : "terminals"}` : "offline"}
        </span>
      </header>
      {count > 0 ? (
        <ul className="mt-2 flex flex-wrap gap-1.5">
          {group.terminals.map((terminal) => (
            <li key={terminal.id}>
              <button
                type="button"
                onClick={() => navigate.toPluginPanel(PANEL_PATH, { subPath: terminal.id })}
                className="rounded border border-border px-2 py-0.5 font-mono text-xs hover:bg-accent"
                title={shortenHome(folderOf(state, terminal))}
              >
                {folderName(folderOf(state, terminal))}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <form onSubmit={submit} className="mt-3 flex items-center gap-2">
        <Input
          value={cwd}
          onChange={(event) => setCwd(event.target.value)}
          placeholder="Folder (blank for home)"
          aria-label={`Folder for a new terminal on ${machine.name}`}
          disabled={!connected}
          className="font-mono"
        />
        <Button type="submit" disabled={!connected || busy}>
          <Icon name="Terminal" className="size-4" />
          New terminal
        </Button>
      </form>
      {error ?? group.error ? (
        <p role="alert" className="mt-2 text-sm text-destructive">
          {error ?? group.error}
        </p>
      ) : null}
    </section>
  );
}
