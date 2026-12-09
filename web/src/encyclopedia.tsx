import { Suspense, lazy, useMemo } from "react";
import { Link, useParams } from "react-router-dom";
import { trackEvent } from "./events";
import { useBand, useMember, useRelease, type BandLink, type ClaimSourceRow } from "./hooks";
import { artUrl } from "./media";
import { usePlayerStore } from "./stores/playerStore";
import { EMBED_HOSTS, externalUrl, httpUrl } from "./urls";

// Graph loads only with band + graph pages; the player slot never unmounts.
const GraphView = lazy(() => import("./GraphView"));

function str(record: Record<string, unknown>, key: string): string {
  const value = record[key];
  return typeof value === "string" ? value : "";
}

// Flat role vocabulary, mirroring MEMBER_ROLES in api/src/lib/http.ts:
// only roles already in use (extend both when a new one appears in data).
// Stored lowercase, one membership row per role; list order is the canonical
// display order (vocals first, never alphabetical).
const ROLE_ORDER = ["vocals", "guitar", "bass", "drums"];

function roleIndex(role: string): number {
  const index = ROLE_ORDER.indexOf(role);
  return index === -1 ? ROLE_ORDER.length : index;
}

type RoleGroup = { id: string; name: string; roles: string[]; photo_r2_key?: unknown };

// Group flat membership rows (one row per role) into one entry per person,
// collecting roles in canonical order. NULL/blank roles stay honest gaps.
// First row wins for passthrough fields like photo_r2_key.
function groupRoleRows(rows: Record<string, unknown>[]): RoleGroup[] {
  const byId = new Map<string, RoleGroup>();
  for (const row of rows) {
    if (typeof row.id !== "string" || typeof row.name !== "string") continue;
    let person = byId.get(row.id);
    if (!person) {
      person = { id: row.id, name: row.name, roles: [], photo_r2_key: row.photo_r2_key };
      byId.set(row.id, person);
    }
    if (typeof row.role === "string") {
      const role = row.role.trim().toLowerCase();
      if (role && !person.roles.includes(role)) person.roles.push(role);
    }
  }
  for (const person of byId.values()) {
    person.roles.sort((a, b) => roleIndex(a) - roleIndex(b));
  }
  return [...byId.values()];
}

// Uppercase zine chips reusing the disputed/on-page badge language; no chips
// for a gap (CSS uppercases the stored lowercase value).
function RoleChips({ roles }: { roles: string[] }) {
  if (roles.length === 0) return null;
  return (
    <span className="flex flex-wrap justify-end gap-1">
      {roles.map((role) => (
        <span
          key={role}
          className="zine-border inline-block bg-acid px-1 text-xs font-bold uppercase"
        >
          {role}
        </span>
      ))}
    </span>
  );
}

// Non-blank https embed_url on an allowlisted provider, or null when the
// link is outbound-only. Hosts are checked on write (EMBED_HOSTS in
// api/src/lib/http.ts), here, and by CSP frame-src, so a legacy row from a
// provider we do not allow falls back to its outbound link instead of
// rendering a play button that would only produce a blocked frame.
function embedUrl(link: Record<string, unknown>): string | null {
  return externalUrl(link.embed_url, EMBED_HOSTS);
}

// Shared listen section for band + release views. Zero links render a
// graceful empty state instead of an empty list. Rows without an embed_url
// stay playable via their outbound url (fallback link); only embed URLs
// enter the queue.
function ListenList({ links }: { links: Record<string, unknown>[] }) {
  const items = links.filter(
    (link) =>
      typeof link.id === "string" &&
      (externalUrl(link.url) !== null || embedUrl(link) !== null),
  );
  if (items.length === 0) return <p>No streams yet.</p>;
  const playFrom = (start: string) => {
    const api = usePlayerStore.getState();
    for (const item of items) {
      const embed = embedUrl(item);
      if (embed) api.enqueue(embed);
    }
    api.play(start);
    trackEvent("play");
  };
  return (
    <ul>
      {items.map((item) => {
        const embed = embedUrl(item);
        const provider = str(item, "provider") || "listen";
        return embed ? (
          <li key={str(item, "id")}>
            <button type="button" onClick={() => playFrom(embed)}>
              play {provider}
            </button>
          </li>
        ) : (
          <li key={str(item, "id")}>
            {/* The filter above guarantees an https url when there is no
                embed, so the fallback is always a real href. */}
            <a
              href={externalUrl(item.url) as string}
              target="_blank"
              rel="noreferrer"
            >
              {provider}
            </a>
          </li>
        );
      })}
    </ul>
  );
}

export function BandGraphPage() {
  const { id } = useParams();
  return (
    <main aria-label="band graph page" className="w-full">
      <Suspense fallback={<section aria-label="band graph">loading graph</section>}>
        <GraphView id={typeof id === "string" ? id : ""} />
      </Suspense>
    </main>
  );
}

const BTN =
  "zine-border zine-shadow-sm inline-block cursor-pointer bg-paper px-3 py-1 text-sm font-bold uppercase hover:bg-acid";

