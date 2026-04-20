import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig, saveConfig } from "../src/config.ts";

let created: string[] = [];

afterEach(() => {
  for (const d of created) {
    try { rmSync(d, { recursive: true, force: true }); } catch { /* ignore */ }
  }
  created = [];
});

function tempPath(): string {
  const dir = mkdtempSync(join(tmpdir(), "dbenv-"));
  created.push(dir);
  return join(dir, "connections.toml");
}

describe("config round-trip", () => {
  test("missing file returns empty config", async () => {
    const path = tempPath();
    const cfg = await loadConfig(path);
    expect(cfg.connections).toEqual({});
  });

  test("save → load preserves connections", async () => {
    const path = tempPath();
    await saveConfig(
      {
        connections: {
          prod: {
            driver: "postgres",
            host: "db.example.com",
            port: 5432,
            user: "ro",
            database: "app",
            sslmode: "require",
          },
          local: { driver: "sqlite3", database: "/tmp/x.db" },
        },
      },
      path
    );
    const cfg = await loadConfig(path);
    expect(cfg.connections.prod).toEqual({
      driver: "postgres",
      host: "db.example.com",
      port: 5432,
      user: "ro",
      database: "app",
      sslmode: "require",
    });
    expect(cfg.connections.local).toEqual({
      driver: "sqlite3",
      database: "/tmp/x.db",
    });
  });

  test("params map round-trips", async () => {
    const path = tempPath();
    await saveConfig(
      {
        connections: {
          x: {
            driver: "postgres",
            host: "h",
            params: { application_name: "dbenv", connect_timeout: "5" },
          },
        },
      },
      path
    );
    const cfg = await loadConfig(path);
    expect(cfg.connections.x?.params).toEqual({
      application_name: "dbenv",
      connect_timeout: "5",
    });
  });

  test("rejects non-string driver", async () => {
    const path = tempPath();
    await Bun.write(path, `[connections.bad]\ndriver = 42\n`);
    await expect(loadConfig(path)).rejects.toThrow(/driver/);
  });

  test("file is written with mode 0600", async () => {
    const path = tempPath();
    await saveConfig({ connections: { a: { driver: "postgres", host: "h" } } }, path);
    const { statSync } = await import("node:fs");
    const st = statSync(path);
    expect(st.mode & 0o777).toBe(0o600);
  });
});
