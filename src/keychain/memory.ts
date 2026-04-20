import type { Keychain } from "./index.ts";

const store = new Map<string, string>();

export const memoryKeychain: Keychain = {
  async get(name) {
    return store.has(name) ? store.get(name)! : null;
  },
  async set(name, password) {
    store.set(name, password);
  },
  async delete(name) {
    store.delete(name);
  },
};

export function _resetMemoryKeychainForTests(): void {
  store.clear();
}
