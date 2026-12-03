# Supabase backend (rebuild, phase 1)

This folder is the new home of the board's data: Postgres tables, the rules
that decide who can see what, and tests that prove a client can't see another
client's work. The live app still runs on the Cloudflare Worker and KV; nothing
here changes it yet.

## What's here

| Path | What it is |
| --- | --- |
| `migrations/20261125000000_initial_schema.sql` | Tables: profiles, clients, client members, projects, milestones, expenses, cards, internal notes, time entries, attachments, calendar feed |
| `migrations/20261125000100_access_rules.sql` | Row-level security: staff see everything; clients see only the `portal_*` views, filtered to their own client |
| `migrations/20261125000200_storage.sql` | Private `attachments` bucket; clients can download only files shared on cards shared with them |
| `migrations/20261125000300_realtime.sql` | Live updates between signed-in devices |
| `migrations/20261202100000_client_tables.sql` | Client table view: per-client custom columns and values, table layout, the client's read-only `portal_*` views, and `client_access()` for the Share list |
| `migrations/20261202200000_public_board_links.sql` | Public links to a client's table (off / view / edit): a secret token on `client_boards`, read and changed only through `public_board()` and `public_board_update()` |
| `migrations/20261202300000_custom_statuses.sql` | Statuses edited in Settings: a `statuses` table (todo and done fixed), `cards.status` becomes text pointing at it, `portal_statuses` for clients, and public links list and check the statuses |
| `migrations/20261203100000_client_board_layout.sql` | Client table layout: column widths saved per board, which columns the client sees (`client_hidden`), and a client icon (emoji or small logo); portal views and public links carry all three |
| `tests/run.sh` | Spins up a throwaway local Postgres, applies the migrations, runs the tests |
| `../scripts/board-to-sql.mjs` | Converts a board export (Settings → Backup) into SQL for the new tables |

Run the tests with `npm run test:db`. It needs Postgres 15+ installed locally;
no Supabase account or Docker.

## The access model in one paragraph

Every login has a role, `staff` or `client`, and new logins start as `client`
with no memberships, so they see nothing. Staff add a client login to a
client with a `client_members` row. The tables are staff-only. A client reads
only four views: `portal_clients`, `portal_cards`, `portal_attachments` and
`portal_retainer_usage`. A card appears in the portal only when its
`client_visible` flag is on and its `client_id` is one of the viewer's
clients. Money, estimates, internal notes and individual time entries are
never in a portal view.

## Setting up the Supabase project

1. Create a project at [supabase.com](https://supabase.com/dashboard), region
   **London (eu-west-2)**. Keep the database password somewhere safe.
2. **SQL editor:** paste and run the four migration files, in order.
   (Or with the Supabase CLI: `supabase link` then `supabase db push`.)
3. **Authentication → Sign In / Providers:**
   - Turn **off** "Allow new users to sign up". Only people you invite get in.
   - Leave **Email** on (magic link). Optionally add Google or Azure
     (Microsoft 365) for your own login.
4. **Authentication → URL Configuration:** set the Site URL to the planner's
   address, and add the portal address to the redirect URLs once it exists.
5. **Authentication → Users → Invite user:** invite yourself, accept the
   email, then make yourself staff in the SQL editor:

   ```sql
   update public.profiles set role = 'staff'
   where id = (select id from auth.users where email = 'you@example.com');
   ```
6. Send the project URL and the **anon** public key (Project Settings → API)
   to the thread. Never share the `service_role` key or the database password.

## Bringing the board across

```bash
node scripts/board-to-sql.mjs t-card-planner-2026-11-25.json > import.sql
```

Run `import.sql` in the SQL editor. It is one transaction. Nothing arrives
shared with clients. The script prints an attachment manifest to stderr: the
files themselves are copied from KV to Storage as a separate step.

## Running the app against Supabase

`npm run dev`. The two variables in `.env` are always loaded, so:

- `src/Root.tsx` asks for an emailed sign-in link and lets only staff in.
- `src/backend/useSupabaseSync.ts` replaces the Worker sync: it loads the
  board from the tables, saves only the rows that changed
  (`src/backend/boardRows.ts`, tested in `boardRows.test.ts`), and reloads
  when another device changes something.
- If the database has no cards yet and this device has a board, the first
  save uploads it. That is an alternative to the import script.

Delete `.env` (or blank the values) to run on the old Cloudflare Worker sync.

## Edge Functions

| Function | What it does | Deploy |
| --- | --- | --- |
| `invite-user` | Staff invite a team member or a client login by email (Settings › Team) | `npx supabase functions deploy invite-user` |
| `calendar-feed` | Serves the subscribable `.ics` feed; checks its own token, so no login | `npx supabase functions deploy calendar-feed --no-verify-jwt` |

Once per computer, before deploying: `npx supabase login`, then
`npx supabase link --project-ref vcowgdfmusjonkwajmeb`.

`calendar-feed` renders with a copy of `worker/calendar.ts` in
`functions/_shared/`. After changing the original, run `npm run sync:functions`;
`npm test` fails while the two differ.

## Switching the live site over

Do these in one sitting. The old board keeps running until step 6.

1. **Functions:** deploy both (table above).
2. **Final data:** on the live site, Settings › Backup › *Export a backup*.
   In the Supabase build, Settings › Backup › *Import* it.
3. **Files:** copy attachments from KV to Storage on your own computer:
   ```bash
   OLD_URL=https://<live address> OLD_EMAIL=<login> OLD_PASSWORD='<password>' \
   SUPABASE_URL=https://vcowgdfmusjonkwajmeb.supabase.co SUPABASE_SECRET_KEY=<new secret key> \
   node scripts/copy-files-to-supabase.mjs
   ```
   Create a secret key just for this and delete it afterwards.
4. **Auth URLs:** in Authentication › URL Configuration set the Site URL to
   the live address.
5. **Build settings:** in the Cloudflare Worker's build settings, add the
   variables `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` (the values
   in `.env`; optional now, since `.env` is committed). Cloudflare keeps hosting the app's files; the Worker's
   own API and KV simply stop being used.
6. **Merge** the PR. The next deploy is the Supabase version.
7. Remove Cloudflare Access from the domain, if it is still there.

Keep the KV namespace for a few weeks as a fallback before deleting it.

Calendar is left out of the switch-over on purpose: the Microsoft 365 link and
the `.ics` feed will be redesigned later. The `calendar-feed` function is
deployed but nothing depends on it.
