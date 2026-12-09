// Read-side URL guards. Values that reach href/src come from the API or from
// localStorage, so they are re-checked here even though the API rejects them
// on write (httpsUrl / httpUrl in api/src/lib/http.ts). Parsing (not prefix
// matching) is what rejects `javascript:` / `data:` and scheme-confusion
// spellings, and CSP (web/public/_headers) is the final backstop.

// Embed providers. Mirrors EMBED_HOSTS in api/src/lib/http.ts and the
// frame-src list in web/public/_headers; `api/test/embed-hosts.test.ts`
// checks the API list against the header, `urls.test.ts` this one.
export const EMBED_HOSTS = [
  "bandcamp.com",
  "youtube.com",
  "youtube-nocookie.com",
  "spotify.com",
  "soundcloud.com",
  "vimeo.com",
  "music.apple.com",
];

function parseWebUrl(value: unknown): URL | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" || parsed.protocol === "http:"
      ? parsed
      : null;
  } catch {
    return null;
  }
}

function hostAllowed(host: string, allowed: readonly string[]): boolean {
  return allowed.some((base) => host === base || host.endsWith(`.${base}`));
}

// Navigable citation link (the ledger): http stays valid because archived
// zine and label pages are often http-only. Never executable.
export function httpUrl(
  value: unknown,
  allowedHosts?: readonly string[],
): string | null {
  const parsed = parseWebUrl(value);
  if (!parsed) return null;
  if (allowedHosts && !hostAllowed(parsed.hostname.toLowerCase(), allowedHosts)) {
    return null;
  }
  return parsed.href;
}

// Strict https, for outbound buttons and iframe src: listen list, elsewhere
// strip, player. A legacy off-allowlist embed still falls back to its
// outbound link instead of entering the player.
export function externalUrl(
  value: unknown,
  allowedHosts?: readonly string[],
): string | null {
  const parsed = parseWebUrl(value);
  if (!parsed || parsed.protocol !== "https:") return null;
  if (allowedHosts && !hostAllowed(parsed.hostname.toLowerCase(), allowedHosts)) {
    return null;
  }
  return parsed.href;
}
