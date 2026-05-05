import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { _resetMemoryKeychainForTests, memoryKeychain } from "../src/keychain/memory.ts";
import { setKeychainOverride } from "../src/keychain/index.ts";
import { resolve, resolveInteractive } from "../src/resolve.ts";

let dirs: string[] = [];

afterEach(() => {
  for (const d of dirs) {
    try { rmSync(d, { recursive: true, force: true }); } catch { /* ignore */ }
  }
  dirs = [];
  _resetMemoryKeychainForTests();
  setKeychainOverride(null);
});

function mkDbenvDir(content: string): string {
  const d = mkdtempSync(join(tmpdir(), "dbenv-proj-"));
  dirs.push(d);
  Bun.write(`${d}/.dbenv`, content);
  return d;
}

describe("resolve", () => {
  test("resolves a connection from .dbenv + config + keychain", async () => {
    setKeychainOverride(memoryKeychain);
    await memoryKeychain.set("prod", "hunter2");
    const cwd = mkDbenvDir("prod");
    const r = await resolve({
      cwd,
      config: { connections: { prod: { driver: "postgres", host: "h", user: "u", database: "d" } } },
    });
    expect(r.name).toBe("prod");
    expect(r.password).toBe("hunter2");
    expect(r.conn.driver).toBe("postgres");
  });

  test("throws when .dbenv is missing", async () => {
    const d = mkdtempSync(join(tmpdir(), "dbenv-empty-"));
    dirs.push(d);
    await expect(resolve({ cwd: d, config: { connections: {} } })).rejects.toThrow(/no \.dbenv/);
  });

  test("throws when connection unregistered", async () => {
    setKeychainOverride(memoryKeychain);
    const cwd = mkDbenvDir("ghost");
    await expect(
      resolve({ cwd, config: { connections: {} } })
    ).rejects.toThrow(/not registered/);
  });

  test("nameOverride bypasses .dbenv", async () => {
    setKeychainOverride(memoryKeychain);
    await memoryKeychain.set("other", "pw");
    const cwd = mkDbenvDir("prod");
    const r = await resolve({
      cwd,
      nameOverride: "other",
      config: { connections: { other: { driver: "postgres", host: "h" } } },
    });
    expect(r.name).toBe("other");
    expect(r.password).toBe("pw");
  });

  test("password null when keychain has no entry", async () => {
    setKeychainOverride(memoryKeychain);
    const cwd = mkDbenvDir("local");
    const r = await resolve({
      cwd,
      config: { connections: { local: { driver: "mysql", host: "h", database: "x" } } },
    });
    expect(r.password).toBeNull();
  });

  test("resolveInteractive prompts when password is null and stdin is a TTY", async () => {
    setKeychainOverride(memoryKeychain); // empty
    const cwd = mkDbenvDir("local");
    const r = await resolveInteractive(
      {
        cwd,
        config: { connections: { local: { driver: "postgres", host: "h" } } },
      },
      { isTty: true, promptPassword: async () => "typed-pw" }
    );
    expect(r.password).toBe("typed-pw");
  });

  test("resolveInteractive does NOT prompt when stdin is not a TTY", async () => {
    setKeychainOverride(memoryKeychain);
    const cwd = mkDbenvDir("local");
    let prompted = false;
    const r = await resolveInteractive(
      {
        cwd,
        config: { connections: { local: { driver: "postgres", host: "h" } } },
      },
      {
        isTty: false,
        promptPassword: async () => {
          prompted = true;
          return "should-not-be-used";
        },
      }
    );
    expect(prompted).toBe(false);
    expect(r.password).toBeNull();
  });

  test("resolveInteractive returns existing password without prompting", async () => {
    setKeychainOverride(memoryKeychain);
    await memoryKeychain.set("local", "from-keychain");
    const cwd = mkDbenvDir("local");
    let prompted = false;
    const r = await resolveInteractive(
      {
        cwd,
        config: { connections: { local: { driver: "postgres", host: "h" } } },
      },
      {
        isTty: true,
        promptPassword: async () => {
          prompted = true;
          return "should-not-be-used";
        },
      }
    );
    expect(prompted).toBe(false);
    expect(r.password).toBe("from-keychain");
  });

  test("inline .dbenv form skips connections.toml lookup", async () => {
    setKeychainOverride(memoryKeychain);
    await memoryKeychain.set("dbenv-test", "dbenv");
    const cwd = mkDbenvDir(
      `connection = "dbenv-test"
driver = "postgres"
host = "127.0.0.1"
port = 55432
user = "dbenv"
database = "dbenv"
sslmode = "disable"`
    );
    // Note: empty config — would have thrown "not registered" under the old behavior.
    const r = await resolve({ cwd, config: { connections: {} } });
    expect(r.name).toBe("dbenv-test");
    expect(r.conn).toEqual({
      driver: "postgres",
      host: "127.0.0.1",
      port: 55432,
      user: "dbenv",
      database: "dbenv",
      sslmode: "disable",
    });
    expect(r.password).toBe("dbenv");
  });
});
