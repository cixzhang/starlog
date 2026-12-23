# Starlog MCP — spec (draft)

Status: **draft for review** · 2026-12-22 · No code yet; this document is
the decision record. Implementation follows review.

## Principle

**Anything a user can do in Starlog, an agent can do through the MCP.**
Starlog's positioning is "ask your agent for daily prompts and just talk
to agent, data gets sent to your own database that you own, Starlog is a
nice renderer for your daily logs." The renderer exists (PWA + native).
The agent side today is an ad-hoc skill CLI against PostgREST. This spec
makes it a first-class MCP server so any MCP-capable agent — not just
one vendor's skill system — can set Starlog up, keep it current, and
read/write the journal.

## Hard constraints (inherited)

- **No server of our own.** Starlog is a pure-client experiment; the MCP
  server runs **agent-side** (the user's machine / agent runtime), never
  as Starlog-operated infrastructure. It talks to the user's own
  Supabase project: PostgREST for data, the Supabase Management API for
  provisioning/migrations.
- **No keys in the shipped app, no demo mode.** Unchanged. The MCP
  server holds credentials in the agent's own credential store; the app
  still receives only URL + anon key at first-launch setup.
- **The database is the product.** Everything the MCP does must remain
  provable with curl against PostgREST/Management API; the MCP is a
  typed convenience over `spec/`, not a second backend.
- **User owns the data.** Setup provisions into the user's Supabase
  account/org. No Starlog-held tokens, no telemetry.

## Architecture

```
agent ──MCP (stdio or local HTTP)──▶ starlog-mcp ──PostgREST──▶ user's Supabase (data plane)
                                              └──Management API──▶ user's Supabase (control plane)
app (PWA/native) ──PostgREST──▶ user's Supabase        (unchanged)
```

Two credential tiers, deliberately separate:

| tier | credential | grants | tools |
|------|-----------|--------|-------|
| data plane | project URL + anon key (same as app setup) | entries/prompts/reminders/decorations/scores per RLS | all journal tools |
| control plane | Supabase personal access token / OAuth (user grants once) | create project, run migrations, read API keys | setup, migrate, capabilities-repair |

Data-plane-only operation must work with no control-plane credential
(the common case after setup). Control-plane tools fail with a clear
"connect Supabase" error, never a silent fallback.

## Tool inventory

Names are `starlog_<verb>_<noun>`. All dates are the user's local
calendar day (`YYYY-MM-DD`); the server takes a configured IANA
timezone and converts moments client-side, matching `spec/README.md`
conventions. Errors follow `spec/errors.md` (transport vs contract,
idempotency rules). Writes stamp `created_by: 'agent'` unless the tool
says otherwise.

### Setup & lifecycle (control plane)

- `starlog_setup` — the whole first run in one call: create (or adopt)
  a Supabase project in the user's org, apply `spec/migrations/` in
  order, seed the `personal` tenant + capabilities row, fetch the anon
  key, and return the **setup link**
  (`https://starlog-journal.vercel.app?supabase_url=…&anon_key=…`, also
  pasteable into native setup) plus a QR payload. Idempotent: re-running
  against a provisioned project verifies and returns the link again.
- `starlog_capabilities` — read the capabilities singleton: spec
  version, supported operations, applied migrations. (Data plane; this
  is what the app's spec-behind banner checks.)
- `starlog_migrate` — apply pending migrations in order, confirm the
  new spec version. This is the tool behind the banner's "ask your
  agent" prompt; the banner copy should name it.
- `starlog_setup_link` — regenerate the setup link/QR for an existing
  project (new device, reinstall). Control plane (needs anon key
  retrieval) or data plane if the server already holds the key.

### Entries (data plane) — core

- `starlog_get_entry {date}` — one day's entry or null.
- `starlog_list_entries {from, to}` — entries in a date range
  (weekday-orbit windows, recaps).
- `starlog_search_entries {query, from?, to?, limit?}` — substring /
  full-text search over `body_text`.
- `starlog_upsert_entry {date, body, mode: replace|append,
  source_photo_hash?}` — write a day's entry. Body must validate as
  **starlog-md-1** (server rejects raw HTML / external images with a
  contract error naming the violation). `append` merges into the
  existing entry. `source_photo_hash` dedupes re-sent photos (unique
  index; re-send is a no-op returning the existing row). Photo bytes
  are never stored — hash only.
- `starlog_delete_entry {date}` — explicit, destructive; agents must
  confirm with the user first (tool description says so).

### Prompts, reminders

- `starlog_get_prompt {date}` / `starlog_upsert_prompt {date, body,
  flavor}` — daily prompt, one per day.
- `starlog_list_reminders {status?, from?, to?}` — open by default;
  includes `end_at` spans.
- `starlog_add_reminder {title, remind_at, end_at?, importance,
  urgency}` / `starlog_update_reminder {id, status?, …}` — status
  `open|done|dismissed`.

### Decorations, scores, attachments

- `starlog_add_decoration {date, svg, kind: sketch|doodle|sticker,
  meta?}` — SVG ≤64KB, sanitized server-side with the same policy as
  the clients (`lib/svg.ts`); `meta {width, align, rotation, color}` UI
  hints. Sketch-from-photo flow: agent traces the sketch region to SVG
  and adds it here — never a `[sketch: …]` text placeholder in the
  entry body.
- `starlog_list_decorations {from, to}` / `starlog_delete_decoration
  {id}`.
- `starlog_add_score {entry_date, score}` — felt-piano score data
  (`{voice, room, notes[]}`), validated against the score schema.
- `starlog_add_attachment {date, audio, duration_ms?, decoration_id?}`
  — audio attachments per migrations 0002/0003.

### Settings parity (needs a decision — see open questions)

Week start, theme mode, language, and custom theme are device-local in
the clients today, so there is nothing for an agent to write. Full
parity ("anything a user can do") implies a synced `settings` table the
clients read: `starlog_get_settings` / `starlog_set_settings {week_start?,
theme?, language?, custom_theme?}`. Proposed as a new migration
(0006) + client adoption; device-local value remains the offline
fallback. Calendar-connector settings stay client-side per
`spec/calendar-connectors.md` (OS permission can't be granted by an
agent) — the MCP may read/write the shared links table once that spec
lands, nothing more.

## Semantics every tool inherits

- **Idempotency**: upserts keyed by `(tenant_id, entry_date)` etc.;
  retries are safe. Setup/migrate are verify-then-apply.
- **Tenant**: single `personal` tenant in v1; tools accept no tenant
  argument until multi-tenant is real.
- **Timezone**: configured once on the server; bare dates are local
  days, `remind_at` moments are UTC `timestamptz`.
- **Validation at the boundary**: starlog-md-1, SVG sanitizer, score
  schema, 200k-char entry cap, 64KB SVG cap — same limits as the DB
  checks, reported as contract errors before the round trip.
- **No silent data loss**: replace-mode upsert returns the previous
  body hash; delete tools are separate and explicit.

## Distribution

- One package (`starlog-mcp`), stdio transport first (local agents),
  streamable HTTP optional later. Config: Supabase URL + anon key
  (data plane), optional Management token (control plane), timezone.
- The existing skill CLI becomes a thin client of the same library, or
  is retired once the MCP covers it — one implementation of the
  contract, two front doors max.
- The app's spec-behind banner and setup screen should name the MCP:
  "ask your agent to run `starlog_setup`" is the intended first-run
  story, with manual Supabase setup as the documented fallback.

## Open questions (Cindy's call)

1. **Settings sync**: add the `settings` table (migration 0006) so
   agents can set week start/theme/language/custom theme, or keep
   settings device-local and out of MCP scope?
2. **Control-plane auth**: personal access token pasted into agent
   config, or Supabase OAuth flow in the MCP server?
3. **Search**: Postgres full-text (`tsvector` migration) or substring
   `ilike` for v1?
4. **Entry delete**: expose at all, or agent-writable but
   human-only-delete?
5. **Transport**: stdio only for v1, or HTTP too (remote agents)?
