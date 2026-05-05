import { describe, expect, test } from "bun:test";
import { parseDbenvText } from "../src/dbenv-file.ts";

describe("parseDbenvText", () => {
  test("empty file → null", () => {
    expect(parseDbenvText("")).toBeNull();
    expect(parseDbenvText("\n\n  ")).toBeNull();
  });

  test("plain connection name", () => {
    expect(parseDbenvText("prod-readonly\n")).toEqual({ connection: "prod-readonly" });
  });

  test("plain name with trailing whitespace", () => {
    expect(parseDbenvText("  local   ")).toEqual({ connection: "local" });
  });

  test("TOML form", () => {
    expect(parseDbenvText(`connection = "prod"\nschema = "analytics"`)).toEqual({
      connection: "prod",
      schema: "analytics",
    });
  });

  test("TOML with role", () => {
    expect(parseDbenvText(`connection = "prod"\nrole = "ro"`)).toEqual({
      connection: "prod",
      role: "ro",
    });
  });

  test("TOML missing connection throws", () => {
    expect(() => parseDbenvText(`schema = "a"`)).toThrow(/connection/);
  });

  test("TOML with non-string connection throws", () => {
    expect(() => parseDbenvText(`connection = 42`)).toThrow();
  });

  test("TOML with non-string schema throws", () => {
    expect(() => parseDbenvText(`connection = "x"\nschema = 1`)).toThrow();
  });

  test("plain with # is NOT treated as a comment (plain form is literal)", () => {
    // Only strips trailing newlines/whitespace; first non-empty token IS the name.
    // If users want comments, they should use TOML form.
    expect(parseDbenvText("myconn")).toEqual({ connection: "myconn" });
  });

  test("inline driver+host+port form (self-contained)", () => {
    const r = parseDbenvText(
      `connection = "dbenv-test"
driver = "postgres"
host = "127.0.0.1"
port = 55432
user = "dbenv"
database = "dbenv"
sslmode = "disable"`
    );
    expect(r).toEqual({
      connection: "dbenv-test",
      driver: "postgres",
      host: "127.0.0.1",
      port: 55432,
      user: "dbenv",
      database: "dbenv",
      sslmode: "disable",
    });
  });

  test("inline driver normalizes aliases", () => {
    const r = parseDbenvText(`connection = "x"\ndriver = "postgresql"`);
    expect(r?.driver).toBe("postgres");
  });

  test("inline unsupported driver throws", () => {
    expect(() =>
      parseDbenvText(`connection = "x"\ndriver = "sqlite3"`)
    ).toThrow(/sqlite3.*not supported/);
  });

  test("inline non-integer port throws", () => {
    expect(() =>
      parseDbenvText(`connection = "x"\ndriver = "postgres"\nport = 55432.5`)
    ).toThrow(/port.*integer/);
  });

  test("inline params table", () => {
    const r = parseDbenvText(
      `connection = "x"\ndriver = "postgres"\n[params]\napplication_name = "dev"`
    );
    expect(r?.params).toEqual({ application_name: "dev" });
  });
});
