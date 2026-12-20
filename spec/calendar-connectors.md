# Calendar connectors — spec (draft)

Status: **draft for review** · 2026-12-20 · No code yet; this document is the
decision record. Implementation follows only after the open questions at the
end are answered.

## Hard constraint: no server

**Starlog is a pure client experiment. It has no server of its own** — the
PWA and the native app talk directly to the user's own Supabase project
(PostgREST), and that is the whole backend. This rules out, as product
architecture:

- a server-side sync worker (Edge Function / Vercel cron / anything we host),
- Starlog-held OAuth refresh tokens or any per-tenant credential vault,
- webhooks/push channels that need a public endpoint we operate.

Every connector below is therefore **client-side**: credentials (if any) live
on the device, sync runs when the app opens/foregrounds (plus best-effort
background refresh), and all shared state lives in Supabase tables the client
reads and writes. This also preserves the standing rules: **no keys in the
shipped app, no demo mode** — the native app stores the Supabase URL + anon
key in the iOS Keychain at first-launch setup, and calendar connectors must
not weaken that posture.

## Recommendation up front

**Phase 1: native EventKit** in the Expo app. It is the only connector that
needs zero credentials, zero server, and covers Google/Family/iCloud/Exchange
calendars at once — because iOS already syncs them onto the device.
**Phase 2 (optional): client-only Google OAuth (PKCE)** for the PWA, if
calendar sync is wanted where EventKit can't reach. **CalDAV: not
recommended** under the no-server constraint (see table). Server-side Google
OAuth is listed only as a rejected alternative.

## Comparison (for review)

| | **EventKit (native)** | **Google OAuth, client-only PKCE** | **CalDAV from client** | ~~Google OAuth, server-side~~ (rejected) |
|---|---|---|---|---|
| Secrets held | **None.** OS permission grant only | Access token (~1h) + refresh token if issued, on-device (Keychain / browser storage) | App-specific password, on-device | Refresh tokens for every tenant, encrypted in a vault we operate |
| Server needed | No | No (but see CORS/refresh caveats) | Effectively yes — iCloud/ most CalDAV servers send no CORS headers, so a browser client needs a proxy | Yes: worker + webhook endpoint + key management |
| Platforms | iOS native app only | PWA + native | Native feasible; PWA blocked by CORS | All |
| Calendars covered | Everything iOS syncs: iCloud, Google, Family/shared, Exchange | Google only | iCloud (app-specific pw), Fastmail, etc. | Google only |
| Latency / background | Sync on foreground + `EKEventStoreChanged` while running; `BGAppRefreshTask` best-effort (minutes–hours, OS-scheduled) | Sync on foreground only; token may be expired on open → silent refresh or re-auth prompt | Sync on foreground; polling only | Near-real-time via watch channels + cron |
| Recurring events | Occurrences enumerated in a date window; series via `recurrenceRules`; detached occurrences are separate items | `singleEvents` expansion or RRULE; syncToken incremental | RRULE in iCalendar payload; client expands | Same as client Google |
| Multi-device | Each device syncs independently; links table in Supabase is the shared truth (see §Data model) | Each client holds its own token; links table shared | Each client holds password; links shared | Central: one sync per tenant |
| Effort | Medium: Expo native module (or `expo-calendar`), permission UX, identifier care | Medium-high: OAuth app verification for sensitive calendar scopes, PKCE flow per platform, token lifecycle | High: iCalendar parse/serialize, discovery, sync-token (RFC 6578) support varies | High + ongoing ops |
| Failure modes | Permission denied/revoked; event IDs unstable across devices/accounts; background refresh starved | Refresh token not issued/revoked → surprise re-auth; Google verification gate; scope review | CORS wall in browser; app-password friction; server quirks | Token vault breach = every tenant's calendar; ops burden; violates no-server constraint |

## Problem / goals / non-goals

Starlog reminders and the user's calendars are two lists of future things
that drift apart. On 2026-12-20 Cindy chose two-way cross-sync with
Calendar→Starlog scope **all-day + one-off events only** (no weekly
recurring). A stopgap script (`starlog-calendar-sync.py`, run daily outside
the product) proved the model: markers + a state file, idempotent, no
deletes. This spec turns that into a product feature without a server.

