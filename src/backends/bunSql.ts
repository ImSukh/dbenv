import { SQL } from "bun";
import type { Connection } from "../config.ts";
import type { DbenvFile } from "../dbenv-file.ts";
import { DbenvError } from "../errors.ts";
import { quoteIdentMysql, quoteIdentPg } from "./sqlDefaults.ts";
import type { BackendSession, Result } from "./types.ts";

export type SqlAdapter = "postgres" | "mysql";

export interface BunSqlOptions {
  adapter: SqlAdapter;
  hostname: string;
  port: number;
  username?: string;
  password?: string;
  database?: string;
  tls?: boolean | { rejectUnauthorized: boolean; ca?: Uint8Array };
}

export function defaultPort(adapter: SqlAdapter): number {
  return adapter === "postgres" ? 5432 : 3306;
}

export function toBunSqlOptions(
  conn: Connection,
  password: string | null,
  adapter: SqlAdapter
): BunSqlOptions {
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

export function buildPreStatements(
  adapter: SqlAdapter,
  overrides: DbenvFile
): string[] {
  const stmts: string[] = [];
  if (adapter === "postgres") {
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

function toResult(raw: unknown): Result {
  if (!Array.isArray(raw)) {
    return { shape: "empty", rows: [], columns: [] };
  }
  const rows = raw as Array<Record<string, unknown>>;
  const columns = rows.length > 0 ? Object.keys(rows[0]!) : [];
  return { shape: "rows", rows, columns };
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

/** One-shot exec via Bun.sql: connect, run pre-statements, run text, close. */
export async function execBunSql(
  conn: Connection,
  password: string | null,
  overrides: DbenvFile,
  text: string,
  adapter: SqlAdapter
): Promise<Result> {
  const opts = toBunSqlOptions(conn, password, adapter);
  const pre = buildPreStatements(adapter, overrides);
  const client = new SQL(opts as SqlOptionsArg);
  try {
    try {
      await client.connect();
    } catch (e) {
      throw asDbenvError(e, "E_SQL_CONNECT", 2);
    }
    await runPreStatements(client, pre);
    try {
      const result = await client.unsafe(text).simple();
      return toResult(result);
    } catch (e) {
      throw asDbenvError(e, "E_SQL_QUERY", 1);
    }
  } finally {
    await safeClose(client);
  }
}

/** Open a stateful REPL session backed by a reserved Bun.sql connection. */
export async function openBunSqlSession(
  conn: Connection,
  password: string | null,
  overrides: DbenvFile,
  adapter: SqlAdapter
): Promise<BackendSession> {
  const opts = toBunSqlOptions(conn, password, adapter);
  const pre = buildPreStatements(adapter, overrides);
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
    database: conn.database,
    async runStatement(text: string): Promise<Result> {
      const result = await reserved.unsafe(text).simple();
      return toResult(result);
    },
    async close(): Promise<void> {
      safeRelease(reserved);
      await safeClose(client);
    },
  };
}
