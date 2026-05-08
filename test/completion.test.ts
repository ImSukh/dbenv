import { describe, expect, test } from "bun:test";
import type { Catalog } from "../src/catalog.ts";
import {
  classifyContext,
  parseFromAliases,
  resolveColumnTable,
} from "../src/completion.ts";
import { formatMatchesGrid, longestCommonPrefix } from "../src/repl.ts";

describe("classifyContext", () => {
  test("plain text → keyword context with trailing token", () => {
    expect(classifyContext("sel")).toEqual({ kind: "keyword", prefix: "sel" });
  });

  test("backslash-only input → meta context", () => {
    expect(classifyContext("\\d")).toEqual({ kind: "meta", prefix: "\\d" });
    expect(classifyContext("\\refr")).toEqual({ kind: "meta", prefix: "\\refr" });
  });

  test("backslash with leading whitespace still classified as meta", () => {
    expect(classifyContext("  \\q")).toEqual({ kind: "meta", prefix: "\\q" });
  });

  test("\\d <prefix> wants a table name", () => {
    expect(classifyContext("\\d us")).toEqual({ kind: "table", prefix: "us" });
  });

  test("\\dt <prefix> wants a table name", () => {
    expect(classifyContext("\\dt o")).toEqual({ kind: "table", prefix: "o" });
  });

  test("\\d with no prefix yet → empty table prefix", () => {
    expect(classifyContext("\\d ")).toEqual({ kind: "table", prefix: "" });
  });

  test("FROM <prefix> → table context", () => {
    expect(classifyContext("select * from us")).toEqual({
      kind: "table",
      prefix: "us",
    });
  });

  test("FROM with empty prefix (just typed space)", () => {
    expect(classifyContext("select * from ")).toEqual({
      kind: "table",
      prefix: "",
    });
  });

  test("JOIN matches like FROM", () => {
    expect(classifyContext("select * from a join us")).toEqual({
      kind: "table",
      prefix: "us",
    });
    expect(classifyContext("select * from a left join o")).toEqual({
      kind: "table",
      prefix: "o",
    });
  });

  test("UPDATE <prefix> → table context", () => {
    expect(classifyContext("update use")).toEqual({
      kind: "table",
      prefix: "use",
    });
  });

  test("INSERT INTO <prefix> → table context", () => {
    expect(classifyContext("insert into us")).toEqual({
      kind: "table",
      prefix: "us",
    });
  });

  test("CREATE TABLE <prefix> → table context", () => {
    expect(classifyContext("create table new_t")).toEqual({
      kind: "table",
      prefix: "new_t",
    });
  });

  test("case-insensitive matching", () => {
    expect(classifyContext("SELECT * FROM us").kind).toBe("table");
    expect(classifyContext("Select * From us").kind).toBe("table");
  });

  test("once past the table name, fall back to keyword context", () => {
    // Trailing space + non-empty content after FROM means we've moved past it.
    const r = classifyContext("select * from users where ");
    expect(r.kind).toBe("keyword");
  });

  test("multi-line: FROM on prior line, partial table name on current line", () => {
    const fullBuffer = "select *\nfrom us";
    expect(classifyContext(fullBuffer)).toEqual({
      kind: "table",
      prefix: "us",
    });
  });

  test("empty input → keyword context with empty prefix", () => {
    expect(classifyContext("")).toEqual({ kind: "keyword", prefix: "" });
  });

  test("<ident>.<prefix> → column context (cursor at trailing dot-prefix)", () => {
    expect(classifyContext("select u.em")).toEqual({
      kind: "column",
      identifier: "u",
      prefix: "em",
    });
  });

  test("<ident>. (no prefix yet) → column context with empty prefix", () => {
    expect(classifyContext("select u.")).toEqual({
      kind: "column",
      identifier: "u",
      prefix: "",
    });
  });

  test("FROM public.<prefix> stays in table context (schema-qualified table)", () => {
    // Critical disambiguation: `public.us` after FROM means schema.table, NOT column.
    expect(classifyContext("select * from public.us")).toEqual({
      kind: "table",
      prefix: "public.us",
    });
  });

  test("FROM users.<prefix> after a complete FROM clause is column context", () => {
    // `users` is the table; user is reaching into it for a column.
    // The trailing `users.id` doesn't follow FROM directly because there's
    // already a table between; it's mid-SELECT-list.
    expect(
      classifyContext("select users.id from users where users.em")
    ).toEqual({
      kind: "column",
      identifier: "users",
      prefix: "em",
    });
  });

  test("column context across multi-line buffer", () => {
    const buffer = "select u.em\nfrom users u";
    const ctx = classifyContext(buffer);
    expect(ctx.kind).toBe("keyword"); // trailing token is "u" (the alias name)
  });

  test("column context with multi-line buffer where dot-prefix is on current line", () => {
    const buffer = "from users u\nwhere u.em";
    expect(classifyContext(buffer)).toEqual({
      kind: "column",
      identifier: "u",
      prefix: "em",
    });
  });

  test("schema-qualified column ref captures schema separately", () => {
    expect(classifyContext("select analytics.events.id")).toEqual({
      kind: "column",
      identifier: "events",
      schema: "analytics",
      prefix: "id",
    });
  });

  test("schema-qualified column ref with empty prefix", () => {
    expect(classifyContext("select public.users.")).toEqual({
      kind: "column",
      identifier: "users",
      schema: "public",
      prefix: "",
    });
  });

  test("non-qualified column ref omits schema field entirely", () => {
    const ctx = classifyContext("select u.em") as {
      kind: string;
      schema?: string;
    };
    expect(ctx.kind).toBe("column");
    expect(ctx.schema).toBeUndefined();
  });
});

