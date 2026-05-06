import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { bigqueryBackend, decodeValue } from "../../src/backends/bigquery.ts";

// ── Mocked fetch + gcloud ──────────────────────────────────────────────────
//
// BigQuery backend uses fetch + Bun.spawn(gcloud). In tests we replace both
// so the suite stays hermetic — no network, no gcloud install needed.

interface FetchCall {
  url: string;
  init: { method: string; body?: string; headers?: Record<string, string> };
}

const realFetch = globalThis.fetch;
const realSpawn = Bun.spawn;
const fetchCalls: FetchCall[] = [];
let fetchHandler: (call: FetchCall) => Response | Promise<Response> = () =>
  new Response("{}", { status: 200 });

function installFetchMock(): void {
  globalThis.fetch = (async (input: unknown, init?: unknown) => {
    const url = typeof input === "string" ? input : (input as { url: string }).url;
    const i = (init ?? {}) as {
      method?: string;
      body?: string;
      headers?: Record<string, string>;
    };
    const call: FetchCall = {
      url,
      init: {
        method: i.method ?? "GET",
        body: typeof i.body === "string" ? i.body : undefined,
        headers: i.headers,
      },
    };
    fetchCalls.push(call);
    return fetchHandler(call);
  }) as typeof fetch;
}

function installGcloudMock(token: string, exitCode = 0, stderr = ""): void {
  Bun.spawn = ((cmd: string[]) => {
    if (!cmd[0]?.endsWith("gcloud")) return realSpawn(cmd as string[]);
    return {
      stdout: new Response(token).body,
      stderr: new Response(stderr).body,
      exited: Promise.resolve(exitCode),
      exitCode,
    } as unknown as ReturnType<typeof Bun.spawn>;
  }) as typeof Bun.spawn;
  // Bun.which looks up via PATH; pretend gcloud exists.
  const realWhich = Bun.which;
  (Bun as unknown as { which: typeof Bun.which }).which = ((name: string) => {
    if (name === "gcloud") return "/usr/bin/gcloud";
    return realWhich(name);
  }) as typeof Bun.which;
}

beforeEach(() => {
  fetchCalls.length = 0;
  fetchHandler = () => new Response("{}", { status: 200 });
  installFetchMock();
  installGcloudMock("ya29.test-token");
});

afterEach(() => {
  globalThis.fetch = realFetch;
  Bun.spawn = realSpawn;
});

// ── Validation ─────────────────────────────────────────────────────────────

describe("bigquery validate", () => {
  test("project at top level lands in params", () => {
    const conn = bigqueryBackend.validate("p", {
      driver: "bigquery",
      project: "my-proj",
      location: "US",
      dataset: "analytics",
    });
    expect(conn).toEqual({
      driver: "bigquery",
      params: { project: "my-proj", location: "US", dataset: "analytics" },
    });
  });

  test("project under [params] table also works", () => {
    const conn = bigqueryBackend.validate("p", {
      driver: "bigquery",
      params: { project: "my-proj", location: "EU" },
    });
    expect(conn.params).toEqual({ project: "my-proj", location: "EU" });
  });

  test("missing project throws", () => {
    expect(() =>
      bigqueryBackend.validate("p", { driver: "bigquery", location: "US" })
    ).toThrow(/requires 'project'/);
  });

  test("network fields rejected", () => {
    expect(() =>
      bigqueryBackend.validate("p", {
        driver: "bigquery",
        project: "x",
        host: "bigquery.googleapis.com",
      })
    ).toThrow(/'host' is not valid for bigquery/);
  });

  test("non-string project rejected", () => {
    expect(() =>
      bigqueryBackend.validate("p", { driver: "bigquery", project: 42 })
    ).toThrow(/'project' must be a string/);
  });
});

// ── Schema decoding ─────────────────────────────────────────────────────────

