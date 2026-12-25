// What: pure helpers for showing a terminal's folder — OSC 7 parsing, home
// shortening, and the row label.
//
// Design notes:
// - OSC 7 payloads are `file://<host>/<percent-encoded path>`. Shells differ
//   in what they encode, so the path is decoded segment by segment and a
//   malformed escape keeps its raw text instead of throwing.
// - Home is guessed from the path shape (/home/<u>, /Users/<u>, /root)
//   because bb does not report a machine's home directory to plugins.

/** The absolute path an OSC 7 payload names, or null for anything else. */
export function parseOsc7(data: string): string | null {
  const match = /^file:\/\/[^/]*(\/.*)$/u.exec(data.trim());
  if (!match) return null;
  const decoded = match[1]
    .split("/")
    .map((segment) => {
      try {
        return decodeURIComponent(segment);
      } catch {
        return segment;
      }
    })
    .join("/");
  return decoded.length > 1 ? decoded.replace(/\/+$/u, "") : decoded;
}

/** `/home/alice/src` → `~/src`; other paths unchanged. */
export function shortenHome(path: string): string {
  const match = /^(\/home\/[^/]+|\/Users\/[^/]+|\/root)(\/.*)?$/u.exec(path);
  if (!match) return path;
  return `~${match[2] ?? ""}`;
}

/** The last segment of a shortened path: `~/src/app` → `app`, `~` → `~`. */
export function folderName(path: string): string {
  const short = shortenHome(path);
  if (short === "~" || short === "/") return short;
  const parts = short.split("/").filter(Boolean);
  return parts.at(-1) ?? short;
}
