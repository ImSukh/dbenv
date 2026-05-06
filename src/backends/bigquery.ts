import type { Catalog } from "../catalog.ts";
import { groupColumnsByTable } from "../catalog.ts";
import type { Connection } from "../config.ts";
import type { DbenvFile } from "../dbenv-file.ts";
import { DbenvError } from "../errors.ts";
import { parseParams } from "./parse-utils.ts";
import { isStatementComplete, splitStatements, SQL_KEYWORDS } from "./sqlDefaults.ts";
import type {
  Backend,
  BackendSession,
  DoctorCheck,
  MetaResolution,
  Result,
  ResolvedSecret,
} from "./types.ts";

const DRIVER_ID = "bigquery";
const ALIASES = ["bq"] as const;

const API_ROOT = "https://bigquery.googleapis.com/bigquery/v2";
const QUERY_TIMEOUT_MS = 30000;

// ── Validate ───────────────────────────────────────────────────────────────

function validate(name: string, entry: Record<string, unknown>): Connection {
  // BigQuery accepts project/dataset/location either at the top level of the
  // entry or nested under [params]. Top-level keys get folded into params so
  // saveConfig writes them under [params] for round-trip stability.
  const params: Record<string, string> = {};

  for (const k of ["project", "dataset", "location"]) {
    const v = entry[k];
    if (v !== undefined) {
      if (typeof v !== "string") {
        throw new DbenvError(`connection '${name}': '${k}' must be a string`);
      }
      params[k] = v;
    }
  }
  const fromParams = parseParams(name, entry.params);
  if (fromParams) Object.assign(params, fromParams);

  if (!params.project) {
    throw new DbenvError(
      `connection '${name}': bigquery requires 'project' (the GCP project ID). ` +
        `set it under [params.project] or pass --project on dbenv add.`
    );
  }

  // Reject network-only fields with a clear error so users don't get silently-ignored config.
  for (const k of ["host", "port", "user", "database", "sslmode"]) {
    if (entry[k] !== undefined) {
      throw new DbenvError(
        `connection '${name}': '${k}' is not valid for bigquery. ` +
          `use project/dataset/location instead.`
      );
    }
  }

  return { driver: DRIVER_ID, params };
}

// ── Auth ───────────────────────────────────────────────────────────────────

async function gcloudAccessToken(): Promise<string> {
  const cmd = Bun.which("gcloud");
  if (!cmd) {
    throw new DbenvError(
      "bigquery: gcloud CLI not found. install from " +
        "https://cloud.google.com/sdk/docs/install, then run 'gcloud auth login'."
    );
  }
  const proc = Bun.spawn([cmd, "auth", "print-access-token"], {
    stdio: ["ignore", "pipe", "pipe"],
  });
  const [stdout, stderr] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ]);
  await proc.exited;
  if (proc.exitCode !== 0) {
    const err = stderr.trim() || `exit ${proc.exitCode}`;
    throw new DbenvError(
      `bigquery: gcloud auth print-access-token failed: ${err}\n` +
        `try: gcloud auth login`,
      { code: "E_BQ_AUTH", exitCode: 2 }
    );
  }
  const token = stdout.trim();
  if (!token) {
    throw new DbenvError("bigquery: gcloud returned an empty access token");
  }
  return token;
}

interface TokenSource {
  get(): Promise<string>;
  invalidate(): void;
}

function freshTokenSource(): TokenSource {
  let cached: Promise<string> | null = null;
  return {
    async get(): Promise<string> {
      if (!cached) cached = gcloudAccessToken();
      return cached;
    },
    invalidate(): void {
      cached = null;
    },
  };
}

// ── REST plumbing ──────────────────────────────────────────────────────────

interface BqError {
  error?: { code?: number; message?: string; errors?: Array<{ message: string }> };
}

