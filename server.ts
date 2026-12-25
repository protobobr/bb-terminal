// What: Machine Terminals' backend — remembers the last folder each terminal
// reported, so every open sidebar (any device) shows where a shell is.
//
// Why: bb records only the folder a terminal started in (`initialCwd`). The
// shell's current folder reaches the browser as OSC 7 escapes inside the
// output stream, and only while a view of that terminal is open; storing it
// here makes it outlive that view.
//
// Design notes:
// - bb requires a server entry; this one is deliberately tiny. Terminals
//   themselves are created, listed and streamed from the frontend through
//   bb's SDK and terminal socket.
// - One kv row per terminal (`cwd:<terminalId>`). Rows are dropped when the
//   frontend closes a terminal and pruned to the newest MAX_ROWS otherwise,
//   so terminals that died elsewhere cannot grow the store without bound.
import { defineRpcContract, type BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";

const terminalId = z.string().regex(/^term_[A-Za-z0-9_-]{1,64}$/u);

export const rpcContract = defineRpcContract({
  cwd_list: {
    input: z.object({ terminalIds: z.array(terminalId).max(500) }),
    output: z.object({ cwds: z.record(z.string(), z.string()) }),
  },
  cwd_set: {
    input: z.object({ terminalId, cwd: z.string().min(1).max(4096) }),
    output: z.null(),
  },
  cwd_forget: {
    input: z.object({ terminalIds: z.array(terminalId).min(1).max(500) }),
    output: z.null(),
  },
});

/** Realtime channel: payload `{ terminalId, cwd }` after every cwd_set. */
export const CWD_CHANGED = "cwd-changed";

const KEY_PREFIX = "cwd:";
const MAX_ROWS = 300;

interface CwdRow {
  cwd: string;
  at: number;
}

export default async function plugin(bb: BbPluginApi) {
  const kv = bb.storage.kv;

  async function prune(): Promise<void> {
    const keys = await kv.list(KEY_PREFIX);
    if (keys.length <= MAX_ROWS) return;
    const rows = await Promise.all(
      keys.map(async (key) => ({ key, at: (await kv.get<CwdRow>(key))?.at ?? 0 })),
    );
    rows.sort((a, b) => a.at - b.at);
    await Promise.all(rows.slice(0, rows.length - MAX_ROWS).map((row) => kv.delete(row.key)));
  }

  bb.rpc.register(rpcContract, {
    cwd_list: async ({ terminalIds }) => {
      const cwds: Record<string, string> = {};
      await Promise.all(
        terminalIds.map(async (id) => {
          const row = await kv.get<CwdRow>(KEY_PREFIX + id);
          if (row) cwds[id] = row.cwd;
        }),
      );
      return { cwds };
    },
    cwd_set: async ({ terminalId: id, cwd }) => {
      const previous = await kv.get<CwdRow>(KEY_PREFIX + id);
      if (previous?.cwd === cwd) return null;
      await kv.set(KEY_PREFIX + id, { cwd, at: Date.now() } satisfies CwdRow);
      bb.realtime.publish(CWD_CHANGED, { terminalId: id, cwd });
      if (!previous) await prune();
      return null;
    },
    cwd_forget: async ({ terminalIds }) => {
      await Promise.all(terminalIds.map((id) => kv.delete(KEY_PREFIX + id)));
      return null;
    },
  });
}
