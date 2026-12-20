// No keys in the shipped app. Supabase URL + anon key are entered on the
// first-launch setup screen and stored only on this device (iOS Keychain
// via expo-secure-store). Nothing is hardcoded, nothing comes from env,
// and this repo is public. The anon key is publishable/RLS-gated; the
// service_role key must NEVER be entered here.
import * as SecureStore from 'expo-secure-store';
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
  return {url, anonKey};
}

export async function saveConfig(cfg: StoredConfig): Promise<void> {
  await SecureStore.setItemAsync(URL_KEY, cfg.url.replace(/\/+$/, ''));
  await SecureStore.setItemAsync(ANON_KEY, cfg.anonKey.trim());
}

export async function clearConfig(): Promise<void> {
  await SecureStore.deleteItemAsync(URL_KEY);
  await SecureStore.deleteItemAsync(ANON_KEY);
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
 * Save today's entry. Anon-role write access depends on the project's
 * RLS policies; if rejected, the caller keeps the text and says so.
 */
export async function saveTodaysEntry(
  cfg: StoredConfig,
  body: string,
): Promise<void> {
  const sb = supabase(cfg);
  const tid = await tenantId(sb);
  const {error} = await sb.from('entries').insert({
    tenant_id: tid,
    entry_date: localDate(),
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
