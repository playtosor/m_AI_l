import { spawnSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";

// packages/core/src/__tests__ -> packages/core
const CORE_DIR = path.resolve(__dirname, "../..");
// The coordinateur facade (D9): public API of @m_ai_l/core since 1.2.0.
const FACADE_FILES = ["dist/coordinateur-helpers/index.js", "dist/coordinateur-helpers/index.d.ts"];

describe("@m_ai_l/core package manifest (P6 D9)", () => {
  it('ships the whole dist tree: files contains "dist" and no coordinateur-helpers negation', () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(CORE_DIR, "package.json"), "utf8"));

    expect(manifest.files).toContain("dist");
    expect(manifest.files.filter((entry: string) => entry.includes("coordinateur-helpers"))).toEqual([]);
  });

  it("npm pack includes dist/coordinateur-helpers/index.js and index.d.ts", () => {
    // Hermetic: the REAL manifest packed over a synthetic dist tree, in a
    // throwaway directory, without lifecycle scripts. Nothing is built or
    // written inside the repository, and the result does not depend on the
    // state of the local dist/.
    const packDir = fs.mkdtempSync(path.join(os.tmpdir(), "core-pack-"));
    try {
      fs.copyFileSync(path.join(CORE_DIR, "package.json"), path.join(packDir, "package.json"));
      for (const file of FACADE_FILES) {
        fs.mkdirSync(path.dirname(path.join(packDir, file)), { recursive: true });
        fs.writeFileSync(path.join(packDir, file), "");
      }

      // Constant command string + shell: `npm` is npm.cmd on Windows and
      // cannot be spawned without a shell there.
      const result = spawnSync("npm pack --dry-run --json --ignore-scripts", {
        cwd: packDir,
        encoding: "utf8",
        shell: true,
      });

      expect(result.status).toBe(0);
      const packed = (JSON.parse(result.stdout)[0].files as Array<{ path: string }>).map(
        file => file.path
      );
      expect(packed).toEqual(expect.arrayContaining(FACADE_FILES));
    } finally {
      fs.rmSync(packDir, { recursive: true, force: true });
    }
  });
});
