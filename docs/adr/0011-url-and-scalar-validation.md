# 0011: Untrusted URLs and scalars are validated on write and read, with CSP as backstop

- Status: proposed
- Date: 2026-12-09 (issues #152, #155)

## Context

The write perimeter is one Bearer token (`INGESTION_TOKEN`) and the read
side is a public encyclopedia. Two gaps let a single write reach a
visitor's origin or corrupt a column:

- `media_links.url` / `media_links.embed_url` and
  `claim_sources.source_url` were stored and rendered verbatim, so any
  scheme (`javascript:`, `data:`) or host could become an `href`/`src`.
  `band_links` already had the correct gate (`https:` + portal host
  allowlist, ADR-0007); the other two tables skipped it.
- PATCH/POST handlers copied client values into `UPDATE`/`INSERT` after
  checking only `name` / `title` / `release_type`. `{"formed_year":
  "abc"}`, `{"bio": {"nested": true}}` and `{"release_year": "1999"}`
  all reached D1 through the driver.

`claim_sources` has no write endpoint (seeds and migrations insert rows
directly), so for that table the read path and `api/seeds/_verify.sql`
are the gates. Seeds already cite `http://` pages (archived label and
wiki sites), so citations cannot be held to https-only.

## Decision

- **Two URL gates** in `api/src/lib/http.ts`, both parsing with `URL`
  (not prefix matching) and returning the canonical href or `null`:
  - `httpsUrl(value, allowedHosts?)` — `https:` only, for anything
    rendered as an outbound button or an iframe src.
    - `media_links.url`: any https host (outbound links are
      legitimately provider-specific and long-tailed).
    - `media_links.embed_url`: `https:` **and** an `EMBED_HOSTS` entry
      (apex or subdomain) — bandcamp, youtube, youtube-nocookie,
      spotify, soundcloud, vimeo, music.apple. `provider` stays free
      text: it is the label the listener reads, so it cannot key the
      allowlist.
  - `httpUrl(value, allowedHosts?)` — `http:` or `https:`, for
    `claim_sources.source_url` only. A citation link is navigation,
    not execution, and many archived pages are http-only. Re-validated
    in `fetchClaimSources`: a bad row keeps its evidence text, its link
    becomes `null`.
- **One scalar gate:** `invalidField(body, rules)` with a per-resource
  rule table (`string` / `int` / `https`, plus `nullable`, `nonEmpty`,
  `min`/`max`, `hosts`). Only keys present in the body are checked, so
  PATCH stays partial. The first offender gets 422 `invalid` naming the
  field, never the value. Year columns are bounded to 1900–2100, which
  is a junk filter, not a business rule.
- **Applied to every write**, POST included, on every mutable table:
  bands, band_members (`joined_year`/`left_year` on POST — memberships
  have no PATCH route), releases, members, media-links and band_links
  (`band_id`). `release_type` keeps its dedicated enum check (the
  message names the allowed set).
- **Read-side backstop:** `web/src/urls.ts` mirrors both gates —
  `externalUrl(value, EMBED_HOSTS?)` for outbound buttons and the
  player iframe (https + provider hosts), `httpUrl(value)` for the
  ledger's citation links. Every `href`/`src` that comes from data goes
  through one of them: a legacy embed from a provider we do not allow
  falls back to its outbound link instead of a CSP-blocked blank frame,
  and a media link with no usable url or embed is omitted from the
  listen list entirely. The player keeps prev/next when the persisted
  current track fails the check, so the slot is never a dead end.
- **CSP as the third layer:** `web/public/_headers` (copied to `dist/`,
  applied by Workers Static Assets) sets
  `script-src 'self'`, `frame-src` = the same embed hosts,
  `object-src 'none'`, `base-uri 'none'`, `frame-ancestors 'none'`,
  `default-src 'self'`, plus `Referrer-Policy` and `nosniff`.
  `style-src` keeps `'unsafe-inline'` because React and
  `react-force-graph-2d` set style attributes.

## Consequences

- A `javascript:`/`data:` URL in a `media_links` or `band_links` write
  returns 422, and in any seeded URL fails `_verify.sql`. An existing bad
  row cannot render an executable link at any layer (write gate, read
  guard, CSP).
- Numeric columns only ever hold numbers or NULL; a rejected patch
  leaves the stored row untouched.
- Adding an embed provider is three list edits: `EMBED_HOSTS`
  (`api/src/lib/http.ts`), `EMBED_HOSTS` (`web/src/urls.ts`) and the
  `frame-src` list in `web/public/_headers`. Two drift tests fail if
  they diverge: `api/test/embed-hosts.test.ts` (API list vs header) and
  `web/src/urls.test.ts` (web list vs header). A legacy embed from an
  unlisted provider falls back to its outbound link on read.
- No migration and no backfill: enforcement is code-only, and the
  read guard neutralises pre-existing rows without hiding the claim.
- Seeds skip the handlers, so `api/seeds/_verify.sql` repeats the
  scheme gate (`insecure_url`): https for media_links and band_links,
  http(s) for claim_sources. Seed failures surface at `task seed`
  instead of being neutralised silently on read.
- Regression cover: `api/test/url-validation.test.ts` (scheme and host
  rejection per field, scalar table per resource, numeric storage
  types, read-time sanitisation), `api/test/band-links.test.ts`
  (`band_id` type), `api/test/embed-hosts.test.ts`,
  `web/src/urls.test.ts`, `web/src/encyclopedia.test.tsx` (inert bad
  rows, archived http citation still linked) and `web/src/App.test.tsx`
  (persisted non-https embed never renders and stays escapable).
