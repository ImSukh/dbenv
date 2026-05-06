import * as readline from "node:readline";
import { isStatementComplete, SQL_KEYWORDS } from "./backends/sqlDefaults.ts";
import type { BackendSession } from "./backends/types.ts";
import { type Catalog, findTableByRef, formatBanner } from "./catalog.ts";
import { classifyContext, parseFromAliases } from "./completion.ts";
import { renderResult } from "./format.ts";
import { appendHistory, defaultHistoryPath, loadHistory } from "./history.ts";
import { dispatchMeta, parseMetaCommand } from "./meta.ts";
import type { ResolvedConnection } from "./resolve.ts";

const UNIVERSAL_META_COMMANDS = [
  "\\q", "\\quit", "\\?", "\\refresh", "\\timing", "\\x",
] as const;

interface ReplOptions {
  timing: boolean;
  expanded: boolean;
}

function shortDb(name: string | undefined): string {
  if (!name) return "db";
  return name.length > 12 ? name.slice(0, 12) : name;
}

export async function runReplLoop(resolved: ResolvedConnection): Promise<number> {
  const { backend } = resolved;

  let session: BackendSession;
  try {
    session = await backend.openSession(resolved.conn, resolved.secret, resolved.overrides);
  } catch (e) {
    process.stderr.write(`dbenv: ${(e as Error).message}\n`);
    return 2;
  }

  const keywords = backend.keywords ?? SQL_KEYWORDS;
  const metaList = [
    ...UNIVERSAL_META_COMMANDS,
    ...Object.keys(backend.metaCommands ?? {}),
  ].sort();

  let catalog: Catalog;
  try {
    catalog = backend.loadCatalog
      ? await backend.loadCatalog(session)
      : { driver: backend.id, database: session.database, tables: [] };
  } catch (e) {
    process.stderr.write(
      `dbenv: warning: failed to load table catalog (${(e as Error).message}); ` +
        `tab completion for table names will be unavailable until \\refresh\n`
    );
    catalog = { driver: backend.id, database: session.database, tables: [] };
  }
  process.stdout.write(formatBanner(resolved, catalog));

  const dbLabel = shortDb(session.database);
  const opts: ReplOptions = { timing: false, expanded: false };

  const histPath = defaultHistoryPath();
  const history = loadHistory(histPath);

  let buffer = "";
  let rlRef: readline.Interface | undefined;

  const completer = (linePrefix: string): [string[], string] => {
    const beforeCursor =
      buffer.length > 0 ? `${buffer}\n${linePrefix}` : linePrefix;
    const ctx = (backend.classifyContext ?? classifyContext)(beforeCursor);

    const fullCurrentLine = rlRef?.line ?? linePrefix;
    const fullBuffer =
      buffer.length > 0 ? `${buffer}\n${fullCurrentLine}` : fullCurrentLine;

    if (ctx.kind === "meta") {
      const hits = metaList.filter((c) => c.startsWith(ctx.prefix));
      return [hits.length > 0 ? hits : [...metaList], ctx.prefix];
    }

    if (ctx.kind === "table" && catalog.tables.length > 0) {
      const lower = ctx.prefix.toLowerCase();
      const candidates = uniqueTableCandidates(catalog);
      const hits = candidates.filter((n) => n.toLowerCase().startsWith(lower));
      return [hits, ctx.prefix];
    }

    if (ctx.kind === "column" && catalog.tables.length > 0) {
      const aliases = parseFromAliases(fullBuffer);
      const target = aliases.get(ctx.identifier.toLowerCase()) ?? ctx.identifier;
      const table = findTableByRef(catalog, target);
      if (table) {
        const lower = ctx.prefix.toLowerCase();
        const hits = table.columns
          .map((c) => c.name)
          .filter((n) => n.toLowerCase().startsWith(lower));
        return [hits, ctx.prefix];
      }
    }

    if (ctx.prefix.length === 0) return [[], ctx.prefix];
    const lower = ctx.prefix.toLowerCase();
    const hits = keywords.filter((k) => k.startsWith(lower));
    return [hits, ctx.prefix];
  };

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    terminal: true,
    historySize: 1000,
    history: history.slice(-1000).reverse(),
    completer,
    prompt: `${dbLabel}=> `,
  });
  rlRef = rl;

  installImmediateTabCompletion(rl, completer);

  let lastHistEntry = history[history.length - 1] ?? "";

  const setPrompt = () => {
    rl.setPrompt(buffer.length === 0 ? `${dbLabel}=> ` : `${dbLabel}-> `);
  };

  setPrompt();
  rl.prompt();

  rl.on("SIGINT", () => {
    if (buffer.length > 0) {
      buffer = "";
      process.stdout.write("\n");
      setPrompt();
      rl.prompt();
    } else {
      process.stdout.write("\n");
      rl.prompt();
    }
  });

  const isComplete = backend.isInputComplete ?? isStatementComplete;

  const exitCode = await new Promise<number>((resolveOuter) => {
    let pending: Promise<void> = Promise.resolve();

    rl.on("line", (line) => {
      pending = pending.then(() => handleLine(line));
    });

    rl.on("close", () => {
      pending.finally(() => resolveOuter(0));
    });

    const handleLine = async (line: string): Promise<void> => {
      const meta = buffer.length === 0 ? parseMetaCommand(line) : null;
      if (meta !== null) {
        const r = dispatchMeta(backend, meta);
        if (r.kind === "exit") {
          rl.close();
          return;
        }
        if (r.kind === "message") {
          process.stdout.write(r.text);
        } else if (r.kind === "error") {
          process.stderr.write(r.text + "\n");
        } else if (r.kind === "set") {
          opts[r.option] = r.value;
          process.stdout.write(`${r.option}: ${r.value ? "on" : "off"}\n`);
        } else if (r.kind === "query") {
          await runAndPrint(r.sql);
        } else if (r.kind === "refresh") {
          try {
            catalog = backend.loadCatalog
              ? await backend.loadCatalog(session)
              : { driver: backend.id, database: session.database, tables: [] };
            process.stdout.write(formatBanner(resolved, catalog));
          } catch (e) {
            process.stderr.write(`refresh failed: ${(e as Error).message}\n`);
          }
        }
        recordHistory(line.trim());
        rl.prompt();
        return;
      }

      buffer += (buffer.length === 0 ? "" : "\n") + line;
      if (!isComplete(buffer)) {
        setPrompt();
        rl.prompt();
        return;
      }

      const sqlText = buffer;
      buffer = "";
      await runAndPrint(sqlText);
      recordHistory(sqlText.trim());
      setPrompt();
      rl.prompt();
    };

    const runAndPrint = async (sqlText: string): Promise<void> => {
      const start = opts.timing ? Bun.nanoseconds() : 0;
      try {
        const result = await session.runStatement(sqlText);
        process.stdout.write(renderResult(result));
        if (opts.timing) {
          const ms = ((Bun.nanoseconds() - start) / 1_000_000).toFixed(1);
          process.stdout.write(`Time: ${ms} ms\n`);
        }
      } catch (e) {
        process.stderr.write(`ERROR: ${(e as Error).message}\n`);
      }
    };

    const recordHistory = (entry: string): void => {
      if (entry.length === 0 || entry === lastHistEntry) return;
      lastHistEntry = entry;
      appendHistory(histPath, entry);
    };
  });

  await session.close();
  return exitCode;
}

