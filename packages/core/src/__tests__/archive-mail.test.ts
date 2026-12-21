import path from "path";
import { archiveMail } from "../services/archive-mail";
import { getProject, getProjects } from "../repositories/projects-repo";
import { getRoster } from "../repositories/roster-repo";
import { archiveMessagesAtPaths } from "../repositories/mailbox-repo";
import { FileOperationError } from "../domain/errors";

jest.mock("../repositories/projects-repo");
jest.mock("../repositories/roster-repo");
jest.mock("../repositories/mailbox-repo");

// Hermetic (r617): mailbox_override validation resolves COMMON_ROOT. CI has
// no ambient COMMON_PATH, so point it at a fixture root next to the mocked
// project "/test/project", and restore the previous value after each test.
const originalCommonPath = process.env.COMMON_PATH;

describe("archiveMail", () => {
  const mockProject = { name: "TEST", path: "/test/project" };
  const mockRoster = [
    { handle: "AGENT1", role: "Worker", mailbox: "mailbox_AGENT1.md", status: "active" },
  ];

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.COMMON_PATH = path.resolve("/test/common");
    (getProject as jest.Mock).mockReturnValue(mockProject);
    (getProjects as jest.Mock).mockReturnValue([
      { name: "TEST", path: "/test/project", roster: "/test/project/roster.md", status: "active" },
    ]);
    (getRoster as jest.Mock).mockReturnValue(mockRoster);
   });

  afterEach(() => {
    if (originalCommonPath === undefined) {
      delete process.env.COMMON_PATH;
    } else {
      process.env.COMMON_PATH = originalCommonPath;
    }
  });

  describe("Cas nominaux", () => {
    it("archive tous les messages de la mailbox", () => {
      (archiveMessagesAtPaths as jest.Mock).mockReturnValue({
        messages: [],
        invalid_lines: [],
        warning_count: 0,
      });

      archiveMail("TEST", "AGENT1");

      expect(archiveMessagesAtPaths).toHaveBeenCalledWith(
        expect.stringContaining("mailbox_AGENT1.md"),
        expect.stringContaining("mailbox_AGENT1_archive.md")
      );
    });

    it("utilise mailbox_override si fourni", () => {
      (archiveMessagesAtPaths as jest.Mock).mockReturnValue({
        messages: [],
        invalid_lines: [],
        warning_count: 0,
      });

      archiveMail("TEST", "AGENT1", "/test/project/mailbox_override.md");

      expect(archiveMessagesAtPaths).toHaveBeenCalledWith(
        "/test/project/mailbox_override.md",
        expect.stringContaining("_archive")
      );
    });

    it("rejects mailbox_override outside every authorized project", () => {
      expect(() => archiveMail("TEST", "AGENT1", "/outside/mailbox.md")).toThrow(FileOperationError);
    });
  });

  describe("Propagation d'erreurs", () => {
    it("propage l'erreur si le projet n'existe pas", () => {
      const { ProjectNotFoundError } = require("../domain/errors");
      (getProject as jest.Mock).mockImplementation(() => {
        throw new ProjectNotFoundError("UNKNOWN");
      });

      expect(() => archiveMail("UNKNOWN", "AGENT1")).toThrow(ProjectNotFoundError);
    });

    it("propage l'erreur si le roster est introuvable", () => {
      const { FileOperationError } = require("../domain/errors");
      (getRoster as jest.Mock).mockImplementation(() => {
        throw new FileOperationError("Roster not found");
      });

      expect(() => archiveMail("TEST", "AGENT1")).toThrow(FileOperationError);
    });

    it("propage l'erreur si la mailbox n'existe pas", () => {
      const { FileOperationError } = require("../domain/errors");
      (archiveMessagesAtPaths as jest.Mock).mockImplementation(() => {
        throw new FileOperationError("Mailbox not found");
      });

      expect(() => archiveMail("TEST", "AGENT1")).toThrow(FileOperationError);
    });
  });
});