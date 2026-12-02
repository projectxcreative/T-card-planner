import { createClient, type Session, type SupabaseClient } from '@supabase/supabase-js';

/**
 * The Supabase client, or null when this build isn't pointed at Supabase —
 * in which case the app carries on with the Cloudflare Worker sync as before.
 * Both live side by side until the move is finished.
 */
const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;

export const supabase: SupabaseClient | null =
  url && key
    ? createClient(url, key, {
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
      })
    : null;

export const usingSupabase = supabase !== null;

export type AppRole = 'staff' | 'client';

export interface Profile {
  id: string;
  display_name: string;
  role: AppRole;
}

/** Emails a one-time sign-in link. Sign-ups are off in the project, so this
 *  only works for people who have been invited. */
export async function sendSignInLink(email: string): Promise<string | null> {
  if (!supabase) return 'Supabase is not configured for this build.';
  const { error } = await supabase.auth.signInWithOtp({
    email,
    options: { shouldCreateUser: false, emailRedirectTo: window.location.origin },
  });
  return error ? error.message : null;
}

export async function signOut(): Promise<void> {
  await supabase?.auth.signOut();
}

export async function currentSession(): Promise<Session | null> {
  if (!supabase) return null;
  const { data } = await supabase.auth.getSession();
  return data.session;
}

export async function loadProfile(userId: string): Promise<Profile | null> {
  if (!supabase) return null;
  const { data, error } = await supabase
    .from('profiles')
    .select('id, display_name, role')
    .eq('id', userId)
    .maybeSingle();
  if (error) throw error;
  return data as Profile | null;
}

export interface TeamMember {
  id: string;
  display_name: string;
  role: AppRole;
  created_at: string;
}

/** Everyone with a staff login. */
export async function listStaff(): Promise<TeamMember[]> {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('profiles')
    .select('id, display_name, role, created_at')
    .eq('role', 'staff')
    .order('created_at');
  if (error) throw error;
  return (data ?? []) as TeamMember[];
}

/** Sends an invite email through the invite-user Edge Function. Returns an
 *  error message, or null when it went. */
export async function inviteUser(input: {
  email: string;
  name?: string;
  role: AppRole;
  clientId?: string | null;
}): Promise<string | null> {
  if (!supabase) return 'Supabase is not configured for this build.';
  const { data, error } = await supabase.functions.invoke('invite-user', { body: input });
  if (error) {
    // The function's own message, when it sent one.
    try {
      const body = await (error as { context?: Response }).context?.json();
      if (body?.error) return String(body.error);
    } catch {
      // fall through
    }
    return error.message;
  }
  return (data as { error?: string } | null)?.error ?? null;
}

/** Takes away someone's staff access. Their login remains but opens nothing. */
export async function removeStaff(userId: string): Promise<string | null> {
  if (!supabase) return null;
  const { error } = await supabase.rpc('set_user_role', { target: userId, new_role: 'client' });
  return error ? error.message : null;
}

export async function renameSelf(userId: string, name: string): Promise<string | null> {
  if (!supabase) return null;
  const { error } = await supabase.from('profiles').update({ display_name: name }).eq('id', userId);
  return error ? error.message : null;
}

export interface ClientAccess {
  user_id: string;
  email: string;
  display_name: string;
  added_at: string;
}

/** The logins that can open a client's board. Staff only. */
export async function listClientAccess(clientId: string): Promise<ClientAccess[]> {
  if (!supabase) return [];
  const { data, error } = await supabase.rpc('client_access', { cid: clientId });
  if (error) throw error;
  return (data ?? []) as ClientAccess[];
}

/** Stops a login opening a client's board. Their login stays, but it opens
 *  nothing of this client's any more. */
export async function removeClientAccess(clientId: string, userId: string): Promise<string | null> {
  if (!supabase) return null;
  const { error } = await supabase.from('client_members').delete().eq('client_id', clientId).eq('user_id', userId);
  return error ? error.message : null;
}
