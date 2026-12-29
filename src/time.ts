// What: pure formatting helpers for terminal ages, start times, activity state,
// and machine subtitles shown in the sidebar and zero-state overview.
//
// Design notes:
// - All functions accept `nowMs` explicitly so formatting is deterministic in
//   unit tests and callers control when relative labels tick.
// - A running shell is marked Idle after 15 minutes with no user input
//   (`lastUserInputAt ?? createdAt`), matching the sidebar's active/idle dot.

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const IDLE_AFTER_MS = 15 * MINUTE;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Compact relative duration: `now`, `14m`, `5h`, `3d`. */
export function formatRelativeAge(timestampMs: number, nowMs: number): string {
  const diff = Math.max(0, nowMs - timestampMs);
  if (diff < MINUTE) return "now";
  if (diff < HOUR) return `${Math.floor(diff / MINUTE)}m`;
  if (diff < DAY) return `${Math.floor(diff / HOUR)}h`;
  return `${Math.floor(diff / DAY)}d`;
}

/** Clock time (`13:44`) for today, or short date (`Dec 24`) for earlier days. */
export function formatStartTime(timestampMs: number, nowMs: number): string {
  const then = new Date(timestampMs);
  const now = new Date(nowMs);
  const sameDay =
    then.getFullYear() === now.getFullYear() &&
    then.getMonth() === now.getMonth() &&
    then.getDate() === now.getDate();
  if (sameDay) {
    const h = String(then.getHours()).padStart(2, "0");
    const m = String(then.getMinutes()).padStart(2, "0");
    return `${h}:${m}`;
  }
  return `${MONTHS[then.getMonth()]} ${then.getDate()}`;
}

export interface TerminalActivity {
  label: string;
  active: boolean;
}

/** Summarize a shell's live state for the sidebar card's top line. */
export function describeTerminalActivity(
  terminal: { status: string; createdAt: number; lastUserInputAt: number | null },
  nowMs: number,
): TerminalActivity {
  if (terminal.status === "starting") return { label: "Starting", active: true };
  if (terminal.status !== "running") return { label: capitalize(terminal.status), active: false };
  const lastAt = terminal.lastUserInputAt ?? terminal.createdAt;
  if (nowMs - lastAt >= IDLE_AFTER_MS) {
    return { label: `Idle ${formatRelativeAge(lastAt, nowMs)}`, active: false };
  }
  return { label: "Running", active: true };
}

export interface MachineOsInfo {
  family: string;
  name: string | null;
}

/** Shorten verbose OS info like `{ name: "Arch Linux rolling" }` → `"Arch Linux"`. */
export function compactOsName(os: MachineOsInfo | null): string | null {
  if (!os) return null;
  const raw = os.name ?? (os.family === "macos" ? "macOS" : os.family === "other" ? null : capitalize(os.family));
  if (!raw) return null;
  const trimmed = raw.replace(/\s+rolling$/iu, "").trim();
  return trimmed.length > 0 ? trimmed : null;
}

/** Secondary metadata line on a zero-state machine card. */
export function formatMachineSubtitle(
  machine: { status: string; os: MachineOsInfo | null; lastSeenAt: number | null },
  terminalCount: number,
  nowMs: number,
): string {
  if (machine.status !== "connected") {
    if (machine.lastSeenAt === null) return "Offline";
    const age = formatRelativeAge(machine.lastSeenAt, nowMs);
    return age === "now" ? "Offline · seen just now" : `Offline · seen ${age} ago`;
  }
  const os = compactOsName(machine.os);
  const open = terminalCount > 0 ? `${terminalCount} open` : "No open shells";
  return os ? `${os} · ${open}` : open;
}

function capitalize(value: string): string {
  return value.length > 0 ? value[0].toUpperCase() + value.slice(1) : value;
}
