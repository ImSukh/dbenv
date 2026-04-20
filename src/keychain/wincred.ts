import { DbenvError } from "../errors.ts";
import type { Keychain } from "./index.ts";

const notSupported = new DbenvError(
  "Windows keychain support is not implemented yet. Run dbenv inside WSL, " +
    "or set DBENV_PASSWORD_<NAME> env vars for non-interactive use.",
  { code: "E_WINDOWS_UNSUPPORTED", exitCode: 2 }
);

export const wincredKeychain: Keychain = {
  async get(_name) {
    throw notSupported;
  },
  async set(_name, _password) {
    throw notSupported;
  },
  async delete(_name) {
    throw notSupported;
  },
};
