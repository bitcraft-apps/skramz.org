// Read-side URL guard. Values that reach href/src are untrusted: only https
// URLs pass. Parsing (not prefix matching) is what rejects `javascript:` /
// `data:` and scheme-confusion spellings. The API rejects these on write
// (httpsUrl in api/src/lib/http.ts) and CSP frame-src backs both up; this
// guard keeps rows stored before that gate from rendering an executable link.
export function externalUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  try {
    return new URL(trimmed).protocol === "https:" ? trimmed : null;
  } catch {
    return null;
  }
}
