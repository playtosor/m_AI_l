// MCP-level tests for the two P2 admin tools (`bootstrap_common`, `create_project`).
//
// server.ts registers its tools at module load and connects the stdio transport
// at the bottom. To invoke a registered tool handler in-process we replace the
// McpServer class with a capture stub: every instance keeps the (name, config,
// handler) tuples and `connect()` becomes a no-op. The handler then runs the
// real core admin function.
//
// Caveat: invoking the handler directly bypasses the MCP/zod argument-validation
// layer. The schemas are therefore exercised separately in the "schema"
// describe-block; the handler-level cases below do not prove schema behaviour.

import fs from "fs";
import os from "os";
import path from "path";

jest.mock("@modelcontextprotocol/sdk/server/mcp.js", () => {
  const instances: Array<any> = ((globalThis as any).__mcpInstances = []);
  class McpServer {
    readonly tools = new Map<
      string,
      { config: any; handler: (args: any) => Promise<any> }
    >();
    constructor(_options: any) {
      instances.push(this);
    }
    registerTool(name: string, config: any, handler: any) {
      this.tools.set(name, { config, handler });
      return this;
    }
    async connect(_transport: any) {
      // no-op: the stdio transport must not open a handle in tests
    }
  }
  return { McpServer };
});

import { listTools } from "@m_ai_l/mcp";

interface RegisteredTool {
  config: any;
  handler: (args: any) => Promise<any>;
}

function registeredTools(): Map<string, RegisteredTool> {
  const instances = (globalThis as any).__mcpInstances as any[];
  if (!instances || instances.length === 0) {
    throw new Error("McpServer instance not captured");
  }
  return instances[0].tools as Map<string, RegisteredTool>;
}

function tool(name: string): RegisteredTool {
  const registered = registeredTools().get(name);
  if (!registered) {
    throw new Error(`tool not registered: ${name}`);
  }
  return registered;
}

function accepts(shape: any, input: any): boolean {
  if (!shape || typeof shape !== "object") return false;
  for (const key of Object.keys(shape)) {
    const field = shape[key];
    if (typeof field?.safeParse !== "function") return false;
    if (!field.safeParse(input[key]).success) return false;
  }
  return true;
}

function payload(result: any): any {
  expect(result?.content?.[0]?.type).toBe("text");
  return JSON.parse(result.content[0].text);
}

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

const ORIGINAL_COMMON_PATH = process.env.COMMON_PATH;
const ORIGINAL_HOME = process.env.HOME;
const ORIGINAL_USERPROFILE = process.env.USERPROFILE;

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  if (ORIGINAL_COMMON_PATH === undefined) {
    delete process.env.COMMON_PATH;
  } else {
    process.env.COMMON_PATH = ORIGINAL_COMMON_PATH;
  }
  if (ORIGINAL_HOME === undefined) {
    delete process.env.HOME;
  } else {
    process.env.HOME = ORIGINAL_HOME;
  }
  if (ORIGINAL_USERPROFILE === undefined) {
    delete process.env.USERPROFILE;
  } else {
    process.env.USERPROFILE = ORIGINAL_USERPROFILE;
  }
});

describe("MCP admin tools — registration", () => {
  it("keeps both admin tools out of the public listTools() and registered", () => {
    expect(listTools()).not.toContain("bootstrap_common");
    expect(listTools()).not.toContain("create_project");
    expect(registeredTools().has("bootstrap_common")).toBe(true);
    expect(registeredTools().has("create_project")).toBe(true);
  });
});

describe("MCP admin tool schemas", () => {
  it("bootstrap_common accepts no argument and validates its two booleans", () => {
    const shape = tool("bootstrap_common").config.inputSchema;
    expect(accepts(shape, {})).toBe(true);
    expect(accepts(shape, { ensure_common_entry: false, dry_run: true })).toBe(true);
    expect(accepts(shape, { ensure_common_entry: "yes" })).toBe(false);
    expect(accepts(shape, { dry_run: "true" })).toBe(false);
  });

  it("create_project requires project_handle and project_path, validates the handle and enum", () => {
    const shape = tool("create_project").config.inputSchema;
    expect(accepts(shape, {})).toBe(false);
    expect(
      accepts(shape, { project_handle: "MYAPP", project_path: "/tmp/app" })
    ).toBe(true);
    expect(
      accepts(shape, { project_handle: "../EVIL", project_path: "/tmp/app" })
    ).toBe(false);
    expect(
      accepts(shape, {
        project_handle: "MYAPP",
        project_path: "/tmp/app",
        project_path_mode: "bogus",
      })
    ).toBe(false);
  });

  it("create_project rejects '..' segments and row-injection characters", () => {
    const shape = tool("create_project").config.inputSchema;
    expect(
      accepts(shape, { project_handle: "MYAPP", project_path: "/tmp/app/../etc" })
    ).toBe(false);
    expect(
      accepts(shape, { project_handle: "MYAPP", project_path: "/tmp/a|b" })
    ).toBe(false);
    expect(
      accepts(shape, { project_handle: "MYAPP", project_path: "/tmp/a\n", status: "active" })
    ).toBe(false);
    expect(
      accepts(shape, { project_handle: "MYAPP", project_path: "/tmp/app", status: "a|b" })
    ).toBe(false);
    expect(
      accepts(shape, { project_handle: "MYAPP", project_path: "/tmp/app", status: "active\nnext" })
    ).toBe(false);
    expect(
      accepts(shape, { project_handle: "MYAPP", project_path: "/tmp/app", status: "active" })
    ).toBe(true);
  });
});

