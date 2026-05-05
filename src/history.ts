import { appendFileSync, chmodSync, mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname } from "node:path";

const FILE_MODE = 0o600;
const DIR_MODE = 0o700;

export function defaultHistoryPath(): string {
  const xdgData = process.env.XDG_DATA_HOME;
  const base = xdgData && xdgData.length > 0 ? xdgData : `${homedir()}/.local/share`;
  return `${base}/dbenv/history`;
}

export function loadHistory(path: string): string[] {
  try {
    const text = readFileSync(path, "utf8");
    return text.split("\n").filter((l) => l.length > 0);
  } catch {
    return [];
  }
}

/**
 * Append a line to the history file. Always (re-)tightens the file mode to 0600
 * after writing. The `appendFileSync` `mode` option only applies on creation; if
 * the file already exists with looser perms (e.g., copied from another machine,
 * or umask was permissive), they would otherwise persist.
 */
export function appendHistory(path: string, line: string): void {
  try {
    mkdirSync(dirname(path), { recursive: true, mode: DIR_MODE });
    appendFileSync(path, line + "\n", { mode: FILE_MODE });
    chmodSync(path, FILE_MODE);
  } catch {
    /* best effort */
  }
}
