// What: glue shared by the sidebar and the page — the panel route, subPath
// parsing, and the hook that binds the store to this plugin's SDK.
import { useEffect, useState } from "react";
import { useRealtime, useRpc, useSdk } from "@get-bb/plugin-sdk/app";
import type { rpcContract } from "../server";
import { applyRemoteCwd, bind } from "./store";

/** The nav panel's URL segment: /plugins/<pluginId>/terminals/<terminalId>. */
export const PANEL_PATH = "terminals";

/** The subPath is the terminal id (percent-encoded), or "" for the overview. */
export function terminalIdFromSubPath(subPath: string): string | null {
  const first = subPath.split("/")[0] ?? "";
  if (first === "") return null;
  try {
    return decodeURIComponent(first);
  } catch {
    return null;
  }
}

/** Bind the shared store and follow folder changes reported elsewhere. */
export function useBindStore(): void {
  const sdk = useSdk();
  const rpc = useRpc<typeof rpcContract>();
  bind(sdk, rpc);
  // WHY: matches server.ts CWD_CHANGED; importing it would pull server code in.
  useRealtime("cwd-changed", applyRemoteCwd);
}

/** Current epoch ms, refreshed once a minute and on window focus. */
export function useNowMinute(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const id = window.setInterval(tick, 60_000);
    window.addEventListener("focus", tick);
    return () => {
      window.clearInterval(id);
      window.removeEventListener("focus", tick);
    };
  }, []);
  return now;
}
