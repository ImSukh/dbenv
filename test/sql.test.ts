import { describe, expect, test } from "bun:test";
import {
  buildPreStatements,
  isStatementComplete,
  quoteIdentMysql,
  quoteIdentPg,
  splitStatements,
  toBunSqlOptions,
} from "../src/sql.ts";

describe("toBunSqlOptions", () => {
  test("postgres defaults: port 5432, hostname=localhost, no tls when sslmode missing", () => {
    const opts = toBunSqlOptions(
      { driver: "postgres", host: "db", user: "ro", database: "app" },
      "secret"
    );
    expect(opts).toEqual({
      adapter: "postgres",
      hostname: "db",
      port: 5432,
      username: "ro",
      password: "secret",
      database: "app",
    });
  });

  test("mysql defaults to port 3306", () => {
    const opts = toBunSqlOptions(
      { driver: "mysql", host: "h", user: "u", database: "d" },
      null
    );
    expect(opts.port).toBe(3306);
    expect(opts.adapter).toBe("mysql");
    expect(opts.password).toBeUndefined();
  });

  test("explicit port wins", () => {
    const opts = toBunSqlOptions({ driver: "postgres", host: "h", port: 6543 }, null);
    expect(opts.port).toBe(6543);
  });

  test("postgres sslmode mapping", () => {
    expect(
      toBunSqlOptions({ driver: "postgres", host: "h", sslmode: "disable" }, null).tls
    ).toBe(false);
    expect(
      toBunSqlOptions({ driver: "postgres", host: "h", sslmode: "require" }, null).tls
    ).toBe(true);
    expect(
      toBunSqlOptions({ driver: "postgres", host: "h", sslmode: "prefer" }, null).tls
    ).toBe(true);
    expect(
      toBunSqlOptions({ driver: "postgres", host: "h", sslmode: "verify-full" }, null).tls
    ).toEqual({ rejectUnauthorized: true });
  });

  test("postgres sslmode allow → throws", () => {
    expect(() =>
      toBunSqlOptions({ driver: "postgres", host: "h", sslmode: "allow" }, null)
    ).toThrow(/allow.*not supported/);
  });

  test("postgres unknown sslmode → throws", () => {
    expect(() =>
      toBunSqlOptions({ driver: "postgres", host: "h", sslmode: "wat" }, null)
    ).toThrow(/unknown sslmode/);
  });

  test("mysql ignores sslmode silently (mysql tls is separate)", () => {
    const opts = toBunSqlOptions(
      { driver: "mysql", host: "h", sslmode: "require" },
      null
    );
    expect(opts.tls).toBeUndefined();
  });
});

describe("buildPreStatements", () => {
  test("postgres schema → SET search_path with quoted ident", () => {
    expect(
      buildPreStatements(
        { driver: "postgres", host: "h" },
        { connection: "x", schema: "analytics" }
      )
    ).toEqual([`SET search_path TO "analytics"`]);
  });

  test("postgres search_path overrides schema and is verbatim", () => {
    expect(
      buildPreStatements(
        { driver: "postgres", host: "h" },
        { connection: "x", schema: "ignored", search_path: "a, b, public" }
      )
    ).toEqual([`SET search_path TO a, b, public`]);
  });

  test("postgres role becomes SET ROLE quoted", () => {
    expect(
      buildPreStatements(
        { driver: "postgres", host: "h" },
        { connection: "x", role: "readonly" }
      )
    ).toEqual([`SET ROLE "readonly"`]);
  });

  test("postgres schema + role together, in order", () => {
    expect(
      buildPreStatements(
        { driver: "postgres", host: "h" },
        { connection: "x", schema: "analytics", role: "ro" }
      )
    ).toEqual([`SET search_path TO "analytics"`, `SET ROLE "ro"`]);
  });

  test("mysql schema → USE backtick-quoted", () => {
    expect(
      buildPreStatements(
        { driver: "mysql", host: "h" },
        { connection: "x", schema: "analytics" }
      )
    ).toEqual(["USE `analytics`"]);
  });

  test("mysql role override → throws", () => {
    expect(() =>
      buildPreStatements(
        { driver: "mysql", host: "h" },
        { connection: "x", role: "ro" }
      )
    ).toThrow(/role.*postgres-only/);
  });

  test("mysql search_path override → throws", () => {
    expect(() =>
      buildPreStatements(
        { driver: "mysql", host: "h" },
        { connection: "x", search_path: "a" }
      )
    ).toThrow(/search_path.*postgres-only/);
  });

  test("no overrides → empty list", () => {
    expect(
      buildPreStatements({ driver: "postgres", host: "h" }, { connection: "x" })
    ).toEqual([]);
  });
});

