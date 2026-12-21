import { HARNESS_NOT_SET, resolveHarnessId } from "../lib/harness";

const ENV_VAR = "M_AI_L_HARNESS";
const originalValue = process.env[ENV_VAR];

// The warn-once bookkeeping is module state: load a fresh registry per test.
type HarnessModule = typeof import("../lib/harness");

function freshHarnessModule(): HarnessModule {
  let harness: HarnessModule | undefined;
  jest.isolateModules(() => {
    harness = jest.requireActual<HarnessModule>("../lib/harness");
  });
  return harness as HarnessModule;
}

describe("resolveHarnessId (P6 D1)", () => {
  afterEach(() => {
    if (originalValue === undefined) {
      delete process.env[ENV_VAR];
    } else {
      process.env[ENV_VAR] = originalValue;
    }
  });

  it("returns not_set when M_AI_L_HARNESS is absent, without warning", () => {
    delete process.env[ENV_VAR];
    const warnSpy = jest.spyOn(console, "warn").mockImplementation(() => {});

    try {
      expect(resolveHarnessId()).toBe(HARNESS_NOT_SET);
      expect(warnSpy).not.toHaveBeenCalled();
    } finally {
      warnSpy.mockRestore();
    }
  });

  it("returns not_set for an empty or whitespace-only value, without warning", () => {
    const warnSpy = jest.spyOn(console, "warn").mockImplementation(() => {});

    try {
      process.env[ENV_VAR] = "";
      expect(resolveHarnessId()).toBe(HARNESS_NOT_SET);
      process.env[ENV_VAR] = "   ";
      expect(resolveHarnessId()).toBe(HARNESS_NOT_SET);
      expect(warnSpy).not.toHaveBeenCalled();
    } finally {
      warnSpy.mockRestore();
    }
  });

  it("trims and normalizes a valid id to UPPERCASE (letters, digits, _, - up to 32 chars)", () => {
    process.env[ENV_VAR] = "  zcode_2-x  ";
    expect(resolveHarnessId()).toBe("ZCODE_2-X");

    process.env[ENV_VAR] = "a".repeat(32);
    expect(resolveHarnessId()).toBe("A".repeat(32));
  });

  it("returns not_set for an id longer than 32 chars or with a forbidden character", () => {
    const warnSpy = jest.spyOn(console, "warn").mockImplementation(() => {});

    try {
      for (const invalid of ["a".repeat(33), "two words", "dot.sep", "slash/id", "caf\u00e9"]) {
        process.env[ENV_VAR] = invalid;
        expect(resolveHarnessId()).toBe(HARNESS_NOT_SET);
      }
    } finally {
      warnSpy.mockRestore();
    }
  });

  it("warns once per invalid value per process, and not for a valid value", () => {
    process.env[ENV_VAR] = "not valid";
    const warnSpy = jest.spyOn(console, "warn").mockImplementation(() => {});

    try {
      const harness = freshHarnessModule();

      expect(harness.resolveHarnessId()).toBe(HARNESS_NOT_SET);
      expect(harness.resolveHarnessId()).toBe(HARNESS_NOT_SET);
      expect(warnSpy).toHaveBeenCalledTimes(1);
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('"not valid"'));

      process.env[ENV_VAR] = "also|invalid";
      expect(harness.resolveHarnessId()).toBe(HARNESS_NOT_SET);
      expect(warnSpy).toHaveBeenCalledTimes(2);

      process.env[ENV_VAR] = "good";
      expect(harness.resolveHarnessId()).toBe("GOOD");
      expect(warnSpy).toHaveBeenCalledTimes(2);
    } finally {
      warnSpy.mockRestore();
    }
  });

  it("re-resolves the env var on every call (no memoization)", () => {
    process.env[ENV_VAR] = "first";
    expect(resolveHarnessId()).toBe("FIRST");

    process.env[ENV_VAR] = "second";
    expect(resolveHarnessId()).toBe("SECOND");
  });
});
