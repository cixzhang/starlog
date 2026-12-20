// Supabase config comes ONLY from the environment — never hardcoded.
// This app lives in the public cixzhang/starlog repo: no project URL,
// anon key, or tenant config in source. Set EXPO_PUBLIC_SUPABASE_URL and
// EXPO_PUBLIC_SUPABASE_ANON_KEY in a local .env (gitignored, see
// .env.example) or as EAS secrets for builds. The anon key is
// publishable/RLS-gated, but supplied via env per Cindy's instruction;
// the service_role key must NEVER be in this app. When the env vars are
// unset, the app falls back to mock data (CI/export pass with no secrets).
import Constants from 'expo-constants';
import {createClient, type SupabaseClient} from '@supabase/supabase-js';

type Extra = {supabaseUrl?: string; supabaseAnonKey?: string};

function config(): {url: string; anonKey: string} | null {
  const extra = (Constants.expoConfig?.extra ?? {}) as Extra;
  const url = (process.env.EXPO_PUBLIC_SUPABASE_URL ?? extra.supabaseUrl ?? '').trim();
  const anonKey = (
    process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ??
    extra.supabaseAnonKey ??
    ''
  ).trim();
  if (!url || !anonKey) return null;
  return {url: url.replace(/\/+$/, ''), anonKey};
}

let client: SupabaseClient | null | undefined;

export function supabase(): SupabaseClient | null {
  if (client !== undefined) return client;
  const cfg = config();
  client = cfg ? createClient(cfg.url, cfg.anonKey) : null;
  return client;
}

export const isConfigured = () => supabase() !== null;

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

export type RemoteEntry = {id: string; date: string; prompt: string; body: string};

/** Today's prompt (prompts.prompt_date = today, local) or the latest one. */
export async function fetchTodaysPrompt(): Promise<string | null> {
  const sb = supabase();
  if (!sb) return null;
  const tid = await tenantId(sb);
  const today = localDate();
  const {data, error} = await sb
    .from('prompts')
    .select('body,prompt_date')
    .eq('tenant_id', tid)
    .lte('prompt_date', today)
    .order('prompt_date', {ascending: false})
    .limit(1);
  if (error) throw error;
  return data?.[0]?.body ?? null;
}

/** Recent entries, newest first, with their day's prompt when present. */
export async function fetchRecentEntries(limit = 14): Promise<RemoteEntry[]> {
  const sb = supabase();
  if (!sb) return [];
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
 * Save today's entry. Note: anon-role write access depends on the
 * project's RLS policies; if the insert is rejected, the caller keeps
 * the entry locally and surfaces the error.
 */
export async function saveTodaysEntry(body: string): Promise<void> {
  const sb = supabase();
  if (!sb) throw new Error('Supabase not configured');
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