// External profile icons. MusicBrainz + Discogs brand paths are the official
// marks from Simple Icons (CC0, https://simpleicons.org/icons/musicbrainz.svg
// and https://simpleicons.org/icons/discogs.svg) — never redrawn. RYM has no
// Simple Icons entry, so it falls back to a generic disc glyph plus the text
// label (Wikimedia/official favicon as the next fallback). Add a portal by
// adding one entry here; unknown portals get the generic glyph + their name.
const PORTAL_META: Record<string, { label: string; short: string; path: string | null }> = {
  musicbrainz: {
    label: "MusicBrainz",
    short: "MB",
    path: "M11.582 0L1.418 5.832v12.336L11.582 24V10.01L7.1 12.668v3.664c.01.111.01.225 0 .336-.103.435-.54.804-1 1.111-.802.537-1.752.509-2.166-.111-.413-.62-.141-1.631.666-2.168.384-.28.863-.399 1.334-.332V6.619c0-.154.134-.252.226-.308L11.582 3zm.836 0v6.162c.574.03 1.14.16 1.668.387a2.225 2.225 0 0 0 1.656-.717 1.02 1.02 0 1 1 1.832-.803l.004.006a1.022 1.022 0 0 1-1.295 1.197c-.34.403-.792.698-1.297.85.34.263.641.576.891.928a1.04 1.04 0 0 1 .777.125c.768.486.568 1.657-.318 1.857-.886.2-1.574-.77-1.09-1.539.02-.03.042-.06.065-.09a3.598 3.598 0 0 0-1.436-1.166 4.142 4.142 0 0 0-1.457-.369v4.01c.855.06 1.256.493 1.555.834.227.256.356.39.578.402.323.018.568.008.806 0a5.44 5.44 0 0 1 .895.022c.94-.017 1.272-.226 1.605-.446a2.533 2.533 0 0 1 1.131-.463 1.027 1.027 0 0 1 .12-.263 1.04 1.04 0 0 1 .105-.137c.023-.025.047-.044.07-.066a4.775 4.775 0 0 1 0-2.405l-.012-.01a1.02 1.02 0 0 1 .692.272h-.057a4.288 4.288 0 0 0 0 1.877h.063a1.02 1.02 0 1 1-.545 1.883l-.047-.033a1 1 0 0 1-.352-.442 1.885 1.885 0 0 0-.814.354 3.03 3.03 0 0 1-.703.365c.757.555 1.772 1.6 2.199 2.299a1.03 1.03 0 0 1 .256-.033 1.02 1.02 0 1 1-.545 1.88l-.047-.03a1.017 1.017 0 0 1-.27-1.376.72.72 0 0 1 .051-.072c-.445-.775-2.026-2.28-2.46-2.387a4.037 4.037 0 0 0-1.31-.117c-.24.008-.513.018-.866 0-.515-.027-.783-.333-1.043-.629-.26-.296-.51-.56-1.055-.611V18.5a1.877 1.877 0 0 0 .426-.135.333.333 0 0 1 .058-.027c.56-.267 1.421-.91 2.096-2.447a1.02 1.02 0 0 1-.27-1.344 1.02 1.02 0 1 1 .915 1.54 6.273 6.273 0 0 1-1.432 2.136 1.785 1.785 0 0 1 .691.306.667.667 0 0 0 .37.168 3.31 3.31 0 0 0 .888-.222 1.02 1.02 0 0 1 1.787-.79v-.005a1.02 1.02 0 0 1-.773 1.683 1.022 1.022 0 0 1-.719-.287 3.935 3.935 0 0 1-1.168.287h-.05a1.313 1.313 0 0 1-.71-.275c-.262-.177-.51-.345-1.402-.12a2.098 2.098 0 0 1-.707.2V24l10.164-5.832V5.832zm4.154 4.904a.352.352 0 0 0-.197.639l.018.01c.163.1.378.053.484-.108v-.002a.352.352 0 0 0-.303-.539zm-4.99 1.928L7.082 9.5v2l4.5-2.668zm8.385.38a.352.352 0 0 0-.295.165v.002a.35.35 0 0 0 .096.473l.013.01a.357.357 0 0 0 .487-.108.352.352 0 0 0-.301-.541zM16.09 8.647a.352.352 0 0 0-.277.163.355.355 0 0 0 .296.54c.482 0 .463-.73-.02-.703zm3.877 2.477a.352.352 0 0 0-.295.164.35.35 0 0 0 .094.475l.015.01a.357.357 0 0 0 .485-.11.352.352 0 0 0-.3-.539zm-4.375 3.594a.352.352 0 0 0-.291.172.35.35 0 0 0-.04.265.352.352 0 1 0 .33-.437zm4.375.789a.352.352 0 0 0-.295.164v.002a.352.352 0 0 0 .094.473l.015.01a.357.357 0 0 0 .485-.108.352.352 0 0 0-.3-.54zm-2.803 2.488v.002a.347.347 0 0 0-.223.084.352.352 0 0 0 .23.62.347.347 0 0 0 .23-.085.348.348 0 0 0 .12-.24.353.353 0 0 0-.35-.38.347.347 0 0 0-.007 0Z",
  },
  discogs: {
    label: "Discogs",
    short: "DISCOGS",
    path: "M1.7422 11.982c0-5.6682 4.61-10.2782 10.2758-10.2782 1.8238 0 3.5372.48 5.0251 1.3175l.8135-1.4879C16.1768.588 14.2474.036 12.1908.0024h-.1944C5.4091.0144.072 5.3107 0 11.886v.1152c.0072 3.4389 1.4567 6.5345 3.7748 8.7207l1.1855-1.2814c-1.9798-1.8743-3.218-4.526-3.218-7.4585zM20.362 3.4053l-1.1543 1.2406c1.903 1.867 3.0885 4.4636 3.0885 7.3361 0 5.6658-4.61 10.2758-10.2758 10.2758-1.783 0-3.4605-.456-4.922-1.2575l-.8542 1.5214c1.7086.9384 3.6692 1.4735 5.7546 1.4759C18.6245 23.9976 24 18.6246 24 11.9988c-.0048-3.3717-1.399-6.4146-3.638-8.5935zM1.963 11.982c0 2.8701 1.2119 5.4619 3.146 7.2953l1.1808-1.2767c-1.591-1.5166-2.587-3.6524-2.587-6.0186 0-4.586 3.7293-8.3152 8.3152-8.3152 1.483 0 2.875.3912 4.082 1.0751l.8351-1.5262C15.481 2.395 13.8034 1.927 12.018 1.927 6.4746 1.9246 1.963 6.4362 1.963 11.982zm18.3702 0c0 4.586-3.7293 8.3152-8.3152 8.3152-1.4327 0-2.7837-.3648-3.962-1.0055l-.852 1.5166c1.4303.7823 3.0718 1.2287 4.814 1.2287 5.5434 0 10.055-4.5116 10.055-10.055 0-2.8077-1.1567-5.3467-3.0165-7.1729l-1.183 1.2743c1.519 1.507 2.4597 3.5924 2.4597 5.8986zm-1.9486 0c0 3.5109-2.8558 6.3642-6.3642 6.3642a6.3286 6.3286 0 01-3.0069-.756l-.8471 1.507c1.147.624 2.4597.9768 3.854.9768 4.4636 0 8.0944-3.6308 8.0944-8.0944 0-2.239-.9143-4.2692-2.3902-5.7378l-1.1783 1.267c1.1351 1.152 1.8383 2.731 1.8383 4.4732zm-14.4586 0c0 2.3014.9671 4.382 2.515 5.8578l1.1734-1.2695c-1.207-1.159-1.9606-2.786-1.9606-4.5883 0-3.5108 2.8557-6.3642 6.3642-6.3642 1.1423 0 2.215.3048 3.1437.8352l.8303-1.5167c-1.1759-.6647-2.5317-1.0487-3.974-1.0487-4.4612 0-8.092 3.6308-8.092 8.0944zm12.5292 0c0 2.4502-1.987 4.4372-4.4372 4.4372a4.4192 4.4192 0 01-2.0614-.5088l-.8351 1.4879a6.1135 6.1135 0 002.8965.727c3.3885 0 6.1434-2.7548 6.1434-6.1433 0-1.6774-.6767-3.1989-1.7686-4.3076l-1.1615 1.2503c.7559.7967 1.2239 1.8718 1.2239 3.0573zm-10.5806 0c0 1.7374.7247 3.3069 1.8886 4.4252L8.92 15.1569l.0144.0144c-.8351-.8063-1.3559-1.9366-1.3559-3.1869 0-2.4502 1.9846-4.4372 4.4372-4.4372.8087 0 1.5646.2184 2.2174.5976l.8207-1.4975a6.097 6.097 0 00-3.0381-.8063c-3.3837-.0048-6.141 2.7525-6.141 6.141zm6.681 0c0 .2952-.2424.5351-.5376.5351-.2952 0-.5375-.24-.5375-.5351 0-.2976.24-.5375.5375-.5375.2952 0 .5375.24.5375.5375zm-3.9405 0c0-1.879 1.5239-3.4029 3.4005-3.4029 1.879 0 3.4005 1.5215 3.4005 3.4029 0 1.879-1.5239 3.4005-3.4005 3.4005S8.6151 13.861 8.6151 11.982zm.1488 0c.0048 1.7974 1.4567 3.2493 3.2517 3.2517 1.795 0 3.254-1.4567 3.254-3.2517-.0023-1.7974-1.4566-3.2517-3.254-3.254-1.795 0-3.2517 1.4566-3.2517 3.254Z",
  },
  rym: {
    label: "RateYourMusic",
    short: "RYM",
    path: null,
  },
};

