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

/** Canonical env var: DBENV_PASSWORD_<NAME>. Kept for back-compat. */
export function envVarFor(name: string): string {
  return `DBENV_PASSWORD_${name.toUpperCase().replace(/[^A-Z0-9]/g, "_")}`;
}

/** Alternate env var: DBENV_SECRET_<NAME>. Preferred for non-password secrets. */
export function envVarSecretFor(name: string): string {
  return `DBENV_SECRET_${name.toUpperCase().replace(/[^A-Z0-9]/g, "_")}`;
}

/** Backward-compat alias for `envVarFor`. */
export function envVarPasswordFor(name: string): string {
  return envVarFor(name);
}

export function getEnvSecret(name: string): string | null {
  const password = Bun.env[envVarFor(name)];
  if (password && password.length > 0) return password;
  const secret = Bun.env[envVarSecretFor(name)];
  return secret && secret.length > 0 ? secret : null;
}

/** Backward-compat alias for getEnvSecret (returns env-var password lookup). */
export function getEnvPassword(name: string): string | null {
  return getEnvSecret(name);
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
export async function readSecret(name: string): Promise<string | null> {
  const fromEnv = getEnvSecret(name);
  if (fromEnv !== null) return fromEnv;
  return activeKeychain().get(name);
}

/** Backward-compat alias for `readSecret`. */
export async function readPassword(name: string): Promise<string | null> {
  return readSecret(name);
}
