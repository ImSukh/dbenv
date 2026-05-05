import type { ResolvedConnection } from "./resolve.ts";
import type { ReplClient } from "./sql.ts";

export interface ColumnRef {
  name: string;
  type: string;
  nullable: boolean;
}

export interface TableRef {
  schema: string;
  name: string;
  /** "schema.name" — fully qualified, used for both display and completion. */
  qualified: string;
  columns: ColumnRef[];
}

export interface Catalog {
  driver: "postgres" | "mysql";
  database: string | undefined;
  tables: TableRef[];
}

export async function loadCatalog(client: ReplClient): Promise<Catalog> {
  const sql = catalogQuery(client.driver);
  const result = await client.runStatement(sql);
  const tables = groupColumnsByTable(result.rows);
  return { driver: client.driver, database: client.database, tables };
}

function catalogQuery(driver: "postgres" | "mysql"): string {
  if (driver === "postgres") {
    return (
      "SELECT c.table_schema AS schema, c.table_name AS name, " +
      "c.column_name AS column_name, c.data_type AS data_type, " +
      "c.is_nullable AS is_nullable " +
      "FROM information_schema.columns c " +
      "JOIN information_schema.tables t " +
      "ON t.table_schema = c.table_schema AND t.table_name = c.table_name " +
      "WHERE c.table_schema NOT IN ('pg_catalog','information_schema') " +
      "AND t.table_type = 'BASE TABLE' " +
      "ORDER BY c.table_schema, c.table_name, c.ordinal_position"
    );
  }
  return (
    "SELECT table_schema AS `schema`, table_name AS `name`, " +
    "column_name AS column_name, data_type AS data_type, " +
    "is_nullable AS is_nullable " +
    "FROM information_schema.columns " +
    "WHERE table_schema = DATABASE() " +
    "ORDER BY table_schema, table_name, ordinal_position"
  );
}

export function groupColumnsByTable(
  rows: ReadonlyArray<Record<string, unknown>>
): TableRef[] {
  const order: string[] = [];
  const map = new Map<string, TableRef>();
  for (const row of rows) {
    const schema = String(row.schema ?? "");
    const name = String(row.name ?? "");
    const qualified = schema ? `${schema}.${name}` : name;
    let table = map.get(qualified);
    if (!table) {
      table = { schema, name, qualified, columns: [] };
      map.set(qualified, table);
      order.push(qualified);
    }
    const columnName = row.column_name;
    if (columnName !== undefined && columnName !== null) {
      table.columns.push({
        name: String(columnName),
        type: String(row.data_type ?? ""),
        nullable: String(row.is_nullable ?? "YES").toUpperCase() === "YES",
      });
    }
  }
  return order.map((q) => map.get(q)!);
}

/**
 * Resolve a table reference (either "schema.name" or bare "name") to its
 * TableRef in the catalog. For bare names, prefers the postgres `public`
 * schema if the name is ambiguous across schemas.
 */
export function findTableByRef(
  catalog: Catalog,
  ref: string
): TableRef | undefined {
  if (ref.includes(".")) {
    const lower = ref.toLowerCase();
    return catalog.tables.find((t) => t.qualified.toLowerCase() === lower);
  }
  const lower = ref.toLowerCase();
  const candidates = catalog.tables.filter(
    (t) => t.name.toLowerCase() === lower
  );
  if (candidates.length === 0) return undefined;
  return candidates.find((t) => t.schema === "public") ?? candidates[0];
}

const WIDTH = 60;
const MAX_TABLES_SHOWN = 12;

export function formatBanner(resolved: ResolvedConnection, catalog: Catalog): string {
  const { name, conn } = resolved;
  const lines: string[] = [];

  lines.push(topLine(` ${name} (${conn.driver}) `));

  const hostport = conn.host
    ? `${conn.host}${conn.port ? `:${conn.port}` : ""}`
    : "(no host)";
  lines.push(boxLine(`host:      ${hostport}`));
  if (conn.database) lines.push(boxLine(`database:  ${conn.database}`));
  if (conn.user) lines.push(boxLine(`user:      ${conn.user}`));

  lines.push(midLine(` tables (${catalog.tables.length}) `));

  if (catalog.tables.length === 0) {
    lines.push(boxLine("(no tables in default schema)"));
  } else {
    const shown = catalog.tables.slice(0, MAX_TABLES_SHOWN);
    for (const t of shown) lines.push(boxLine(t.qualified));
    if (catalog.tables.length > MAX_TABLES_SHOWN) {
      const more = catalog.tables.length - MAX_TABLES_SHOWN;
      lines.push(boxLine(`... ${more} more (\\dt to list all)`));
    }
  }

  lines.push(botLine());
  lines.push(`type \\? for help, \\refresh to reload tables, \\q to quit`);
  return lines.join("\n") + "\n";
}

function topLine(title: string): string {
  return `┌─${title}${dashes(WIDTH - 3 - title.length)}┐`;
}

function midLine(label: string): string {
  return `├─${label}${dashes(WIDTH - 3 - label.length)}┤`;
}

function botLine(): string {
  return `└${dashes(WIDTH - 2)}┘`;
}

function boxLine(content: string): string {
  const inner = WIDTH - 4;
  const truncated =
    content.length > inner ? content.slice(0, inner - 1) + "…" : content;
  return `│ ${truncated.padEnd(inner)} │`;
}

function dashes(n: number): string {
  return "─".repeat(Math.max(0, n));
}