// Generic disc glyph for portals without an official brand path (RYM,
// unknown portals) — always paired with the text label below.
const GENERIC_DISC_PATH =
  "M12 1a11 11 0 1 0 0 22 11 11 0 0 0 0-22zm0 3a8 8 0 1 1 0 16 8 8 0 0 1 0-16zm0 3a5 5 0 1 0 0 10 5 5 0 0 0 0-10zm0 3a2 2 0 1 1 0 4 2 2 0 0 1 0-4z";

// "Elsewhere" strip: external profile buttons under the band header. Hidden
// entirely when links is empty — no empty box, no layout shift in the player.
function ElsewhereStrip({ links }: { links: BandLink[] }) {
  const items = links.flatMap((link) => {
    const url = externalUrl(link.url);
    return typeof link.portal === "string" && url ? [{ ...link, url }] : [];
  });
  if (items.length === 0) return null;
  return (
    <section aria-label="elsewhere" className="mt-3">
      <div className="flex flex-wrap gap-2">
        {items.map((link) => {
          const meta = PORTAL_META[link.portal] ?? {
            label: link.portal,
            short: link.portal.toUpperCase(),
            path: null,
          };
          const path = meta.path ?? GENERIC_DISC_PATH;
          return (
            <a
              key={`${link.portal}:${link.url}`}
              href={link.url}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={meta.label}
              title={meta.label}
              className="zine-border zine-shadow-sm inline-flex items-center gap-1 bg-paper px-2 py-1 text-xs font-bold uppercase hover:bg-acid"
            >
              <svg
                viewBox="0 0 24 24"
                width="16"
                height="16"
                fill="currentColor"
                aria-hidden="true"
              >
                <path d={path} />
              </svg>
              <span>{meta.short}</span>
            </a>
          );
        })}
      </div>
    </section>
  );
}

const NOTICE =
  "zine-border inline-block bg-acid px-2 py-1 text-sm font-bold uppercase";

function year(value: unknown): string {
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value === "string" && value.trim()) return value.trim();
  return "";
}

type FieldStatus = "confirmed" | "unconfirmed" | "disputed";

// Group claim rows for one band by field. Display values stay server-side;
// the client only resolves a quiet per-field status from the rows.
function groupBandSources(
  sources: ClaimSourceRow[],
  bandId: string,
): Map<string, ClaimSourceRow[]> {
  const groups = new Map<string, ClaimSourceRow[]>();
  for (const row of sources) {
    if (row.entity_type !== "band" || row.entity_id !== bandId) continue;
    const list = groups.get(row.field);
    if (list) list.push(row);
    else groups.set(row.field, [row]);
  }
  return groups;
}

function fieldStatus(rows: ClaimSourceRow[] | undefined): FieldStatus {
  if (!rows || rows.length === 0) return "unconfirmed";
  if (rows.some((row) => row.status === "disputed")) return "disputed";
  if (new Set(rows.map((row) => row.value ?? "—")).size > 1) return "disputed";
  return "confirmed";
}

