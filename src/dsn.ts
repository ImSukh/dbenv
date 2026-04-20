import type { Connection } from "./config.ts";
import type { DbenvFile } from "./dbenv-file.ts";
import { DbenvError } from "./errors.ts";

export interface BuildDsnInput {
  name: string;
  conn: Connection;
  password: string | null;
  overrides?: DbenvFile;
}

export interface BuildDsnResult {
  dsn: string;
  preScripts: string[];
}

export function buildDsn(input: BuildDsnInput): BuildDsnResult {
  const { conn, overrides } = input;
  const password = input.password ?? "";
  const preScripts: string[] = [];

  switch (conn.driver) {
    case "sqlite3":
    case "sqlite": {
      const dbPath = conn.database ?? conn.host;
      if (!dbPath) throw new DbenvError(`connection '${input.name}': sqlite3 requires 'database' (path)`);
      return { dsn: `sqlite3://${dbPath}`, preScripts };
    }
    case "postgres":
    case "postgresql": {
      const query = new URLSearchParams();
      if (conn.sslmode) query.set("sslmode", conn.sslmode);
      mergeParams(query, conn.params);
      if (overrides?.schema) query.set("search_path", overrides.schema);
      if (overrides?.search_path) query.set("search_path", overrides.search_path);
      if (overrides?.role) preScripts.push(`SET ROLE ${quoteIdent(overrides.role)}`);
      const dsn = joinUrl("postgres", conn, password, query);
      return { dsn, preScripts };
    }
    case "mysql":
    case "mariadb": {
      const query = new URLSearchParams();
      mergeParams(query, conn.params);
      const dsn = joinUrl("mysql", conn, password, query);
      return { dsn, preScripts };
    }
    case "mssql":
    case "sqlserver": {
      const query = new URLSearchParams();
      if (conn.database) query.set("database", conn.database);
      mergeParams(query, conn.params);
      const dsn = joinUrl("sqlserver", { ...conn, database: undefined }, password, query);
      return { dsn, preScripts };
    }
    default: {
      const query = new URLSearchParams();
      mergeParams(query, conn.params);
      const dsn = joinUrl(conn.driver, conn, password, query);
      return { dsn, preScripts };
    }
  }
}

export function maskDsn(dsn: string): string {
  return dsn.replace(/(:\/\/[^:@/]*:)([^@]+)(@)/, "$1***$3");
}

function joinUrl(scheme: string, conn: Connection, password: string, query: URLSearchParams): string {
  const user = conn.user ?? "";
  const host = conn.host ?? "localhost";
  const port = conn.port ? `:${conn.port}` : "";
  const db = conn.database ? `/${encodeURIComponent(conn.database)}` : "";
  const auth = user.length > 0
    ? `${encodeURIComponent(user)}${password.length > 0 ? `:${encodeURIComponent(password)}` : ""}@`
    : "";
  const qs = query.toString();
  const tail = qs.length > 0 ? `?${qs}` : "";
  return `${scheme}://${auth}${host}${port}${db}${tail}`;
}

function mergeParams(query: URLSearchParams, params: Record<string, string> | undefined): void {
  if (!params) return;
  for (const [k, v] of Object.entries(params)) query.set(k, v);
}

function quoteIdent(ident: string): string {
  if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(ident)) {
    throw new DbenvError(`invalid SQL identifier '${ident}'`);
  }
  return `"${ident}"`;
}
