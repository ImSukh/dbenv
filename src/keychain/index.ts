import { DbenvError } from "../errors.ts";
import { libsecretKeychain } from "./libsecret.ts";
import { memoryKeychain } from "./memory.ts";
import { securityKeychain } from "./security.ts";
import { wincredKeychain } from "./wincred.ts";

export interface Keychain {
  get(name: string): Promise<string | null>;
  set(name: string, password: string): Promise<void>;
  delete(name: string): Promise<void>;
}

export const SERVICE_NAME = "dbenv";

export function envVarFor(name: string): string {
  return `DBENV_PASSWORD_${name.toUpperCase().replace(/[^A-Z0-9]/g, "_")}`;
}

export function getEnvPassword(name: string): string | null {
  const v = Bun.env[envVarFor(name)];
  return v && v.length > 0 ? v : null;
}

export function getKeychain(): Keychain {
  const override = Bun.env.DBENV_KEYCHAIN;
  if (override === "memory") return memoryKeychain;

  switch (process.platform) {
    case "linux":
      return libsecretKeychain;
    case "darwin":
      return securityKeychain;
    case "win32":
      return wincredKeychain;
    default:
      throw new DbenvError(`unsupported platform: ${process.platform}`);
  }
}

let _override: Keychain | null = null;

/** Test helper: override the active keychain. Pass null to restore. */
export function setKeychainOverride(k: Keychain | null): void {
  _override = k;
}

export function activeKeychain(): Keychain {
  return _override ?? getKeychain();
}

/** Reads env-var override first, then falls back to the keychain. */
export async function readPassword(name: string): Promise<string | null> {
  const fromEnv = getEnvPassword(name);
  if (fromEnv !== null) return fromEnv;
  return activeKeychain().get(name);
}