async function bqRequest<T>(
  url: string,
  init: { method: string; body?: string },
  tokens: TokenSource
): Promise<T> {
  const doFetch = async (): Promise<Response> => {
    const token = await tokens.get();
    return fetch(url, {
      method: init.method,
      body: init.body,
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
    });
  };

  let res = await doFetch();
  if (res.status === 401) {
    tokens.invalidate();
    res = await doFetch();
  }

  const text = await res.text();
  let body: unknown;
  try {
    body = text.length > 0 ? JSON.parse(text) : {};
  } catch {
    throw new DbenvError(
      `bigquery: non-JSON response (HTTP ${res.status}): ${text.slice(0, 200)}`,
      { code: "E_BQ_HTTP", exitCode: 1 }
    );
  }

  if (!res.ok) {
    const err = (body as BqError).error;
    const msg = err?.message ?? `HTTP ${res.status}`;
    throw new DbenvError(`bigquery: ${msg}`, { code: "E_BQ_HTTP", exitCode: 1 });
  }
  return body as T;
}

// ── Schema decoding ────────────────────────────────────────────────────────

interface BqField {
  name: string;
  type: string;
  mode?: "NULLABLE" | "REQUIRED" | "REPEATED";
  fields?: BqField[];
}

interface BqSchema {
  fields: BqField[];
}

interface BqCell {
  v: unknown;
}

interface BqRow {
  f: BqCell[];
}

interface QueryResponse {
  schema?: BqSchema;
  jobReference?: { jobId: string; location?: string; projectId?: string };
  totalRows?: string;
  rows?: BqRow[];
  pageToken?: string;
  totalBytesProcessed?: string;
  jobComplete: boolean;
  cacheHit?: boolean;
}

export function decodeValue(field: BqField, raw: unknown): unknown {
  if (raw === null || raw === undefined) return null;

  if (field.mode === "REPEATED") {
    if (!Array.isArray(raw)) return raw;
    const inner: BqField = { ...field, mode: undefined };
    return raw.map((cell) => {
      const v = (cell as BqCell)?.v ?? cell;
      return decodeValue(inner, v);
    });
  }

  if (field.type === "RECORD" || field.type === "STRUCT") {
    const r = raw as { f?: BqCell[] };
    if (!r.f || !field.fields) return raw;
    const obj: Record<string, unknown> = {};
    field.fields.forEach((f, i) => {
      obj[f.name] = decodeValue(f, r.f![i]?.v);
    });
    return obj;
  }

  if (typeof raw !== "string") return raw;
  switch (field.type) {
    case "BOOL":
    case "BOOLEAN":
      return raw === "true";
    case "FLOAT":
    case "FLOAT64":
      return parseFloat(raw);
    case "INT64":
    case "INTEGER": {
      // Stay as string when JS number can't represent it losslessly.
      if (!/^-?\d+$/.test(raw)) return raw;
      const n = Number(raw);
      if (!Number.isSafeInteger(n)) return raw;
      return n;
    }
    default:
      return raw;
  }
}

function rowsToObjects(
  schema: BqSchema,
  rows: ReadonlyArray<BqRow>
): Array<Record<string, unknown>> {
  return rows.map((row) => {
    const obj: Record<string, unknown> = {};
    schema.fields.forEach((field, i) => {
      obj[field.name] = decodeValue(field, row.f[i]?.v);
    });
    return obj;
  });
}

// ── Query execution ────────────────────────────────────────────────────────

function rejectPostgresOverrides(overrides: DbenvFile): void {
  if (overrides.role !== undefined) {
    throw new DbenvError(
      "role override is postgres-only; bigquery connections do not support it"
    );
  }
  if (overrides.search_path !== undefined) {
    throw new DbenvError(
      "search_path override is postgres-only; bigquery connections do not support it"
    );
  }
}

interface BqContext {
  project: string;
  dataset?: string;
  location?: string;
}

function bqContextFor(conn: Connection, overrides: DbenvFile): BqContext {
  const project = conn.params?.project;
  if (!project) throw new DbenvError("bigquery: missing project");
  return {
    project,
    dataset: overrides.schema ?? conn.params?.dataset,
    location: conn.params?.location,
  };
}

