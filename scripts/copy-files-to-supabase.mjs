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
 * No password for the old app (you signed in through Cloudflare Access)? Read
 * the files straight out of KV instead, with Wrangler signed in to Cloudflare
 * (`npx wrangler login`):
 *
 *   OLD_KV_NAMESPACE=<KV namespace id from wrangler.jsonc> \
 *   SUPABASE_URL=… SUPABASE_SECRET_KEY=… node scripts/copy-files-to-supabase.mjs
 *
 * Delete the secret key in Supabase (Project Settings → API Keys) when done.
 */
import { execFileSync } from 'node:child_process';

const need = (name) => {
  const value = process.env[name];
  if (!value) {
    console.error(`Set ${name}. See the comment at the top of this script.`);
    process.exit(1);
  }
  return value.replace(/\/+$/, '');
};

const supabaseUrl = need('SUPABASE_URL');
const secret = need('SUPABASE_SECRET_KEY');
const BUCKET = 'attachments';

/* ---------- the old Worker, or its KV namespace directly ---------- */

/** Each source gives a list of { id } and a way to fetch one file's bytes. */
let files;
let download;

const namespace = process.env.OLD_KV_NAMESPACE;
if (namespace) {
  // Files live at <boardKey>:file:<id>; the team board's key is "board".
  const prefix = process.env.OLD_KV_PREFIX || 'board:file:';
  const wrangler = (args, encoding = 'utf8') =>
    execFileSync('npx', ['--yes', 'wrangler', 'kv', 'key', ...args, '--namespace-id', namespace, '--remote'], {
      encoding,
      maxBuffer: 64 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'inherit'],
    });
  const keys = JSON.parse(wrangler(['list', '--prefix', prefix]));
  files = keys.map((k) => ({ id: k.name.slice(prefix.length), key: k.name, type: k.metadata?.type }));
  download = async (file) => ({
    body: wrangler(['get', file.key], 'buffer'),
    type: file.type || 'application/octet-stream',
  });
} else {
  const oldUrl = need('OLD_URL');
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
          'use OLD_KV_NAMESPACE (see the top of this script) instead.',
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
  files = (await listed.json()).files ?? [];
  download = async (file) => {
    const res = await fetch(`${oldUrl}/api/files/${encodeURIComponent(file.id)}`, { headers: oldHeaders });
    if (!res.ok) throw new Error(`download ${res.status}`);
    return { body: await res.arrayBuffer(), type: res.headers.get('content-type') || 'application/octet-stream' };
  };
}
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
  let got;
  try {
    got = await download(file);
  } catch (err) {
    failed.push(`${file.id} (${err.message.split('\n')[0]})`);
    continue;
  }
  const { body, type } = got;
  const put = await storage(`object/${BUCKET}/files/${encodeURIComponent(file.id)}`, {
    method: 'POST',
    headers: { 'content-type': type, 'x-upsert': 'true' },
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
