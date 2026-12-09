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
directly), so for that table only the read path can be enforced.

## Decision

- **One URL gate:** `httpsUrl(value, allowedHosts?)` in
  `api/src/lib/http.ts`. It parses with `URL` (not prefix matching) and
  returns the trimmed URL or `null`. Only `https:` passes.
  - `media_links.url`: any https host (outbound links are legitimately
    provider-specific and long-tailed).
  - `media_links.embed_url`: `https:` **and** an `EMBED_HOSTS` entry
    (apex or subdomain) — bandcamp, youtube, youtube-nocookie, spotify,
    soundcloud, vimeo, music.apple. `provider` stays free text: it is
    the label the listener reads, so it cannot key the allowlist.
  - `claim_sources.source_url`: re-validated in `fetchClaimSources`;
    a bad row keeps its evidence text but its link becomes `null`.
- **One scalar gate:** `invalidField(body, rules)` with a per-resource
  rule table (`string` / `int` / `https`, plus `nullable`, `nonEmpty`,
  `min`/`max`, `hosts`). Only keys present in the body are checked, so
  PATCH stays partial. The first offender gets 422 `invalid` naming the
  field, never the value. Year columns are bounded to 1900–2100, which
  is a junk filter, not a business rule.
- **Applied to every write**, POST included: bands, band_members
  (`joined_year`/`left_year`), releases, members, media-links.
  `release_type` keeps its dedicated enum check (the message names the
  allowed set).
- **Read-side backstop:** `externalUrl()` in `web/src/urls.ts` admits
  only absolute https URLs and every `href`/`src` that comes from data
  (listen list, elsewhere strip, ledger source link, field marker
  domain, player iframe) goes through it. A link that fails renders as
  plain text or is dropped, never as an anchor; a media link with no
  usable url or embed is omitted from the listen list.
- **CSP as the third layer:** `web/public/_headers` (copied to `dist/`,
  applied by Workers Static Assets) sets
  `script-src 'self'`, `frame-src` = the same embed hosts,
  `object-src 'none'`, `base-uri 'none'`, `frame-ancestors 'none'`,
  `default-src 'self'`, plus `Referrer-Policy` and `nosniff`.
  `style-src` keeps `'unsafe-inline'` because React and
  `react-force-graph-2d` set style attributes.

## Consequences

- A `javascript:` write to any of the three URL fields returns 422; an
  existing bad row cannot render an executable link at any layer.
- Numeric columns only ever hold numbers or NULL; a rejected patch
  leaves the stored row untouched.
- Adding an embed provider is now three edits in lockstep:
  `EMBED_HOSTS`, the `frame-src` list in `_headers`, and (if the web
  guard ever re-checks hosts) the web side. A seeded embed on an
  unlisted host is rejected at write time; a legacy one is dropped by
  the read guard.
- No migration and no backfill: enforcement is code-only, and the
  read guard neutralises pre-existing rows without hiding the claim.
- Regression cover: `api/test/url-validation.test.ts` (scheme and host
  rejection per field, scalar table per resource, numeric storage
  types, read-time sanitisation), `web/src/urls.test.ts`,
  `web/src/encyclopedia.test.tsx` (inert bad rows) and
  `web/src/App.test.tsx` (persisted non-https embed never renders).
