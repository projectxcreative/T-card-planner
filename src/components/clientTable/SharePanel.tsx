import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { inviteUser, listClientAccess, removeClientAccess, type ClientAccess } from '../../backend/supabase';

/** Who can open this client's board, and a way to invite someone else. */
export default function SharePanel({ clientId, clientName }: { clientId: string; clientName: string }) {
  const [people, setPeople] = useState<ClientAccess[] | null>(null);
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setPeople(await listClientAccess(clientId));
    } catch {
      setPeople([]);
      setMessage({ ok: false, text: "Couldn't load who has access." });
    }
  }, [clientId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const invite = async (e: FormEvent) => {
    e.preventDefault();
    const address = email.trim();
    if (!address) return;
    setBusy(true);
    setMessage(null);
    const problem = await inviteUser({ email: address, role: 'client', clientId });
    setBusy(false);
    if (problem) {
      setMessage({ ok: false, text: problem });
      return;
    }
    setEmail('');
    setMessage({ ok: true, text: `Sign-in link sent to ${address}.` });
    void refresh();
  };

  const remove = async (userId: string) => {
    const problem = await removeClientAccess(clientId, userId);
    setRemoving(null);
    if (problem) setMessage({ ok: false, text: problem });
    void refresh();
  };

  return (
    <div className="ct-share">
      <h4 className="ct-pop-title">Who can see {clientName}'s board</h4>
      {people === null ? (
        <p className="ct-note">Loading…</p>
      ) : people.length === 0 ? (
        <p className="ct-note">Nobody from {clientName} yet.</p>
      ) : (
        <ul className="ct-people">
          {people.map((p) => (
            <li key={p.user_id}>
              <span>
                <b>{p.email}</b>
                {p.display_name && p.display_name !== p.email.split('@')[0] && <small>{p.display_name}</small>}
              </span>
              {removing === p.user_id ? (
                <button type="button" className="ghost danger" onClick={() => void remove(p.user_id)}>
                  Remove access
                </button>
              ) : (
                <button type="button" className="ghost icon" aria-label={`Remove ${p.email}`} onClick={() => setRemoving(p.user_id)}>
                  ×
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={invite} className="ct-invite">
        <label className="ct-field">
          Invite by email
          <input className="ct-text" type="email" required placeholder="name@client.com" value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <button type="submit" className="ghost accent" disabled={busy}>
          {busy ? 'Sending…' : 'Send sign-in link'}
        </button>
      </form>
      {message && (
        <p className={message.ok ? 'ct-note is-ok' : 'ct-note is-bad'} role="status">
          {message.text}
        </p>
      )}
      <p className="ct-note">
        They get an email link, no password. They see only cards ticked “Client can see”, and never internal columns.
      </p>
    </div>
  );
}