Goals:

1. Future open reminders appear as calendar events; chosen calendar events
   appear as reminders. Edits propagate both ways; nothing duplicates.
2. Zero new secrets held by Starlog; zero server.
3. Sync state is inspectable data in the user's Supabase (links table), not
   opaque device state — any client can resume sync.
4. Scope is user-controlled per calendar: direction + recurring filter.

Non-goals: full calendar client (no RSVPs, attendees, invitations, free/busy
UI); replacing the calendar app; syncing journal entries/prompts; Android
(no native Android app yet — revisit if one exists); real-time guarantees.

### Reminder ↔ event mapping

| Starlog `reminders` | Calendar event | Notes |
|---|---|---|
| `title` | `title` / `summary` | verbatim |
| `detail` | `notes` / `description` | verbatim; sync markers appended only by the stopgap — product uses links table, no marker text in user-visible fields (except EventKit fallback, §Identifiers) |
| `remind_at` | `startDate` | timed event start |
| `end_at` (nullable, migration 0005) | `endDate` | null = single instant → 1-hour event (stopgap behavior); set = span → all-day multi-day event when both ends are local midnights/9am-default, else timed span. **Fix required:** the Starlog CLI's `list-reminders` doesn't expose `end_at`, which is why Christmas/Hawaii synced as 1h events; product clients read the column directly |
| all-day event (no time) | `remind_at` = 09:00 local that day | matches Starlog's bare-date = 9am convention |
| `importance` / `urgency` | — | no calendar equivalent; not synced. Calendar-origin reminders get `normal`/`normal` |
| `status` open/done/dismissed | — | done/dismissed → delete or keep event per disconnect/delete policy (§Sync algorithm); calendar-side delete → reminder dismissed (not hard-deleted) |
| `created_by` | origin in links table | calendar-origin reminders: `created_by='agent'` today; add `'calendar'`? Open question 4 |
| recurrence | — | reminders are single instants/spans; recurring series never become one reminder — occurrences in scope become individual reminders (default scope excludes them entirely) |


## Connector design

### Phase 1 — EventKit (native, primary)

The native app already exists (`native/`, Expo 58, Astryx RN canary) and is
where Cindy reads reminders on her iPhone Duo. EventKit gives it every
calendar iOS syncs — including her Google primary + Family calendars — with
no credentials at all.

**Permissions.** iOS 17+ splits calendar access: write-only vs **full
access**. Two-way sync needs full access
(`requestFullAccessToEvents`, `NSCalendarsFullAccessUsageDescription` in
Info.plist via the Expo config plugin). Write-only is enough for a
Starlog→Calendar-only mode and should be offered as the lesser ask if the
user declines full access — degrade direction, don't dead-end. Denied →
Settings deep-link + explanation; sync state shows "permission needed", no
retry nagging. Permission is per-device and revocable in iOS Settings;
re-check `authorizationStatus` on every foreground.

**Implementation surface.** Prefer a small local Expo module wrapping
`EKEventStore` over a third-party bridge if `expo-calendar` can't expose
what we need (external identifiers, change notifications, source/account
info). Needed API: `calendars(for: .event)`, predicate fetch in a date
window, `save`/`remove` with span control, `EKEventStoreChanged`
notification. All sync logic (diffing, hashing, conflict rules) lives in
TypeScript shared with the PWA where possible; the native module is a thin
EventKit adapter. Astryx components for the Settings UI, per house rule.

