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
          local: { driver: "mysql", host: "localhost", port: 3306, database: "app" },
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
      driver: "mysql",
      host: "localhost",
      port: 3306,
      database: "app",
    });
  });

  test("normalizes driver aliases on load", async () => {
    const path = tempPath();
    await Bun.write(
      path,
      `[connections.a]\ndriver = "postgresql"\n[connections.b]\ndriver = "mariadb"\n`
    );
    const cfg = await loadConfig(path);
    expect(cfg.connections.a?.driver).toBe("postgres");
    expect(cfg.connections.b?.driver).toBe("mysql");
  });

  test("rejects unsupported driver in TOML with helpful error", async () => {
    const path = tempPath();
    await Bun.write(path, `[connections.legacy]\ndriver = "sqlite3"\n`);
    await expect(loadConfig(path)).rejects.toThrow(/sqlite3.*not supported|dbenv remove legacy/);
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