describe("resolveColumnTable", () => {
  function mkCatalog(): Catalog {
    return {
      driver: "postgres",
      database: "app",
      tables: [
        {
          schema: "public",
          name: "users",
          qualified: "public.users",
          columns: [
            { name: "id", type: "int", nullable: false },
            { name: "email", type: "text", nullable: false },
          ],
        },
        {
          schema: "analytics",
          name: "users",
          qualified: "analytics.users",
          columns: [
            { name: "id", type: "int", nullable: false },
            { name: "session_count", type: "int", nullable: false },
          ],
        },
        {
          schema: "public",
          name: "orders",
          qualified: "public.orders",
          columns: [{ name: "id", type: "int", nullable: false }],
        },
      ],
    };
  }

  test("alias resolves to its FROM table (existing behavior)", () => {
    const catalog = mkCatalog();
    const ctx = { kind: "column" as const, identifier: "u", prefix: "em" };
    const t = resolveColumnTable(ctx, "select u.em from public.users u", catalog);
    expect(t?.qualified).toBe("public.users");
  });

  test("bare table name (no alias) with FROM resolves to that table", () => {
    const catalog = mkCatalog();
    const ctx = { kind: "column" as const, identifier: "users", prefix: "em" };
    const t = resolveColumnTable(ctx, "select * from users where users.em", catalog);
    expect(t?.qualified).toBe("public.users");
  });

  test("bare table name with no FROM still resolves via catalog bare-name lookup", () => {
    const catalog = mkCatalog();
    const ctx = { kind: "column" as const, identifier: "orders", prefix: "" };
    const t = resolveColumnTable(ctx, "select orders.", catalog);
    expect(t?.qualified).toBe("public.orders");
  });

  test("bare ambiguous name prefers public schema", () => {
    const catalog = mkCatalog();
    const ctx = { kind: "column" as const, identifier: "users", prefix: "" };
    const t = resolveColumnTable(ctx, "select users.", catalog);
    expect(t?.qualified).toBe("public.users");
  });

  test("schema-qualified ref disambiguates same-name tables across schemas", () => {
    const catalog = mkCatalog();
    const ctx = {
      kind: "column" as const,
      identifier: "users",
      schema: "analytics",
      prefix: "se",
    };
    const t = resolveColumnTable(
      ctx,
      "select analytics.users.se from analytics.users",
      catalog
    );
    expect(t?.qualified).toBe("analytics.users");
    expect(t?.columns.map((c) => c.name)).toContain("session_count");
  });

  test("unknown identifier returns undefined", () => {
    const catalog = mkCatalog();
    const ctx = { kind: "column" as const, identifier: "ghost", prefix: "" };
    expect(resolveColumnTable(ctx, "select ghost.", catalog)).toBeUndefined();
  });

  test("schema-qualified ref where schema captured in FROM alias map", () => {
    const catalog = mkCatalog();
    const ctx = {
      kind: "column" as const,
      identifier: "users",
      schema: "analytics",
      prefix: "",
    };
    const t = resolveColumnTable(
      ctx,
      "select analytics.users. from analytics.users",
      catalog
    );
    expect(t?.qualified).toBe("analytics.users");
  });
});

