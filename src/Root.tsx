import App from './App';
import SignIn from './components/SignIn';
import { useSupabaseAuth } from './backend/useSupabaseAuth';
import PortalApp from './components/clientTable/PortalApp';
import OAuthConsent, { CONSENT_PATH, pendingConsentUrl } from './components/OAuthConsent';

/**
 * With Supabase configured, nobody reaches the board without signing in, and
 * a client login gets their own read-only board instead. With
 * it unconfigured this is just the app, exactly as before.
 */
export default function Root() {
  const auth = useSupabaseAuth();
  if (auth.status === 'disabled') return <App />;
  if (window.location.pathname === CONSENT_PATH) return <OAuthConsent auth={auth} />;
  if (auth.status === 'loading') return null;
  if (auth.status === 'signed-out') return <SignIn />;
  // Signed in from an emailed link halfway through connecting an app.
  const pending = pendingConsentUrl();
  if (pending) {
    window.location.replace(pending);
    return null;
  }
  if (auth.profile?.role !== 'staff') return <PortalApp email={auth.session.user.email ?? ''} />;
  return <App />;
}
