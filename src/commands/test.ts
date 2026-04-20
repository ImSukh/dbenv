import { buildDsn } from "../dsn.ts";
import { parseFlags } from "../dispatch.ts";
import { resolve } from "../resolve.ts";
import { runUsql } from "../usql.ts";

export async function runTest(args: string[]): Promise<number> {
  const { positional } = parseFlags(args, []);
  const nameOverride = positional[0];
  const r = await resolve({ nameOverride });
  const built = buildDsn(r);

  const start = Bun.nanoseconds();
  const code = await runUsql({
    dsn: built.dsn,
    mode: "exec",
    sql: "select 1",
    preScripts: built.preScripts,
  });
  const elapsedMs = ((Bun.nanoseconds() - start) / 1_000_000).toFixed(1);
  if (code === 0) {
    process.stdout.write(`✓ ${r.name} ok (${elapsedMs} ms)\n`);
  } else {
    process.stderr.write(`✗ ${r.name} failed (exit ${code}, ${elapsedMs} ms)\n`);
  }
  return code;
}
