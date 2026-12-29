// What: unit tests for src/time.ts. Run with `npm test` (node --test).
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  compactOsName,
  describeTerminalActivity,
  formatMachineSubtitle,
  formatRelativeAge,
  formatStartTime,
} from "./time.ts";

const NOW = new Date(2026, 11, 25, 14, 0, 0).getTime();

test("formatRelativeAge handles seconds, minutes, hours, and days", () => {
  assert.equal(formatRelativeAge(NOW - 20_000, NOW), "now");
  assert.equal(formatRelativeAge(NOW + 5_000, NOW), "now");
  assert.equal(formatRelativeAge(NOW - 14 * 60_000, NOW), "14m");
  assert.equal(formatRelativeAge(NOW - 5 * 3_600_000, NOW), "5h");
  assert.equal(formatRelativeAge(NOW - 3 * 86_400_000, NOW), "3d");
});

test("formatStartTime prints HH:MM for today and Mon D for earlier days", () => {
  const earlierToday = new Date(2026, 11, 25, 8, 5, 0).getTime();
  const yesterday = new Date(2026, 11, 24, 22, 10, 0).getTime();
  assert.equal(formatStartTime(earlierToday, NOW), "08:05");
  assert.equal(formatStartTime(yesterday, NOW), "Dec 24");
});

test("describeTerminalActivity distinguishes running, idle, starting, and disconnected", () => {
  assert.deepEqual(
    describeTerminalActivity({ status: "running", createdAt: NOW - 10 * 60_000, lastUserInputAt: null }, NOW),
    { label: "Running", active: true },
  );
  assert.deepEqual(
    describeTerminalActivity(
      { status: "running", createdAt: NOW - 5 * 3_600_000, lastUserInputAt: NOW - 2 * 3_600_000 },
      NOW,
    ),
    { label: "Idle 2h", active: false },
  );
  assert.deepEqual(
    describeTerminalActivity({ status: "starting", createdAt: NOW, lastUserInputAt: null }, NOW),
    { label: "Starting", active: true },
  );
  assert.deepEqual(
    describeTerminalActivity({ status: "disconnected", createdAt: NOW - 60_000, lastUserInputAt: null }, NOW),
    { label: "Disconnected", active: false },
  );
});

test("compactOsName and formatMachineSubtitle", () => {
  assert.equal(compactOsName({ family: "linux", name: "Arch Linux rolling" }), "Arch Linux");
  assert.equal(compactOsName({ family: "linux", name: "CachyOS Linux rolling" }), "CachyOS Linux");
  assert.equal(compactOsName({ family: "macos", name: null }), "macOS");
  assert.equal(compactOsName({ family: "other", name: null }), null);
  assert.equal(compactOsName(null), null);

  assert.equal(
    formatMachineSubtitle({ status: "connected", os: { family: "linux", name: "Arch Linux rolling" }, lastSeenAt: NOW }, 2, NOW),
    "Arch Linux · 2 open",
  );
  assert.equal(
    formatMachineSubtitle({ status: "connected", os: null, lastSeenAt: NOW }, 0, NOW),
    "No open shells",
  );
  assert.equal(
    formatMachineSubtitle(
      { status: "disconnected", os: { family: "linux", name: "CachyOS Linux rolling" }, lastSeenAt: NOW - 16 * 3_600_000 },
      0,
      NOW,
    ),
    "Offline · seen 16h ago",
  );
  assert.equal(
    formatMachineSubtitle({ status: "disconnected", os: null, lastSeenAt: null }, 0, NOW),
    "Offline",
  );
});
