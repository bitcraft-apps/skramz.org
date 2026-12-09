import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp, type D1Database, type D1PreparedStatement } from "../src/index";
import { EMBED_HOSTS, httpUrl, httpsUrl, invalidField } from "../src/lib/http";

// Same real-SQL harness as crud.test.ts: actual api/migrations/*.sql applied
// to node:sqlite behind a D1-shaped adapter.
const require = createRequire(import.meta.url);
type Db = {
  exec(sql: string): void;
  prepare(sql: string): {
    run(...p: unknown[]): unknown;
    all(...p: unknown[]): Record<string, unknown>[];
    get(...p: unknown[]): Record<string, unknown> | undefined;
  };
  close(): void;
};
const { DatabaseSync } = require("node:sqlite") as {
  DatabaseSync: new (path: string) => Db;
};

const migrationsDir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");
const TOKEN = "test-ingestion-token";

function adapter(db: Db): D1Database {
  return {
    prepare: (query: string): D1PreparedStatement => {
      let params: unknown[] = [];
      const stmt = {
        bind(...values: unknown[]) {
          params = values;
          return stmt;
        },
        async first<T>() {
          const row = db.prepare(query).get(...params) as T | undefined;
          return row ?? null;
        },
        async all<T>() {
          const rows = db.prepare(query).all(...params) as T[];
          return { results: rows };
        },
        async run() {
          return db.prepare(query).run(...params);
        },
      };
      return stmt;
    },
  };
}

