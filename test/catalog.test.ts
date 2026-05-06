import { describe, expect, test } from "bun:test";
import { getBackend } from "../src/backends/registry.ts";
import {
  type Catalog,
  type TableRef,
  findTableByRef,
  formatBanner,
  groupColumnsByTable,
} from "../src/catalog.ts";
import type { ResolvedConnection } from "../src/resolve.ts";

function mkResolved(): ResolvedConnection {
  return {
    name: "dbenv-test",
    conn: {
      driver: "postgres",
      host: "127.0.0.1",
      port: 55432,
      user: "dbenv",
      database: "dbenv",
      sslmode: "disable",
    },
    backend: getBackend("postgres"),
    password: null,
    secret: { kind: "none" },
    overrides: { connection: "dbenv-test" },
  };
}

function mkTable(schema: string, name: string, columns: string[] = []): TableRef {
  return {
    schema,
    name,
    qualified: schema ? `${schema}.${name}` : name,
    columns: columns.map((c) => ({ name: c, type: "text", nullable: true })),
  };
}

describe("formatBanner", () => {
  test("includes connection name and driver in title", () => {
    const cat: Catalog = { driver: "postgres", database: "dbenv", tables: [] };
    const out = formatBanner(mkResolved(), cat);
    expect(out).toContain("dbenv-test");
    expect(out).toContain("(postgres)");
  });

  test("renders host:port + database + user lines", () => {
    const cat: Catalog = { driver: "postgres", database: "dbenv", tables: [] };
    const out = formatBanner(mkResolved(), cat);
    expect(out).toContain("127.0.0.1:55432");
    expect(out).toContain("database:");
    expect(out).toContain("dbenv");
    expect(out).toContain("user:");
  });

  test("shows '(no tables in default schema)' when empty", () => {
    const cat: Catalog = { driver: "postgres", database: "dbenv", tables: [] };
    const out = formatBanner(mkResolved(), cat);
    expect(out).toContain("tables (0)");
    expect(out).toContain("no tables");
  });

  test("renders qualified table names", () => {
    const cat: Catalog = {
      driver: "postgres",
      database: "dbenv",
      tables: [mkTable("public", "users"), mkTable("public", "orders")],
    };
    const out = formatBanner(mkResolved(), cat);
    expect(out).toContain("tables (2)");
    expect(out).toContain("public.users");
    expect(out).toContain("public.orders");
  });

  test("truncates table list past 12 entries with summary line", () => {
    const tables = Array.from({ length: 20 }, (_, i) =>
      mkTable("public", `t${i}`)
    );
    const cat: Catalog = { driver: "postgres", database: "dbenv", tables };
    const out = formatBanner(mkResolved(), cat);
    expect(out).toContain("tables (20)");
    expect(out).toContain("public.t0");
    expect(out).toContain("public.t11");
    expect(out).not.toContain("public.t12");
    expect(out).toContain("... 8 more");
    expect(out).toContain("\\dt to list all");
  });

  test("very long table names are truncated with an ellipsis", () => {
    const cat: Catalog = {
      driver: "postgres",
      database: "dbenv",
      tables: [
        mkTable(
          "schema_with_a_long_name",
          "table_with_an_even_longer_name_that_exceeds_box"
        ),
      ],
    };
    const out = formatBanner(mkResolved(), cat);
    expect(out).toContain("…");
  });

  test("each rendered line has consistent box width", () => {
    const cat: Catalog = {
      driver: "postgres",
      database: "dbenv",
      tables: [mkTable("public", "users")],
    };
    const out = formatBanner(mkResolved(), cat);
    const boxedLines = out
      .split("\n")
      .filter(
        (l) =>
          l.startsWith("│") ||
          l.startsWith("┌") ||
          l.startsWith("├") ||
          l.startsWith("└")
      );
    expect(boxedLines.length).toBeGreaterThan(0);
    for (const l of boxedLines) {
      expect([...l].length).toBe(60);
    }
  });
});

describe("groupColumnsByTable", () => {
  test("groups rows into tables in source order", () => {
    const rows = [
      { schema: "public", name: "users", column_name: "id", data_type: "integer", is_nullable: "NO" },
      { schema: "public", name: "users", column_name: "email", data_type: "text", is_nullable: "NO" },
      { schema: "public", name: "users", column_name: "name", data_type: "text", is_nullable: "YES" },
      { schema: "public", name: "orders", column_name: "id", data_type: "integer", is_nullable: "NO" },
      { schema: "public", name: "orders", column_name: "user_id", data_type: "integer", is_nullable: "NO" },
    ];
    const tables = groupColumnsByTable(rows);
    expect(tables).toHaveLength(2);
    expect(tables[0]?.qualified).toBe("public.users");
    expect(tables[0]?.columns.map((c) => c.name)).toEqual(["id", "email", "name"]);
    expect(tables[0]?.columns[2]?.nullable).toBe(true);
    expect(tables[0]?.columns[0]?.nullable).toBe(false);
    expect(tables[1]?.qualified).toBe("public.orders");
    expect(tables[1]?.columns.map((c) => c.name)).toEqual(["id", "user_id"]);
  });

  test("handles tables with no columns (e.g., view rows missing column_name)", () => {
    const rows = [
      { schema: "public", name: "ghost", column_name: null, data_type: null, is_nullable: null },
    ];
    const tables = groupColumnsByTable(rows);
    expect(tables).toHaveLength(1);
    expect(tables[0]?.columns).toEqual([]);
  });

  test("handles empty schema (mysql-style)", () => {
    const rows = [
      { schema: "", name: "users", column_name: "id", data_type: "int", is_nullable: "NO" },
    ];
    const tables = groupColumnsByTable(rows);
    expect(tables[0]?.qualified).toBe("users");
  });
});

describe("findTableByRef", () => {
  const catalog: Catalog = {
    driver: "postgres",
    database: "dbenv",
    tables: [
      mkTable("public", "users", ["id", "email"]),
      mkTable("public", "orders", ["id", "user_id"]),
      mkTable("audit", "users", ["id", "action"]), // same name, different schema
    ],
  };

  test("qualified ref matches exactly", () => {
    expect(findTableByRef(catalog, "public.users")?.columns.length).toBe(2);
    expect(findTableByRef(catalog, "audit.users")?.columns.map((c) => c.name)).toEqual([
      "id",
      "action",
    ]);
  });

  test("bare ref prefers the public schema when ambiguous", () => {
    expect(findTableByRef(catalog, "users")?.schema).toBe("public");
  });

  test("bare ref with single match", () => {
    expect(findTableByRef(catalog, "orders")?.qualified).toBe("public.orders");
  });

  test("case-insensitive matching", () => {
    expect(findTableByRef(catalog, "USERS")?.name).toBe("users");
    expect(findTableByRef(catalog, "Public.Orders")?.qualified).toBe("public.orders");
  });

  test("returns undefined for unknown refs", () => {
    expect(findTableByRef(catalog, "nope")).toBeUndefined();
    expect(findTableByRef(catalog, "schema.nope")).toBeUndefined();
  });
});
