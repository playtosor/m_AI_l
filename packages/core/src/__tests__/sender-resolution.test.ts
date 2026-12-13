import { resolveEffectiveSender } from "../lib/sender-resolution";

describe("resolveEffectiveSender", () => {
  describe("legacy mode (no senderProjectHandle)", () => {
    it("returns the sender verbatim", () => {
      expect(resolveEffectiveSender("AGENT", undefined, "TEST")).toBe("AGENT");
      expect(resolveEffectiveSender("AGENT", "", "TEST")).toBe("AGENT");
    });

    it("uppercases a qualified sender, casing only", () => {
      expect(resolveEffectiveSender("monprojet/archi", undefined, "TEST")).toBe("MONPROJET/ARCHI");
    });
  });

  describe("same-project sender (senderProjectHandle === targetProjectHandle)", () => {
    it("keeps a bare sender as-is", () => {
      expect(resolveEffectiveSender("AGENT", "TEST", "TEST")).toBe("AGENT");
    });

    it("strips the project prefix from a qualified sender", () => {
      expect(resolveEffectiveSender("TEST/AGENT", "TEST", "TEST")).toBe("AGENT");
    });

    it("strips the prefix case-insensitively (mixed-case project handle)", () => {
      expect(resolveEffectiveSender("Messaging/ARCHI", "MESSAGING", "Messaging")).toBe("ARCHI");
    });

    it("uppercases a bare lowercase handle", () => {
      expect(resolveEffectiveSender("archi", "test", "TEST")).toBe("ARCHI");
    });

    it("strips the prefix and uppercases a lowercase qualified sender", () => {
      expect(resolveEffectiveSender("test/archi", "TEST", "test")).toBe("ARCHI");
    });
  });

  describe("cross-project sender (senderProjectHandle !== targetProjectHandle)", () => {
    it("qualifies a bare sender with the origin project", () => {
      expect(resolveEffectiveSender("AGENT", "MAILEXPORT", "TEST")).toBe("MAILEXPORT/AGENT");
    });

    it("does not double-qualify a sender that already carries the origin prefix", () => {
      expect(resolveEffectiveSender("MAILEXPORT/AGENT", "MAILEXPORT", "TEST")).toBe("MAILEXPORT/AGENT");
    });

    it("does not double-qualify a sender whose prefix differs only in case", () => {
      expect(resolveEffectiveSender("Messaging/ARCHI", "MESSAGING", "OTHER")).toBe("MESSAGING/ARCHI");
    });

    it("uppercases both parts of a bare lowercase sender", () => {
      expect(resolveEffectiveSender("archi", "mailexport", "TEST")).toBe("MAILEXPORT/ARCHI");
    });

    it("uppercases both parts of an already-qualified sender with a matching prefix", () => {
      expect(resolveEffectiveSender("monprojet/archi", "MONPROJET", "TEST")).toBe("MONPROJET/ARCHI");
    });

    it("drops a differing prefix instead of double-qualifying the sender", () => {
      // The fallback keeps the origin project but takes the sender's bare handle:
      // two slashes would fail SENDER_RE on read and hide the written message.
      expect(resolveEffectiveSender("monprojet/archi", "mailexport", "TEST")).toBe(
        "MAILEXPORT/ARCHI"
      );
    });
  });
});