// No keys in the shipped app. Supabase URL + anon key are entered on the
// first-launch setup screen and stored only on this device (iOS Keychain
// via the StarlogNative Keychain module). Nothing is hardcoded,
// and this repo is public. The anon key is publishable/RLS-gated; the
// service_role key must NEVER be entered here.
import {SecureStore, publishSharedConfig, clearSharedConfig} from './native';
import {createClient, type SupabaseClient} from '@supabase/supabase-js';

const URL_KEY = 'starlog.supabase.url';
const ANON_KEY = 'starlog.supabase.anonKey';

export type StoredConfig = {url: string; anonKey: string};

export async function loadConfig(): Promise<StoredConfig | null> {
  const [url, anonKey] = await Promise.all([
    SecureStore.getItemAsync(URL_KEY),
    SecureStore.getItemAsync(ANON_KEY),
  ]);
  if (!url || !anonKey) return null;
  // Keep the widget's app-group copy current on every launch.
  await publishSharedConfig(url, anonKey);
  return {url, anonKey};
}

export async function saveConfig(cfg: StoredConfig): Promise<void> {
  const url = cfg.url.replace(/\/+$/, '');
  const anonKey = cfg.anonKey.trim();
  await SecureStore.setItemAsync(URL_KEY, url);
  await SecureStore.setItemAsync(ANON_KEY, anonKey);
  await publishSharedConfig(url, anonKey);
}

export async function clearConfig(): Promise<void> {
  await SecureStore.deleteItemAsync(URL_KEY);
  await SecureStore.deleteItemAsync(ANON_KEY);
  await clearSharedConfig();
  client = null;
  tenantIdCache = null;
}

let client: SupabaseClient | null = null;
let clientFor: string | null = null;

export function supabase(cfg: StoredConfig): SupabaseClient {
  const key = `${cfg.url}|${cfg.anonKey}`;
  if (!client || clientFor !== key) {
    client = createClient(cfg.url, cfg.anonKey);
    clientFor = key;
    tenantIdCache = null;
  }
  return client;
}

/** Validate setup input with a real query before storing anything. */
export async function validateConfig(cfg: StoredConfig): Promise<void> {
  const url = cfg.url.trim().replace(/\/+$/, '');
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(url)) {
    throw new Error('URL should look like https://<project-ref>.supabase.co');
  }
  if (cfg.anonKey.trim().length < 20) {
    throw new Error('That anon key looks too short.');
  }
  const sb = createClient(url, cfg.anonKey.trim());
  const {error} = await sb.from('tenants').select('id').limit(1);
  if (error) throw new Error(`Could not connect: ${error.message}`);
}

let tenantIdCache: string | null = null;

async function tenantId(sb: SupabaseClient): Promise<string> {
  if (tenantIdCache) return tenantIdCache;
  const {data, error} = await sb
    .from('tenants')
    .select('id')
    .eq('slug', 'personal')
    .single();
  if (error) throw error;
  tenantIdCache = data.id as string;
  return tenantIdCache;
}

export type Entry = {id: string; date: string; prompt: string; body: string};

/** Today's prompt (prompts.prompt_date = today, local) or the latest one. */
export async function fetchTodaysPrompt(cfg: StoredConfig): Promise<string> {
  const sb = supabase(cfg);
  const tid = await tenantId(sb);
  const {data, error} = await sb
    .from('prompts')
    .select('body,prompt_date')
    .eq('tenant_id', tid)
    .lte('prompt_date', localDate())
    .order('prompt_date', {ascending: false})
    .limit(1);
  if (error) throw error;
  return data?.[0]?.body ?? 'No prompt yet for today.';
}

/** Recent entries, newest first, with their day's prompt when present. */
export async function fetchRecentEntries(
  cfg: StoredConfig,
  limit = 14,
): Promise<Entry[]> {
  const sb = supabase(cfg);
  const tid = await tenantId(sb);
  const {data, error} = await sb
    .from('entries')
    .select('id,entry_date,body_text')
    .eq('tenant_id', tid)
    .order('entry_date', {ascending: false})
    .limit(limit);
  if (error) throw error;
  const rows = data ?? [];
  const dates = rows.map(r => r.entry_date as string);
  const prompts = new Map<string, string>();
  if (dates.length) {
    const {data: p} = await sb
      .from('prompts')
      .select('prompt_date,body')
      .eq('tenant_id', tid)
      .in('prompt_date', dates);
    for (const row of p ?? []) prompts.set(row.prompt_date, row.body);
  }
  return rows.map(r => ({
    id: r.id as string,
    date: r.entry_date as string,
    prompt: prompts.get(r.entry_date as string) ?? '',
    body: r.body_text as string,
  }));
}

/**
 * Save today's entry from the composer. Entry dates are unique per
 * tenant, so appending to an existing entry updates its body.
 * Anon-role write access depends on the project's RLS policies; if
 * rejected, the caller keeps the text and says so.
 */
export async function saveTodaysEntry(
  cfg: StoredConfig,
  body: string,
): Promise<void> {
  const sb = supabase(cfg);
  const tid = await tenantId(sb);
  const today = localDate();
  const {data: existing, error: readError} = await sb
    .from('entries')
    .select('id,body_text')
    .eq('tenant_id', tid)
    .eq('entry_date', today)
    .maybeSingle();
  if (readError) throw readError;
  if (existing) {
    const merged = `${existing.body_text.replace(/\s+$/, '')}\n\n${body}`;
    const {error} = await sb
      .from('entries')
      .update({body_text: merged})
      .eq('id', existing.id);
    if (error) throw error;
    return;
  }
  const {error} = await sb.from('entries').insert({
    tenant_id: tid,
    entry_date: today,
    body_text: body,
    body_format: 'starlog-md-1',
    created_by: 'human',
  });
  if (error) throw error;
}

