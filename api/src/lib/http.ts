import type { Context, Hono } from "hono";
import type { Bindings, D1Database } from "./db";

export type App = Hono<{ Bindings: Bindings }>;

type AppContext = Context<{ Bindings: Bindings }>;

export const RELEASE_TYPES = ["LP", "EP", "Split", "Demo", "Single", "Compilation"] as const;

// Flat controlled vocabulary for band_members.role: only roles already in
// use. Stored lowercase, one value per row (NULL = no role claimed); list
// order is the canonical display order (vocals first, never alphabetical).
// Add a role here when it appears in real data, never speculatively.
export const MEMBER_ROLES = ["vocals", "guitar", "bass", "drums"] as const;

export const MAX_LIMIT = 50;
export const DEFAULT_LIMIT = 20;

export const DEFAULT_GRAPH_DEPTH = 3;
export const MAX_GRAPH_DEPTH = 4;
export const GRAPH_LIMIT = 500;

export function parseDepth(raw: string | undefined): number {
  const n = Number.parseInt(raw ?? "", 10);
  if (!Number.isFinite(n)) return DEFAULT_GRAPH_DEPTH;
  return Math.min(Math.max(n, 1), MAX_GRAPH_DEPTH);
}

// Map raw SQLite/D1 engine errors to stable public responses.
// Never returns engine text; callers log the raw error server-side.
export function publicWriteError(
  err: unknown,
  op: "insert" | "update",
): { status: 409 | 422; code: string; message: string } {
  console.error(op === "insert" ? "Insert failed" : "Update failed", err);
  const raw = err instanceof Error ? err.message : (err as { message?: unknown } | null)?.message ?? err;
  const msg = String(raw ?? "");
  if (/unique constraint/i.test(msg)) {
    return { status: 409, code: "conflict", message: "Resource already exists" };
  }
  if (/check constraint/i.test(msg)) {
    return { status: 422, code: "invalid", message: "Value violates a database check" };
  }
  if (/foreign key/i.test(msg)) {
    return { status: 422, code: "invalid", message: "Referenced record does not exist" };
  }
  if (/not null/i.test(msg)) {
    return { status: 422, code: "invalid", message: "A required field is missing" };
  }
  return {
    status: 422,
    code: "invalid",
    message: op === "insert" ? "Insert failed" : "Update failed",
  };
}

export function publicInternalError(): { status: 500; code: string; message: string } {
  return { status: 500, code: "internal", message: "Internal server error" };
}

export function publicD1Unavailable(): { status: 500; code: string; message: string } {
  return { status: 500, code: "d1_unavailable", message: "D1 unavailable" };
}

// Lowercase, de-punctuated search target for `name_norm` (LIKE-search target
// per the schema). Server-computed on writes; client-supplied values ignored.
export function normalizeName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// Escape LIKE wildcards so `?search=` is a literal substring match.
export function escapeLike(s: string): string {
  return s.replace(/\\/g, "\\\\").replace(/%/g, "\\%").replace(/_/g, "\\_");
}

// Timing-safe string compare for the ingestion Bearer [REDACTED] Both sides
// are hashed to a fixed-length SHA-256 digest before comparing, so rejection
// cost does not depend on the presented token's length (no early length
// return). Async: crypto.subtle is Workers-safe.
const enc = new TextEncoder();

export async function tokensEqual(a: string, b: string): Promise<boolean> {
  const [da, db] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(a)),
    crypto.subtle.digest("SHA-256", enc.encode(b)),
  ]);
  const xa = new Uint8Array(da);
  const xb = new Uint8Array(db);
  let diff = 0;
  for (let i = 0; i < xa.length; i++) {
    diff |= xa[i] ^ xb[i];
  }
  return diff === 0;
}

export function parseLimit(raw: string | undefined): number {
  const n = Number.parseInt(raw ?? "", 10);
  if (!Number.isFinite(n) || n < 1) return DEFAULT_LIMIT;
  return Math.min(n, MAX_LIMIT);
}

