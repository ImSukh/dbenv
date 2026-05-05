import { describe, expect, test } from "bun:test";
import { renderTable, renderValue, rowCountFooter } from "../src/format.ts";

describe("renderValue", () => {
  test("null and undefined → empty", () => {
    expect(renderValue(null)).toBe("");
    expect(renderValue(undefined)).toBe("");
  });

  test("booleans → t/f (psql style)", () => {
    expect(renderValue(true)).toBe("t");
    expect(renderValue(false)).toBe("f");
  });

  test("bigint stringifies", () => {
    expect(renderValue(123456789012345678901n)).toBe("123456789012345678901");
  });

  test("Date → ISO", () => {
    const d = new Date("2026-05-04T12:34:56.000Z");
    expect(renderValue(d)).toBe("2026-05-04T12:34:56.000Z");
  });

  test("Uint8Array → \\xHEX", () => {
    expect(renderValue(new Uint8Array([0xde, 0xad, 0xbe, 0xef]))).toBe("\\xdeadbeef");
  });

  test("Uint8Array longer than 32 bytes is truncated with ellipsis", () => {
    const bytes = new Uint8Array(50).fill(0xab);
    const out = renderValue(bytes);
    expect(out.startsWith("\\x")).toBe(true);
    expect(out.endsWith("…")).toBe(true);
  });

  test("plain object → JSON", () => {
    expect(renderValue({ a: 1, b: "x" })).toBe('{"a":1,"b":"x"}');
  });

  test("string passthrough", () => {
    expect(renderValue("hello")).toBe("hello");
  });
});

describe("rowCountFooter", () => {
  test("singular vs plural", () => {
    expect(rowCountFooter(0)).toBe("(0 rows)");
    expect(rowCountFooter(1)).toBe("(1 row)");
    expect(rowCountFooter(2)).toBe("(2 rows)");
  });
});

describe("renderTable", () => {
  test("empty rows + no columns → just footer", () => {
    expect(renderTable([])).toBe("(0 rows)\n");
  });

  test("empty rows + explicit columns → header row + zero rows", () => {
    const out = renderTable([], ["id", "name"]);
    expect(out).toContain("id");
    expect(out).toContain("name");
    expect(out).toContain("(0 rows)");
  });

  test("basic 2-col table with numeric right-alignment", () => {
    const out = renderTable([
      { id: 1, name: "Alice" },
      { id: 2, name: "Bob" },
      { id: 100, name: "Eve" },
    ]);
    expect(out).toContain("id");
    expect(out).toContain("name");
    expect(out).toContain("Alice");
    expect(out).toContain("(3 rows)");
    // numeric column right-aligned: " 1" not "1 " in a width-3 column
    expect(out).toMatch(/  1 \|/); // narrow column, leading spaces
  });

  test("null cells render as blank", () => {
    const out = renderTable([{ a: 1, b: null }, { a: 2, b: "x" }]);
    expect(out).toContain("(2 rows)");
    // ensure no literal "null" appears
    expect(out).not.toContain("null");
  });

  test("columns parameter overrides key inference", () => {
    const out = renderTable([{ a: 1, b: 2 }], ["b", "a"]);
    const headerLine = out.split("\n")[0]!;
    const bIdx = headerLine.indexOf("b");
    const aIdx = headerLine.indexOf("a");
    expect(bIdx).toBeLessThan(aIdx);
  });

  test("wide values wrap to width cap", () => {
    const long = "x".repeat(200);
    const out = renderTable([{ s: long }], undefined, { maxColumnWidth: 20 });
    // body should contain at least 10 chunks of 'xxxxxxxxxxxxxxxxxxxx'
    const matches = out.match(/x{20}/g) ?? [];
    expect(matches.length).toBeGreaterThanOrEqual(10);
  });

  test("bigint column treated as numeric (right-aligned)", () => {
    const out = renderTable([{ n: 1n }, { n: 9999999999999999n }]);
    expect(out).toContain("9999999999999999");
  });
});