describe("quoteIdent", () => {
  test("postgres uses double quotes", () => {
    expect(quoteIdentPg("col_1")).toBe('"col_1"');
  });

  test("mysql uses backticks", () => {
    expect(quoteIdentMysql("tbl_1")).toBe("`tbl_1`");
  });

  test("rejects identifiers with special chars", () => {
    expect(() => quoteIdentPg("a; drop")).toThrow(/invalid SQL identifier/);
    expect(() => quoteIdentMysql('"quote"')).toThrow(/invalid SQL identifier/);
    expect(() => quoteIdentPg("")).toThrow(/invalid SQL identifier/);
    expect(() => quoteIdentPg("1abc")).toThrow(/invalid SQL identifier/);
  });
});

describe("splitStatements", () => {
  test("single bare statement → one trailing", () => {
    const r = splitStatements("select 1");
    expect(r.statements).toEqual([]);
    expect(r.trailing).toBe("select 1");
  });

  test("single terminated statement", () => {
    const r = splitStatements("select 1;");
    expect(r.statements).toEqual(["select 1;"]);
    expect(r.trailing).toBe("");
  });

  test("multiple statements", () => {
    const r = splitStatements("select 1; select 2;");
    expect(r.statements).toEqual(["select 1;", " select 2;"]);
    expect(r.trailing).toBe("");
  });

  test("semicolon inside string is not a terminator", () => {
    const r = splitStatements("select ';'");
    expect(r.statements).toEqual([]);
    expect(r.trailing).toBe("select ';'");
  });

  test("doubled single-quote is escaped, not a closer", () => {
    const r = splitStatements("select 'it''s';");
    expect(r.statements).toEqual(["select 'it''s';"]);
  });

  test("double-quoted identifier with semicolon inside", () => {
    const r = splitStatements('select "weird;col" from t;');
    expect(r.statements).toEqual(['select "weird;col" from t;']);
  });

  test("backtick-quoted (mysql) ident with semicolon inside", () => {
    const r = splitStatements("select `weird;col` from t;");
    expect(r.statements).toEqual(["select `weird;col` from t;"]);
  });

  test("line comment ignores semicolons until newline", () => {
    const r = splitStatements("-- a; b\nselect 1;");
    expect(r.statements).toEqual(["-- a; b\nselect 1;"]);
  });

  test("block comment ignores semicolons", () => {
    const r = splitStatements("/* a; b */ select 1;");
    expect(r.statements).toEqual(["/* a; b */ select 1;"]);
  });

  test("dollar-quoted body ignores semicolons (postgres)", () => {
    const r = splitStatements("$$ a; b $$;");
    expect(r.statements).toEqual(["$$ a; b $$;"]);
  });

  test("tagged dollar quote", () => {
    const r = splitStatements("$tag$ a; b $tag$;");
    expect(r.statements).toEqual(["$tag$ a; b $tag$;"]);
  });
});

describe("isStatementComplete", () => {
  test("bare text → false", () => {
    expect(isStatementComplete("select 1")).toBe(false);
  });

  test("terminated with semicolon → true", () => {
    expect(isStatementComplete("select 1;")).toBe(true);
  });

  test("terminated then partial trailing → false", () => {
    expect(isStatementComplete("select 1; select")).toBe(false);
  });

  test("empty → false", () => {
    expect(isStatementComplete("")).toBe(false);
    expect(isStatementComplete("   \n  ")).toBe(false);
  });

  test("trailing whitespace after semicolon → true", () => {
    expect(isStatementComplete("select 1;\n  ")).toBe(true);
  });

  test("unclosed string → false", () => {
    expect(isStatementComplete("select 'it;")).toBe(false);
  });

  test("dollar-quote unclosed → false", () => {
    expect(isStatementComplete("$$ a; ")).toBe(false);
  });
});
