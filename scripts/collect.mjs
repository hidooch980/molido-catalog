#!/usr/bin/env node
// Collects shop contributions into contributions/contributions.json from:
//   1. the contribution relay (Cloudflare Worker) GET /v1/export  (public product data only)
//   2. GitHub issues labelled "catalog-contribution" (owner-applied label = accepted for review)
// Contributions are untrusted input: allow-listed fields only, commercial fields rejected.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeContribution, sha256Hex } from './lib.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FILE = path.join(ROOT, 'contributions/contributions.json');
const RELAY = process.env.CATALOG_RELAY_URL || '';
const REPO = process.env.GITHUB_REPOSITORY || 'hidooch980/molido-catalog';
const TOKEN = process.env.GITHUB_TOKEN || '';

const db = existsSync(FILE) ? JSON.parse(await readFile(FILE, 'utf8')) : { items: [], rejected: [] };
db.items ??= [];
db.rejected ??= [];
const ignored = new Set((existsSync(path.join(ROOT, 'contributions/ignored.json')) ? JSON.parse(await readFile(path.join(ROOT, 'contributions/ignored.json'), 'utf8')).ids : []) ?? []);
const known = new Set([...db.items, ...db.rejected].map((i) => i.id).concat([...ignored]));
let added = 0, rejected = 0;
const pendingImages = [];

function ingest(entry) {
  const id = String(entry.id ?? '').slice(0, 120);
  if (id && known.has(id)) {
    // already collected earlier: still keep its photo if it was not saved as pending yet
    if (typeof entry.imageWebpBase64 === 'string' && db.items.some((i) => i.id === id)) {
      pendingImages.push({ id, gtin: db.items.find((i) => i.id === id).gtin, storeId: String(entry.storeId ?? 'anon').slice(0, 80), data: entry.imageWebpBase64 });
    }
    return;
  }
  if (!id) return;
  known.add(id);
  const n = normalizeContribution(entry);
  if (!n.ok) {
    db.rejected.push({ id, reason: n.reason });
    rejected++;
    return;
  }
  const { imageWebpBase64, ...clean } = n.item;
  db.items.push({ id, storeId: String(entry.storeId ?? 'anon').slice(0, 80), via: entry.via ?? 'unknown', receivedAt: entry.receivedAt ?? null, ...clean });
  if (typeof entry.imageWebpBase64 === 'string') pendingImages.push({ id, gtin: clean.gtin, storeId: String(entry.storeId ?? 'anon').slice(0, 80), data: entry.imageWebpBase64 });
  added++;
}

// 1. Relay
if (RELAY) {
  try {
    let cursor = '';
    for (let page = 0; page < 50; page++) {
      const res = await fetch(RELAY.replace(/\/+$/, '') + '/v1/export?cursor=' + encodeURIComponent(cursor), { headers: { accept: 'application/json' } });
      if (!res.ok) throw new Error('relay status ' + res.status);
      const data = await res.json();
      for (const it of Array.isArray(data.items) ? data.items : []) ingest({ ...it, via: 'relay' });
      if (!data.cursor || data.cursor === cursor || !(data.items ?? []).length) break;
      cursor = data.cursor;
    }
  } catch (e) {
    console.warn('relay fetch failed (will retry next run):', e instanceof Error ? e.message : e);
  }
}

// 2. Issues labelled catalog-contribution
try {
  const headers = { accept: 'application/vnd.github+json', 'user-agent': 'molido-catalog-build' };
  if (TOKEN) headers.authorization = 'Bearer ' + TOKEN;
  for (let page = 1; page <= 20; page++) {
    const res = await fetch('https://api.github.com/repos/' + REPO + '/issues?labels=catalog-contribution&state=all&per_page=100&page=' + page, { headers });
    if (!res.ok) throw new Error('issues status ' + res.status);
    const issues = await res.json();
    for (const issue of issues) {
      if (issue.pull_request) continue;
      const body = String(issue.body ?? '');
      const m = body.match(/\`\`\`json\s*([\s\S]*?)\`\`\`/) ?? body.match(/(\{[\s\S]*\}|\[[\s\S]*\])/);
      if (!m) continue;
      let parsed;
      try { parsed = JSON.parse(m[1]); } catch { continue; }
      const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed.items) ? parsed.items : [parsed];
      const storeId = (parsed && !Array.isArray(parsed) && parsed.storeId) ? String(parsed.storeId) : 'gh:' + (issue.user?.login ?? 'unknown');
      list.slice(0, 500).forEach((it, i) => ingest({ ...it, storeId: it.storeId ?? storeId, id: 'issue:' + issue.number + ':' + i + ':' + sha256Hex(JSON.stringify(it)).slice(0, 10), via: 'issue' }));
    }
    if (issues.length < 100) break;
  }
} catch (e) {
  console.warn('issue fetch failed:', e instanceof Error ? e.message : e);
}

// Shop photos are stored as pending and are NOT published until the owner approves them
// (move the entry into images/index.json with status "approved").
let pendingAdded = 0;
if (pendingImages.length) {
  const dir = path.join(ROOT, 'pending-images');
  await mkdir(dir, { recursive: true });
  const listPath = path.join(dir, 'pending.json');
  const list = existsSync(listPath) ? JSON.parse(await readFile(listPath, 'utf8')) : [];
  const knownPending = new Set(list.map((p) => p.id));
  const approved = existsSync(path.join(ROOT, 'images/index.json')) ? JSON.parse(await readFile(path.join(ROOT, 'images/index.json'), 'utf8')) : {};
  for (const p of pendingImages) {
    if (knownPending.has(p.id)) continue;
    const bytes = Buffer.from(p.data, 'base64');
    if (bytes.length < 12 || bytes.toString('ascii', 0, 4) !== 'RIFF' || bytes.toString('ascii', 8, 12) !== 'WEBP' || bytes.length > 60_000) continue;
    const file = p.gtin + '-' + sha256Hex(p.id).slice(0, 8) + '.webp';
    await writeFile(path.join(dir, file), bytes);
    list.push({ id: p.id, gtin: p.gtin, storeId: p.storeId, file, bytes: bytes.length, status: 'pending', productHasImage: Boolean(approved[p.gtin]) });
    pendingAdded++;
  }
  await writeFile(listPath, JSON.stringify(list, null, 1) + '\n');
}

db.items.sort((a, b) => a.id.localeCompare(b.id));
await mkdir(path.dirname(FILE), { recursive: true });
await writeFile(FILE, JSON.stringify(db, null, 1) + '\n');
console.log(JSON.stringify({ added, rejected, pendingImages: pendingAdded, total: db.items.length }));
