import * as readline from "node:readline";
import { type Catalog, findTableByRef, formatBanner, loadCatalog } from "./catalog.ts";
import { classifyContext, parseFromAliases } from "./completion.ts";
import { renderTable } from "./format.ts";
import { appendHistory, defaultHistoryPath, loadHistory } from "./history.ts";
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
  "\\q", "\\quit", "\\?", "\\l", "\\d", "\\dt", "\\dn", "\\du",
  "\\refresh", "\\timing", "\\x",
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
  let client: ReplClient;
  try {
    client = await openClient(resolved.conn, resolved.password, resolved.overrides);
  } catch (e) {
    process.stderr.write(`dbenv: ${(e as Error).message}\n`);
    return 2;
  }

  let catalog: Catalog;
  try {
    catalog = await loadCatalog(client);
  } catch (e) {
    process.stderr.write(
      `dbenv: warning: failed to load table catalog (${(e as Error).message}); ` +
        `tab completion for table names will be unavailable until \\refresh\n`
    );
    catalog = { driver: client.driver, database: client.database, tables: [] };
  }
  process.stdout.write(formatBanner(resolved, catalog));

  const dbLabel = shortDb(client.database);
  const opts: ReplOptions = { timing: false, expanded: false };

  const histPath = defaultHistoryPath();
  const history = loadHistory(histPath);

  let buffer = "";

  const completer = (line: string): [string[], string] => {
    // Combine the buffered prior lines with the in-progress line so that
    // context detection works across multi-line statements.
    const fullLine = buffer.length > 0 ? `${buffer}\n${line}` : line;
    const ctx = classifyContext(fullLine);

    if (ctx.kind === "meta") {
      const hits = META_COMMANDS.filter((c) => c.startsWith(ctx.prefix));
      return [hits.length > 0 ? hits : [...META_COMMANDS], ctx.prefix];
    }

    if (ctx.kind === "table" && catalog.tables.length > 0) {
      const lower = ctx.prefix.toLowerCase();
      const candidates = uniqueTableCandidates(catalog);
      const hits = candidates.filter((n) => n.toLowerCase().startsWith(lower));
      return [hits, ctx.prefix];
    }

    if (ctx.kind === "column" && catalog.tables.length > 0) {
      const aliases = parseFromAliases(fullLine);
      const target = aliases.get(ctx.identifier.toLowerCase()) ?? ctx.identifier;
      const table = findTableByRef(catalog, target);
      if (table) {
        const lower = ctx.prefix.toLowerCase();
        const hits = table.columns
          .map((c) => c.name)
          .filter((n) => n.toLowerCase().startsWith(lower));
        return [hits, ctx.prefix];
      }
      // Identifier doesn't resolve to a known table — fall through to keyword.
    }

    if (ctx.prefix.length === 0) return [[], ctx.prefix];
    const lower = ctx.prefix.toLowerCase();
    const hits = SQL_KEYWORDS.filter((k) => k.startsWith(lower));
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
        } else if (r.kind === "refresh") {
          try {
            catalog = await loadCatalog(client);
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
        process.stdout.write(renderTable(result.rows, result.columns));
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

function uniqueTableCandidates(catalog: Catalog): string[] {
  const set = new Set<string>();
  for (const t of catalog.tables) {
    if (t.name) set.add(t.name);
    if (t.qualified) set.add(t.qualified);
  }
  return [...set];
}
