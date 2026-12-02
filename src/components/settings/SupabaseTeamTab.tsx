import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  inviteUser,
  listStaff,
  removeStaff,
  renameSelf,
  supabase,
  type TeamMember,
} from '../../backend/supabase';

/** Settings › Team under Supabase: who has a staff login, and inviting more. */
export default function SupabaseTeamTab() {
  const [me, setMe] = useState<string | null>(null);
  const [team, setTeam] = useState<TeamMember[]>([]);
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [myName, setMyName] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const staff = await listStaff();
      setTeam(staff);
      const { data } = (await supabase?.auth.getUser()) ?? { data: { user: null } };
      const id = data.user?.id ?? null;
      setMe(id);
      setMyName(staff.find((m) => m.id === id)?.display_name ?? '');
    } catch (error) {
      setNote(error instanceof Error ? error.message : 'Could not load the team.');
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const invite = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setNote(null);
    const problem = await inviteUser({ email: email.trim(), name: name.trim(), role: 'staff' });
    setBusy(false);
    if (problem) {
      setNote(problem);
      return;
    }
    setNote(`Invite sent to ${email.trim()}.`);
    setEmail('');
    setName('');
    void refresh();
  };

  return (
    <div className="settings-section">
      <h3>Your name</h3>
      <form
        className="field-row"
        onSubmit={async (event) => {
          event.preventDefault();
          if (!me) return;
          const problem = await renameSelf(me, myName.trim());
          setNote(problem ?? 'Saved.');
          void refresh();
        }}
      >
        <input value={myName} onChange={(e) => setMyName(e.target.value)} placeholder="Your name" />
        <button type="submit" className="ghost">Save</button>
      </form>

      <h3>Team</h3>
      <ul className="team-list">
        {team.map((member) => (
          <li key={member.id}>
            <span>{member.display_name || 'Unnamed'}{member.id === me ? ' (you)' : ''}</span>
            {member.id !== me && (
              <button
                type="button"
                className="ghost"
                onClick={async () => {
                  if (!window.confirm(`Remove ${member.display_name || 'this person'} from the team?`)) return;
                  setNote(await removeStaff(member.id));
                  void refresh();
                }}
              >
                Remove
              </button>
            )}
          </li>
        ))}
      </ul>

      <h3>Invite a team member</h3>
      <form className="field-row" onSubmit={invite}>
        <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Email" />
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Name" />
        <button type="submit" className="ghost accent" disabled={busy}>
          {busy ? 'Sending…' : 'Send invite'}
        </button>
      </form>
      <p className="field-note">
        They get an email with a sign-in link and see the whole board. Clients are invited from the Clients view
        instead, and only ever see their own portal.
      </p>
      {note && <p role="status">{note}</p>}
    </div>
  );
}