describe("decodeValue", () => {
  test("BOOL → boolean", () => {
    expect(decodeValue({ name: "b", type: "BOOL" }, "true")).toBe(true);
    expect(decodeValue({ name: "b", type: "BOOL" }, "false")).toBe(false);
  });

  test("INT64 in safe range → number", () => {
    expect(decodeValue({ name: "n", type: "INT64" }, "42")).toBe(42);
    expect(decodeValue({ name: "n", type: "INT64" }, "-7")).toBe(-7);
  });

  test("INT64 beyond safe range → string (preserves precision)", () => {
    expect(decodeValue({ name: "n", type: "INT64" }, "9007199254740993")).toBe(
      "9007199254740993"
    );
  });

  test("FLOAT64 → number", () => {
    expect(decodeValue({ name: "f", type: "FLOAT64" }, "3.14")).toBe(3.14);
  });

  test("STRING passes through", () => {
    expect(decodeValue({ name: "s", type: "STRING" }, "hi")).toBe("hi");
  });

  test("TIMESTAMP/DATE pass through as strings", () => {
    expect(
      decodeValue({ name: "t", type: "TIMESTAMP" }, "2024-01-01 00:00:00 UTC")
    ).toBe("2024-01-01 00:00:00 UTC");
  });

  test("null/undefined → null", () => {
    expect(decodeValue({ name: "x", type: "INT64" }, null)).toBe(null);
    expect(decodeValue({ name: "x", type: "INT64" }, undefined)).toBe(null);
  });

  test("RECORD/STRUCT decodes nested fields", () => {
    const field = {
      name: "r",
      type: "RECORD" as const,
      fields: [
        { name: "id", type: "INT64" },
        { name: "label", type: "STRING" },
      ],
    };
    const raw = { f: [{ v: "1" }, { v: "alpha" }] };
    expect(decodeValue(field, raw)).toEqual({ id: 1, label: "alpha" });
  });

  test("REPEATED scalar decodes to array", () => {
    const field = { name: "tags", type: "STRING", mode: "REPEATED" as const };
    const raw = [{ v: "a" }, { v: "b" }, { v: "c" }];
    expect(decodeValue(field, raw)).toEqual(["a", "b", "c"]);
  });
});

// ── execute ────────────────────────────────────────────────────────────────

const conn = {
  driver: "bigquery",
  params: { project: "myproj", location: "US", dataset: "analytics" },
};