describe("parseFromAliases", () => {
  test("FROM <table> with no alias maps the table to itself", () => {
    const m = parseFromAliases("select * from users");
    expect(m.get("users")).toBe("users");
  });

  test("FROM <table> <alias>", () => {
    const m = parseFromAliases("select * from users u");
    expect(m.get("users")).toBe("users");
    expect(m.get("u")).toBe("users");
  });

  test("FROM <table> AS <alias>", () => {
    const m = parseFromAliases("select * from users AS u");
    expect(m.get("u")).toBe("users");
  });

  test("schema-qualified table preserves the qualifier", () => {
    const m = parseFromAliases("select * from public.users u");
    expect(m.get("public.users")).toBe("public.users");
    expect(m.get("u")).toBe("public.users");
  });

  test("multiple JOINs add their aliases", () => {
    const m = parseFromAliases(
      "select * from users u join orders o on u.id = o.user_id join order_items oi on oi.order_id = o.id"
    );
    expect(m.get("u")).toBe("users");
    expect(m.get("o")).toBe("orders");
    expect(m.get("oi")).toBe("order_items");
  });

  test("WHERE/ON/etc. are NOT treated as aliases (false positive guard)", () => {
    const m = parseFromAliases("select * from users WHERE id = 1");
    expect(m.has("where")).toBe(false);
    expect(m.get("users")).toBe("users");
  });

  test("ON after JOIN is NOT treated as an alias", () => {
    const m = parseFromAliases(
      "select * from users join orders ON users.id = orders.user_id"
    );
    expect(m.has("on")).toBe(false);
  });

  test("alias lookup is case-insensitive", () => {
    const m = parseFromAliases("SELECT * FROM Users U");
    expect(m.get("u")).toBe("Users");
    expect(m.get("users")).toBe("Users");
  });

  test("empty buffer → empty map", () => {
    expect(parseFromAliases("").size).toBe(0);
  });
});

describe("longestCommonPrefix", () => {
  test("empty list → empty string", () => {
    expect(longestCommonPrefix([])).toBe("");
  });

  test("single string → returns it", () => {
    expect(longestCommonPrefix(["foo"])).toBe("foo");
  });

  test("multiple with shared prefix", () => {
    expect(longestCommonPrefix(["identifier", "id"])).toBe("id");
    expect(longestCommonPrefix(["foobar", "foobaz", "foob"])).toBe("foob");
  });

  test("no shared prefix → empty", () => {
    expect(longestCommonPrefix(["id", "email"])).toBe("");
  });

  test("strings of different lengths", () => {
    expect(longestCommonPrefix(["create_at", "created_at"])).toBe("create");
  });

  test("identical strings", () => {
    expect(longestCommonPrefix(["x", "x", "x"])).toBe("x");
  });
});

describe("formatMatchesGrid", () => {
  test("empty list → empty string", () => {
    expect(formatMatchesGrid([], 80)).toBe("");
  });

  test("packs into columns based on terminal width", () => {
    const matches = ["id", "email", "name", "created_at"];
    const out = formatMatchesGrid(matches, 80);
    // All four should fit on one row at 80 cols.
    expect(out.split("\n")).toHaveLength(1);
    for (const m of matches) expect(out).toContain(m);
  });

  test("wraps when terminal is narrow", () => {
    const matches = ["id", "email", "name", "created_at"];
    const out = formatMatchesGrid(matches, 20);
    // Column width = max(10) + 2 = 12 → only 1 col fits in 20 chars.
    expect(out.split("\n").length).toBeGreaterThanOrEqual(2);
  });

  test("at least one column even when terminal is narrower than longest match", () => {
    const out = formatMatchesGrid(["very_long_column_name_indeed", "x"], 5);
    expect(out.split("\n")).toHaveLength(2);
  });
});
