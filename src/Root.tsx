import App from './App';
import SignIn from './components/SignIn';
import { useSupabaseAuth } from './backend/useSupabaseAuth';
import PortalApp from './components/clientTable/PortalApp';

/**
 * With Supabase configured, nobody reaches the board without signing in, and
 * a client login gets their own read-only board instead. With
 * it unconfigured this is just the app, exactly as before.
 */
export default function Root() {
  const auth = useSupabaseAuth();
  if (auth.status === 'disabled') return <App />;
  if (auth.status === 'loading') return null;
  if (auth.status === 'signed-out') return <SignIn />;
  if (auth.profile?.role !== 'staff') return <PortalApp email={auth.session.user.email ?? ''} />;
  return <App />;
}