async function runQuery(
  ctx: BqContext,
  text: string,
  tokens: TokenSource
): Promise<Result> {
  const queryUrl = `${API_ROOT}/projects/${encodeURIComponent(ctx.project)}/queries`;
  const body: Record<string, unknown> = {
    query: text,
    useLegacySql: false,
    timeoutMs: QUERY_TIMEOUT_MS,
  };
  if (ctx.location) body.location = ctx.location;
  if (ctx.dataset) {
    body.defaultDataset = { datasetId: ctx.dataset, projectId: ctx.project };
  }

  let response: QueryResponse = await bqRequest<QueryResponse>(
    queryUrl,
    { method: "POST", body: JSON.stringify(body) },
    tokens
  );

  // Poll for completion if the initial request timed out before the job finished.
  while (!response.jobComplete) {
    if (!response.jobReference) {
      throw new DbenvError("bigquery: incomplete job with no jobReference");
    }
    response = await getQueryResults(ctx, response.jobReference, undefined, tokens);
  }

  // Collect all pages of results.
  const allRows: BqRow[] = response.rows ? [...response.rows] : [];
  let pageToken = response.pageToken;
  while (pageToken && response.jobReference) {
    const next = await getQueryResults(ctx, response.jobReference, pageToken, tokens);
    if (next.rows) allRows.push(...next.rows);
    pageToken = next.pageToken;
  }

  const meta = extractMeta(response);

  if (!response.schema) {
    return { shape: "empty", rows: [], columns: [], meta };
  }
  return {
    shape: "rows",
    rows: rowsToObjects(response.schema, allRows),
    columns: response.schema.fields.map((f) => f.name),
    meta,
  };
}

async function getQueryResults(
  ctx: BqContext,
  jobRef: { jobId: string; location?: string },
  pageToken: string | undefined,
  tokens: TokenSource
): Promise<QueryResponse> {
  const params = new URLSearchParams();
  params.set("timeoutMs", String(QUERY_TIMEOUT_MS));
  const loc = jobRef.location ?? ctx.location;
  if (loc) params.set("location", loc);
  if (pageToken) params.set("pageToken", pageToken);
  const url =
    `${API_ROOT}/projects/${encodeURIComponent(ctx.project)}` +
    `/queries/${encodeURIComponent(jobRef.jobId)}?${params}`;
  return bqRequest<QueryResponse>(url, { method: "GET" }, tokens);
}

function extractMeta(r: QueryResponse): Record<string, unknown> {
  const meta: Record<string, unknown> = {};
  if (r.jobReference?.jobId) meta.jobId = r.jobReference.jobId;
  if (r.totalBytesProcessed) meta.bytesProcessed = r.totalBytesProcessed;
  if (r.cacheHit !== undefined) meta.cacheHit = r.cacheHit;
  return meta;
}

// ── Backend operations ─────────────────────────────────────────────────────

async function execute(
  conn: Connection,
  _secret: ResolvedSecret,
  overrides: DbenvFile,
  text: string
): Promise<Result> {
  rejectPostgresOverrides(overrides);
  const ctx = bqContextFor(conn, overrides);
  return runQuery(ctx, text, freshTokenSource());
}

async function openSession(
  conn: Connection,
  _secret: ResolvedSecret,
  overrides: DbenvFile
): Promise<BackendSession> {
  rejectPostgresOverrides(overrides);
  const ctx = bqContextFor(conn, overrides);
  const tokens = freshTokenSource();
  // Eager-fetch the token so REPL startup fails fast on auth misconfiguration
  // rather than at the first query.
  await tokens.get();

  const session: BackendSession & { __bq: BqContext } = {
    database: ctx.dataset,
    __bq: ctx,
    async runStatement(text: string): Promise<Result> {
      return runQuery(ctx, text, tokens);
    },
    async close(): Promise<void> {
      /* nothing to release for a stateless REST client */
    },
  };
  return session;
}

function bqContextFromSession(session: BackendSession): BqContext {
  const s = session as BackendSession & { __bq?: BqContext };
  if (!s.__bq) {
    throw new DbenvError("bigquery: loadCatalog called with non-bigquery session");
  }
  return s.__bq;
}

function formatConnectionTarget(
  conn: Connection,
  _secret: ResolvedSecret,
  _opts: { showSecret: boolean }
): { dsn: string; json: Record<string, unknown> } {
  const project = conn.params?.project ?? "";
  const dataset = conn.params?.dataset;
  const location = conn.params?.location;
  const path = dataset ? `${project}/${dataset}` : project;
  const qs = location ? `?location=${encodeURIComponent(location)}` : "";
  const dsn = `bigquery://${path}${qs}`;

  return {
    dsn,
    json: {
      driver: DRIVER_ID,
      project: project || null,
      dataset: dataset ?? null,
      location: location ?? null,
      auth: "ambient (gcloud)",
      dsn,
    },
  };
}

