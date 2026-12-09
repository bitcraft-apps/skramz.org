import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { EMBED_HOSTS } from "../src/lib/http";

// The CSP frame-src list and EMBED_HOSTS have to move together: a provider
// missing from the header passes the write gate and then shows a blank frame
// in production. The same list exists in web/src/urls.ts, checked by
// web/src/urls.test.ts against the web copy.
const headersFile = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "web",
  "public",
  "_headers",
);

function frameSrc(): string[] {
  const csp = readFileSync(headersFile, "utf8")
    .split("\n")
    .find((line) => line.trim().toLowerCase().startsWith("content-security-policy:"));
  if (!csp) throw new Error("no Content-Security-Policy line in web/public/_headers");
  const directive = /frame-src ([^;]+)/.exec(csp)?.[1];
  if (!directive) throw new Error("no frame-src directive in the CSP");
  return directive.trim().split(/\s+/);
}

describe("CSP frame-src", () => {
  it("allows every EMBED_HOSTS apex and subdomain", () => {
    const allowed = frameSrc();
    for (const host of EMBED_HOSTS) {
      expect(allowed).toContain(`https://${host}`);
      expect(allowed).toContain(`https://*.${host}`);
    }
  });

  it("allows no http frame source", () => {
    expect(frameSrc().filter((source) => source.startsWith("http://"))).toEqual([]);
  });
});
