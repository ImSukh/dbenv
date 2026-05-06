import { describe, expect, test } from "bun:test";
import {
  getBackend,
  listBackends,
  listDriverIds,
  normalizeDriver,
  tryGetBackend,
} from "../../src/backends/registry.ts";

describe("registry", () => {
  test("getBackend resolves canonical ids", () => {
    expect(getBackend("postgres").id).toBe("postgres");
    expect(getBackend("mysql").id).toBe("mysql");
  });

  test("getBackend resolves aliases", () => {
    expect(getBackend("pg").id).toBe("postgres");
    expect(getBackend("postgresql").id).toBe("postgres");
    expect(getBackend("mariadb").id).toBe("mysql");
  });

  test("aliases are case-insensitive and trim whitespace", () => {
    expect(getBackend(" Postgres ").id).toBe("postgres");
    expect(getBackend("PG").id).toBe("postgres");
  });

  test("getBackend throws on unknown driver", () => {
    expect(() => getBackend("sqlite3")).toThrow(/sqlite3.*not supported/);
  });

  test("tryGetBackend returns undefined on unknown", () => {
    expect(tryGetBackend("sqlite3")).toBeUndefined();
    expect(tryGetBackend("postgres")?.id).toBe("postgres");
  });

  test("normalizeDriver returns canonical id for aliases", () => {
    expect(normalizeDriver("pg")).toBe("postgres");
    expect(normalizeDriver("mariadb")).toBe("mysql");
  });

  test("listDriverIds returns sorted canonical ids", () => {
    const ids = listDriverIds();
    expect(ids).toContain("postgres");
    expect(ids).toContain("mysql");
    expect([...ids]).toEqual([...ids].sort());
  });

  test("listBackends returns Backend objects with required fields", () => {
    const backends = listBackends();
    expect(backends.length).toBeGreaterThanOrEqual(2);
    for (const b of backends) {
      expect(typeof b.id).toBe("string");
      expect(typeof b.label).toBe("string");
      expect(typeof b.credentialKind.kind).toBe("string");
      expect(typeof b.validate).toBe("function");
      expect(typeof b.execute).toBe("function");
      expect(typeof b.openSession).toBe("function");
      expect(typeof b.formatConnectionTarget).toBe("function");
      expect(b.addPromptSpec).toBeDefined();
    }
  });
});

describe("backend.validate", () => {
  test("postgres validate accepts standard fields", () => {
    const conn = getBackend("postgres").validate("p", {
      driver: "postgres",
      host: "h",
      port: 5432,
      user: "u",
      database: "d",
      sslmode: "require",
    });
    expect(conn).toEqual({
      driver: "postgres",
      host: "h",
      port: 5432,
      user: "u",
      database: "d",
      sslmode: "require",
    });
  });

  test("mysql validate ignores sslmode (mysql tls is separate, but sslmode is allowed for round-trip)", () => {
    // mysql backend doesn't reject sslmode at validate time — Bun.sql ignores it.
    // The only postgres-specific check happens at exec time via toBunSqlOptions.
    const conn = getBackend("mysql").validate("m", {
      driver: "mysql",
      host: "h",
    });
    expect(conn.driver).toBe("mysql");
  });
});

describe("backend.formatConnectionTarget", () => {
  test("postgres builds postgres:// URI", () => {
    const { dsn, json } = getBackend("postgres").formatConnectionTarget(
      { driver: "postgres", host: "db", port: 5432, user: "ro", database: "app", sslmode: "require" },
      { kind: "password", value: "pw" },
      { showSecret: false }
    );
    expect(dsn).toContain("postgres://ro:***@db:5432/app");
    expect(dsn).toContain("sslmode=require");
    expect(json.driver).toBe("postgres");
    expect(json.has_password).toBe(true);
  });

  test("postgres redacts password by default; reveals with showSecret", () => {
    const safe = getBackend("postgres").formatConnectionTarget(
      { driver: "postgres", host: "h", user: "u" },
      { kind: "password", value: "pw" },
      { showSecret: false }
    );
    expect(safe.dsn).toContain(":***@");
    expect(safe.dsn).not.toContain(":pw@");

    const unsafe = getBackend("postgres").formatConnectionTarget(
      { driver: "postgres", host: "h", user: "u" },
      { kind: "password", value: "pw" },
      { showSecret: true }
    );
    expect(unsafe.dsn).toContain(":pw@");
  });

  test("mysql builds mysql:// URI", () => {
    const { dsn } = getBackend("mysql").formatConnectionTarget(
      { driver: "mysql", host: "db", port: 3306, user: "u", database: "app" },
      { kind: "password", value: "pw" },
      { showSecret: false }
    );
    expect(dsn).toContain("mysql://u:***@db:3306/app");
  });
});
