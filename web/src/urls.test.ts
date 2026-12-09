import { describe, expect, it } from "vitest";
import { externalUrl } from "./urls";

describe("externalUrl", () => {
  it("accepts absolute https URLs and trims surrounding whitespace", () => {
    expect(externalUrl("https://press.example.org/review")).toBe(
      "https://press.example.org/review",
    );
    expect(externalUrl("  https://press.example.org/review \n")).toBe(
      "https://press.example.org/review",
    );
  });

  it("rejects executable and data schemes", () => {
    for (const value of [
      "javascript:alert(1)",
      "JavaScript:alert(1)",
      " java\nscript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "vbscript:msgbox(1)",
    ]) {
      expect(externalUrl(value)).toBeNull();
    }
  });

  it("rejects plain http, protocol-relative and relative URLs", () => {
    for (const value of [
      "http://press.example.org/review",
      "//press.example.org/review",
      "/bands/b1",
      "#sources",
    ]) {
      expect(externalUrl(value)).toBeNull();
    }
  });

  it("rejects non-strings, blanks and unparseable values", () => {
    for (const value of [null, undefined, 42, {}, [], "", "   ", "not a url"]) {
      expect(externalUrl(value)).toBeNull();
    }
  });
});
