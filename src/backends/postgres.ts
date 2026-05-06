import type { Catalog } from "../catalog.ts";
import { groupColumnsByTable } from "../catalog.ts";
import type { Connection } from "../config.ts";
import type { DbenvFile } from "../dbenv-file.ts";
import { execBunSql, openBunSqlSession } from "./bunSql.ts";
import { buildConnection, parseParams, parseSqlNetworkFields } from "./parse-utils.ts";
import { isStatementComplete, splitStatements, SQL_KEYWORDS } from "./sqlDefaults.ts";
import type { Backend, BackendSession, MetaResolution, Result, ResolvedSecret } from "./types.ts";

const DRIVER_ID = "postgres";
const ALIASES = ["postgresql", "pg"] as const;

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
  return execBunSql(conn, passwordOf(secret), overrides, text, "postgres");
}

async function openSession(
  conn: Connection,
  secret: ResolvedSecret,
  overrides: DbenvFile
): Promise<BackendSession> {
  return openBunSqlSession(conn, passwordOf(secret), overrides, "postgres");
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
  if (conn.sslmode) params.set("sslmode", conn.sslmode);
  if (conn.params) for (const [k, v] of Object.entries(conn.params)) params.set(k, v);
  const qs = params.toString();
  const tail = qs.length > 0 ? `?${qs}` : "";
  const dsn = `postgres://${auth}${host}${port}${db}${tail}`;

  const json: Record<string, unknown> = {
    driver: conn.driver,
    host: conn.host ?? null,
    port: conn.port ?? null,
    user: conn.user ?? null,
    database: conn.database ?? null,
    sslmode: conn.sslmode ?? null,
    has_password: password !== null,
    dsn,
  };
  return { dsn, json };
}

const metaCommands: Record<string, (args: string[]) => MetaResolution> = {
  "\\l": () => ({
    kind: "query",
    sql: "SELECT datname AS name FROM pg_database WHERE datistemplate = false ORDER BY datname",
  }),
  "\\dt": () => ({ kind: "query", sql: listTablesSql() }),
  "\\d": (args) => {
    const name = args[0];
    if (name === undefined) return { kind: "query", sql: listTablesSql() };
    return { kind: "query", sql: describeSql(name) };
  },
  "\\dn": () => ({
    kind: "query",
    sql:
      "SELECT nspname AS name FROM pg_namespace " +
      "WHERE nspname NOT LIKE 'pg_%' AND nspname <> 'information_schema' " +
      "ORDER BY nspname",
  }),
  "\\du": () => ({
    kind: "query",
    sql: "SELECT rolname AS name, rolsuper AS super, rolcanlogin AS can_login FROM pg_roles ORDER BY rolname",
  }),
};

function listTablesSql(): string {
  return (
    "SELECT schemaname AS schema, tablename AS name FROM pg_tables " +
    "WHERE schemaname NOT IN ('pg_catalog','information_schema') " +
    "ORDER BY schemaname, tablename"
  );
}

function describeSql(name: string): string {
  // Strip optional schema prefix for the simple case: schema.table
  const safe = name.replace(/[^A-Za-z0-9_$.]/g, "");
  const [schema, rel] = safe.includes(".") ? safe.split(".", 2) : [null, safe];
  const schemaClause = schema
    ? `AND n.nspname = '${schema}'`
    : "AND n.nspname NOT IN ('pg_catalog','information_schema')";
  return (
    "SELECT a.attname AS column_name, " +
    "format_type(a.atttypid, a.atttypmod) AS type, " +
    "NOT a.attnotnull AS nullable " +
    "FROM pg_attribute a " +
    "JOIN pg_class c ON c.oid = a.attrelid " +
    "JOIN pg_namespace n ON n.oid = c.relnamespace " +
    `WHERE c.relname = '${rel}' ${schemaClause} ` +
    "AND a.attnum > 0 AND NOT a.attisdropped " +
    "ORDER BY a.attnum"
  );
}

async function loadCatalog(session: BackendSession): Promise<Catalog> {
  const sql =
    "SELECT c.table_schema AS schema, c.table_name AS name, " +
    "c.column_name AS column_name, c.data_type AS data_type, " +
    "c.is_nullable AS is_nullable " +
    "FROM information_schema.columns c " +
    "JOIN information_schema.tables t " +
    "ON t.table_schema = c.table_schema AND t.table_name = c.table_name " +
    "WHERE c.table_schema NOT IN ('pg_catalog','information_schema') " +
    "AND t.table_type = 'BASE TABLE' " +
    "ORDER BY c.table_schema, c.table_name, c.ordinal_position";
  const result = await session.runStatement(sql);
  return {
    driver: DRIVER_ID,
    database: session.database,
    tables: groupColumnsByTable(result.rows),
  };
}

export const postgresBackend: Backend = {
  id: DRIVER_ID,
  aliases: ALIASES,
  label: "PostgreSQL",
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
        prompt: "port [5432]: ",
        default: "5432",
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
      {
        key: "sslmode",
        prompt: "sslmode [require]: ",
        default: "require",
        flags: ["sslmode"],
      },
    ],
    secret: { mode: "password", prompt: "password for {name}: " },
  },
};
