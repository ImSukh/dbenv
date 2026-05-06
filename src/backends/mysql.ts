import type { Catalog } from "../catalog.ts";
import { groupColumnsByTable } from "../catalog.ts";
import type { Connection } from "../config.ts";
import type { DbenvFile } from "../dbenv-file.ts";
import { execBunSql, openBunSqlSession } from "./bunSql.ts";
import { buildConnection, parseParams, parseSqlNetworkFields } from "./parse-utils.ts";
import { isStatementComplete, splitStatements, SQL_KEYWORDS } from "./sqlDefaults.ts";
import type { Backend, BackendSession, MetaResolution, Result, ResolvedSecret } from "./types.ts";

const DRIVER_ID = "mysql";
const ALIASES = ["mariadb"] as const;

function validate(name: string, entry: Record<string, unknown>): Connection {
  const fields = parseSqlNetworkFields(name, entry);
  const params = parseParams(name, entry.params);
  return buildConnection(DRIVER_ID, fields, params);
}

function passwordOf(secret: ResolvedSecret): string | null {
  return secret.kind === "password" ? secret.value : null;
}

async function execute(
  conn: Connection,
  secret: ResolvedSecret,
  overrides: DbenvFile,
  text: string
): Promise<Result> {
  return execBunSql(conn, passwordOf(secret), overrides, text, "mysql");
}

async function openSession(
  conn: Connection,
  secret: ResolvedSecret,
  overrides: DbenvFile
): Promise<BackendSession> {
  return openBunSqlSession(conn, passwordOf(secret), overrides, "mysql");
}

function formatConnectionTarget(
  conn: Connection,
  secret: ResolvedSecret,
  opts: { showSecret: boolean }
): { dsn: string; json: Record<string, unknown> } {
  const password = passwordOf(secret);
  const user = conn.user ?? "";
  const host = conn.host ?? "localhost";
  const port = conn.port ? `:${conn.port}` : "";
  const db = conn.database ? `/${encodeURIComponent(conn.database)}` : "";
  const pwPart =
    password !== null && password.length > 0
      ? `:${opts.showSecret ? encodeURIComponent(password) : "***"}`
      : "";
  const auth = user.length > 0 ? `${encodeURIComponent(user)}${pwPart}@` : "";
  const params = new URLSearchParams();
  if (conn.params) for (const [k, v] of Object.entries(conn.params)) params.set(k, v);
  const qs = params.toString();
  const tail = qs.length > 0 ? `?${qs}` : "";
  const dsn = `mysql://${auth}${host}${port}${db}${tail}`;

  const json: Record<string, unknown> = {
    driver: conn.driver,
    host: conn.host ?? null,
    port: conn.port ?? null,
    user: conn.user ?? null,
    database: conn.database ?? null,
    has_password: password !== null,
    dsn,
  };
  return { dsn, json };
}

const metaCommands: Record<string, (args: string[]) => MetaResolution> = {
  "\\l": () => ({ kind: "query", sql: "SHOW DATABASES" }),
  "\\dt": () => ({ kind: "query", sql: listTablesSql() }),
  "\\d": (args) => {
    const name = args[0];
    if (name === undefined) return { kind: "query", sql: listTablesSql() };
    const safe = name.replace(/[^A-Za-z0-9_$.]/g, "");
    return { kind: "query", sql: `DESCRIBE \`${safe}\`` };
  },
  "\\dn": () => ({ kind: "query", sql: "SHOW DATABASES" }),
  "\\du": () => ({
    kind: "query",
    sql: "SELECT user, host FROM mysql.user ORDER BY user, host",
  }),
};

function listTablesSql(): string {
  return (
    "SELECT table_schema AS `schema`, table_name AS `name` FROM information_schema.tables " +
    "WHERE table_schema = DATABASE() ORDER BY table_name"
  );
}

async function loadCatalog(session: BackendSession): Promise<Catalog> {
  const sql =
    "SELECT table_schema AS `schema`, table_name AS `name`, " +
    "column_name AS column_name, data_type AS data_type, " +
    "is_nullable AS is_nullable " +
    "FROM information_schema.columns " +
    "WHERE table_schema = DATABASE() " +
    "ORDER BY table_schema, table_name, ordinal_position";
  const result = await session.runStatement(sql);
  return {
    driver: DRIVER_ID,
    database: session.database,
    tables: groupColumnsByTable(result.rows),
  };
}

export const mysqlBackend: Backend = {
  id: DRIVER_ID,
  aliases: ALIASES,
  label: "MySQL",
  credentialKind: { kind: "password" },

  validate,
  execute,
  openSession,
  formatConnectionTarget,

  splitStatements,
  isInputComplete: isStatementComplete,
  keywords: SQL_KEYWORDS,
  loadCatalog,
  metaCommands,

  addPromptSpec: {
    fields: [
      {
        key: "host",
        prompt: "host [localhost]: ",
        default: "localhost",
        flags: ["host"],
      },
      {
        key: "port",
        prompt: "port [3306]: ",
        default: "3306",
        flags: ["port"],
      },
      {
        key: "user",
        prompt: "user: ",
        flags: ["user"],
      },
      {
        key: "database",
        prompt: "database: ",
        flags: ["database", "db"],
      },
    ],
    secret: { mode: "password", prompt: "password for {name}: " },
  },
};
