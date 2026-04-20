import { describe, expect, test } from "bun:test";
import { buildArgs } from "../src/usql.ts";

describe("buildArgs", () => {
  test("exec mode", () => {
    expect(buildArgs({ dsn: "postgres://u@h/d", mode: "exec", sql: "select 1" })).toEqual([
      "postgres://u@h/d",
      "-c",
      "select 1",
    ]);
  });

  test("stdin mode", () => {
    expect(buildArgs({ dsn: "postgres://u@h/d", mode: "stdin" })).toEqual([
      "postgres://u@h/d",
      "-f",
      "/dev/stdin",
    ]);
  });

  test("repl mode", () => {
    expect(buildArgs({ dsn: "postgres://u@h/d", mode: "repl" })).toEqual(["postgres://u@h/d"]);
  });

  test("pre-scripts prepend before exec SQL", () => {
    expect(
      buildArgs({
        dsn: "postgres://u@h/d",
        mode: "exec",
        sql: "select 1",
        preScripts: [`SET ROLE "ro"`],
      })
    ).toEqual([
      "postgres://u@h/d",
      "-c",
      `SET ROLE "ro"`,
      "-c",
      "select 1",
    ]);
  });
});