describe("bigquery execute", () => {
  test("POSTs to projects/{id}/queries with bearer token + body", async () => {
    fetchHandler = () =>
      new Response(
        JSON.stringify({
          jobComplete: true,
          schema: { fields: [{ name: "n", type: "INT64" }] },
          rows: [{ f: [{ v: "1" }] }],
          totalRows: "1",
          jobReference: { jobId: "j1", location: "US", projectId: "myproj" },
          totalBytesProcessed: "0",
        }),
        { status: 200 }
      );

    const result = await bigqueryBackend.execute(
      conn,
      { kind: "ambient" },
      { connection: "bq" },
      "SELECT 1 AS n"
    );

    expect(fetchCalls).toHaveLength(1);
    expect(fetchCalls[0]!.url).toBe(
      "https://bigquery.googleapis.com/bigquery/v2/projects/myproj/queries"
    );
    expect(fetchCalls[0]!.init.method).toBe("POST");
    expect(fetchCalls[0]!.init.headers!.Authorization).toBe("Bearer ya29.test-token");

    const body = JSON.parse(fetchCalls[0]!.init.body!);
    expect(body.query).toBe("SELECT 1 AS n");
    expect(body.useLegacySql).toBe(false);
    expect(body.location).toBe("US");
    expect(body.defaultDataset).toEqual({
      datasetId: "analytics",
      projectId: "myproj",
    });

    expect(result).toEqual({
      shape: "rows",
      rows: [{ n: 1 }],
      columns: ["n"],
      meta: { jobId: "j1", bytesProcessed: "0" },
    });
  });

  test("polls when jobComplete=false on initial response", async () => {
    let callIndex = 0;
    fetchHandler = () => {
      callIndex++;
      if (callIndex === 1) {
        return new Response(
          JSON.stringify({
            jobComplete: false,
            jobReference: { jobId: "j2", location: "US", projectId: "myproj" },
          }),
          { status: 200 }
        );
      }
      return new Response(
        JSON.stringify({
          jobComplete: true,
          schema: { fields: [{ name: "x", type: "STRING" }] },
          rows: [{ f: [{ v: "ok" }] }],
          jobReference: { jobId: "j2", location: "US" },
        }),
        { status: 200 }
      );
    };

    const result = await bigqueryBackend.execute(
      conn,
      { kind: "ambient" },
      { connection: "bq" },
      "SELECT 'ok' AS x"
    );

    expect(fetchCalls).toHaveLength(2);
    expect(fetchCalls[1]!.url).toContain("/queries/j2?");
    expect(fetchCalls[1]!.url).toContain("location=US");
    expect(result.rows).toEqual([{ x: "ok" }]);
  });

  test("paginates on pageToken", async () => {
    let callIndex = 0;
    fetchHandler = () => {
      callIndex++;
      if (callIndex === 1) {
        return new Response(
          JSON.stringify({
            jobComplete: true,
            schema: { fields: [{ name: "v", type: "INT64" }] },
            rows: [{ f: [{ v: "1" }] }],
            pageToken: "tok-2",
            jobReference: { jobId: "j3", location: "US" },
          }),
          { status: 200 }
        );
      }
      return new Response(
        JSON.stringify({
          jobComplete: true,
          schema: { fields: [{ name: "v", type: "INT64" }] },
          rows: [{ f: [{ v: "2" }] }, { f: [{ v: "3" }] }],
          jobReference: { jobId: "j3", location: "US" },
        }),
        { status: 200 }
      );
    };

    const result = await bigqueryBackend.execute(
      conn,
      { kind: "ambient" },
      { connection: "bq" },
      "SELECT v FROM t"
    );

    expect(fetchCalls.length).toBeGreaterThanOrEqual(2);
    expect(fetchCalls[1]!.url).toContain("pageToken=tok-2");
    expect(result.rows).toEqual([{ v: 1 }, { v: 2 }, { v: 3 }]);
  });

  test("4xx response surfaces BigQuery error message", async () => {
    fetchHandler = () =>
      new Response(
        JSON.stringify({ error: { code: 400, message: "Syntax error: missing FROM" } }),
        { status: 400 }
      );

    await expect(
      bigqueryBackend.execute(
        conn,
        { kind: "ambient" },
        { connection: "bq" },
        "SELECT * WHERE"
      )
    ).rejects.toThrow(/Syntax error: missing FROM/);
  });

  test("401 triggers token refresh + retry once", async () => {
    let calls = 0;
    fetchHandler = () => {
      calls++;
      if (calls === 1) return new Response("{}", { status: 401 });
      return new Response(
        JSON.stringify({
          jobComplete: true,
          schema: { fields: [{ name: "n", type: "INT64" }] },
          rows: [{ f: [{ v: "1" }] }],
          jobReference: { jobId: "j", location: "US" },
        }),
        { status: 200 }
      );
    };

    const result = await bigqueryBackend.execute(
      conn,
      { kind: "ambient" },
      { connection: "bq" },
      "SELECT 1 AS n"
    );
    expect(result.rows).toEqual([{ n: 1 }]);
    // Should have made the original 401 request + retry = at least 2 calls.
    expect(fetchCalls.length).toBeGreaterThanOrEqual(2);
  });

  test("rejects postgres-only overrides", async () => {
    await expect(
      bigqueryBackend.execute(
        conn,
        { kind: "ambient" },
        { connection: "bq", role: "ro" },
        "SELECT 1"
      )
    ).rejects.toThrow(/role.*postgres-only/);

    await expect(
      bigqueryBackend.execute(
        conn,
        { kind: "ambient" },
        { connection: "bq", search_path: "x" },
        "SELECT 1"
      )
    ).rejects.toThrow(/search_path.*postgres-only/);
  });

  test("schema override (overrides.schema) takes precedence over conn.params.dataset", async () => {
    fetchHandler = () =>
      new Response(
        JSON.stringify({
          jobComplete: true,
          jobReference: { jobId: "j", location: "US" },
        }),
        { status: 200 }
      );

    await bigqueryBackend.execute(
      conn,
      { kind: "ambient" },
      { connection: "bq", schema: "from_dbenv" },
      "SELECT 1"
    );

    const body = JSON.parse(fetchCalls[0]!.init.body!);
    expect(body.defaultDataset.datasetId).toBe("from_dbenv");
  });
});

// ── formatConnectionTarget ─────────────────────────────────────────────────

describe("bigquery formatConnectionTarget", () => {
  test("builds bigquery:// DSN with project/dataset/location", () => {
    const { dsn, json } = bigqueryBackend.formatConnectionTarget(
      conn,
      { kind: "ambient" },
      { showSecret: false }
    );
    expect(dsn).toBe("bigquery://myproj/analytics?location=US");
    expect(json.driver).toBe("bigquery");
    expect(json.project).toBe("myproj");
    expect(json.dataset).toBe("analytics");
    expect(json.location).toBe("US");
    expect(json.auth).toContain("ambient");
  });

  test("project-only (no dataset/location)", () => {
    const { dsn } = bigqueryBackend.formatConnectionTarget(
      { driver: "bigquery", params: { project: "p" } },
      { kind: "ambient" },
      { showSecret: false }
    );
    expect(dsn).toBe("bigquery://p");
  });
});
