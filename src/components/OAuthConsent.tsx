import { useEffect, useState } from 'react';
import type { OAuthAuthorizationDetails } from '@supabase/supabase-js';
import { signOut, supabase } from '../backend/supabase';
import type { AuthState } from '../backend/useSupabaseAuth';
import SignIn from './SignIn';

/**
 * The page an app such as Claude sends you to when it asks to use the
 * planner for you (Supabase's OAuth server points here). You sign in if
 * need be, see who is asking, and allow or refuse it.
 */

export const CONSENT_PATH = '/oauth/consent';
const PENDING_KEY = 'oauth-pending';
const PENDING_FOR_MS = 30 * 60 * 1000;

/** Remembers the request across an emailed sign-in link, which lands on the
 *  home page rather than back here. */
function remember(id: string) {
  try {
    localStorage.setItem(PENDING_KEY, JSON.stringify({ id, at: Date.now() }));
  } catch {
    // private mode: the link will just need opening again
  }
}

function forget() {
  try {
    localStorage.removeItem(PENDING_KEY);
  } catch {
    // nothing to do
  }
}

/** Where to go if a sign-in just finished in the middle of a request. */
export function pendingConsentUrl(): string | null {
  try {
    const held = JSON.parse(localStorage.getItem(PENDING_KEY) ?? 'null') as { id?: string; at?: number } | null;
    if (!held?.id || !held.at || Date.now() - held.at > PENDING_FOR_MS) {
      forget();
      return null;
    }
    return `${CONSENT_PATH}?authorization_id=${encodeURIComponent(held.id)}`;
  } catch {
    return null;
  }
}

export default function OAuthConsent({ auth }: { auth: AuthState }) {
  const authorizationId = new URLSearchParams(window.location.search).get('authorization_id') ?? '';
  const [details, setDetails] = useState<OAuthAuthorizationDetails | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const signedIn = auth.status === 'signed-in';
  const staff = signedIn && auth.profile?.role === 'staff';

  useEffect(() => {
    if (authorizationId) remember(authorizationId);
  }, [authorizationId]);

  useEffect(() => {
    if (!supabase || !authorizationId || !staff) return;
    let cancelled = false;
    void supabase.auth.oauth.getAuthorizationDetails(authorizationId).then(({ data, error: problem }) => {
      if (cancelled) return;
      if (problem || !data) {
        forget();
        setError(problem?.message ?? 'That request could not be found. Start again from the app that sent you.');
      } else if ('redirect_url' in data) {
        // Already allowed before: straight back.
        forget();
        window.location.replace(data.redirect_url);
      } else {
        setDetails(data);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [authorizationId, staff]);

  const decide = async (allow: boolean) => {
    if (!supabase) return;
    setBusy(true);
    const oauth = supabase.auth.oauth;
    const { data, error: problem } = allow
      ? await oauth.approveAuthorization(authorizationId, { skipBrowserRedirect: true })
      : await oauth.denyAuthorization(authorizationId, { skipBrowserRedirect: true });
    forget();
    if (problem || !data) {
      setBusy(false);
      setError(problem?.message ?? 'Something went wrong. Start again from the app that sent you.');
      return;
    }
    window.location.replace(data.redirect_url);
  };

  if (!authorizationId) return <Shell>This page is only reached from an app asking to connect to the planner.</Shell>;
  if (auth.status === 'loading') return null;
  if (auth.status === 'signed-out' || auth.status === 'disabled') return <SignIn />;
  if (!staff) {
    return (
      <Shell>
        <p>Only staff logins can connect apps to the planner.</p>
        <button type="button" onClick={() => void signOut()}>
          Sign in as someone else
        </button>
      </Shell>
    );
  }
  if (error) return <Shell><p role="alert">{error}</p></Shell>;
  if (!details) return <Shell><p>Loading…</p></Shell>;

  const name = details.client.name || 'An app';
  let host = '';
  try {
    host = new URL(details.redirect_uri).host;
  } catch {
    host = details.redirect_uri;
  }

  return (
    <Shell>
      <p>
        <strong>{name}</strong> wants to use the planner as <strong>{details.user.email}</strong>.
      </p>
      <p>
        It will be able to see the board and create and change cards, just as you can. You can take this away again by
        signing out of the planner everywhere.
      </p>
      <p className="muted">It will send you back to {host}.</p>
      <div style={{ display: 'flex', gap: 8 }}>
        <button type="button" className="primary" disabled={busy} onClick={() => void decide(true)}>
          Allow
        </button>
        <button type="button" disabled={busy} onClick={() => void decide(false)}>
          Don’t allow
        </button>
      </div>
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <main className="sign-in">
      <img src="/logo.svg" alt="" width={48} height={48} />
      <h1>Connect to T-Card Planner</h1>
      {children}
    </main>
  );
}
