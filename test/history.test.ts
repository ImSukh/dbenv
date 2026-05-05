import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { appendHistory, loadHistory } from "../src/history.ts";

let dirs: string[] = [];

afterEach(() => {
  for (const d of dirs) {
    try { rmSync(d, { recursive: true, force: true }); } catch { /* ignore */ }
  }
  dirs = [];
});

function mkTmp(): string {
  const d = mkdtempSync(join(tmpdir(), "dbenv-history-"));
  dirs.push(d);
  return d;
}

describe("appendHistory", () => {
  test("creates the file with mode 0600", () => {
    const path = `${mkTmp()}/history`;
    appendHistory(path, "select 1;");
    const mode = statSync(path).mode & 0o777;
    expect(mode).toBe(0o600);
    expect(readFileSync(path, "utf8")).toBe("select 1;\n");
  });

  test("tightens perms when file pre-exists with looser mode", () => {
    const path = `${mkTmp()}/history`;
    writeFileSync(path, "old line\n");
    chmodSync(path, 0o644); // simulate copied-in file with permissive perms
    expect(statSync(path).mode & 0o777).toBe(0o644);

    appendHistory(path, "new line");

    const mode = statSync(path).mode & 0o777;
    expect(mode).toBe(0o600);
    expect(readFileSync(path, "utf8")).toBe("old line\nnew line\n");
  });

  test("appends preserve previous contents", () => {
    const path = `${mkTmp()}/history`;
    appendHistory(path, "a");
    appendHistory(path, "b");
    appendHistory(path, "c");
    expect(readFileSync(path, "utf8")).toBe("a\nb\nc\n");
  });

  test("creates parent dirs as needed", () => {
    const path = `${mkTmp()}/nested/deeper/history`;
    appendHistory(path, "x");
    expect(readFileSync(path, "utf8")).toBe("x\n");
    expect(statSync(path).mode & 0o777).toBe(0o600);
  });

  test("loadHistory returns lines, filters empty", () => {
    const path = `${mkTmp()}/history`;
    writeFileSync(path, "a\nb\n\nc\n");
    expect(loadHistory(path)).toEqual(["a", "b", "c"]);
  });

  test("loadHistory returns empty list for missing file", () => {
    expect(loadHistory(`${mkTmp()}/nope`)).toEqual([]);
  });
});
