import { resolveOutboxPathFromMailboxPath, validateAbsoluteMailboxPath, resolveMailboxPathFromValue, resolveMemberMailboxPath } from "../services/mail-routing";
import { FileOperationError } from "../domain/errors";
import { getProjects } from "../repositories/projects-repo";
import { resolveCommonRoot } from "../domain/constants";
import fs from "fs";
import os from "os";
import path from "path";

// Lazy resolution (D1/D4): COMMON_PATH must be set before any
// validateAbsoluteMailboxPath call. A tmpdir keeps the test hermetic
// instead of relying on the machine's real common folder.
// Set at module scope because the calls run at test time only, but saved
// here so afterAll restores the caller's value (r617: --runInBand shares one
// process, an unset-or-overwritten COMMON_PATH leaks into the other suites).
const commonRootDir = fs.mkdtempSync(path.join(os.tmpdir(), "mail-routing-common-"));
const originalCommonPath = process.env.COMMON_PATH;
process.env.COMMON_PATH = commonRootDir;

// Cross-platform (r617): the DEMO project is a real directory built with
// path.join. A hard-coded drive path is not absolute on POSIX, where the
// Linux CI runner executes this suite.
const demoProjectDir = fs.mkdtempSync(path.join(os.tmpdir(), "mail-routing-demo-"));

jest.mock("../lib/paths", () => ({
  getProjectsPath: () => path.join(__dirname, "test_projects_config.md"),
}));

describe("validateAbsoluteMailboxPath", () => {
  const projectsFile = path.join(__dirname, "test_projects_config.md");

  beforeEach(() => {
    if (fs.existsSync(projectsFile)) {
      fs.unlinkSync(projectsFile);
    }
  });

  afterEach(() => {
    if (fs.existsSync(projectsFile)) {
      fs.unlinkSync(projectsFile);
    }
  });

  it("accepts a path under COMMON_ROOT", () => {
    const commonRoot = path.resolve(resolveCommonRoot());
    const testPath = path.join(commonRoot, "mailbox_test.md");
    expect(() => validateAbsoluteMailboxPath(testPath)).not.toThrow();
  });

  it("accepts a path under an active project", () => {
    fs.writeFileSync(
      projectsFile,
      "| Project | Path |\n" +
      "|---------|------|\n" +
      `| DEMO | ${demoProjectDir} |\n`
    );
    const testPath = path.join(demoProjectDir, "mailbox_test.md");
    expect(() => validateAbsoluteMailboxPath(testPath)).not.toThrow();
  });

  it("accepts a path under a project with explicit 'active' status", () => {
    fs.writeFileSync(
      projectsFile,
      "| Project | Path | Status |\n|---------|------|--------|\n" +
      `| DEMO | ${demoProjectDir} | active |\n`
    );
    const testPath = path.join(demoProjectDir, "mailbox_test.md");
    expect(() => validateAbsoluteMailboxPath(testPath)).not.toThrow();
  });

  it("rejects a path outside authorized zones", () => {
    fs.writeFileSync(
      projectsFile,
      "| Project | Path |\n" +
      "|---------|------|\n" +
      `| DEMO | ${demoProjectDir} |\n`
    );
    const testPath = "C:\\Windows\\System32\\evil.md";
    expect(() => validateAbsoluteMailboxPath(testPath)).toThrow(FileOperationError);
  });

  it("rejects a path under an inactive project", () => {
    fs.writeFileSync(
      projectsFile,
      "| Project | Path | Status |\n|---------|------|--------|\n" +
      `| DEMO | ${demoProjectDir} | inactive |\n`
    );
    const testPath = path.join(demoProjectDir, "mailbox.md");
    expect(() => validateAbsoluteMailboxPath(testPath)).toThrow(FileOperationError);
  });

  it("rejects a path that is exactly COMMON_ROOT (not under it)", () => {
    const commonRoot = path.resolve(resolveCommonRoot());
    expect(() => validateAbsoluteMailboxPath(commonRoot)).toThrow(FileOperationError);
  });

  it("rejects a path that is exactly a project root (not under it)", () => {
    fs.writeFileSync(
      projectsFile,
      "| Project | Path |\n" +
      "|---------|------|\n" +
      `| DEMO | ${demoProjectDir} |\n`
    );
    expect(() => validateAbsoluteMailboxPath(demoProjectDir)).toThrow(FileOperationError);
  });
});

