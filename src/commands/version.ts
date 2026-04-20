// Populated at build time via --define, with a runtime fallback.
declare const DBENV_VERSION: string | undefined;

export function versionString(): string {
  const v = typeof DBENV_VERSION !== "undefined" ? DBENV_VERSION : "0.1.0";
  const bun = typeof Bun !== "undefined" && Bun.version ? `bun ${Bun.version}` : "bun";
  return `dbenv ${v} (${bun})`;
}

export function runVersion(): number {
  process.stdout.write(`${versionString()}\n`);
  return 0;
}