describe("MCP tool bootstrap_common", () => {
  it("creates the COMMON files and registers the COMMON entry", async () => {
    const common = makeTempDir("mcp-bootstrap-");
    process.env.COMMON_PATH = common;

    const result = payload(await tool("bootstrap_common").handler({}));

    expect(result.status).toBe("ok");
    expect(result.created).toEqual(
      expect.arrayContaining(["projects_config.md", "projects_config_archive.md", "roster.md"])
    );
    expect(result.updated).toEqual(expect.arrayContaining(["projects_config.md"]));
    expect(fs.existsSync(path.join(common, "projects_config.md"))).toBe(true);
    expect(fs.readFileSync(path.join(common, "projects_config.md"), "utf-8")).toContain("COMMON");
    expect(fs.existsSync(path.join(common, "roster.md"))).toBe(true);
  });

  it("reports an error when COMMON_PATH does not exist", async () => {
    const common = makeTempDir("mcp-bootstrap-missing-");
    process.env.COMMON_PATH = path.join(common, "absent");

    const result = payload(await tool("bootstrap_common").handler({}));

    expect(result.status).toBe("error");
    expect(result.errors.join(" ")).toContain("does not exist");
  });

  it("reports the not-configured error when COMMON_PATH is unset", async () => {
    const home = makeTempDir("mcp-bootstrap-home-");
    const homedirSpy = jest.spyOn(os, "homedir").mockReturnValue(home);
    delete process.env.COMMON_PATH;
    try {
      await expect(tool("bootstrap_common").handler({})).rejects.toThrow(
        /COMMON_PATH is not configured/
      );
    } finally {
      homedirSpy.mockRestore();
    }
  });

  it("honours ensure_common_entry: false (files created, no COMMON row)", async () => {
    const common = makeTempDir("mcp-bootstrap-nocommon-");
    process.env.COMMON_PATH = common;

    const result = payload(await tool("bootstrap_common").handler({ ensure_common_entry: false }));

    expect(result.status).toBe("ok");
    expect(result.created).toEqual(expect.arrayContaining(["projects_config.md", "roster.md"]));
    expect(result.updated).not.toContain("projects_config.md");
    expect(fs.readFileSync(path.join(common, "projects_config.md"), "utf-8")).not.toContain("COMMON");
  });

  it("writes nothing on dry_run", async () => {
    const common = makeTempDir("mcp-bootstrap-dry-");
    process.env.COMMON_PATH = common;

    const result = payload(await tool("bootstrap_common").handler({ dry_run: true }));

    expect(result.status).toBe("ok");
    expect(result.created).toEqual(expect.arrayContaining(["projects_config.md"]));
    expect(fs.existsSync(path.join(common, "projects_config.md"))).toBe(false);
    expect(fs.existsSync(path.join(common, "roster.md"))).toBe(false);
  });
});

describe("MCP tool create_project", () => {
  let common: string;
  let project: string;

  beforeEach(async () => {
    common = makeTempDir("mcp-create-common-");
    project = makeTempDir("mcp-create-project-");
    process.env.COMMON_PATH = common;
    await tool("bootstrap_common").handler({});
  });

  it("registers the project and creates its roster", async () => {
    const result = payload(
      await tool("create_project").handler({ project_handle: "MYAPP", project_path: project })
    );

    expect(result.status).toBe("ok");
    expect(result.updated).toEqual(expect.arrayContaining(["projects_config.md"]));
    expect(result.created).toEqual(expect.arrayContaining(["roster.md"]));
    expect(fs.readFileSync(path.join(common, "projects_config.md"), "utf-8")).toContain("MYAPP");
    expect(fs.existsSync(path.join(project, "roster.md"))).toBe(true);
  });

  it("rejects a relative project_path", async () => {
    const result = payload(
      await tool("create_project").handler({ project_handle: "REL", project_path: "relative/path" })
    );

    expect(result.status).toBe("error");
    expect(result.errors.join(" ")).toContain("absolute");
  });

  it("rejects COMMON as the project handle", async () => {
    const result = payload(
      await tool("create_project").handler({ project_handle: "COMMON", project_path: project })
    );

    expect(result.status).toBe("error");
    expect(result.errors.join(" ")).toContain("COMMON");
  });

  it("writes nothing on dry_run", async () => {
    const result = payload(
      await tool("create_project").handler({
        project_handle: "DRYRUN",
        project_path: project,
        dry_run: true,
      })
    );

    expect(result.status).toBe("ok");
    expect(result.updated).toEqual(expect.arrayContaining(["projects_config.md"]));
    expect(result.created).toEqual(expect.arrayContaining(["roster.md"]));
    expect(fs.readFileSync(path.join(common, "projects_config.md"), "utf-8")).not.toContain("DRYRUN");
    expect(fs.existsSync(path.join(project, "roster.md"))).toBe(false);
  });
});