describe("resolveOutboxPathFromMailboxPath (V2.12)", () => {
  it("derives outbox path for default mailbox using UPPERCASE handle", () => {
    const mailbox = path.join("C:\\dev\\project", "mailbox_BETA.md");
    expect(resolveOutboxPathFromMailboxPath(mailbox, "BETA")).toBe(
      path.join("C:\\dev\\project", "outbox_BETA.md")
    );
  });

  it("normalises lowercase caller to UPPERCASE outbox path (case-insensitive, FS-safe)", () => {
    // V2.12 fix: a caller passing "beta" against a canonical "BETA" roster
    // entry must produce outbox_BETA.md, otherwise on macOS/Linux (FS
    // case-sensitive) the lookup silently misses the file.
    const mailbox = path.join("C:\\dev\\project", "mailbox_BETA.md");
    expect(resolveOutboxPathFromMailboxPath(mailbox, "beta")).toBe(
      path.join("C:\\dev\\project", "outbox_BETA.md")
    );
    expect(resolveOutboxPathFromMailboxPath(mailbox, "BeTa")).toBe(
      path.join("C:\\dev\\project", "outbox_BETA.md")
    );
    expect(resolveOutboxPathFromMailboxPath(mailbox, "  beta  ")).toBe(
      path.join("C:\\dev\\project", "outbox_BETA.md")
    );
  });

  it("falls back to outbox_${HANDLE_NORMALIZED}.md when mailbox stem does not match", () => {
    // Non-default mailbox stem: derivation falls back to plain pattern with
    // the normalised handle.
    const mailbox = path.join("C:\\dev\\project", "inbox_ZED.md");
    expect(resolveOutboxPathFromMailboxPath(mailbox, "beta")).toBe(
      path.join("C:\\dev\\project", "outbox_BETA.md")
    );
  });
});

describe("resolveMailboxPathFromValue (WS3 #10)", () => {
  const projectPath = "C:\\dev\\project";

  it("joins a relative mailbox value under the project path", () => {
    const result = resolveMailboxPathFromValue(projectPath, "TEST", "mailbox_TEST.md");
    expect(result).toBe(path.join(projectPath, "mailbox_TEST.md"));
  });

  it("accepts a relative path with subdirectories (legitimate use case)", () => {
    const result = resolveMailboxPathFromValue(projectPath, "TEST", "custom_dir/mailbox_TEST.md");
    expect(result).toBe(path.join(projectPath, "custom_dir", "mailbox_TEST.md"));
  });

  it("rejects relative mailbox paths containing '..' segments (path traversal)", () => {
    expect(() => resolveMailboxPathFromValue(projectPath, "TEST", "../secret.md")).toThrow(FileOperationError);
    expect(() => resolveMailboxPathFromValue(projectPath, "TEST", "..\\secret.md")).toThrow(FileOperationError);
    expect(() => resolveMailboxPathFromValue(projectPath, "TEST", "subdir/../../secret.md")).toThrow(FileOperationError);
  });

  it("honours an absolute mailbox path under COMMON_ROOT", () => {
    const commonRoot = path.resolve(resolveCommonRoot());
    const absolutePath = path.join(commonRoot, "mailbox.md");
    const result = resolveMailboxPathFromValue(projectPath, "TEST", absolutePath);
    expect(result).toBe(absolutePath);
  });
});

describe("resolveMemberMailboxPath mailboxOverride (R4)", () => {
  const projectsFile = path.join(__dirname, "test_projects_config.md");

  beforeEach(() => {
    fs.writeFileSync(
      projectsFile,
      "| Project | Path | Status |\n|---------|------|--------|\n" +
      `| DEMO | ${demoProjectDir} | active |\n`
    );
  });

  afterEach(() => {
    if (fs.existsSync(projectsFile)) {
      fs.unlinkSync(projectsFile);
    }
  });

  it("rejects an override outside COMMON_ROOT and every active project", () => {
    const outside = path.join(os.tmpdir(), "outside-mailbox.md");
    expect(() =>
      resolveMemberMailboxPath(path.join(commonRootDir, "project"), [], "AGENT1", outside)
    ).toThrow(/must be under COMMON_ROOT or an active project/);
  });

  it("accepts an override under COMMON_ROOT", () => {
    const inside = path.join(commonRootDir, "mailbox_AGENT1.md");
    expect(
      resolveMemberMailboxPath(path.join(commonRootDir, "project"), [], "AGENT1", inside)
    ).toBe(inside);
  });

  it("accepts an override under a mocked active project", () => {
    const projectPath = demoProjectDir;
    const roster = [{ handle: "AGENT1", role: "Agent", mailbox: "mailbox_AGENT1.md", status: "active" as const }];
    const insideProject = path.join(projectPath, "mailbox_AGENT1.md");
    expect(resolveMemberMailboxPath(projectPath, roster, "AGENT1", insideProject)).toBe(insideProject);
  });
});

afterAll(() => {
  if (originalCommonPath === undefined) {
    delete process.env.COMMON_PATH;
  } else {
    process.env.COMMON_PATH = originalCommonPath;
  }
  fs.rmSync(commonRootDir, { recursive: true, force: true });
  fs.rmSync(demoProjectDir, { recursive: true, force: true });
});
