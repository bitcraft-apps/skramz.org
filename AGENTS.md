# skramz.org — agent conventions

Cost rule: Cloudflare free tier only; no VPS, no paid services.

## Commands

```bash
task dev          # API worker (wrangler dev) + web
task dev:api      # Worker on :8787 (wrangler dev, D1 local)
task dev:web      # Vite on :5173
task test         # all tests (skips test:cli until cli-agent/ has a go.mod)
task test:api     # vitest in api/
task test:web     # vitest in web/
task test:cli     # go test in cli-agent/ (no go.mod yet)
task migrate      # apply D1 migrations locally
```

`task` is not installed everywhere. Without it the same commands are
`(cd api && pnpm test && pnpm typecheck)`, `(cd web && pnpm test && pnpm lint && pnpm build)`,
and `(cd api && pnpm exec wrangler d1 migrations apply DB --local)`.

## Tooling

- Wrangler / Cloudflare CLI may be used for R2, D1, and Workers operations (e.g. `r2 bucket list/info`, `r2 bucket domain list`, `r2 bucket dev-url get`, `d1 migrations apply`). Run it from `api/` via `pnpm exec wrangler`; auth is OAuth (`wrangler whoami`) with `CLOUDFLARE_API_TOKEN` in gitignored `.env`. Read-only probes first; enabling public access or adding domains only on explicit request.
- Attach PR screenshots with `gh pr edit <n> --attach 'shot.png#Alt text'` (needs gh 2.99+); keep screenshots out of the tree.

## Constraints (binding)

- Prefer minimal, pragmatic solutions; avoid over-engineering.
- No manual line wrapping at a fixed column in any file unless a configured linter enforces it.
- D1 binding named `DB`; raw-SQL migrations in `api/migrations/`, keep SQL portable — no Postgres-isms. Free limits are hard walls: 100k req/day, 10ms CPU, 5M D1 row-reads/day.
- Migrations: one 4-digit prefix per file, never reuse a number (Wrangler applies files lexicographically; `api/test/migrations.test.ts` fails on a new duplicate). The two `0003_*.sql` files are a frozen historical exception — do not rename them or add another `0003`. Production migrations normally apply through `deploy-api` after a required-reviewer approval; the emergency manual path (`task migrate:prod`) and restore/rollback are in `infra/d1.md`.
- Vite SPA with layout persistence (uninterrupted audio). TanStack Query for server state, Zustand for client UI state only. No Redux.
- Tailwind CSS v4, 90s DIY Zine Brutalism.
- Graph via `react-force-graph-2d` (canvas renderer), 500-node cap.
- Relationships via `band_members` join table + Recursive CTEs (SQLite `WITH RECURSIVE`). No graph DB.
- CLI must push art to R2, print JSON preview, and require human `[Y/n]` before any API write. `--yes` is forbidden; non-TTY aborts.
- Content rules in `docs/content-policy.md` are binding for all band/member/media writes (humans + agents).
- No PR/issue references in code, comments, or tests; use `git blame` for history.
- Architecture decisions live in `docs/adr/` (numbered MADR records) — read the relevant ADR before changing its area. No other spec/design docs (`docs/specs/`, `.sf/`, root `DESIGN.md`); keep transient specs inline in chat or the PR body.
