import { supabase } from './supabase';
import { DEFAULT_FEED_OPTIONS, type FeedOptions, type FeedState } from '../feed';

/**
 * The calendar feed's settings under Supabase: one row in calendar_feeds,
 * which only staff can read or change. The feed itself is served by the
 * calendar-feed Edge Function at the URL below.
 */
const TEAM_FEED = 'team';
const base = import.meta.env.VITE_SUPABASE_URL?.replace(/\/+$/, '') ?? '';
const feedUrl = (token: string) => `${base}/functions/v1/calendar-feed/${token}.ics`;

function newToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

interface FeedRow {
  id: string;
  token: string;
  options: Partial<FeedOptions> | null;
  created_at: string;
}

const reply = (row: FeedRow | null): FeedState => ({
  enabled: Boolean(row),
  url: row ? feedUrl(row.token) : null,
  createdAt: row?.created_at ?? null,
  options: { ...DEFAULT_FEED_OPTIONS, ...(row?.options ?? {}) },
});

/** Mirrors the Worker's /api/calendar: GET reads, POST creates or updates
 *  (with `rotate: true` for a new link), DELETE turns the feed off. */
export async function supabaseFeedCall(method: string, body: Record<string, unknown> | null): Promise<FeedState> {
  if (!supabase) throw new Error('Supabase is not configured for this build.');
  const { data: held, error } = await supabase.from('calendar_feeds').select('*').eq('id', TEAM_FEED).maybeSingle();
  if (error) throw error;

  if (method === 'GET') return reply(held as FeedRow | null);

  if (method === 'DELETE') {
    const { error: deleteError } = await supabase.from('calendar_feeds').delete().eq('id', TEAM_FEED);
    if (deleteError) throw deleteError;
    return reply(null);
  }

  const { rotate, ...patch } = body ?? {};
  const rotating = !held || Boolean(rotate);
  const row = {
    id: TEAM_FEED,
    token: rotating ? newToken() : (held as FeedRow).token,
    created_at: rotating ? new Date().toISOString() : (held as FeedRow).created_at,
    options: { ...DEFAULT_FEED_OPTIONS, ...((held as FeedRow | null)?.options ?? {}), ...patch },
  };
  const { data: saved, error: saveError } = await supabase
    .from('calendar_feeds')
    .upsert(row)
    .select('*')
    .single();
  if (saveError) throw saveError;
  return reply(saved as FeedRow);
}
