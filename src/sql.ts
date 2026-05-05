import { SQL } from "bun";
import type { Connection } from "./config.ts";
import type { DbenvFile } from "./dbenv-file.ts";
import { defaultPort, type SupportedDriver } from "./drivers.ts";
import { DbenvError } from "./errors.ts";

export interface ExecResult {
  rows: Array<Record<string, unknown>>;
  columns: string[];
}

export interface BunSqlOptions {
  adapter: SupportedDriver;
  hostname: string;
  port: number;
  username?: string;
  password?: string;
  database?: string;
  tls?: boolean | { rejectUnauthorized: boolean; ca?: Uint8Array };
}

export function toBunSqlOptions(conn: Connection, password: string | null): BunSqlOptions {
  const adapter = conn.driver;
  const opts: BunSqlOptions = {
    adapter,
    hostname: conn.host ?? "localhost",
    port: conn.port ?? defaultPort(adapter),
  };
  if (conn.user) opts.username = conn.user;
  if (password !== null) opts.password = password;
  if (conn.database) opts.database = conn.database;
  if (adapter === "postgres" && conn.sslmode !== undefined) {
    opts.tls = mapSslmode(conn.sslmode);
  }
  return opts;
}

function mapSslmode(sslmode: string): BunSqlOptions["tls"] {
  switch (sslmode) {
    case "disable":
      return false;
    case "prefer":
    case "require":
      return true;
    case "verify-ca":
    case "verify-full":
      return { rejectUnauthorized: true };
    case "allow":
      throw new DbenvError(
        "sslmode 'allow' is not supported by Bun.sql. " +
          "use one of: disable, prefer, require, verify-ca, verify-full"
      );
    default:
      throw new DbenvError(
        `unknown sslmode '${sslmode}'. ` +
          "use one of: disable, prefer, require, verify-ca, verify-full"
      );
  }
}

export function buildPreStatements(conn: Connection, overrides: DbenvFile): string[] {
  const stmts: string[] = [];
  if (conn.driver === "postgres") {
    if (overrides.search_path !== undefined) {
      stmts.push(`SET search_path TO ${overrides.search_path}`);
    } else if (overrides.schema !== undefined) {
      stmts.push(`SET search_path TO ${quoteIdentPg(overrides.schema)}`);
    }
    if (overrides.role !== undefined) {
      stmts.push(`SET ROLE ${quoteIdentPg(overrides.role)}`);
    }
  } else {
    if (overrides.search_path !== undefined) {
      throw new DbenvError(
        "search_path override is postgres-only; mysql connections do not support it"
      );
    }
    if (overrides.role !== undefined) {
      throw new DbenvError(
        "role override is postgres-only; mysql connections do not support it"
      );
    }
    if (overrides.schema !== undefined) {
      stmts.push(`USE ${quoteIdentMysql(overrides.schema)}`);
    }
  }
  return stmts;
}

const IDENT_RE = /^[A-Za-z_][A-Za-z0-9_$]*$/;

export function quoteIdentPg(ident: string): string {
  if (!IDENT_RE.test(ident)) {
    throw new DbenvError(
      `invalid SQL identifier '${ident}': must match [A-Za-z_][A-Za-z0-9_$]*`
    );
  }
  return `"${ident}"`;
}

export function quoteIdentMysql(ident: string): string {
  if (!IDENT_RE.test(ident)) {
    throw new DbenvError(
      `invalid SQL identifier '${ident}': must match [A-Za-z_][A-Za-z0-9_$]*`
    );
  }
  return "`" + ident + "`";
}

export interface SplitResult {
  statements: string[];
  trailing: string;
}

export function splitStatements(text: string): SplitResult {
  const statements: string[] = [];
  let start = 0;
  let i = 0;
  type State = "default" | "sq" | "dq" | "bt" | "lc" | "bc";
  let state: State = "default";
  let dollarTag: string | null = null;

  while (i < text.length) {
    const c = text[i]!;
    const next = text[i + 1];

    if (dollarTag !== null) {
      const close = `$${dollarTag}$`;
      if (text.startsWith(close, i)) {
        i += close.length;
        dollarTag = null;
        continue;
      }
      i++;
      continue;
    }

    if (state === "sq") {
      if (c === "'") {
        if (next === "'") {
          i += 2;
          continue;
        }
        state = "default";
      }
      i++;
      continue;
    }
    if (state === "dq") {
      if (c === '"') {
        if (next === '"') {
          i += 2;
          continue;
        }
        state = "default";
      }
      i++;
      continue;
    }
    if (state === "bt") {
      if (c === "`") state = "default";
      i++;
      continue;
    }
    if (state === "lc") {
      if (c === "\n") state = "default";
      i++;
      continue;
    }
    if (state === "bc") {
      if (c === "*" && next === "/") {
        state = "default";
        i += 2;
        continue;
      }
      i++;
      continue;
    }

    // default state
    if (c === "'") {
      state = "sq";
      i++;
      continue;
    }
    if (c === '"') {
      state = "dq";
      i++;
      continue;
    }
    if (c === "`") {
      state = "bt";
      i++;
      continue;
    }
    if (c === "-" && next === "-") {
      state = "lc";
      i += 2;
      continue;
    }
    if (c === "/" && next === "*") {
      state = "bc";
      i += 2;
      continue;
    }
    if (c === "$") {
      const m = text.slice(i).match(/^\$([A-Za-z_][A-Za-z0-9_]*)?\$/);
      if (m) {
        dollarTag = m[1] ?? "";
        i += m[0].length;
        continue;
      }
    }
    if (c === ";") {
      statements.push(text.slice(start, i + 1));
      i++;
      start = i;
      continue;
    }
    i++;
  }

  return { statements, trailing: text.slice(start) };
}