const app = createApp();
const ENV = { DB: null as unknown as D1Database, INGESTION_TOKEN: TOKEN };
const auth = { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" };

function seed(db: Db) {
  db.prepare("INSERT INTO bands (id, name, name_norm) VALUES (?, ?, ?)").run("b1", "Saetia", "saetia");
  db.prepare("INSERT INTO members (id, name, name_norm) VALUES (?, ?, ?)").run("m1", "Billy Werner", "billy werner");
  db.prepare("INSERT INTO releases (id, band_id, title, title_norm, release_type) VALUES (?, ?, ?, ?, ?)").run(
    "r1",
    "b1",
    "Saetia",
    "saetia",
    "LP",
  );
  db.prepare("INSERT INTO media_links (id, release_id, provider, url, embed_url) VALUES (?, ?, ?, ?, ?)").run(
    "l1",
    "r1",
    "bandcamp",
    "https://saetia.bandcamp.com/album/saetia",
    "https://bandcamp.com/EmbeddedPlayer/album=1",
  );
}

let db: Db;
beforeEach(() => {
  db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON;");
  for (const file of readdirSync(migrationsDir).filter((f) => f.endsWith(".sql")).sort()) {
    db.exec(readFileSync(join(migrationsDir, file), "utf8"));
  }
  seed(db);
  ENV.DB = adapter(db);
});
afterEach(() => {
  db.close();
});

type ErrorBody = { error: { code: string; message: string } };

function request(method: string, path: string, body: unknown) {
  return app.request(path, { method, headers: auth, body: JSON.stringify(body) }, ENV);
}

async function expectInvalid(res: Response, field: string) {
  expect(res.status).toBe(422);
  const json = (await res.json()) as ErrorBody;
  expect(json.error.code).toBe("invalid");
  expect(json.error.message).toContain(field);
  expect(json.error.message).not.toMatch(/sqlite|d1|check constraint/i);
}

describe("httpsUrl", () => {
  it("keeps absolute https URLs and trims them", () => {
    expect(httpsUrl("https://press.example.org/review")).toBe("https://press.example.org/review");
    expect(httpsUrl("  https://press.example.org/review ")).toBe("https://press.example.org/review");
  });

  it("rejects non-https schemes, relative URLs and non-strings", () => {
    for (const value of [
      "javascript:alert(1)",
      "JavaScript:alert(1)",
      " java\nscript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "http://press.example.org/review",
      "//press.example.org/review",
      "/bands/b1",
      "",
      "   ",
      "not a url",
      null,
      undefined,
      42,
      {},
    ]) {
      expect(httpsUrl(value)).toBeNull();
    }
  });

  it("rejects plain http (outbound actions and iframes are https-only)", () => {
    expect(httpsUrl("http://press.example.org/review")).toBeNull();
  });

  it("enforces apex-or-subdomain host allowlists", () => {
    expect(httpsUrl("https://bandcamp.com/EmbeddedPlayer/album=1", EMBED_HOSTS)).not.toBeNull();
    expect(httpsUrl("https://saetia.bandcamp.com/album/x", EMBED_HOSTS)).not.toBeNull();
    expect(httpsUrl("https://player.vimeo.com/video/1", EMBED_HOSTS)).not.toBeNull();
    expect(httpsUrl("https://evil.example/x", EMBED_HOSTS)).toBeNull();
    // Lookalike suffixes are not subdomains of an allowed apex.
    expect(httpsUrl("https://evilbandcamp.com/x", EMBED_HOSTS)).toBeNull();
    expect(httpsUrl("https://bandcamp.com.evil.example/x", EMBED_HOSTS)).toBeNull();
  });
});

describe("httpUrl", () => {
  it("keeps archived http citations and canonicalises the stored value", () => {
    expect(httpUrl("http://www.ebullition.com/catalog43.html")).toBe(
      "http://www.ebullition.com/catalog43.html",
    );
    expect(httpUrl("HTTPS://Press.Example.org")).toBe("https://press.example.org/");
  });

  it("still rejects non-navigation schemes and junk", () => {
    for (const value of ["javascript:alert(1)", "data:text/html,x", "", "not a url", null, 7]) {
      expect(httpUrl(value)).toBeNull();
    }
  });
});

describe("invalidField", () => {
  it("checks only the keys present in the body", () => {
    expect(invalidField({}, { formed_year: { kind: "int", nullable: true, min: 1900, max: 2100 } })).toBeNull();
  });

  it("names the offending field and never echoes the value", () => {
    const problem = invalidField(
      { formed_year: "abc" },
      { formed_year: { kind: "int", nullable: true, min: 1900, max: 2100 } },
    );
    expect(problem).toContain("formed_year");
    expect(problem).not.toContain("abc");
  });
});

describe("media_links URL gate", () => {
  const parent = { release_id: "r1", provider: "bandcamp" };

  it("rejects executable and plain-http urls", async () => {
    for (const url of [
      "javascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "http://saetia.bandcamp.com/album/saetia",
    ]) {
      await expectInvalid(await request("POST", "/api/media-links", { ...parent, url }), "url");
    }
    expect(db.prepare("SELECT COUNT(*) AS n FROM media_links").get()?.n).toBe(1);
  });

  it("rejects an embed_url off the provider allowlist", async () => {
    for (const embed_url of [
      "javascript:alert(1)",
      "https://evil.example/embed",
      "https://bandcamp.com.evil.example/embed",
    ]) {
      await expectInvalid(
        await request("POST", "/api/media-links", {
          ...parent,
          url: "https://saetia.bandcamp.com/album/saetia",
          embed_url,
        }),
        "embed_url",
      );
    }
  });

  it("accepts allowlisted embed hosts and stores trimmed URLs", async () => {
    const res = await request("POST", "/api/media-links", {
      release_id: "r1",
      provider: "  bandcamp  ",
      url: "  https://saetia.bandcamp.com/album/2  ",
      embed_url: "  https://bandcamp.com/EmbeddedPlayer/album=2  ",
    });
    expect(res.status).toBe(201);
    const row = db.prepare("SELECT provider, url, embed_url FROM media_links WHERE url LIKE ?").get("%album/2");
    expect(row).toMatchObject({
      provider: "bandcamp",
      url: "https://saetia.bandcamp.com/album/2",
      embed_url: "https://bandcamp.com/EmbeddedPlayer/album=2",
    });
  });

  it("accepts an outbound-only link (embed_url null)", async () => {
    const res = await request("POST", "/api/media-links", {
      release_id: "r1",
      provider: "bandcamp",
      url: "https://saetia.bandcamp.com/album/3",
      embed_url: null,
    });
    expect(res.status).toBe(201);
  });

  it("rejects a bad url on PATCH and leaves the stored row alone", async () => {
    await expectInvalid(await request("PATCH", "/api/media-links/l1", { url: "javascript:alert(1)" }), "url");
    await expectInvalid(
      await request("PATCH", "/api/media-links/l1", { embed_url: "https://evil.example/x" }),
      "embed_url",
    );
    const row = db.prepare("SELECT url, embed_url FROM media_links WHERE id = ?").get("l1");
    expect(row).toMatchObject({
      url: "https://saetia.bandcamp.com/album/saetia",
      embed_url: "https://bandcamp.com/EmbeddedPlayer/album=1",
    });
  });

  it("accepts a valid embed_url on PATCH", async () => {
    const res = await request("PATCH", "/api/media-links/l1", {
      embed_url: "https://player.vimeo.com/video/1",
    });
    expect(res.status).toBe(200);
  });

  it("rejects non-string provider and parent ids", async () => {
    await expectInvalid(
      await request("PATCH", "/api/media-links/l1", { provider: 7 }),
      "provider",
    );
    await expectInvalid(await request("PATCH", "/api/media-links/l1", { release_id: 9 }), "release_id");
    await expectInvalid(await request("PATCH", "/api/media-links/l1", { band_id: [] }), "band_id");
    await expectInvalid(await request("PATCH", "/api/media-links/l1", { provider: "  " }), "provider");
  });
});

describe("claim_sources are re-validated on read", () => {
  function insertSource(id: string, url: string) {
    db.prepare(
      "INSERT INTO claim_sources (id, entity_type, entity_id, field, value, status, tier, source_url, accessed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    ).run(id, "band", "b1", "location", "Portland", "confirmed", 2, url, "2026-10-20");
  }

  it("keeps the row but drops an unusable link", async () => {
    insertSource("c-bad", "javascript:alert(1)");
    insertSource("c-good", "https://press.example.org/review");
    // Archived zine/label pages are often http-only; a citation link is
    // navigation, not execution, so it survives the read gate.
    insertSource("c-http", "http://www.ebullition.com/catalog43.html");
    const res = await app.request("/api/bands/b1", {}, ENV);
    expect(res.status).toBe(200);
    const json = (await res.json()) as { sources: { id: string; source_url: string | null }[] };
    const byId = new Map(json.sources.map((row) => [row.id, row.source_url]));
    expect(byId.get("c-bad")).toBeNull();
    expect(byId.get("c-good")).toBe("https://press.example.org/review");
    expect(byId.get("c-http")).toBe("http://www.ebullition.com/catalog43.html");
  });

  it("drops a non-https link on the release detail read too", async () => {
    db.prepare(
      "INSERT INTO claim_sources (id, entity_type, entity_id, field, value, status, tier, source_url, accessed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    ).run("c-bad", "media_link", "l1", "url", "x", "confirmed", 2, "data:text/html,x", "2026-10-20");
    const res = await app.request("/api/releases/r1", {}, ENV);
    const json = (await res.json()) as { sources: { id: string; source_url: string | null }[] };
    expect(json.sources.find((row) => row.id === "c-bad")?.source_url).toBeNull();
  });
});

describe("scalar fields reject the wrong JSON type", () => {
  it("bands PATCH", async () => {
    for (const [field, value] of [
      ["formed_year", "abc"],
      ["formed_year", "1999"],
      ["formed_year", 1999.5],
      ["formed_year", 1200],
      ["disbanded_year", {}],
      ["disbanded_year", []],
      ["location", ["Portland"]],
      ["location", 42],
      ["bio", { nested: true }],
      ["photo_r2_key", 7],
      ["name", 42],
      ["name", "   "],
    ] as const) {
      await expectInvalid(await request("PATCH", "/api/bands/b1", { [field]: value }), field);
    }
  });

  it("bands POST", async () => {
    await expectInvalid(await request("POST", "/api/bands", { name: "Orchid", formed_year: "1999" }), "formed_year");
    await expectInvalid(await request("POST", "/api/bands", { name: "Orchid", bio: ["x"] }), "bio");
  });

  it("band_members POST", async () => {
    await expectInvalid(
      await request("POST", "/api/bands/b1/members", { member_id: "m1", joined_year: "1997" }),
      "joined_year",
    );
    await expectInvalid(
      await request("POST", "/api/bands/b1/members", { member_id: "m1", left_year: {} }),
      "left_year",
    );
  });

  it("releases PATCH", async () => {
    for (const [field, value] of [
      ["band_id", 5],
      ["title", {}],
      ["title", "   "],
      ["release_year", "1999"],
      ["release_year", 1999.5],
      ["cover_r2_key", ["x"]],
    ] as const) {
      await expectInvalid(await request("PATCH", "/api/releases/r1", { [field]: value }), field);
    }
  });

  it("releases POST", async () => {
    await expectInvalid(
      await request("POST", "/api/releases", {
        band_id: "b1",
        title: "Demo",
        release_type: "Demo",
        release_year: "1999",
      }),
      "release_year",
    );
  });

  it("members PATCH", async () => {
    await expectInvalid(await request("PATCH", "/api/members/m1", { bio: { nested: true } }), "bio");
    await expectInvalid(await request("PATCH", "/api/members/m1", { bio: ["x"] }), "bio");
  });
});

describe("numeric columns only store numbers or NULL", () => {
  it("stores integers from valid patches", async () => {
    expect((await request("PATCH", "/api/bands/b1", { formed_year: 1997, disbanded_year: null })).status).toBe(200);
    expect((await request("PATCH", "/api/releases/r1", { release_year: 1998 })).status).toBe(200);
    const band = db.prepare("SELECT typeof(formed_year) AS t, typeof(disbanded_year) AS d FROM bands WHERE id = 'b1'").get();
    expect(band).toMatchObject({ t: "integer", d: "null" });
    expect(db.prepare("SELECT typeof(release_year) AS t FROM releases WHERE id = 'r1'").get()).toMatchObject({
      t: "integer",
    });
  });

  it("keeps a stored value when the patch is rejected", async () => {
    await request("PATCH", "/api/bands/b1", { formed_year: 1997 });
    await expectInvalid(await request("PATCH", "/api/bands/b1", { formed_year: "abc" }), "formed_year");
    expect(db.prepare("SELECT formed_year FROM bands WHERE id = 'b1'").get()).toMatchObject({ formed_year: 1997 });
  });
});