// Single hostname helper for tooltips + ledger links; null when missing
// or unparseable (callers fall back to a neutral label, never raw URLs).
function hostOf(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
}

// Stable anchor for one ledger row; hero + member markers link here so a
// badge lands on its evidence instead of a hover-only hint.
function ledgerRowId(row: { id: unknown }): string {
  return `ledger-row-${String(row.id)}`;
}

// Ledger source links read host + short path excerpt, so rows from one
// portal stop reading identically (13 Discogs rows); query and fragment
// join the excerpt, since portals also differ there. The full URL stays in
// the link title, never raw in the layout.
function sourceLinkLabel(url: string): string {
  const host = hostOf(url);
  if (!host) return "source";
  let excerpt = "";
  try {
    const parsed = new URL(url);
    excerpt =
      `${parsed.pathname.replace(/\/+$/, "")}${parsed.search}${parsed.hash}`;
  } catch {
    return host;
  }
  if (!excerpt) return host;
  const short = excerpt.length > 24 ? `…${excerpt.slice(-23)}` : excerpt;
  return `${host}${short}`;
}

function tierLabel(tier: number): string {
  if (tier === 1) return "T1 authoritative";
  if (tier === 2) return "T2 reputable";
  return "T3 community";
}

// Quiet per-field marker: compact glyphs for confirmed/unconfirmed, a small
// text badge only for disputed (visible without hover, never color-only).
// With an href the marker is an anchor to its ledger row, so hero and member
// badges land on evidence instead of hinting at it via hover title only.
function FieldMarker({
  status,
  domain,
  href,
}: {
  status: FieldStatus;
  domain: string | null;
  href?: string | null;
}) {
  if (status === "disputed") {
    const tip = "disputed: sources disagree, see sources below";
    const cls =
      "zine-border ml-2 inline-block bg-acid px-1 text-xs font-bold uppercase hover:underline";
    return href ? (
      <a href={href} className={cls} title={tip}>
        disputed
      </a>
    ) : (
      <span className={cls} title={tip}>
        disputed
      </span>
    );
  }
  if (status === "unconfirmed") {
    const tip = "unconfirmed: no source recorded";
    const cls = "ml-2 inline-block text-xs font-bold uppercase hover:underline";
    return href ? (
      <a href={href} className={cls} title={tip}>
        ? unconfirmed
      </a>
    ) : (
      <span className={cls} title={tip}>
        ? unconfirmed
      </span>
    );
  }
  const tip = domain ? `confirmed: ${domain}` : "confirmed";
  const cls = "ml-2 inline-block text-xs font-bold hover:underline";
  return href ? (
    <a href={href} className={cls} title={tip} aria-label={tip}>
      ✓
    </a>
  ) : (
    <span className={cls} title={tip} aria-label={tip}>
      ✓
    </span>
  );
}

