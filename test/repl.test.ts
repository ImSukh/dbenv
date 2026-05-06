import { describe, expect, test } from "bun:test";
import { getBackend } from "../src/backends/registry.ts";
import { dispatchMeta, parseMetaCommand } from "../src/meta.ts";

const pg = getBackend("postgres");
const my = getBackend("mysql");

describe("parseMetaCommand", () => {
  test("non-backslash returns null", () => {
    expect(parseMetaCommand("select 1")).toBeNull();
    expect(parseMetaCommand("")).toBeNull();
    expect(parseMetaCommand("  ")).toBeNull();
  });

  test("plain command", () => {
    expect(parseMetaCommand("\\q")).toEqual({ cmd: "\\q", args: [] });
  });

  test("command with args", () => {
    expect(parseMetaCommand("\\d users")).toEqual({ cmd: "\\d", args: ["users"] });
  });

  test("multiple args", () => {
    expect(parseMetaCommand("\\timing on")).toEqual({ cmd: "\\timing", args: ["on"] });
  });

  test("leading whitespace is trimmed", () => {
    expect(parseMetaCommand("  \\q  ")).toEqual({ cmd: "\\q", args: [] });
  });
});

describe("dispatchMeta", () => {
  test("\\q exits", () => {
    expect(dispatchMeta(pg, { cmd: "\\q", args: [] })).toEqual({ kind: "exit" });
    expect(dispatchMeta(pg, { cmd: "\\quit", args: [] })).toEqual({ kind: "exit" });
  });

  test("\\? returns help message", () => {
    const r = dispatchMeta(pg, { cmd: "\\?", args: [] });
    expect(r.kind).toBe("message");
    if (r.kind === "message") {
      expect(r.text).toContain("\\q");
      expect(r.text).toContain("\\d");
    }
  });

  test("\\l on postgres returns pg_database query", () => {
    const r = dispatchMeta(pg, { cmd: "\\l", args: [] });
    expect(r.kind).toBe("query");
    if (r.kind === "query") expect(r.sql.toLowerCase()).toContain("pg_database");
  });

  test("\\l on mysql returns SHOW DATABASES", () => {
    const r = dispatchMeta(my, { cmd: "\\l", args: [] });
    expect(r.kind).toBe("query");
    if (r.kind === "query") expect(r.sql).toBe("SHOW DATABASES");
  });

  test("\\d with no args lists tables (postgres)", () => {
    const r = dispatchMeta(pg, { cmd: "\\d", args: [] });
    expect(r.kind).toBe("query");
    if (r.kind === "query") expect(r.sql.toLowerCase()).toContain("pg_tables");
  });

  test("\\d <name> describes a relation (postgres)", () => {
    const r = dispatchMeta(pg, { cmd: "\\d", args: ["users"] });
    expect(r.kind).toBe("query");
    if (r.kind === "query") {
      expect(r.sql.toLowerCase()).toContain("pg_attribute");
      expect(r.sql).toContain("'users'");
    }
  });

  test("\\d strips suspicious chars from relation name", () => {
    const r = dispatchMeta(pg, { cmd: "\\d", args: ["users; drop table x"] });
    expect(r.kind).toBe("query");
    if (r.kind === "query") {
      expect(r.sql).not.toContain("drop table");
    }
  });

  test("\\dn on mysql falls back to SHOW DATABASES", () => {
    const r = dispatchMeta(my, { cmd: "\\dn", args: [] });
    expect(r.kind).toBe("query");
    if (r.kind === "query") expect(r.sql).toBe("SHOW DATABASES");
  });

  test("\\timing on/off returns set", () => {
    expect(dispatchMeta(pg, { cmd: "\\timing", args: ["on"] })).toEqual({
      kind: "set", option: "timing", value: true,
    });
    expect(dispatchMeta(pg, { cmd: "\\timing", args: ["off"] })).toEqual({
      kind: "set", option: "timing", value: false,
    });
  });

  test("\\timing without arg → error", () => {
    const r = dispatchMeta(pg, { cmd: "\\timing", args: [] });
    expect(r.kind).toBe("error");
  });

  test("\\timing with bogus arg → error", () => {
    const r = dispatchMeta(pg, { cmd: "\\timing", args: ["maybe"] });
    expect(r.kind).toBe("error");
  });

  test("unknown meta-command → error", () => {
    const r = dispatchMeta(pg, { cmd: "\\nope", args: [] });
    expect(r.kind).toBe("error");
    if (r.kind === "error") expect(r.text).toContain("\\?");
  });
});
