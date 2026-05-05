import type { ResolvedConnection } from "./resolve.ts";
import type { ReplClient } from "./sql.ts";

export interface TableRef {
  schema: string;
  name: string;
  /** "schema.name" — fully qualified, used for both display and completion. */
  qualified: string;
}

export interface Catalog {
  driver: "postgres" | "mysql";
  database: string | undefined;
  tables: TableRef[];
}

export async function loadCatalog(client: ReplClient): Promise<Catalog> {
  const sql = catalogQuery(client.driver);
  const result = await client.runStatement(sql);
  const tables: TableRef[] = result.rows.map((r) => {
    const schema = String(r.schema ?? "");
    const name = String(r.name ?? "");
    return { schema, name, qualified: schema ? `${schema}.${name}` : name };
  });
  return { driver: client.driver, database: client.database, tables };
}

function catalogQuery(driver: "postgres" | "mysql"): string {
  if (driver === "postgres") {
    return (
      "SELECT schemaname AS schema, tablename AS name FROM pg_tables " +
      "WHERE schemaname NOT IN ('pg_catalog','information_schema') " +
      "ORDER BY schemaname, tablename"
    );
  }
  return (
    "SELECT table_schema AS `schema`, table_name AS `name` FROM information_schema.tables " +
    "WHERE table_schema = DATABASE() ORDER BY table_name"
  );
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
  const inner = WIDTH - 4; // "│ " + content + " │"
  const truncated =
    content.length > inner ? content.slice(0, inner - 1) + "…" : content;
  return `│ ${truncated.padEnd(inner)} │`;
}

function dashes(n: number): string {
  return "─".repeat(Math.max(0, n));
}
