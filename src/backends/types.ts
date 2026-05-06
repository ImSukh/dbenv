import type { Catalog } from "../catalog.ts";
import type { CompletionContext } from "../completion.ts";
import type { Connection } from "../config.ts";
import type { DbenvFile } from "../dbenv-file.ts";

/** Open driver identifier — backends register their own. Examples: "postgres", "mysql", "bigquery". */
export type DriverId = string;

/** What auth artifact (if any) this backend needs. Drives `dbenv add` UX and resolve.ts. */
export type CredentialKind =
  | { kind: "password" }              // pg, mysql
  | { kind: "connection-string" }     // mongo: secret IS the URI
  | { kind: "keyfile-path" }          // snowflake key-pair, BQ service-account JSON
  | { kind: "ambient" }               // BQ ADC, DynamoDB IAM
  | { kind: "none" };                  // sqlite-style; nothing required

/** What `resolve()` produces for a given backend. The shape depends on credentialKind. */
export type ResolvedSecret =
  | { kind: "none" }
  | { kind: "password"; value: string }
  | { kind: "connection-string"; value: string }
  | { kind: "keyfile-path"; path: string }
  | { kind: "ambient" };

/** Generalized result shape: tabular SQL OR document/item streams OR scalars. */
export interface Result {
  /** Discriminator. SQL backends always emit "rows". */
  shape: "rows" | "documents" | "scalar" | "empty";
  /** Always present (possibly empty). Populated for shape="rows". */
  rows: Array<Record<string, unknown>>;
  /** Column order. Empty when shape != "rows". */
  columns: string[];
  /** Document/item payloads. Used when shape="documents". */
  documents?: Array<Record<string, unknown>>;
  /** Free-form telemetry: jobId, bytesProcessed, RU, etc. Renderer ignores; --json passes through. */
  meta?: Record<string, unknown>;
}

/** A REPL session — stateful (reserved Bun.sql conn) or stateless (per-statement client). */
export interface BackendSession {
  database: string | undefined;
  runStatement(text: string): Promise<Result>;
  close(): Promise<void>;
}

/** Spec for a field that `dbenv add` / `dbenv edit` should prompt for or accept as a flag. */
export interface AddPromptField {
  /** Where the value lands. "host" → conn.host. "params.project" → conn.params.project. */
  key: string;
  prompt: string;
  /** Default shown in the prompt — string, or computed from the partially-built conn. */
  default?: string | ((ctx: { conn: Partial<Connection> }) => string);
  required?: boolean;
  /** Long flag names (without leading --). First entry is canonical; rest are aliases. */
  flags?: readonly string[];
  /** Short alias for the CLI flag (without leading -). */
  shortFlag?: string;
  /** If true, skip the interactive prompt — value only set if a flag was passed. */
  flagOnly?: boolean;
}

/** How `dbenv add` collects the secret for this backend. */
export type AddSecretMode =
  | { mode: "skip" }
  | { mode: "password"; prompt: string }
  | { mode: "connection-string"; prompt: string; viaStdinOnly?: boolean }
  | { mode: "keyfile-path"; prompt: string };

export interface AddPromptSpec {
  fields: readonly AddPromptField[];
  secret: AddSecretMode;
}

/** What a meta-command resolves to. Mirrors the existing MetaResult. */
export type MetaResolution =
  | { kind: "exit" }
  | { kind: "message"; text: string }
  | { kind: "error"; text: string }
  | { kind: "set"; option: "timing" | "expanded"; value: boolean }
  | { kind: "refresh" }
  | { kind: "query"; sql: string };

export interface MetaCommandHandler {
  (args: string[]): MetaResolution;
}

export interface DoctorCheck {
  name: string;
  ok: boolean;
  line: string;
}

/** A backend implementation. One per data store. */
export interface Backend {
  // ── Identity ─────────────────────────────────────────────────────────────
  id: DriverId;
  /** Aliases accepted in TOML / CLI. e.g. postgres → ["postgresql", "pg"]. */
  aliases: readonly string[];
  /** Human label for banners / list output. */
  label: string;

  // ── Auth ─────────────────────────────────────────────────────────────────
  credentialKind: CredentialKind;

  // ── Required behavior ────────────────────────────────────────────────────
  /** Validate + normalize a raw TOML connection entry into a typed Connection. Throws DbenvError. */
  validate(name: string, entry: Record<string, unknown>): Connection;

  /** One-shot execution path (used by `dbenv "<sql>"`, stdin scripts, `dbenv test`). */
  execute(
    conn: Connection,
    secret: ResolvedSecret,
    overrides: DbenvFile,
    text: string
  ): Promise<Result>;

  /** REPL session. Stateful backends hold a reserved connection here; stateless ones return a thin wrapper. */
  openSession(
    conn: Connection,
    secret: ResolvedSecret,
    overrides: DbenvFile
  ): Promise<BackendSession>;

  /** How `dbenv current` renders this connection — DSN string and JSON payload. */
  formatConnectionTarget(
    conn: Connection,
    secret: ResolvedSecret,
    opts: { showSecret: boolean }
  ): { dsn: string; json: Record<string, unknown> };

  /** Drives `dbenv add` / `dbenv edit` flag set and prompt order. */
  addPromptSpec: AddPromptSpec;

  // ── Optional behavior — defaults from sqlDefaults for SQL backends ───────
  /** Multi-statement input split. Default: SQL-style (semicolons + dollar quotes). */
  splitStatements?(text: string): { statements: string[]; trailing: string };
  /** Whether buffered input forms a complete statement (REPL multi-line gate). */
  isInputComplete?(text: string): boolean;
  /** Tab-completion context classifier (cursor → meta/table/column/keyword). */
  classifyContext?(buffer: string): CompletionContext;
  /** Keyword set for tab completion. */
  keywords?: readonly string[];
  /** Load schema/table/column catalog for completion + banner. */
  loadCatalog?(session: BackendSession): Promise<Catalog>;
  /** Backslash meta-commands (\d, \dt, \du, etc). Key includes the backslash. */
  metaCommands?: Record<string, MetaCommandHandler>;
  /** Per-backend health check used by `dbenv doctor`. Only invoked when this backend is in use. */
  doctor?(): Promise<DoctorCheck[]>;
}
