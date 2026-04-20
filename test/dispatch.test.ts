import { describe, expect, test } from "bun:test";
import { classify, parseFlags } from "../src/dispatch.ts";

const tty = (args: string[]) => ({ args, stdinIsTty: true });
const piped = (args: string[]) => ({ args, stdinIsTty: false });

describe("classify", () => {
  test("no args + tty → repl", () => {
    expect(classify(tty([]))).toEqual({ kind: "repl" });
  });

  test("no args + piped stdin → stdin", () => {
    expect(classify(piped([]))).toEqual({ kind: "stdin" });
  });

  test("single SQL string (select)", () => {
    expect(classify(tty(["select 1"]))).toEqual({ kind: "sql", sql: "select 1" });
  });

  test("SQL split across multiple args", () => {
    expect(classify(tty(["select", "*", "from", "users"]))).toEqual({
      kind: "sql",
      sql: "select * from users",
    });
  });

  test("SQL is case-insensitive", () => {
    expect(classify(tty(["SELECT 1"]))).toMatchObject({ kind: "sql" });
    expect(classify(tty(["WITH cte AS (select 1) select * from cte"]))).toMatchObject({ kind: "sql" });
  });

  test("each reserved subcommand routes to subcommand", () => {
    for (const cmd of ["init", "add", "edit", "remove", "rm", "list", "ls", "current", "test", "doctor"]) {
      expect(classify(tty([cmd]))).toMatchObject({ kind: "subcommand", name: cmd });
    }
  });

  test("subcommand with args", () => {
    expect(classify(tty(["add", "prod", "--host", "x"]))).toEqual({
      kind: "subcommand",
      name: "add",
      args: ["prod", "--host", "x"],
    });
  });

  test("--help short-circuits", () => {
    expect(classify(tty(["-h"]))).toEqual({ kind: "help" });
    expect(classify(tty(["--help"]))).toEqual({ kind: "help" });
  });

  test("--version short-circuits", () => {
    expect(classify(tty(["-V"]))).toEqual({ kind: "version" });
    expect(classify(tty(["--version"]))).toEqual({ kind: "version" });
  });

  test("unknown flag → error", () => {
    expect(classify(tty(["--bogus"]))).toMatchObject({ kind: "error" });
  });

  test("SQL wins over reserved word when first token is a SQL keyword", () => {
    // 'set' and 'use' are SQL keywords AND not in reserved subcommands, so no conflict.
    // The key invariant: no reserved subcommand name overlaps with a SQL leading keyword.
    expect(classify(tty(["set session role = x"]))).toMatchObject({ kind: "sql" });
    expect(classify(tty(["use mydb"]))).toMatchObject({ kind: "sql" });
  });

  test("bare identifier (not SQL, not subcommand) treated as SQL pass-through", () => {
    expect(classify(tty(["banana"]))).toMatchObject({ kind: "sql", sql: "banana" });
  });
});

describe("parseFlags", () => {
  test("basic value flags", () => {
    const out = parseFlags(["--host", "db", "--port", "5432"], [
      { name: "host" },
      { name: "port" },
    ]);
    expect(out.flags).toEqual({ host: "db", port: "5432" });
    expect(out.positional).toEqual([]);
  });

  test("=-style flags", () => {
    const out = parseFlags(["--host=db", "--port=5432"], [
      { name: "host" },
      { name: "port" },
    ]);
    expect(out.flags).toEqual({ host: "db", port: "5432" });
  });

  test("boolean flags", () => {
    const out = parseFlags(["--yes", "--no-test"], [
      { name: "yes", short: ["y"], value: false },
      { name: "no-test", value: false },
    ]);
    expect(out.flags).toEqual({ yes: true, "no-test": true });
  });

  test("short flags", () => {
    const out = parseFlags(["-y", "prod"], [{ name: "yes", short: ["y"], value: false }]);
    expect(out.flags).toEqual({ yes: true });
    expect(out.positional).toEqual(["prod"]);
  });

  test("-- terminator", () => {
    const out = parseFlags(["--host", "db", "--", "--not-a-flag"], [{ name: "host" }]);
    expect(out.flags).toEqual({ host: "db" });
    expect(out.positional).toEqual(["--not-a-flag"]);
  });

  test("positional and flags mixed", () => {
    const out = parseFlags(["prod", "--host", "db", "extra"], [{ name: "host" }]);
    expect(out.flags).toEqual({ host: "db" });
    expect(out.positional).toEqual(["prod", "extra"]);
  });

  test("unknown flags captured", () => {
    const out = parseFlags(["--bogus", "x"], [{ name: "host" }]);
    expect(out.unknown).toEqual(["--bogus"]);
  });
});