function localDate(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// --- PWA-matched reads (row shapes mirror spec/tables.sql) ---

export interface JournalEntry {
  id: string;
  entry_date: string; // yyyy-mm-dd
  body_text: string;
  body_format: string;
}

export interface JournalPrompt {
  id: string;
  prompt_date: string;
  body: string;
}

export interface JournalReminder {
  id: string;
  title: string;
  detail: string;
  remind_at: string; // ISO timestamptz
  /** Null = single instant; set = multi-day span (inclusive). */
  end_at: string | null;
  importance: 'low' | 'normal' | 'high';
  urgency: 'low' | 'normal' | 'high';
  status: 'open' | 'done' | 'dismissed';
}

export async function getTenantId(cfg: StoredConfig): Promise<string> {
  return tenantId(supabase(cfg));
}

/** Entries for the given dates (entry_date is unique per tenant). */
export async function fetchEntriesByDates(
  cfg: StoredConfig,
  tid: string,
  dates: string[],
): Promise<JournalEntry[]> {
  if (dates.length === 0) return [];
  const {data, error} = await supabase(cfg)
    .from('entries')
    .select('id,entry_date,body_text,body_format')
    .eq('tenant_id', tid)
    .in('entry_date', dates);
  if (error) throw error;
  return (data ?? []) as JournalEntry[];
}

/** Prompts for the given dates (prompt_date is unique per tenant). */
export async function fetchPromptsByDates(
  cfg: StoredConfig,
  tid: string,
  dates: string[],
): Promise<JournalPrompt[]> {
  if (dates.length === 0) return [];
  const {data, error} = await supabase(cfg)
    .from('prompts')
    .select('id,prompt_date,body')
    .eq('tenant_id', tid)
    .in('prompt_date', dates);
  if (error) throw error;
  return (data ?? []) as JournalPrompt[];
}

/** Entry dates in [from, to] that have entries — for the calendar dots. */
export async function fetchEntryDates(
  cfg: StoredConfig,
  tid: string,
  from: string,
  to: string,
): Promise<string[]> {
  const {data, error} = await supabase(cfg)
    .from('entries')
    .select('entry_date')
    .eq('tenant_id', tid)
    .gte('entry_date', from)
    .lte('entry_date', to);
  if (error) throw error;
  return [...new Set((data ?? []).map(r => r.entry_date as string))];
}

/** Open reminders with remind_at in [fromIso, toIso). */
export async function fetchReminders(
  cfg: StoredConfig,
  tid: string,
  fromIso: string,
  toIso: string,
): Promise<JournalReminder[]> {
  const sb = supabase(cfg);
  const query = (cols: string) =>
    sb
      .from('reminders')
      .select(cols)
      .eq('tenant_id', tid)
      .eq('status', 'open')
      .gte('remind_at', fromIso)
      .lt('remind_at', toIso)
      .order('remind_at');
  const {data, error} = await query(
    'id,title,detail,remind_at,end_at,importance,urgency,status',
  );
  if (!error) return (data ?? []) as unknown as JournalReminder[];
  // Backends that haven't applied migration 0005 have no end_at column;
  // fall back so reminders still load (spans just won't render).
  if (/end_at/.test(error.message)) {
    const retry = await query(
      'id,title,detail,remind_at,importance,urgency,status',
    );
    if (retry.error) throw retry.error;
    return ((retry.data ?? []) as unknown as JournalReminder[]).map(r => ({
      ...r,
      end_at: null,
    }));
  }
  throw error;
}

export interface JournalDecoration {
  id: string;
  entry_date: string | null;
  kind: 'sketch' | 'doodle' | 'sticker';
  svg: string;
  z: number;
  /** UI hints only: {width, align, rotation, color}. The PWA's fetch
   *  omits meta from its select, so DecoView never sees it on web;
   *  native selects it so the hints actually apply. */
  meta: {
    width?: number;
    align?: 'left' | 'center' | 'right';
    rotation?: number;
    color?: string;
  } | null;
}

export interface JournalScore {
  id: string;
  entry_id: string;
  decoration_id: string | null;
  title: string | null;
  score: {
    voice?: string;
    room?: number;
    notes: Array<{n: number; t: number; d: number; v: number}>;
  };
  created_at: string;
}

/** Decorations owned by any of the given dates, ordered by z. */
export async function fetchDecorations(
  cfg: StoredConfig,
  tid: string,
  dates: string[],
): Promise<JournalDecoration[]> {
  if (dates.length === 0) return [];
  const {data, error} = await supabase(cfg)
    .from('decorations')
    .select('id,entry_date,kind,svg,z,meta')
    .eq('tenant_id', tid)
    .in('entry_date', dates)
    .order('z');
  if (error) throw error;
  return (data ?? []) as unknown as JournalDecoration[];
}

/** Sound scores for the given entry ids, oldest first. */
export async function fetchScoresByEntryIds(
  cfg: StoredConfig,
  tid: string,
  entryIds: string[],
): Promise<JournalScore[]> {
  if (entryIds.length === 0) return [];
  const {data, error} = await supabase(cfg)
    .from('scores')
    .select('id,entry_id,decoration_id,title,score,created_at')
    .eq('tenant_id', tid)
    .in('entry_id', entryIds)
    .order('created_at');
  if (error) throw error;
  return (data ?? []) as unknown as JournalScore[];
}