// ---- Write validation (ADR-0011) --------------------------------------
// Untrusted values reach two different sinks: SQL columns that a public
// encyclopedia renders, and href/src attributes in the SPA. Both are checked
// here before the write, so a wrong type or scheme never reaches D1.

// Embed iframes are the only third-party origin the page allows. This list,
// the web copy in web/src/urls.ts and the CSP frame-src list in
// web/public/_headers are checked against each other by
// api/test/embed-hosts.test.ts — add a provider to all three.
export const EMBED_HOSTS: readonly string[] = [
  "bandcamp.com",
  "youtube.com",
  "youtube-nocookie.com",
  "spotify.com",
  "soundcloud.com",
  "vimeo.com",
  "music.apple.com",
];

// Years are display metadata with a wide plausible span, not a business rule:
// the bound only keeps non-years and junk numbers out of INTEGER columns.
const YEAR_MIN = 1900;
const YEAR_MAX = 2100;

export type FieldRule = {
  kind: "string" | "int" | "https";
  nullable?: boolean;
  // string only: reject "" and whitespace-only values.
  nonEmpty?: boolean;
  // int only.
  min?: number;
  max?: number;
  // https only: apex-or-subdomain allowlist.
  hosts?: readonly string[];
};

// Shared rule set for the four year columns (bands, releases, band_members).
export const YEAR_FIELD: FieldRule = { kind: "int", nullable: true, min: YEAR_MIN, max: YEAR_MAX };

export const TEXT_FIELD: FieldRule = { kind: "string", nullable: true };

export const ID_FIELD: FieldRule = { kind: "string", nonEmpty: true };

export function hostAllowed(host: string, allowed: readonly string[]): boolean {
  return allowed.some((base) => host === base || host.endsWith(`.${base}`));
}

// Parse once, keep only the two navigable schemes. Everything that rejects
// `javascript:` / `data:` (and scheme-confusion spellings a
// `startsWith("https://")` check would let through) starts here.
function parseWebUrl(value: unknown): URL | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed : null;
}

// Navigable citation link: http is allowed because archived zine and label
// pages are often http-only, and a link is navigation, not execution. Used for
// claim_sources.source_url. Returns the canonical href (what callers store).
export function httpUrl(value: unknown, allowedHosts?: readonly string[]): string | null {
  const parsed = parseWebUrl(value);
  if (!parsed) return null;
  if (allowedHosts && !hostAllowed(parsed.hostname.toLowerCase(), allowedHosts)) return null;
  return parsed.href;
}

// Strict https, for anything rendered as an outbound button or an iframe src
// (`media_links`, `band_links`). Optional apex-or-subdomain host allowlist.
export function httpsUrl(value: unknown, allowedHosts?: readonly string[]): string | null {
  const parsed = parseWebUrl(value);
  if (!parsed || parsed.protocol !== "https:") return null;
  if (allowedHosts && !hostAllowed(parsed.hostname.toLowerCase(), allowedHosts)) return null;
  return parsed.href;
}

// Table-driven scalar check for one write body. Only keys present in the body
// are checked, so PATCH stays partial. Returns the first offender as a
// message naming the field (never the value), or null when the body is clean.
export function invalidField(
  body: Record<string, unknown>,
  rules: Record<string, FieldRule>,
): string | null {
  for (const [key, rule] of Object.entries(rules)) {
    const value = body[key];
    if (value === undefined) continue;
    if (value === null) {
      if (rule.nullable) continue;
      return `Field ${key} must not be null`;
    }
    if (rule.kind === "int") {
      if (typeof value !== "number" || !Number.isInteger(value)) {
        return `Field ${key} must be an integer`;
      }
      if (rule.min !== undefined && value < rule.min) {
        return `Field ${key} must be >= ${rule.min}`;
      }
      if (rule.max !== undefined && value > rule.max) {
        return `Field ${key} must be <= ${rule.max}`;
      }
      continue;
    }
    if (typeof value !== "string") {
      return `Field ${key} must be a string`;
    }
    if (rule.kind === "string") {
      if (rule.nonEmpty && !value.trim()) {
        return `Field ${key} must be a non-empty string`;
      }
      continue;
    }
    if (!httpsUrl(value, rule.hosts)) {
      return rule.hosts
        ? `Field ${key} must be an https URL on ${rule.hosts.join(", ")}`
        : `Field ${key} must be an https URL`;
    }
  }
  return null;
}

