// Supabase Edge Function: invite someone to the planner by email.
//
// POST { email, name?, role: 'staff' | 'client', clientId? }
// Only a signed-in staff member may call it. Sends Supabase's invite email,
// then sets the new person's role and, for a client login, which client they
// belong to. Sign-ups are off in the project, so this is the only way in.
//
// Deploy: supabase functions deploy invite-user
// (SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY are provided
// to Edge Functions automatically; nothing to configure.)
import { createClient } from 'npm:@supabase/supabase-js@2';

const cors = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, x-client-info, apikey, content-type',
  'access-control-allow-methods': 'POST, OPTIONS',
};

const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'content-type': 'application/json' } });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
  if (req.method !== 'POST') return reply({ error: 'method-not-allowed' }, 405);

  const url = Deno.env.get('SUPABASE_URL')!;
  const asCaller = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { authorization: req.headers.get('authorization') ?? '' } },
  });
  const { data: who } = await asCaller.auth.getUser();
  if (!who.user) return reply({ error: 'Sign in first.' }, 401);
  const { data: isStaff } = await asCaller.rpc('is_staff');
  if (isStaff !== true) return reply({ error: 'Only staff can invite people.' }, 403);

  let body: { email?: string; name?: string; role?: string; clientId?: string | null };
  try {
    body = await req.json();
  } catch {
    return reply({ error: 'Bad request.' }, 400);
  }
  const email = (body.email ?? '').trim().toLowerCase();
  const role = body.role === 'staff' ? 'staff' : 'client';
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return reply({ error: 'That email address looks wrong.' }, 400);
  if (role === 'client' && !body.clientId) return reply({ error: 'Pick which client they belong to.' }, 400);

  const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false },
  });

  // Invite, or find the person if they already have a login.
  const redirectTo = req.headers.get('origin') ?? undefined;
  let userId: string | null = null;
  const invited = await admin.auth.admin.inviteUserByEmail(email, {
    data: { name: body.name ?? '' },
    redirectTo,
  });
  if (invited.data.user) {
    userId = invited.data.user.id;
  } else {
    for (let page = 1; page <= 20 && !userId; page++) {
      const { data } = await admin.auth.admin.listUsers({ page, perPage: 200 });
      userId = data.users.find((u) => u.email?.toLowerCase() === email)?.id ?? null;
      if (data.users.length < 200) break;
    }
    if (!userId) return reply({ error: invited.error?.message ?? 'Could not invite.' }, 400);
  }

  const { data: existing } = await admin.from('profiles').select('role').eq('id', userId).maybeSingle();
  // Never demote staff by inviting them as a client.
  const finalRole = existing?.role === 'staff' ? 'staff' : role;
  const { error: profileError } = await admin.from('profiles').upsert({
    id: userId,
    role: finalRole,
    ...(body.name ? { display_name: body.name } : {}),
  });
  if (profileError) return reply({ error: profileError.message }, 500);

  if (role === 'client' && body.clientId) {
    const { error } = await admin
      .from('client_members')
      .upsert({ client_id: body.clientId, user_id: userId }, { onConflict: 'client_id,user_id' });
    if (error) return reply({ error: error.message }, 500);
  }

  return reply({ ok: true, userId, alreadyHadLogin: !invited.data.user });
});
