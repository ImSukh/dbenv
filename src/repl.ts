import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname } from "node:path";
import * as readline from "node:readline";
import { renderTable } from "./format.ts";
import { dispatchMeta, parseMetaCommand } from "./meta.ts";
import type { ResolvedConnection } from "./resolve.ts";
import { isStatementComplete, openClient, type ReplClient } from "./sql.ts";

const SQL_KEYWORDS = [
  "select", "from", "where", "and", "or", "not", "in", "is", "null",
  "insert", "into", "values", "update", "set", "delete",
  "create", "table", "index", "view", "drop", "alter", "add", "column",
  "join", "left", "right", "inner", "outer", "on", "using",
  "group", "by", "order", "limit", "offset", "having", "distinct",
  "case", "when", "then", "else", "end",
  "begin", "commit", "rollback", "savepoint",
  "with", "as", "union", "all", "intersect", "except",
  "primary", "key", "foreign", "references", "unique", "default",
  "true", "false", "asc", "desc", "between", "like", "ilike",
  "explain", "analyze", "show", "use",
] as const;

const META_COMMANDS = [
  "\\q", "\\quit", "\\?", "\\l", "\\d", "\\dt", "\\dn", "\\du", "\\timing", "\\x",
] as const;

interface ReplOptions {
  timing: boolean;
  expanded: boolean;
}

function historyPath(): string {
  const xdgData = process.env.XDG_DATA_HOME;
  const base = xdgData && xdgData.length > 0 ? xdgData : `${homedir()}/.local/share`;
  return `${base}/dbenv/history`;
}

function loadHistory(path: string): string[] {
  try {
    const text = readFileSync(path, "utf8");
    return text.split("\n").filter((l) => l.length > 0);
  } catch {
    return [];
  }
}

function appendHistory(path: string, line: string): void {
  try {
    mkdirSync(dirname(path), { recursive: true });
    appendFileSync(path, line + "\n", { mode: 0o600 });
  } catch {
    /* best effort */
  }
}

function renderResult(rows: Array<Record<string, unknown>>, columns: string[]): string {
  return renderTable(rows, columns);
}

function shortDb(name: string | undefined): string {
  if (!name) return "db";
  return name.length > 12 ? name.slice(0, 12) : name;
}

export async function runReplLoop(resolved: ResolvedConnection): Promise<number> {
  let client: ReplClient;
  try {
    client = await openClient(resolved.conn, resolved.password, resolved.overrides);
  } catch (e) {
    process.stderr.write(`dbenv: ${(e as Error).message}\n`);
    return 2;
  }

  const dbLabel = shortDb(client.database);
  const opts: ReplOptions = { timing: false, expanded: false };

  const histPath = historyPath();
  const history = loadHistory(histPath);

  const completer = (line: string): [string[], string] => {
    const m = line.match(/(\S*)$/);
    const token = m?.[1] ?? "";
    if (token.startsWith("\\")) {
      const hits = META_COMMANDS.filter((c) => c.startsWith(token));
      return [hits.length > 0 ? hits : [...META_COMMANDS], token];
    }
    if (token.length === 0) return [[], token];
    const lower = token.toLowerCase();
    const hits = SQL_KEYWORDS.filter((k) => k.startsWith(lower));
    return [hits, token];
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

  let buffer = "";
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
        const r = dispatchMeta(client.driver, meta);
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
        }
        recordHistory(line.trim());
        rl.prompt();
        return;
      }

      buffer += (buffer.length === 0 ? "" : "\n") + line;
      if (!isStatementComplete(buffer)) {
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
        const result = await client.runStatement(sqlText);
        process.stdout.write(renderResult(result.rows, result.columns));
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

  await client.close();
  return exitCode;
}