function uniqueTableCandidates(catalog: Catalog): string[] {
  const set = new Set<string>();
  for (const t of catalog.tables) {
    if (t.name) set.add(t.name);
    if (t.qualified) set.add(t.qualified);
  }
  return [...set];
}

type Completer = (linePrefix: string) => [string[], string];

function installImmediateTabCompletion(
  rl: readline.Interface,
  completer: Completer
): void {
  const internal = (rl as unknown as { _ttyWrite?: (s: string, key: KeyMeta) => unknown });
  const original = internal._ttyWrite?.bind(rl);
  if (!original) return;

  internal._ttyWrite = function (this: unknown, s: string, key: KeyMeta) {
    if (key && key.name === "tab" && !key.shift && !key.ctrl && !key.meta) {
      handleTab(rl, completer);
      return;
    }
    return original(s, key);
  };
}

interface KeyMeta {
  name?: string;
  shift?: boolean;
  ctrl?: boolean;
  meta?: boolean;
}

function handleTab(rl: readline.Interface, completer: Completer): void {
  const internal = rl as unknown as {
    line: string;
    cursor: number;
    _refreshLine?: () => void;
    getPrompt?: () => string;
  };
  const line = internal.line;
  const cursor = internal.cursor;
  const linePrefix = line.slice(0, cursor);

  const [hits, completeOn] = completer(linePrefix);
  if (hits.length === 0) return;

  const lcp = longestCommonPrefix(hits);

  if (lcp.length > completeOn.length) {
    const insert = lcp.slice(completeOn.length);
    internal.line = line.slice(0, cursor) + insert + line.slice(cursor);
    internal.cursor = cursor + insert.length;
    internal._refreshLine?.();
    return;
  }

  if (hits.length === 1) return;

  const width = (process.stdout as unknown as { columns?: number }).columns ?? 80;
  process.stdout.write("\n" + formatMatchesGrid(hits, width) + "\n");
  if (typeof internal._refreshLine === "function") {
    internal._refreshLine();
  } else {
    const prompt = internal.getPrompt ? internal.getPrompt() : "";
    process.stdout.write(prompt + line);
    if (cursor < line.length) {
      readline.moveCursor(process.stdout, cursor - line.length, 0);
    }
  }
}

export function longestCommonPrefix(strs: readonly string[]): string {
  if (strs.length === 0) return "";
  let prefix = strs[0]!;
  for (let i = 1; i < strs.length; i++) {
    while (!strs[i]!.startsWith(prefix)) {
      prefix = prefix.slice(0, -1);
      if (prefix.length === 0) return "";
    }
  }
  return prefix;
}

export function formatMatchesGrid(
  matches: readonly string[],
  terminalWidth: number
): string {
  if (matches.length === 0) return "";
  const padding = 2;
  const maxLen = Math.max(...matches.map((m) => m.length)) + padding;
  const cols = Math.max(1, Math.floor(terminalWidth / maxLen));
  const rows: string[] = [];
  for (let i = 0; i < matches.length; i += cols) {
    const row = matches.slice(i, i + cols);
    rows.push(row.map((m) => m.padEnd(maxLen)).join("").trimEnd());
  }
  return rows.join("\n");
}
