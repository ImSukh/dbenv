import { afterEach, describe, expect, test } from "bun:test";
import { _resetMemoryKeychainForTests, memoryKeychain } from "../src/keychain/memory.ts";
import { envVarFor, readPassword, setKeychainOverride } from "../src/keychain/index.ts";

afterEach(() => {
  _resetMemoryKeychainForTests();
  setKeychainOverride(null);
  delete Bun.env.DBENV_PASSWORD_PROD;
  delete Bun.env.DBENV_PASSWORD_MY_DB;
});

describe("memoryKeychain", () => {
  test("set/get/delete", async () => {
    await memoryKeychain.set("prod", "hunter2");
    expect(await memoryKeychain.get("prod")).toBe("hunter2");
    await memoryKeychain.delete("prod");
    expect(await memoryKeychain.get("prod")).toBeNull();
  });

  test("get missing returns null", async () => {
    expect(await memoryKeychain.get("nope")).toBeNull();
  });
});

describe("envVarFor", () => {
  test("uppercases and sanitizes", () => {
    expect(envVarFor("prod")).toBe("DBENV_PASSWORD_PROD");
    expect(envVarFor("my-db")).toBe("DBENV_PASSWORD_MY_DB");
    expect(envVarFor("stage.1")).toBe("DBENV_PASSWORD_STAGE_1");
  });
});

describe("readPassword", () => {
  test("env var takes precedence over keychain", async () => {
    setKeychainOverride(memoryKeychain);
    await memoryKeychain.set("prod", "from-keychain");
    Bun.env.DBENV_PASSWORD_PROD = "from-env";
    expect(await readPassword("prod")).toBe("from-env");
  });

  test("falls through to keychain when no env var", async () => {
    setKeychainOverride(memoryKeychain);
    await memoryKeychain.set("prod", "from-keychain");
    expect(await readPassword("prod")).toBe("from-keychain");
  });

  test("returns null when neither env nor keychain has it", async () => {
    setKeychainOverride(memoryKeychain);
    expect(await readPassword("nope")).toBeNull();
  });
});
