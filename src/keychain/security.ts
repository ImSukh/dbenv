import { DbenvError } from "../errors.ts";
import type { Keychain } from "./index.ts";
import { SERVICE_NAME } from "./index.ts";

async function ensureAvailable(): Promise<void> {
  if (!Bun.which("security")) {
    throw new DbenvError("'security' CLI not found (expected on macOS)", {
      code: "E_NO_SECURITY",
      exitCode: 2,
    });
  }
}

export const securityKeychain: Keychain = {
  async get(name) {
    await ensureAvailable();
    const proc = Bun.spawn(
      ["security", "find-generic-password", "-s", SERVICE_NAME, "-a", name, "-w"],
      { stdio: ["ignore", "pipe", "pipe"] }
    );
    const [out, err, code] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    if (code === 0) return out.replace(/\n$/, "");
    if (/could not be found/i.test(err)) return null;
    throw new DbenvError(`security find-generic-password failed (exit ${code}): ${err.trim()}`);
  },

  async set(name, password) {
    await ensureAvailable();
    // -U updates if the item exists. -w with no arg reads password from stdin on newer macOS;
    // pass it as an argument for maximum compatibility.
    const proc = Bun.spawn(
      ["security", "add-generic-password", "-U", "-s", SERVICE_NAME, "-a", name, "-w", password],
      { stdio: ["ignore", "pipe", "pipe"] }
    );
    const [err, code] = await Promise.all([new Response(proc.stderr).text(), proc.exited]);
    if (code !== 0) throw new DbenvError(`security add-generic-password failed (exit ${code}): ${err.trim()}`);
  },

  async delete(name) {
    await ensureAvailable();
    const proc = Bun.spawn(
      ["security", "delete-generic-password", "-s", SERVICE_NAME, "-a", name],
      { stdio: ["ignore", "pipe", "pipe"] }
    );
    const [err, code] = await Promise.all([new Response(proc.stderr).text(), proc.exited]);
    if (code !== 0 && !/could not be found/i.test(err)) {
      throw new DbenvError(`security delete-generic-password failed (exit ${code}): ${err.trim()}`);
    }
  },
};