const metaCommands: Record<string, (args: string[]) => MetaResolution> = {
  "\\l": () => ({ kind: "error", text: "\\l requires a default dataset; use \\dn for project schemas" }),
  "\\dn": () => ({
    kind: "query",
    sql:
      "SELECT schema_name AS name FROM `INFORMATION_SCHEMA.SCHEMATA` " +
      "ORDER BY schema_name",
  }),
  "\\dt": () => ({
    kind: "query",
    sql:
      "SELECT table_schema AS schema, table_name AS name " +
      "FROM `INFORMATION_SCHEMA.TABLES` " +
      "WHERE table_type IN ('BASE TABLE', 'VIEW') " +
      "ORDER BY table_schema, table_name",
  }),
  "\\d": (args) => {
    const name = args[0];
    if (name === undefined) {
      return {
        kind: "query",
        sql:
          "SELECT table_schema AS schema, table_name AS name " +
          "FROM `INFORMATION_SCHEMA.TABLES` " +
          "WHERE table_type IN ('BASE TABLE', 'VIEW') " +
          "ORDER BY table_schema, table_name",
      };
    }
    const safe = name.replace(/[^A-Za-z0-9_$.]/g, "");
    return {
      kind: "query",
      sql:
        `SELECT column_name AS column_name, data_type AS type, is_nullable AS nullable ` +
        `FROM \`INFORMATION_SCHEMA.COLUMNS\` ` +
        `WHERE table_name = '${safe}' ORDER BY ordinal_position`,
    };
  },
};

async function loadCatalog(session: BackendSession): Promise<Catalog> {
  const ctx = bqContextFromSession(session);
  if (!ctx.dataset) {
    // Without a default dataset we'd need to enumerate datasets, then query each
    // for tables — expensive and noisy for large projects. Skip; users can set
    // a default dataset in connections.toml or .dbenv to enable completion.
    return { driver: DRIVER_ID, database: undefined, tables: [] };
  }
  // INFORMATION_SCHEMA.COLUMNS is scoped to the default dataset when no project
  // prefix is used. With a default dataset set on each query, this works.
  const sql =
    "SELECT table_schema AS schema, table_name AS name, " +
    "column_name AS column_name, data_type AS data_type, " +
    "is_nullable AS is_nullable " +
    "FROM `INFORMATION_SCHEMA.COLUMNS` " +
    "ORDER BY table_schema, table_name, ordinal_position";
  const result = await session.runStatement(sql);
  return {
    driver: DRIVER_ID,
    database: ctx.dataset,
    tables: groupColumnsByTable(result.rows),
  };
}

async function doctor(): Promise<DoctorCheck[]> {
  const cmd = Bun.which("gcloud");
  if (!cmd) {
    return [
      {
        name: "gcloud",
        ok: false,
        line: "✗ bigquery: gcloud CLI not found. install: https://cloud.google.com/sdk/docs/install",
      },
    ];
  }
  // Don't actually fetch a token here — that has network cost and may surface
  // auth prompts. Just confirm the binary exists; resolve.ts/exec will fail
  // helpfully if auth is missing.
  return [{ name: "gcloud", ok: true, line: "✓ gcloud CLI available" }];
}

export const bigqueryBackend: Backend = {
  id: DRIVER_ID,
  aliases: ALIASES,
  label: "BigQuery",
  credentialKind: { kind: "ambient" },

  validate,
  execute,
  openSession,
  formatConnectionTarget,

  splitStatements,
  isInputComplete: isStatementComplete,
  keywords: SQL_KEYWORDS,
  loadCatalog,
  metaCommands,
  doctor,

  addPromptSpec: {
    fields: [
      {
        key: "params.project",
        prompt: "GCP project: ",
        flags: ["project"],
        required: true,
      },
      {
        key: "params.location",
        prompt: "location [US]: ",
        default: "US",
        flags: ["location"],
      },
      {
        key: "params.dataset",
        prompt: "default dataset (optional): ",
        flags: ["dataset"],
      },
    ],
    secret: { mode: "skip" },
  },
};
