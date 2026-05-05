import { describe, expect, test } from "bun:test";
import { type Catalog, formatBanner } from "../src/catalog.ts";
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
    password: null,
    overrides: { connection: "dbenv-test" },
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
      tables: [
        { schema: "public", name: "users", qualified: "public.users" },
        { schema: "public", name: "orders", qualified: "public.orders" },
      ],
    };
    const out = formatBanner(mkResolved(), cat);
    expect(out).toContain("tables (2)");
    expect(out).toContain("public.users");
    expect(out).toContain("public.orders");
  });

  test("truncates table list past 12 entries with summary line", () => {
    const tables = Array.from({ length: 20 }, (_, i) => ({
      schema: "public",
      name: `t${i}`,
      qualified: `public.t${i}`,
    }));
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
        {
          schema: "schema_with_a_long_name",
          name: "table_with_an_even_longer_name_that_exceeds_box",
          qualified:
            "schema_with_a_long_name.table_with_an_even_longer_name_that_exceeds_box",
        },
      ],
    };
    const out = formatBanner(mkResolved(), cat);
    expect(out).toContain("…");
  });

  test("each rendered line has consistent box width", () => {
    const cat: Catalog = {
      driver: "postgres",
      database: "dbenv",
      tables: [{ schema: "public", name: "users", qualified: "public.users" }],
    };
    const out = formatBanner(mkResolved(), cat);
    // All box lines should match the same display width (60 cols).
    const boxedLines = out
      .split("\n")
      .filter((l) => l.startsWith("│") || l.startsWith("┌") || l.startsWith("├") || l.startsWith("└"));
    expect(boxedLines.length).toBeGreaterThan(0);
    for (const l of boxedLines) {
      // Display width via character count (box-drawing chars are single-column).
      expect([...l].length).toBe(60);
    }
  });
});
