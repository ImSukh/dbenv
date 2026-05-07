import { classify } from "./dispatch.ts";
import { isDbenvError } from "./errors.ts";
import { renderResult } from "./format.ts";
import { runReplLoop } from "./repl.ts";
import { resolveInteractive } from "./resolve.ts";

import { runAdd } from "./commands/add.ts";
import { runCurrent } from "./commands/current.ts";
import { runDoctor } from "./commands/doctor.ts";
import { runEdit } from "./commands/edit.ts";
import { runInit } from "./commands/init.ts";
import { runHelp, HELP_TEXT } from "./commands/help.ts";
import { runList } from "./commands/list.ts";
import { runRemove } from "./commands/remove.ts";
import { runSelfUpdate } from "./commands/self-update.ts";
import { runTest } from "./commands/test.ts";
import { runVersion } from "./commands/version.ts";

async function main(): Promise<number> {
  const rawArgs = Bun.argv.slice(2);
  const stdin = process.stdin;
  const stdinIsTty = stdin.isTTY === true;

  // Peel the global --json flag so classify() doesn't reject it as "unknown".
  // Subcommands that already accept --json (current, list) get it re-injected
  // into their own args list below.
  const jsonFlag = rawArgs.includes("--json");
  const args = jsonFlag ? rawArgs.filter((a) => a !== "--json") : rawArgs;

  const c = classify({ args, stdinIsTty });

  switch (c.kind) {
    case "help":
      return runHelp();
    case "version":
      return runVersion();
    case "error":
      process.stderr.write(`dbenv: ${c.message}\n\n${HELP_TEXT}`);
      return 2;
    case "repl":
      return await runRepl();
    case "stdin":
      return await runStdin({ json: jsonFlag });
    case "sql":
      return await runSql(c.sql, { json: jsonFlag });
    case "subcommand":
      return await dispatchSubcommand(
        c.name,
        jsonFlag ? [...c.args, "--json"] : c.args
      );
  }
}

async function dispatchSubcommand(name: string, args: string[]): Promise<number> {
  switch (name) {
    case "init":
      return await runInit(args);
    case "add":
      return await runAdd(args);
    case "edit":
      return await runEdit(args);
    case "remove":
    case "rm":
      return await runRemove(args);
    case "list":
    case "ls":
      return await runList(args);
    case "current":
      return await runCurrent(args);
    case "test":
      return await runTest(args);
    case "doctor":
      return await runDoctor(args);
    case "self-update":
      return await runSelfUpdate(args);
    case "help":
      return runHelp();
    case "version":
      return runVersion();
    default:
      process.stderr.write(`dbenv: unknown subcommand '${name}'\n`);
      return 2;
  }
}

async function runSql(sql: string, opts: { json: boolean }): Promise<number> {
  const r = await resolveInteractive();
  const result = await r.backend.execute(r.conn, r.secret, r.overrides, sql);
  process.stdout.write(renderResult(result, { json: opts.json }));
  return 0;
}

async function runStdin(opts: { json: boolean }): Promise<number> {
  const r = await resolveInteractive();
  const script = await new Response(process.stdin as unknown as ReadableStream).text();
  if (script.trim().length === 0) return 0;
  const result = await r.backend.execute(r.conn, r.secret, r.overrides, script);
  process.stdout.write(renderResult(result, { json: opts.json }));
  return 0;
}

async function runRepl(): Promise<number> {
  const r = await resolveInteractive();
  return await runReplLoop(r);
}

try {
  const code = await main();
  process.exit(code);
} catch (e) {
  if (isDbenvError(e)) {
    process.stderr.write(`dbenv: ${e.message}\n`);
    process.exit(e.exitCode);
  }
  if (e instanceof Error) {
    process.stderr.write(`dbenv: ${e.message}\n`);
    if (Bun.env.DBENV_DEBUG) process.stderr.write(`${e.stack}\n`);
    process.exit(1);
  }
  process.stderr.write(`dbenv: unknown error: ${String(e)}\n`);
  process.exit(1);
}