// Client-side relative freshness from the already-fetched band.updated_at.
// Null, blank, or unparseable stays an honest gap: freshness unknown.
function freshnessText(updatedAt: unknown): string {
  if (typeof updatedAt !== "string" || !updatedAt.trim()) return "freshness unknown";
  const parsed = Date.parse(updatedAt);
  if (Number.isNaN(parsed)) return "freshness unknown";
  const diffMs = Date.now() - parsed;
  if (diffMs < 0) return "freshness unknown";
  const minutes = Math.floor(diffMs / 60000);
  if (minutes < 1) return "updated just now";
  if (minutes < 60) return `updated ${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `updated ${hours}h ago`;
  return `updated ${Math.floor(hours / 24)}d ago`;
}

type LedgerSection = "Band" | "Membership" | "Roles" | "Names" | "Releases" | "Listen" | "Other";

// Ledger section for one claim row. Band-member membership rows name the
// person; other band-member rows (roles) resolve through them. Release and
// media-link rows mirror the page's releases/listen sections.
function ledgerSection(row: ClaimSourceRow): LedgerSection {
  if (row.entity_type === "band") return "Band";
  if (row.entity_type === "band_member") {
    return row.field === "membership" ? "Membership" : "Roles";
  }
  if (row.entity_type === "member") return "Names";
  if (row.entity_type === "release") return "Releases";
  if (row.entity_type === "media_link") return "Listen";
  return "Other";
}

// band_member rows carry the join id as entity_id, which the API strips from
// the public member shape — so the person name resolves through the
// membership rows' values instead of a join key.
function buildLedgerLookups(
  sources: ClaimSourceRow[],
  members: Record<string, unknown>[],
  releases: Record<string, unknown>[] = [],
  mediaLinks: Record<string, unknown>[] = [],
): {
  personByBandMemberId: Map<string, string>;
  nameByMemberId: Map<string, string>;
  roleByPerson: Map<string, string[]>;
  releaseById: Map<string, Record<string, unknown>>;
  mediaLinkById: Map<string, Record<string, unknown>>;
} {
  const personByBandMemberId = new Map<string, string>();
  for (const row of sources) {
    if (
      row.entity_type === "band_member" &&
      row.field === "membership" &&
      typeof row.value === "string" &&
      row.value
    ) {
      personByBandMemberId.set(row.entity_id, row.value);
    }
  }
  const nameByMemberId = new Map<string, string>();
  const roleByPerson = new Map<string, string[]>();
  for (const m of members) {
    if (typeof m.id === "string" && typeof m.name === "string") {
      nameByMemberId.set(m.id, m.name);
      // One row per role: collect every role row into the person's chip set.
      // Persons without roles keep an empty set (a display gap, not missing),
      // so membership rows still resolve to the displayed name.
      const roles = roleByPerson.get(m.name) ?? [];
      if (typeof m.role === "string" && m.role.trim()) {
        const role = m.role.trim().toLowerCase();
        if (!roles.includes(role)) roles.push(role);
      }
      roleByPerson.set(m.name, roles);
    }
  }
  const releaseById = new Map<string, Record<string, unknown>>();
  for (const r of releases) {
    if (typeof r.id !== "string") continue;
    releaseById.set(r.id, r);
  }
  const mediaLinkById = new Map<string, Record<string, unknown>>();
  for (const l of mediaLinks) {
    if (typeof l.id !== "string") continue;
    mediaLinkById.set(l.id, l);
  }
  return { personByBandMemberId, nameByMemberId, roleByPerson, releaseById, mediaLinkById };
}

type LedgerLookups = ReturnType<typeof buildLedgerLookups>;

// Display-table value a claim row competes against. Null confirms the current
// display as-is (e.g. the bio confirmation row); anything else must match.
function ledgerDisplayValue(
  row: ClaimSourceRow,
  band: Record<string, unknown>,
  lookups: LedgerLookups,
): unknown {
  if (row.entity_type === "band") return band[row.field] ?? null;
  if (row.entity_type === "band_member") {
    const person = lookups.personByBandMemberId.get(row.entity_id);
    if (row.field === "membership") {
      return person && lookups.roleByPerson.has(person) ? person : null;
    }
    if (!person) return null;
    return lookups.roleByPerson.get(person) ?? null;
  }
  if (row.entity_type === "member") {
    return lookups.nameByMemberId.get(row.entity_id) ?? null;
  }
  if (row.entity_type === "release") {
    return lookups.releaseById.get(row.entity_id)?.[row.field] ?? null;
  }
  if (row.entity_type === "media_link") {
    return lookups.mediaLinkById.get(row.entity_id)?.[row.field] ?? null;
  }
  return null;
}

// Winner = the displayed value. A null claim value attests the display as-is;
// a null/blank display means no row wins (the page shows a gap). A role
// display is the person's chip set: a claim wins when its role is chipped.
function isDisplayedValue(display: unknown, value: string | null): boolean {
  if (display === null || display === undefined || display === "") return false;
  if (value === null) return true;
  if (Array.isArray(display)) return display.map(String).includes(value);
  return String(display) === String(value);
}

// Band-member rows with no matching membership row (or only an empty
// membership value) map to no person. They share one labeled bucket instead
// of rendering subject-less and sorting by raw join id.
const UNKNOWN_LEDGER_SUBJECT = "Unknown";

function ledgerSubject(
  row: ClaimSourceRow,
  lookups: LedgerLookups,
): string | null {
  if (row.entity_type === "band_member") {
    return lookups.personByBandMemberId.get(row.entity_id) ?? UNKNOWN_LEDGER_SUBJECT;
  }
  if (row.entity_type === "member") {
    return lookups.nameByMemberId.get(row.entity_id) ?? null;
  }
  if (row.entity_type === "release") {
    const title = lookups.releaseById.get(row.entity_id)?.title;
    return typeof title === "string" ? title : row.value;
  }
  if (row.entity_type === "media_link") {
    const provider = lookups.mediaLinkById.get(row.entity_id)?.provider;
    return typeof provider === "string" ? provider : row.value;
  }
  return null;
}

const SECTION_ORDER: LedgerSection[] = [
  "Band",
  "Membership",
  "Roles",
  "Names",
  "Releases",
  "Listen",
  "Other",
];

// Raw DB field tokens stay out of the UI: one lookup map, raw-token fallback.
const FIELD_LABELS: Record<string, string> = {
  name: "Name",
  bio: "Bio",
  location: "Location",
  formed_year: "Formed",
  disbanded_year: "Disbanded",
  membership: "Member",
  role: "Role",
  title: "Title",
  release_type: "Type",
  release_year: "Year",
  cover_r2_key: "Cover",
  band_id: "Band",
  release_id: "Release",
  provider: "Stream",
  url: "Link",
  embed_url: "Embed",
};

function fieldLabel(field: string): string {
  return FIELD_LABELS[field] ?? field;
}

// Band section order follows the page (name/bio/location/formed/disbanded);
// unknown fields sort alphabetically after the known ones.
const BAND_FIELD_ORDER = [
  "name",
  "bio",
  "location",
  "formed_year",
  "disbanded_year",
];

function bandFieldIndex(field: string): number {
  const index = BAND_FIELD_ORDER.indexOf(field);
  return index === -1 ? BAND_FIELD_ORDER.length : index;
}

type LedgerRowState = "winner" | "rival" | "lead" | "attests";

// Three states replace the old binary dim: winners carry the page, rivals
// fight a non-blank display, leads are sole claims against a blank display
// (full weight, never dimmed). A NULL claim attests the display text as-is;
// against a blank display there is nothing to attest, so it reads as a lead
// and takes no badge — a badge never crowns a blank.
function ledgerRowState(
  display: unknown,
  value: string | null,
): LedgerRowState {
  const blank =
    display === null ||
    display === undefined ||
    display === "" ||
    (Array.isArray(display) && display.length === 0);
  if (value === null) return blank ? "lead" : "attests";
  if (blank) return "lead";
  return isDisplayedValue(display, value) ? "winner" : "rival";
}

// Winner-first sort: band fields in page order, member rows alphabetical by
// person — never raw entity_type/entity_id order. Within one field group the
// displayed winner leads, rivals follow alphabetical, NULL attestations last.
function sortLedgerRows(
  rows: ClaimSourceRow[],
  lookups: LedgerLookups,
  displayOf: (row: ClaimSourceRow) => unknown,
): ClaimSourceRow[] {
  const subjectOf = (row: ClaimSourceRow): string =>
    ledgerSubject(row, lookups) ?? row.entity_id;
  const rank = (row: ClaimSourceRow): number => {
    if (row.value === null) return 2;
    return isDisplayedValue(displayOf(row), row.value) ? 0 : 1;
  };
  return [...rows].sort(
    (a, b) =>
      SECTION_ORDER.indexOf(ledgerSection(a)) -
        SECTION_ORDER.indexOf(ledgerSection(b)) ||
      (ledgerSection(a) === "Band"
        ? bandFieldIndex(a.field) - bandFieldIndex(b.field) ||
          a.field.localeCompare(b.field)
        : subjectOf(a).localeCompare(subjectOf(b)) ||
          a.field.localeCompare(b.field)) ||
      rank(a) - rank(b) ||
      String(a.value ?? "").localeCompare(String(b.value ?? "")) ||
      String(a.id).localeCompare(String(b.id)),
  );
}

function LedgerRow({
  row,
  subject,
  display,
  disputed,
}: {
  row: ClaimSourceRow;
  subject: string | null;
  display: unknown;
  disputed: boolean;
}) {
  const state = ledgerRowState(display, row.value);
  const label = fieldLabel(row.field);
  // Subject === value names the person once (membership rows, name winners).
  // Name rivals keep subject and claim apart: Keith Miller — claimed "…".
  // NULL claims never crown an em-dash: they attest the current page text.
  const deduped =
    subject !== null && row.value !== null && subject === row.value;
  const claimedName =
    !deduped &&
    subject !== null &&
    (row.entity_type === "member" ||
      row.entity_type === "release" ||
      row.entity_type === "media_link") &&
    row.value !== null &&
    subject !== row.value;
  const valueText =
    row.value === null
      ? state === "attests"
        ? "attests current text"
        : "no text on page"
      : deduped
        ? null
        : claimedName
          ? `claimed “${row.value}”`
          : row.value;
  const stateText =
    state === "winner" || state === "attests" ? "on page" : state;
  const sourceHref = httpUrl(row.source_url);
  const host = hostOf(sourceHref);
  // Notes explain only; display values and winner logic never read them.
  // The note stays visible verbatim but out of the accessible name, so
  // screen readers announce the row state without the full note text.
  const note = row.note?.trim() || null;
  const noteId = note ? `ledger-note-${row.id}` : undefined;
  // The verification date stays out of the row layout (it wrapped rows at
  // desktop width) and lives in the link title + aria-label instead.
  const linkTitle = sourceHref
    ? row.accessed_at
      ? `${sourceHref} (accessed ${row.accessed_at})`
      : sourceHref
    : null;
  return (
    <li
      key={String(row.id)}
      id={ledgerRowId(row)}
      aria-label={`${subject ?? label} ${valueText ?? ""}, ${stateText}, ${String(row.status)}, ${tierLabel(row.tier)}, ${host ?? "no source link"}, ${row.accessed_at ?? "no date"}`}
      aria-describedby={noteId}
      className={`scroll-mt-4 border-t border-ink py-2 text-sm target:bg-acid${state === "rival" ? " ml-6 border-l-[3px] border-ink pl-2 opacity-60" : ""}`}
    >
      <div>
        {subject !== null && <span className="font-bold">{subject} — </span>}
        <span className="font-bold">{label}</span>{" "}
        {valueText !== null && (
          <span className="font-bold">{valueText}</span>
        )}{" "}
        {(state === "winner" || state === "attests") && (
          <span className="zine-border inline-block bg-acid px-1 text-xs font-bold uppercase">
            on page
          </span>
        )}
        {(state === "rival" || state === "lead") && (
          <span className="ml-2 inline-block text-xs uppercase">{state}</span>
        )}
        {disputed && (state === "winner" || state === "attests") && (
          <span className="ml-2 inline-block text-xs">
            currently shown but disputed
          </span>
        )}
      </div>
      <div className="mt-1 text-xs">
        <span
          className={
            row.status === "disputed"
              ? "zine-border inline-block bg-acid px-1 text-xs font-bold uppercase"
              : row.status === "confirmed"
                ? "inline-block border border-ink px-1 text-xs uppercase"
                : "inline-block border border-dashed border-ink px-1 text-xs uppercase"
          }
        >
          {String(row.status)}
        </span>
        {" · "}
        <span>{tierLabel(row.tier)}</span>
        {" · "}
        {sourceHref && linkTitle ? (
          <a
            href={sourceHref}
            target="_blank"
            rel="noreferrer"
            className="font-bold underline hover:bg-acid"
            title={linkTitle}
          >
            {sourceLinkLabel(sourceHref)}
          </a>
        ) : (
          <span>—</span>
        )}
      </div>
      {note && (
        <p id={noteId} className="mt-1 text-xs">
          Note: {note}
        </p>
      )}
    </li>
  );
}

// Ledgers longer than this stay collapsed even with disputes; the summary
// names the disputed groups so they stay one click away.
const LARGE_LEDGER_THRESHOLD = 10;

function EvidenceLedger({
  sources,
  band,
  members,
  releases = [],
  mediaLinks = [],
}: {
  sources: ClaimSourceRow[];
  band: Record<string, unknown>;
  members: Record<string, unknown>[];
  releases?: Record<string, unknown>[];
  mediaLinks?: Record<string, unknown>[];
}) {
  const disputed = sources.some((row) => row.status === "disputed");
  const large = sources.length > LARGE_LEDGER_THRESHOLD;
  const lookups = buildLedgerLookups(sources, members, releases, mediaLinks);
  const displayOf = (row: ClaimSourceRow): unknown =>
    ledgerDisplayValue(row, band, lookups);
  const rows = sortLedgerRows(sources, lookups, displayOf);
  // Field groups carrying rivals: a winner there reads "currently shown but
  // disputed" instead of wearing two contradictory badges.
  const groupKey = (row: ClaimSourceRow): string =>
    `${ledgerSubject(row, lookups) ?? row.entity_id}╎${row.field}`;
  // Name each disputed field group in the summary so disputes stay
  // discoverable without expanding everything.
  const disputedPreview = new Set<string>();
  const groups = new Map<string, ClaimSourceRow[]>();
  for (const row of rows) {
    const key = groupKey(row);
    const list = groups.get(key);
    if (list) list.push(row);
    else groups.set(key, [row]);
    if (large && disputed && row.status === "disputed") {
      const subject = ledgerSubject(row, lookups);
      disputedPreview.add(
        subject ? `${fieldLabel(row.field)} (${subject})` : fieldLabel(row.field),
      );
    }
  }
  const disputedGroup = new Set<string>();
  for (const [key, list] of groups) {
    if (
      list.some((row) => row.status === "disputed") ||
      new Set(list.map((row) => row.value ?? "—")).size > 1
    ) {
      disputedGroup.add(key);
    }
  }
  const sections: { title: LedgerSection; rows: ClaimSourceRow[] }[] = [];
  for (const row of rows) {
    const title = ledgerSection(row);
    const last = sections[sections.length - 1];
    if (last && last.title === title) last.rows.push(row);
    else sections.push({ title, rows: [row] });
  }
  const rowList = (list: ClaimSourceRow[]) => (
    <ul className="mt-2">
      {list.map((row) => (
        <LedgerRow
          key={String(row.id)}
          row={row}
          subject={ledgerSubject(row, lookups)}
          display={displayOf(row)}
          disputed={disputedGroup.has(groupKey(row))}
        />
      ))}
    </ul>
  );
  return (
    <section
      aria-label="sources"
      id="sources"
      className="zine-border zine-shadow mt-4 bg-paper p-3"
    >
      <details open={(!large && disputed) || undefined}>
        <summary className="cursor-pointer text-sm font-bold uppercase">
          sources ({sources.length})
          {disputedPreview.size > 0 && (
            <span className="ml-2 normal-case">
              {`— ${disputedPreview.size} disputed: ${[...disputedPreview].join(", ")}`}
            </span>
          )}
        </summary>
        {sources.length === 0 ? (
          <p className="mt-2 text-sm">
            No sources recorded — all fields unconfirmed.
          </p>
        ) : (
          sections.map((section) => (
            <div key={section.title}>
              <h3 className="border-b-[3px] border-ink bg-acid px-2 py-1 text-xs font-bold uppercase">
                {section.title} ({section.rows.length})
              </h3>
              {section.title === "Membership" ? (
                <details>
                  <summary className="cursor-pointer text-xs font-bold uppercase">
                    show {section.rows.length} member claims
                  </summary>
                  {rowList(section.rows)}
                </details>
              ) : (
                rowList(section.rows)
              )}
            </div>
          ))
        )}
      </details>
    </section>
  );
}

export function BandView() {
  const { id } = useParams();
  const { data, isPending, isError, isSuccess, refetch } = useBand(id);
  const groups = useMemo(() => {
    if (!data || !Array.isArray(data.sources)) {
      return new Map<string, ClaimSourceRow[]>();
    }
    return groupBandSources(data.sources, str(data.data, "id"));
  }, [data]);
  if (isPending) {
    return (
      <main>
        <p className={NOTICE}>loading</p>
      </main>
    );
  }
  if (isError || !isSuccess) {
    return (
      <main>
        <div className="zine-border zine-shadow bg-paper p-3">
          <p className="text-sm font-bold uppercase">failed to load band</p>
          <div className="mt-2">
            <button type="button" onClick={() => refetch()} className={BTN}>
              retry
            </button>
          </div>
        </div>
      </main>
    );
  }
  const band = data.data;
  const name = str(band, "name");
  const photo = artUrl(band.photo_r2_key);
  const location = str(band, "location").trim();
  const formed = year(band.formed_year);
  const disbanded = year(band.disbanded_year);
  const sources: ClaimSourceRow[] = Array.isArray(data.sources)
    ? data.sources
    : [];
  const statusOf = (field: string): FieldStatus =>
    fieldStatus(groups.get(field));
  const domainOf = (field: string): string | null => {
    const rows = groups.get(field);
    const url = rows?.map((r) => httpUrl(r.source_url)).find(Boolean);
    return hostOf(url);
  };
  const metaSegments = [
    location && { text: location, field: "location" },
    formed && { text: `formed ${formed}`, field: "formed_year" },
    disbanded && { text: `disbanded ${disbanded}`, field: "disbanded_year" },
  ].filter(
    (segment): segment is { text: string; field: string } => Boolean(segment),
  );
  const bio = str(band, "bio").trim();
  const hasSources = sources.length > 0;
  // One quiet marker per field while the record has any sources (honest
  // gaps). A sourceless record gets a single hero notice instead of the
  // same badge repeated after every line — the ledger already says it all.
  // Each marker anchors to its ledger row (winner first), so a badge lands
  // on evidence instead of hinting at it via hover title only.
  const markerFor = (field: string) => {
    const status = statusOf(field);
    if (status === "unconfirmed" && !hasSources) return null;
    const rows = groups.get(field);
    const display = band[field] ?? null;
    const target =
      rows?.find((row) => isDisplayedValue(display, row.value)) ?? rows?.[0];
    const href = target ? `#${ledgerRowId(target)}` : "#sources";
    return <FieldMarker status={status} domain={domainOf(field)} href={href} />;
  };
  // Claim rows touching one member: member-name rows by member id plus
  // band_member membership rows naming the person by value, since the API
  // strips the join key from the public member shape. Role rows carry the
  // role in value, so they stay unattributable client-side by design.
  const memberRowsOf = (person: { id: string; name: string }): ClaimSourceRow[] =>
    sources.filter(
      (row) =>
        (row.entity_type === "member" && row.entity_id === person.id) ||
        (row.entity_type === "band_member" &&
          typeof row.value === "string" &&
          row.value === person.name),
    );
  const memberMarkerFor = (person: { id: string; name: string }) => {
    if (!hasSources) return null;
    const related = memberRowsOf(person);
    const rows = related.length > 0 ? related : undefined;
    const status = fieldStatus(rows);
    // Tooltip and anchor share one row: prefer the first row carrying a
    // source link, so the badge never names one portal while landing on a
    // row that shows none.
    const target =
      related.find((candidate) => httpUrl(candidate.source_url) !== null) ??
      related[0];
    return (
      <FieldMarker
        status={status}
        domain={hostOf(httpUrl(target?.source_url))}
        href={target ? `#${ledgerRowId(target)}` : "#sources"}
      />
    );
  };
  const photoMarker = markerFor("photo");
  const embeds = data.media_links
    .map(embedUrl)
    .filter((url): url is string => url !== null);
  const playFirst = () => {
    const api = usePlayerStore.getState();
    for (const url of embeds) {
      api.enqueue(url);
    }
    api.play(embeds[0]);
  };
  return (
    <main>
      <section
        aria-label="band hero"
        className="zine-border zine-shadow bg-paper p-4"
      >
        <h1 className="bg-ink text-paper inline-block px-2 py-1 text-2xl font-bold uppercase">
          {name}
        </h1>
        <p className="mt-2 text-xs">{freshnessText(band.updated_at)}</p>
        {!hasSources && (
          <p className="mt-2 text-xs font-bold uppercase">
            no sources recorded — details unconfirmed
          </p>
        )}
        {metaSegments.length > 0 && (
          <p className="mt-2 text-sm font-bold uppercase">
            {metaSegments.map((segment, index) => (
              <span key={segment.field}>
                {index > 0 && " · "}
                {segment.text}
                {markerFor(segment.field)}
              </span>
            ))}
          </p>
        )}
        {photo && (
          <>
            <img
              src={photo}
              alt={`${name} photo`}
              className="zine-border zine-shadow-sm mt-3 w-full"
            />
            {photoMarker && <p className="mt-1 text-xs">{photoMarker}</p>}
          </>
        )}
        {bio && (
          <p className="mt-3 max-w-prose text-sm leading-relaxed">
            {bio}
            {markerFor("bio")}
          </p>
        )}
        {embeds.length > 0 && (
          <div className="mt-3">
            <button type="button" onClick={playFirst} className={BTN}>
              play
            </button>
          </div>
        )}
        <ElsewhereStrip links={data.links ?? []} />
        <p className="mt-3">
          <Link
            to={`/bands/${str(band, "id")}/graph`}
            className="font-bold underline hover:bg-acid"
          >
            relationship map →
          </Link>
        </p>
      </section>
      <section
        aria-label="members"
        className="zine-border zine-shadow mt-4 bg-paper"
      >
        <h2 className="border-b-[3px] border-ink bg-acid px-3 py-1 text-sm font-bold uppercase">
          members
        </h2>
        <ul>
          {groupRoleRows(data.members).map((person) => (
            <li
              key={person.id}
              aria-label={
                person.roles.length > 0
                  ? `${person.name}, ${person.roles.join(", ")}`
                  : person.name
              }
              className="border-t-[3px] border-ink first:border-t-0"
            >
              <div className="flex items-center justify-between gap-2 px-3 py-2">
                <Link
                  to={`/members/${person.id}`}
                  className="block flex-1 font-bold hover:bg-acid"
                >
                  {person.name}
                </Link>
                {memberMarkerFor(person)}
                <RoleChips roles={person.roles} />
              </div>
            </li>
          ))}
        </ul>
      </section>
      <section
        aria-label="releases"
        className="zine-border zine-shadow mt-4 bg-paper"
      >
        <h2 className="border-b-[3px] border-ink bg-acid px-3 py-1 text-sm font-bold uppercase">
          releases
        </h2>
        <ul>
          {data.releases.map((r) => {
            const cover = artUrl(r.cover_r2_key);
            return (
              <li
                key={str(r, "id")}
                className="border-t-[3px] border-ink first:border-t-0"
              >
                <Link
                  to={`/releases/${str(r, "id")}`}
                  className="block px-3 py-2 font-bold hover:bg-acid"
                >
                  {str(r, "title")}
                </Link>
                {cover && <img src={cover} alt={`${str(r, "title")} cover`} />}
              </li>
            );
          })}
        </ul>
      </section>
      <section
        aria-label="listen"
        className="zine-border zine-shadow mt-4 bg-paper p-3"
      >
        <h2 className="text-sm font-bold uppercase">listen</h2>
        <div className="mt-2">
          <ListenList links={data.media_links} />
        </div>
      </section>
      <EvidenceLedger sources={sources} band={band} members={data.members} releases={data.releases} mediaLinks={data.media_links} />
    </main>
  );
}

