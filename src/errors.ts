export class DbenvError extends Error {
  readonly code: string;
  readonly exitCode: number;

  constructor(message: string, opts: { code?: string; exitCode?: number } = {}) {
    super(message);
    this.name = "DbenvError";
    this.code = opts.code ?? "E_DBENV";
    this.exitCode = opts.exitCode ?? 1;
  }
}

export function isDbenvError(e: unknown): e is DbenvError {
  return e instanceof DbenvError;
}

export function die(message: string, exitCode = 1): never {
  process.stderr.write(`dbenv: ${message}\n`);
  process.exit(exitCode);
}
