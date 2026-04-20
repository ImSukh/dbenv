import { describe, expect, test } from "bun:test";
import { buildDsn, maskDsn } from "../src/dsn.ts";

describe("buildDsn", () => {
  test("postgres with sslmode", () => {
    const { dsn, preScripts } = buildDsn({
      name: "prod",
      conn: {
        driver: "postgres",
        host: "db.example.com",
        port: 5432,
        user: "ro",
        database: "app",
        sslmode: "require",
      },
      password: "hunter2",
    });
    expect(dsn).toBe("postgres://ro:hunter2@db.example.com:5432/app?sslmode=require");
    expect(preScripts).toEqual([]);
  });

  test("passwords with special chars are URL-encoded", () => {
    const { dsn } = buildDsn({
      name: "x",
      conn: { driver: "postgres", host: "h", user: "u", database: "d" },
      password: "p@ss:w#rd/!",
    });
    expect(dsn).toContain("u:p%40ss%3Aw%23rd%2F!");
  });

  test("no password = no colon in userinfo", () => {
    const { dsn } = buildDsn({
      name: "x",
      conn: { driver: "postgres", host: "h", user: "u", database: "d" },
      password: null,
    });
    expect(dsn).toBe("postgres://u@h/d");
  });

  test("sqlite3 uses database as path", () => {
    const { dsn } = buildDsn({
      name: "local",
      conn: { driver: "sqlite3", database: "/tmp/test.db" },
      password: null,
    });
    expect(dsn).toBe("sqlite3:///tmp/test.db");
  });

  test("mysql DSN", () => {
    const { dsn } = buildDsn({
      name: "x",
      conn: { driver: "mysql", host: "h", port: 3306, user: "u", database: "d" },
      password: "pw",
    });
    expect(dsn).toBe("mysql://u:pw@h:3306/d");
  });

  test("mssql puts database in query string", () => {
    const { dsn } = buildDsn({
      name: "x",
      conn: { driver: "mssql", host: "h", port: 1433, user: "u", database: "d" },
      password: "pw",
    });
    expect(dsn).toBe("sqlserver://u:pw@h:1433?database=d");
  });

  test("postgres: .dbenv schema override becomes search_path", () => {
    const { dsn } = buildDsn({
      name: "x",
      conn: { driver: "postgres", host: "h", user: "u", database: "d" },
      password: null,
      overrides: { connection: "x", schema: "analytics" },
    });
    expect(dsn).toContain("search_path=analytics");
  });

  test("postgres: role override emits SET ROLE pre-script", () => {
    const { preScripts } = buildDsn({
      name: "x",
      conn: { driver: "postgres", host: "h", user: "u", database: "d" },
      password: null,
      overrides: { connection: "x", role: "readonly" },
    });
    expect(preScripts).toEqual([`SET ROLE "readonly"`]);
  });

  test("extra params merged into query string", () => {
    const { dsn } = buildDsn({
      name: "x",
      conn: {
        driver: "postgres",
        host: "h",
        user: "u",
        database: "d",
        params: { application_name: "dbenv" },
      },
      password: null,
    });
    expect(dsn).toContain("application_name=dbenv");
  });
});

describe("maskDsn", () => {
  test("masks password between : and @", () => {
    expect(maskDsn("postgres://u:hunter2@h/d")).toBe("postgres://u:***@h/d");
  });

  test("no-op when no password", () => {
    expect(maskDsn("postgres://u@h/d")).toBe("postgres://u@h/d");
  });
});