export function isStatementComplete(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed.length === 0) return false;
  const { statements, trailing } = splitStatements(text);
  return statements.length > 0 && trailing.trim().length === 0;
}

function toRowsAndColumns(result: unknown): ExecResult {
  if (!Array.isArray(result)) {
    return { rows: [], columns: [] };
  }
  const rows = result as Array<Record<string, unknown>>;
  const columns = rows.length > 0 ? Object.keys(rows[0]!) : [];
  return { rows, columns };
}

function asDbenvError(e: unknown, code: string, exitCode: number): DbenvError {
  const msg = e instanceof Error ? e.message : String(e);
  return new DbenvError(msg, { code, exitCode });
}

async function safeClose(client: SQL): Promise<void> {
  try {
    await client.close({ timeout: 0 });
  } catch {
    /* best effort */
  }
}

function safeRelease(reserved: { release(): void }): void {
  try {
    reserved.release();
  } catch {
    /* best effort */
  }
}

async function runPreStatements(client: SQL, stmts: string[]): Promise<void> {
  for (const s of stmts) {
    try {
      await client.unsafe(s).simple();
    } catch (e) {
      throw asDbenvError(e, "E_SQL_PRE", 1);
    }
  }
}

type SqlOptionsArg = ConstructorParameters<typeof SQL>[0];

export async function exec(
  conn: Connection,
  password: string | null,
  overrides: DbenvFile,
  sqlText: string
): Promise<ExecResult> {
  const opts = toBunSqlOptions(conn, password);
  const pre = buildPreStatements(conn, overrides);
  const client = new SQL(opts as SqlOptionsArg);
  try {
    try {
      await client.connect();
    } catch (e) {
      throw asDbenvError(e, "E_SQL_CONNECT", 2);
    }
    await runPreStatements(client, pre);
    try {
      const result = await client.unsafe(sqlText).simple();
      return toRowsAndColumns(result);
    } catch (e) {
      throw asDbenvError(e, "E_SQL_QUERY", 1);
    }
  } finally {
    try {
      await client.close({ timeout: 0 });
    } catch {
      /* best effort */
    }
  }
}

export async function execScript(
  conn: Connection,
  password: string | null,
  overrides: DbenvFile,
  script: string
): Promise<ExecResult> {
  return exec(conn, password, overrides, script);
}

export interface ReplClient {
  driver: SupportedDriver;
  database: string | undefined;
  runStatement(sqlText: string): Promise<ExecResult>;
  close(): Promise<void>;
}

export async function openClient(
  conn: Connection,
  password: string | null,
  overrides: DbenvFile
): Promise<ReplClient> {
  const opts = toBunSqlOptions(conn, password);
  const pre = buildPreStatements(conn, overrides);
  const client = new SQL(opts as SqlOptionsArg);
  try {
    await client.connect();
  } catch (e) {
    await safeClose(client);
    throw asDbenvError(e, "E_SQL_CONNECT", 2);
  }
  const reserved = await client.reserve().catch(async (e) => {
    await safeClose(client);
    throw asDbenvError(e, "E_SQL_CONNECT", 2);
  });
  try {
    for (const s of pre) {
      await reserved.unsafe(s).simple();
    }
  } catch (e) {
    safeRelease(reserved);
    await safeClose(client);
    throw asDbenvError(e, "E_SQL_PRE", 1);
  }
  return {
    driver: conn.driver,
    database: conn.database,
    async runStatement(sqlText: string): Promise<ExecResult> {
      const result = await reserved.unsafe(sqlText).simple();
      return toRowsAndColumns(result);
    },
    async close(): Promise<void> {
      safeRelease(reserved);
      await safeClose(client);
    },
  };
}
