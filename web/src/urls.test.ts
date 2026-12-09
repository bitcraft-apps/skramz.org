import { describe, expect, it } from "vitest";
import headers from "../public/_headers?raw";
import { EMBED_HOSTS, externalUrl, httpUrl } from "./urls";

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

  it("enforces apex-or-subdomain host allowlists", () => {
    expect(externalUrl("https://bandcamp.com/EmbeddedPlayer/x", EMBED_HOSTS)).not.toBeNull();
    expect(externalUrl("https://saetia.bandcamp.com/album/x", EMBED_HOSTS)).not.toBeNull();
    expect(externalUrl("https://player.vimeo.com/video/1", EMBED_HOSTS)).not.toBeNull();
    for (const value of [
      "https://widget.deezer.com/widget/1",
      "https://evilbandcamp.com/x",
      "https://bandcamp.com.evil.example/x",
      "https://bandcamp.com@evil.example/x",
    ]) {
      expect(externalUrl(value, EMBED_HOSTS)).toBeNull();
    }
  });
});

describe("httpUrl", () => {
  it("keeps archived http citations navigable", () => {
    expect(httpUrl("http://www.ebullition.com/catalog43.html")).toBe(
      "http://www.ebullition.com/catalog43.html",
    );
    expect(httpUrl("https://press.example.org/review")).toBe(
      "https://press.example.org/review",
    );
  });

  it("still rejects everything that is not navigation", () => {
    for (const value of [
      "javascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "//press.example.org/review",
      "/bands/b1",
      "",
      "not a url",
      null,
    ]) {
      expect(httpUrl(value)).toBeNull();
    }
  });
});

// The CSP frame-src list and EMBED_HOSTS have to move together: a provider
// missing from the header works in tests and then silently shows a blank
// frame in production.
describe("CSP frame-src drift", () => {
  function frameSrc(): string[] {
    const csp = headers
      .split("\n")
      .find((line) => line.trim().toLowerCase().startsWith("content-security-policy:"));
    if (!csp) throw new Error("no Content-Security-Policy line in _headers");
    const directive = /frame-src ([^;]+)/.exec(csp)?.[1];
    if (!directive) throw new Error("no frame-src directive in the CSP");
    return directive.trim().split(/\s+/);
  }

  it("allows every EMBED_HOSTS apex and subdomain", () => {
    const allowed = frameSrc();
    for (const host of EMBED_HOSTS) {
      expect(allowed).toContain(`https://${host}`);
      expect(allowed).toContain(`https://*.${host}`);
    }
  });
});