export async function readBody(c: AppContext): Promise<{ ok: true; body: Record<string, unknown> } | { ok: false }> {
  try {
    const parsed = await c.req.json();
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { ok: false };
    }
    return { ok: true, body: parsed as Record<string, unknown> };
  } catch {
    return { ok: false };
  }
}

// One bounded sidecar read per detail response: winners and disputed
// rivals alike, unfiltered (absence of a row is the unconfirmed signal).
// The note column ships verbatim so ledger rows can explain themselves;
// notes never alter display values or winner logic.
export type ClaimSourceRef = { entity_type: string; entity_id: string };

export type ClaimSourceRow = {
  id: string;
  entity_type: string;
  entity_id: string;
  field: string;
  value: string | null;
  status: string;
  tier: number;
  source_url: string | null;
  accessed_at: string;
  created_at: string;
  updated_at: string;
  note: string | null;
};

const CLAIM_ENTITY_TYPES = new Set(["band", "member", "band_member", "release", "media_link"]);

export async function fetchClaimSources(
  db: D1Database,
  refs: ClaimSourceRef[],
): Promise<ClaimSourceRow[]> {
  const byType = new Map<string, string[]>();
  for (const ref of refs) {
    if (!ref.entity_id || !CLAIM_ENTITY_TYPES.has(ref.entity_type)) continue;
    const ids = byType.get(ref.entity_type) ?? [];
    ids.push(ref.entity_id);
    byType.set(ref.entity_type, ids);
  }
  if (byType.size === 0) return [];
  const clauses: string[] = [];
  const vals: unknown[] = [];
  for (const [type, ids] of byType) {
    clauses.push(`(entity_type = ? AND entity_id IN (${ids.map(() => "?").join(", ")}))`);
    vals.push(type, ...ids);
  }
  const rows = await db
    .prepare(
      `SELECT id, entity_type, entity_id, field, value, status, tier, source_url, accessed_at, created_at, updated_at, note FROM claim_sources WHERE ${clauses.join(" OR ")} ORDER BY entity_type, entity_id, field LIMIT 200`,
    )
    .bind(...vals)
    .all<ClaimSourceRow>();
  // Re-validated on read (defence in depth): rows written before the write
  // gate, or straight into D1 by seeds, still cannot become an executable
  // href. http stays valid here — archived citations are often http-only —
  // and the row is kept; only an unusable link is dropped.
  return rows.results.map((row) => ({ ...row, source_url: httpUrl(row.source_url) }));
}

// Writes require `Authorization: Bearer <INGESTION_TOKEN>` (timing-safe
// compare, 401 otherwise). Token comes from `wrangler secret` — never git.
export async function requireAuth(c: AppContext): Promise<Response | null> {
  const token = c.env.INGESTION_TOKEN;
  if (!token) {
    return c.json(
      { error: { code: "server_misconfigured", message: "Ingestion token is not configured" } },
      500,
    );
  }
  const header = c.req.header("Authorization") ?? "";
  const prefix = "Bearer ";
  const presented = header.startsWith(prefix) ? header.slice(prefix.length) : "";
  if (!presented || !(await tokensEqual(presented, token))) {
    return c.json(
      { error: { code: "unauthorized", message: "Valid ingestion token required" } },
      401,
    );
  }
  return null;
}
