import { DbenvError } from "../errors.ts";
import type { Keychain } from "./index.ts";
import { SERVICE_NAME } from "./index.ts";

async function ensureAvailable(): Promise<string> {
  const bin = Bun.which("secret-tool");
  if (!bin) {
    throw new DbenvError(
      "secret-tool not found. install it (apt install libsecret-tools / dnf install libsecret) " +
        "or set DBENV_PASSWORD_<NAME> env vars for CI.",
      { code: "E_NO_SECRET_TOOL", exitCode: 2 }
    );
  }
  return bin;
}

export const libsecretKeychain: Keychain = {
  async get(name) {
    await ensureAvailable();
    const proc = Bun.spawn(
      ["secret-tool", "lookup", "service", SERVICE_NAME, "account", name],
      { stdio: ["ignore", "pipe", "pipe"] }
    );
    const [out, err, code] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    if (code === 0) return out.replace(/\n$/, "");
    if (code === 1 && out.length === 0) return null;
    throw new DbenvError(`secret-tool lookup failed (exit ${code}): ${err.trim()}`);
  },

  async set(name, password) {
    await ensureAvailable();
    const proc = Bun.spawn(
      [
        "secret-tool",
        "store",
        "--label",
        `dbenv: ${name}`,
        "service",
        SERVICE_NAME,
        "account",
        name,
      ],
      { stdio: ["pipe", "pipe", "pipe"] }
    );
    proc.stdin.write(password);
    await proc.stdin.end();
    const [err, code] = await Promise.all([new Response(proc.stderr).text(), proc.exited]);
    if (code !== 0) throw new DbenvError(`secret-tool store failed (exit ${code}): ${err.trim()}`);
  },

  async delete(name) {
    await ensureAvailable();
    const proc = Bun.spawn(
      ["secret-tool", "clear", "service", SERVICE_NAME, "account", name],
      { stdio: ["ignore", "pipe", "pipe"] }
    );
    const [err, code] = await Promise.all([new Response(proc.stderr).text(), proc.exited]);
    if (code !== 0 && !/no matching/i.test(err)) {
      throw new DbenvError(`secret-tool clear failed (exit ${code}): ${err.trim()}`);
    }
  },
};
