#!/usr/bin/env node
/**
 * Copies every attachment and pasted image from the live Cloudflare Worker
 * into the Supabase Storage bucket, at files/<id>. Safe to run more than once:
 * files already in Storage are skipped.
 *
 * Run it on your own computer. It needs a Supabase *secret* key, so the key
 * stays in your terminal and is never committed or pasted anywhere:
 *
 *   OLD_URL=https://planner.example.com \
 *   OLD_EMAIL=you@example.com OLD_PASSWORD='…' \      (or OLD_TOKEN=<BOARD_TOKEN>)
 *   SUPABASE_URL=https://xxxx.supabase.co SUPABASE_SECRET_KEY=sb_secret_… \
 *   node scripts/copy-files-to-supabase.mjs
 *
 * Delete the secret key in Supabase (Project Settings → API Keys) when done.
 */
const need = (name) => {
  const value = process.env[name];
  if (!value) {
    console.error(`Set ${name}. See the comment at the top of this script.`);
    process.exit(1);
  }
  return value.replace(/\/+$/, '');
};

const oldUrl = need('OLD_URL');
const supabaseUrl = need('SUPABASE_URL');
const secret = need('SUPABASE_SECRET_KEY');
const BUCKET = 'attachments';

/* ---------- the old Worker ---------- */

// Either the board's BOARD_TOKEN (OLD_TOKEN), or an in-app login.
let bearer = process.env.OLD_TOKEN;
if (!bearer) {
  const login = await fetch(`${oldUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: need('OLD_EMAIL'), password: need('OLD_PASSWORD') }),
  });
  if (!login.ok || !(login.headers.get('content-type') ?? '').includes('json')) {
    console.error(
      `Couldn't sign in to ${oldUrl} (${login.status}). If Cloudflare Access is in front of it, ` +
        'use OLD_TOKEN=<the Worker\'s BOARD_TOKEN> instead of OLD_EMAIL/OLD_PASSWORD.',
    );
    process.exit(1);
  }
  bearer = (await login.json()).sessionToken;
}
const oldHeaders = { authorization: `Bearer ${bearer}`, 'x-workspace-id': 'default' };

const listed = await fetch(`${oldUrl}/api/files`, { headers: oldHeaders });
if (!listed.ok) {
  console.error(`Couldn't list files: ${listed.status} ${await listed.text()}`);
  process.exit(1);
}
const { files = [] } = await listed.json();
console.log(`${files.length} files on the old server.`);

/* ---------- Supabase Storage ---------- */

const storage = (path, init = {}) =>
  fetch(`${supabaseUrl}/storage/v1/${path}`, {
    ...init,
    headers: { apikey: secret, authorization: `Bearer ${secret}`, ...(init.headers ?? {}) },
  });

const existing = new Set();
for (let offset = 0; ; offset += 1000) {
  const res = await storage(`object/list/${BUCKET}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ prefix: 'files', limit: 1000, offset }),
  });
  if (!res.ok) {
    console.error(`Couldn't list Storage: ${res.status} ${await res.text()}`);
    process.exit(1);
  }
  const page = await res.json();
  for (const item of page) existing.add(item.name);
  if (page.length < 1000) break;
}

let copied = 0;
let skipped = 0;
const failed = [];
for (const file of files) {
  if (existing.has(file.id)) {
    skipped += 1;
    continue;
  }
  const res = await fetch(`${oldUrl}/api/files/${encodeURIComponent(file.id)}`, { headers: oldHeaders });
  if (!res.ok) {
    failed.push(`${file.id} (download ${res.status})`);
    continue;
  }
  const body = await res.arrayBuffer();
  const put = await storage(`object/${BUCKET}/files/${encodeURIComponent(file.id)}`, {
    method: 'POST',
    headers: { 'content-type': res.headers.get('content-type') || 'application/octet-stream', 'x-upsert': 'true' },
    body,
  });
  if (!put.ok) {
    failed.push(`${file.id} (upload ${put.status})`);
    continue;
  }
  copied += 1;
  process.stdout.write(`\rCopied ${copied}…`);
}

console.log(`\nDone: ${copied} copied, ${skipped} already there, ${failed.length} failed.`);
if (failed.length) console.log(failed.join('\n'));