**Calendar selection.** List calendars grouped by source (iCloud / Google /
Exchange / subscribed), showing title, color, source account, and
`allowsContentModifications`. Read-only calendars (subscribed holidays,
shared read-only) can be Calendar→Starlog sources but never targets.
Default: nothing selected — user opts in per calendar, choosing direction
(two-way / to-Starlog / from-Starlog) and scope (all-day+one-off default /
everything). Exactly one calendar is the **target** for Starlog-origin
events (default: the user's iCloud or primary Google calendar — user picks).

**Identifiers — the sharp edge.** EventKit IDs are not a sync protocol:

- `eventIdentifier` is stable on one device for one event, but **differs
  across devices** and can change when an event moves between calendars or
  accounts. Never use it as the cross-device key.
- `calendarItemExternalIdentifier` is the server-side ID (e.g. the Google /
  CalDAV UID) when the account provides one — stable across devices, but
  **not unique**: every occurrence of a recurring series shares it, and
  some local/iCloud events may lack it or share it after duplication.
- Therefore the link key is composite: `(provider='eventkit',
  calendar_external_id, external_id, occurrence_start)` where
  `occurrence_start` disambiguates recurring instances, plus a stored
  content hash. On each sync, match by composite key; if an event can't be
  matched by ID, fall back to hash match (title+start+end) within the
  window before creating anything — adoption beats duplication.
- For Starlog-origin events, also stamp the reminder UUID into the event
  `notes` as a trailing `[starlog:<uuid>]` line (same marker the stopgap
  uses) and the event `url` as `starlog://reminder/<uuid>` if settable.
  The marker is the recovery path when IDs churn (new phone, account
  re-added): scan finds the marker, re-links, no duplicate. It is
  user-visible in notes — acceptable, honest, and already the status quo;
  hide it below a `—` separator. Calendar-origin reminders get **no**
  marker in `detail` in the product (links table carries it); stopgap
  `[gcal:…]` markers are migrated out (§Rollout).

**Change detection.** No incremental API: `EKEventStoreChanged` fires while
the app runs (coarse — "something changed", refetch window and diff).
Otherwise: full window diff on foreground, throttled (≥5 min between
automatic syncs; manual "Sync now" always allowed). `BGAppRefreshTask`
best-effort — iOS decides; design assumes sync-on-open is the guarantee and
background is a bonus. Fetch window: **−7 days … +180 days** for
Calendar→Starlog (matches stopgap horizon, small past tail catches
reschedules into the past); Starlog→Calendar: all future open reminders.

**Writes.** `save(event, span: .thisEvent)` — never `.futureEvents`; we
only ever create/edit single events, never series. Recurring occurrences
imported under "everything" scope are read-only mirrors: editing the
reminder does **not** write back to a detached occurrence in v1 (that
creates exception events — surprising). Starlog-origin events are
non-recurring by construction.

### Phase 2 (optional) — Google OAuth, client-only PKCE

Only if PWA sync is wanted. Honest assessment under no-server:

- **Flow:** Authorization Code + PKCE from the PWA (and native if ever
  needed). No client secret in the shipped app — PKCE public client; the
  OAuth client ID is not a secret. Redirect back to the PWA origin.
- **Tokens:** access token ~1h. Google issues a refresh token to web
  clients only with `access_type=offline` + consent; for a pure browser
  client the refresh token would sit in browser storage — a real credential
  in a less protected place than the Keychain, and Google may not issue /
  may revoke it (password change, 6-month disuse, scope change). Expect
  periodic silent failure → "reconnect Google" state. Native PKCE with
  Keychain storage is materially safer than PWA storage.
- **CORS:** Google Calendar API supports CORS for authorized origins, so
  browser calls work without a proxy. (This is the one client connector
  where that's true.)
- **Verification gate:** calendar scopes are sensitive; an unverified OAuth
  app is capped at ~100 users and shows a scary consent screen. For a
  personal pure-client experiment that's survivable; for other users it's a
  Google verification project. Scope: `calendar.events` (read/write events)
  + `calendar.calendarlist.readonly` for the picker — never full
  `calendar` scope.
- **Sync:** `syncToken` incremental + `singleEvents` expansion; no watch
  channels (no endpoint) → foreground polling, same cadence as EventKit.
- Verdict: viable, but strictly worse than EventKit on iOS (one provider,
  real tokens, re-auth friction). Build only for PWA parity, reusing the
  same links table with `provider='google'`.

### CalDAV from client — not recommended

iCloud CalDAV needs an app-specific password (stored on-device), discovery
+ iCalendar parsing/serialization, and RFC 6578 sync-collection support
that varies by server. In the browser it's dead on arrival: CalDAV servers
don't send CORS headers and we have no proxy (no server). Natively it's
possible but strictly dominated by EventKit, which already fronts iCloud.
Keep as a documented non-goal unless a non-Apple native client appears.

### Rejected: server-side Google OAuth

A hosted worker holding encrypted per-tenant refresh tokens, watch-channel
webhooks, pg_cron/Edge Function sync — the conventional design, and the
wrong one here. It contradicts the pure-client experiment, creates a
credential vault whose breach exposes every tenant's calendar, and adds
ops (key rotation, webhook renewal, quota) forever. Noted so the decision
is explicit, not accidental.

## Data model

Two tables, following `spec/` conventions: snake_case, UUID PKs
(client-generated, upsert for idempotent retries), `tenant_id` everywhere,
text + CHECK instead of enums, timestamptz UTC.

```sql
-- calendar_connections: one row per (provider, external calendar) the
-- user has opted in. Written by whichever client connected it; read by all.
create table calendar_connections (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references tenants(id) on delete cascade,
  provider      text not null check (provider in ('eventkit','google')),
  -- Provider-stable calendar identity where available. EventKit:
  -- calendarIdentifier is device-local, so store source title + calendar
  -- title + external id if present; matching on another device is
  -- best-effort by (source, title) and confirmed by user. Google: calendarId.
  external_calendar_id text not null,
  source_title  text not null default '',   -- e.g. account name, 'iCloud'
  calendar_title text not null default '',
  direction     text not null default 'two_way'
                check (direction in ('two_way','to_starlog','from_starlog')),
  scope         text not null default 'all_day_one_off'
                check (scope in ('all_day_one_off','everything')),
  is_target     boolean not null default false,  -- receives Starlog-origin events; ≤1 per tenant (partial unique index)
  enabled       boolean not null default true,
  sync_token    text,                       -- Google incremental token; null for EventKit
  last_synced_at timestamptz,
  last_error    text,                       -- surfaced in Settings; cleared on success
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create unique index calendar_connections_target_uidx
  on calendar_connections (tenant_id) where is_target and enabled;

-- calendar_links: the sync truth. One row per reminder<->event pair.
-- Lives in Supabase (not on-device) so a second device adopts existing
-- links instead of re-importing everything as duplicates.
create table calendar_links (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references tenants(id) on delete cascade,
  connection_id uuid not null references calendar_connections(id) on delete cascade,
  reminder_id   uuid not null references reminders(id) on delete cascade,
  external_event_id text not null,          -- composite-key material, see below
  occurrence_start timestamptz,             -- disambiguates recurring instances; null for one-off
  origin        text not null check (origin in ('starlog','calendar')),
  content_hash  text not null,              -- hash of synced fields at last sync
  etag          text,                       -- Google etag; null for EventKit
  state         text not null default 'active'
                check (state in ('active','tombstoned')),
  last_synced_at timestamptz not null default now(),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create unique index calendar_links_event_uidx
  on calendar_links (tenant_id, connection_id, external_event_id,
                     coalesce(occurrence_start, 'epoch'::timestamptz))
  where state = 'active';
create index calendar_links_reminder_idx on calendar_links (tenant_id, reminder_id);
```

Notes:

- **Links in Supabase, not on-device** — decided. On-device-only links
  break the moment a second device (or a reinstall) syncs: everything
  re-imports as duplicates. Supabase links + marker/hash adoption make any
  client a safe sync runner. Device-local state is limited to permission
  status and last-run throttle.
- `external_event_id` stores the composite material available: Google event
  ID; EventKit `calendarItemExternalIdentifier` when present, else
  `eventIdentifier` (device-local — flagged by prefix so another device
  knows to re-match by marker/hash instead of trusting it).
- **RLS, standing rule:** enable RLS in the same migration, before grants;
  never `GRANT ALL` to anon on an RLS-off table. Order: create tables →
  `alter table … enable row level security` → policies mirroring the
  reminders posture (anon read/write is the deliberate v0.4.0 model for
  this single-tenant-per-project backend — same as `reminders`, no wider)
  → minimal grants (`select, insert, update, delete` to the roles the
  existing tables grant, nothing more). If/when real auth lands, these
  tables tighten with the rest; they hold no credentials either way —
  tokens/passwords never enter Supabase.
- Capabilities bump + `operations` entry (`calendar.sync`) in the migration,
  per 0005 precedent. Migration is `0006_calendar_connectors.sql`;
  `tables.sql`/`rls.sql` regenerated as readability views.


## Sync algorithm

One algorithm, provider adapters at the edges. A sync run (foreground /
manual / background-refresh):

1. **Load** connections (enabled), links (active + tombstoned), open future
   reminders, and provider events in window.
2. **Match** events to links by composite key; unmatched events with a
   `[starlog:<uuid>]` marker adopt that reminder (create/repair link);
   unmatched events matching an unlinked reminder by content hash adopt it.
   Only then is anything created. This ordering is the idempotence story:
   a second run, a second device, or a reinstall converges instead of
   duplicating.
3. **Calendar→Starlog:** in-scope unmatched events (per connection scope:
   default all-day + non-recurring one-off; `everything` adds recurring
   occurrences in window) create reminders + links (`origin='calendar'`).
   The same event on two calendars (primary + Family mirror) dedupes by
   content hash + occurrence start — first connection wins, second is
   recorded as seen, not imported. (The stopgap already needed this.)
4. **Starlog→Calendar:** open future reminders with no link and no
   calendar-origin marker create events on the target calendar + links
   (`origin='starlog'`). Past/done/dismissed reminders never create events.
5. **Updates:** for each active link, hash current reminder fields and
   current event fields; compare both to `content_hash` (hash at last
   sync). Neither changed → touch `last_synced_at` only. One side changed
   → propagate to the other, update hash. **Both changed → conflict:**
   per-field last-writer-wins using `updated_at` (reminder) vs event
   `lastModifiedDate`/etag change time, origin breaks ties (the side that
   originated the pair wins its own fields: calendar wins title/time for
   calendar-origin, Starlog wins for starlog-origin). No merge UI in v1;
   the loser is overwritten and the run log records it. Fields are
   title/detail/start/end only — importance/urgency/status never sync.
6. **Deletes / tombstones** (the stopgap's known gap, closed here):
   - Event deleted in calendar → link tombstoned, reminder
     `status='dismissed'` (recoverable, visible in Starlog; not
     hard-deleted). If the event reappears (undo/restore), tombstone
     match revives link + reminder back to open.
   - Reminder done/dismissed/deleted → event deleted from target calendar
     **only if** `origin='starlog'`; calendar-origin events are never
     deleted by Starlog (dismissing the reminder just tombstones the link
     and stops mirroring). Deleting someone's real calendar event because
     they dismissed a reminder is the unforgivable failure mode.
   - Tombstones retained 180 days, then pruned by any sync run.
7. **Echo prevention:** writes made by a run are recorded in-memory
   (IDs + resulting hashes) so the `EKEventStoreChanged` they trigger
   doesn't re-import them; cross-run, links + hashes make our own writes
   no-ops. Marker scan excludes Starlog-origin events from
   Calendar→Starlog even if the link row was lost.
8. **Timezones / all-day:** reminders store UTC instants; all-day-ness is
   derived (span with local-midnight boundaries, or 9am-default single
   day). EventKit all-day events use floating local dates — convert via
   the device timezone at sync time and store the reminder at 09:00 local
   on that date, matching Starlog convention. Timed events keep their
   `timeZone`; a reminder edited in Starlog writes back in the event's
   original timezone when known. Multi-day spans: `end_at` set →
   all-day event `start`=first day, `end`=day after last (exclusive, both
   Google and EventKit semantics); single instant → 1-hour timed event.
   Requires clients to read `end_at` (CLI gap noted in mapping table).
9. **Failure handling:** partial failure (one calendar unreadable,
   permission revoked mid-run) syncs the rest, records `last_error` on the
   connection, surfaces in Settings — never blocks journaling, never
   retries in a tight loop. All Supabase writes are upserts with
   client-generated UUIDs; a killed app mid-run leaves a state the next
   run converges from (match-before-create).

**Cadence honesty:** sync-on-foreground means a calendar edit made on
desktop appears in Starlog when the app next opens — minutes to hours, not
seconds. That is the price of no server, and acceptable for reminders
(which are day-scale). The daily stopgap script covers Cindy's own setup
until phase 1 ships; the product makes no real-time promise.

## UX

- **Settings → Calendars** (native first): permission explainer before the
  system prompt ("Starlog reads the calendars you pick and adds your
  reminders to one of them. Nothing leaves your phone except to your own
  Starlog database."). Then calendar list grouped by source with per-
  calendar direction + scope controls and target picker.
- **Origin badge:** calendar-origin reminders show a small calendar glyph +
  source calendar name in reminder lists (Astryx token/badge); tapping
  shows "Synced from Family · last synced 9:41 AM" and a link to open the
  event (`EKEvent` via `calshow:` URL where possible).
- **Sync status:** last synced time + error/reconnect state in Settings;
  manual "Sync now". No spinners in the journal surface; sync is ambient.
- **Disconnect:** per calendar or all. Choice presented plainly: *keep*
  copies (events/reminders stay, links deleted, markers left in event
  notes) or *remove Starlog-created events* (only `origin='starlog'`
  events deleted; calendar-origin reminders dismissed). Default: keep.
  Disconnect never deletes calendar-origin events or journal data.
- **Permission revoked / token dead:** connection shows "needs attention",
  sync pauses for it, one tap to iOS Settings / re-auth. No modal nags.

## Privacy / security

- EventKit: no credential exists to leak; iOS permission is the boundary,
  revocable anytime. Calendar data flows device → user's own Supabase only.
- Google PKCE (if built): least scopes (`calendar.events`,
  `calendar.calendarlist.readonly`); tokens in Keychain (native) — PWA
  storage risk called out in-product; never in Supabase, never in the repo,
  no client secret in the shipped app.
- Links/connections tables contain titles? No — IDs, hashes, calendar
  names only. Reminder content already lives in `reminders` under the
  existing posture; connectors add no new content exposure.
- Audit: sync runs append a compact log row? Deferred — `last_error` +
  `last_synced_at` suffice for v1; revisit if debugging demands it.

## Rollout

- **Phase 0 — done:** stopgap script + daily run outside the product;
  proved mapping, scope, dedupe, markers. Known gaps: no deletes,
  `end_at` invisible to CLI (spans sync as 1h), Google-only.
- **Phase 1 — EventKit:** migration `0006` (connections + links),
  native module/adapter, Settings UI, sync engine in shared TS. Ship
  behind the existing setup gate (no Supabase config → no calendar UI).
  **Migration of stopgap state:** first product sync adopts existing
  `[starlog:<uuid>]` events by marker and `[gcal:…]`-marked reminders by
  stripping the marker into a link row (`provider='eventkit'` if the same
  Google calendar is visible via iOS — it is, once the Google account is
  on the phone — matched by external ID/hash); then the daily script is
  retired so two syncers never fight. Adoption is verified by a dry-run
  report (would-create / would-adopt counts) before first write.
- **Phase 2 — only if wanted:** Google PKCE for PWA parity, same tables.
  CalDAV: no. Server-side: no (rejected above).
- Each phase: spec version bump in `capabilities`; PWA ignores new tables
  safely (additive migration, old builds unaffected).

## Open questions for Cindy

1. Target calendar default: iCloud calendar, or your Google primary (via
   iOS)? (Pickable in Settings either way — this is just the default.)
2. Reminder done → delete its Starlog-created calendar event immediately,
   or keep the event as history and only stop updating it?
3. Calendar event deleted → reminder dismissed (proposed) or hard-deleted?
4. `created_by` for calendar-origin reminders: reuse `'agent'`, or add
   `'calendar'` to the CHECK (cleaner provenance, small migration)?
5. Phase 2 Google-PKCE for the PWA: wanted at all, or is native-only
   sync enough for the experiment?