export function MemberView() {
  const { id } = useParams();
  const { data, isSuccess } = useMember(id);
  if (!isSuccess) return <main>loading</main>;
  return (
    <main>
      <h1>{str(data.data, "name")}</h1>
      <h2>bands</h2>
      <ul>
        {groupRoleRows(data.bands).map((band) => {
          const photo = artUrl(band.photo_r2_key);
          return (
            <li
              key={band.id}
              aria-label={
                band.roles.length > 0
                  ? `${band.name}, ${band.roles.join(", ")}`
                  : band.name
              }
            >
              <Link to={`/bands/${band.id}`}>{band.name}</Link>
              <RoleChips roles={band.roles} />
              {photo && <img src={photo} alt={`${band.name} photo`} />}
            </li>
          );
        })}
      </ul>
    </main>
  );
}

export function ReleaseView() {
  const { id } = useParams();
  const { data, isSuccess } = useRelease(id);
  if (!isSuccess) return <main>loading</main>;
  const cover = artUrl(data.data.cover_r2_key);
  return (
    <main>
      <h1>{str(data.data, "title")}</h1>
      {cover && <img src={cover} alt={`${str(data.data, "title")} cover`} />}
      <h2>listen</h2>
      <ListenList links={data.media_links} />
    </main>
  );
}
