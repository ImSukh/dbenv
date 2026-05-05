import { describe, expect, test } from "bun:test";
import { classifyContext } from "../src/completion.ts";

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
});
