#!/usr/bin/env node
// Builds the static sharded catalog (docs/) from source data + contributions.
// Deterministic: same inputs => same output (version only bumps when content changes).
import { readFile, writeFile, readdir, mkdir, rm, cp } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  canonicalGtin, cleanOptionalText, gs1CountryFromGtin, isVerifiedSource, mapEnrichedSource,
  normalizeContribution, normalizePersianText, processSubmission, sha256Hex, shardKeyFor,
  SHARD_PREFIX_LENGTH, SOURCE_TRUST_RANK,
} from './lib.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'docs');
const checkOnly = process.argv.includes('--check');

async function readJson(p, fallback) {
  if (!existsSync(p)) return fallback;
  return JSON.parse(await readFile(p, 'utf8'));
}

function parseEnriched(raw) {
  const start = raw.indexOf('ENRICHED_GOODS');
  const b0 = raw.indexOf('{', start);
  const b1 = raw.lastIndexOf('}');
  return JSON.parse(raw.slice(b0, b1 + 1).replace(/,\s*}/g, '}'));
}

function parseIranCodeBank(raw) {
  const joined = [...raw.matchAll(/'([^']*)'/g)].map((m) => m[1]).join('');
  const map = new Map();
  for (const m of joined.matchAll(/(\d{1,16}):(626\d{10})/g)) {
    const g = canonicalGtin(m[2]);
    if (g && !map.has(g)) map.set(g, m[1]);
  }
  return map;
}

function parseCsv(text) {
  const rows = [];
  let row = [], field = '', q = false;
  const s = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '"') { if (s[i + 1] === '"') { field += '"'; i++; } else q = false; }
      else field += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  const [head, ...body] = rows;
  return body.filter((r) => r.length > 1).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
}

const state = { products: new Map(), candidates: new Map() };
const stats = { seed: 0, seedSkipped: 0, csvAdded: 0, contributions: 0, rejected: 0, actions: {} };
const bump = (a) => { stats.actions[a] = (stats.actions[a] ?? 0) + 1; };

// 1. Seed: enriched-goods (open data names) + Iran Code product-code mapping
const enriched = parseEnriched(await readFile(path.join(ROOT, 'source/enriched-goods.data.ts'), 'utf8'));
const bank = parseIranCodeBank(await readFile(path.join(ROOT, 'source/irancode-code-barcode-bank.ts'), 'utf8'));
for (const [rawBarcode, item] of Object.entries(enriched)) {
  const gtin = canonicalGtin(rawBarcode);
  const nameFa = normalizePersianText(item.nameFa || '', 240);
  if (!gtin || nameFa.length < 2 || item.nameFaState === 'pending') { stats.seedSkipped++; continue; }
  const category = [item.category, item.subcategory].map((c) => cleanOptionalText(c, 70)).filter(Boolean).join(' / ') || null;
  const source = mapEnrichedSource(item.source);
  const r = processSubmission(state, {
    gtin, nameFa,
    originalName: cleanOptionalText(item.name, 240),
    brand: cleanOptionalText(item.brandFa || item.brand, 120),
    unit: cleanOptionalText(item.unit, 60),
    category,
    country: gs1CountryFromGtin(gtin),
    iranCode: bank.get(gtin) ?? null,
    imageUrl: null,
    source,
  }, { type: 'system', id: 'catalog-seed' });
  bump('seed_' + r.action);
  stats.seed++;
}

// 2. Seed: Iran Code names report (named rows only)
const csvPath = path.join(ROOT, 'source/irancode-names-report.csv');
if (existsSync(csvPath)) {
  for (const row of parseCsv(await readFile(csvPath, 'utf8'))) {
    const gtin = canonicalGtin(row.barcode ?? '');
    const nameFa = normalizePersianText(row.nameFa ?? '', 240);
    if (!gtin || nameFa.length < 2) continue;
    if (!state.products.has(gtin)) stats.csvAdded++;
    const src = mapEnrichedSource(row.source);
    const r = processSubmission(state, {
      gtin, nameFa, originalName: null, brand: cleanOptionalText(row.brandFa, 120), unit: null,
      category: cleanOptionalText(row.category, 140), country: gs1CountryFromGtin(gtin),
      iranCode: bank.get(gtin) ?? null, imageUrl: null, source: src === 'seed' ? 'seed' : src,
    }, { type: 'system', id: 'catalog-seed' });
    bump('csv_' + r.action);
  }
}

// 3. Owner overrides (admin): source/admin-overrides.json [{gtin, nameFa?, ..., locked?, delete?}]
const overrides = await readJson(path.join(ROOT, 'source/admin-overrides.json'), []);
for (const o of overrides) {
  const gtin = canonicalGtin(String(o.gtin ?? o.barcode ?? ''));
  if (!gtin) continue;
  if (o.delete) { state.products.delete(gtin); continue; }
  const existing = state.products.get(gtin);
  if (o.nameFa || !existing) {
    const n = normalizeContribution({ ...existing, ...o, gtin, source: 'admin' }, { allowPrivilegedSource: true });
    if (n.ok) {
      if (existing) state.products.set(gtin, { ...existing, locked: false });
      processSubmission(state, { ...n.item, source: 'admin' }, { type: 'admin', id: 'owner' });
    }
  }
  const p = state.products.get(gtin);
  if (p && typeof o.locked === 'boolean') p.locked = o.locked;
  if (p && o.verified === true) p.verified = true;
}

// 4. Contributions (relay export, inbox files, accepted issues) in stable order
const contrib = await readJson(path.join(ROOT, 'contributions/contributions.json'), { items: [] });
const inboxDir = path.join(ROOT, 'inbox');
const inboxItems = [];
if (existsSync(inboxDir)) {
  for (const f of (await readdir(inboxDir)).filter((f) => f.endsWith('.json')).sort()) {
    const data = await readJson(path.join(inboxDir, f), null);
    const list = Array.isArray(data) ? data : Array.isArray(data?.items) ? data.items : data ? [data] : [];
    for (const it of list) inboxItems.push({ ...it, id: it.id ?? 'inbox:' + f + ':' + sha256Hex(JSON.stringify(it)).slice(0, 12) });
  }
}
const ignoredIds = new Set((await readJson(path.join(ROOT, 'contributions/ignored.json'), { ids: [] })).ids ?? []);
const all = [...(contrib.items ?? []), ...inboxItems].filter((c) => !ignoredIds.has(String(c.id ?? '')));
const seenIds = new Set();
for (const c of all) {
  const id = String(c.id ?? sha256Hex(JSON.stringify(c)));
  if (seenIds.has(id)) continue;
  seenIds.add(id);
  const n = normalizeContribution(c, { allowPrivilegedSource: c.trusted === true });
  if (!n.ok) { stats.rejected++; continue; }
  const voter = String(c.storeId ?? c.voter ?? 'anon').slice(0, 80);
  const r = processSubmission(state, n.item, { type: c.trusted === true ? 'admin' : 'store', id: voter });
  bump('contrib_' + r.action);
  stats.contributions++;
}

// 4b. Images: approved thumbnails from images/index.json (Open Facts CC BY-SA or approved shop photos)
const imageIndex = await readJson(path.join(ROOT, 'images/index.json'), {});
let imageCount = 0;
for (const [gtin, img] of Object.entries(imageIndex)) {
  const p = state.products.get(gtin);
  if (!p || img.status !== 'approved') continue;
  if (!existsSync(path.join(ROOT, 'images', shardKeyFor(gtin), gtin + '.webp'))) continue;
  p.image = 'img/' + shardKeyFor(gtin) + '/' + gtin + '.webp';
  p.imageSource = img.source ?? null;
  p.imageLicense = img.license ?? null;
  imageCount++;
}

// 5. Write shards
const shards = new Map();
for (const p of [...state.products.values()].sort((a, b) => a.gtin.localeCompare(b.gtin))) {
  const k = shardKeyFor(p.gtin);
  if (!shards.has(k)) shards.set(k, {});
  shards.get(k)[p.gtin] = {
    gtin: p.gtin,
    nameFa: p.nameFa,
    originalName: p.originalName ?? null,
    brand: p.brand ?? null,
    unit: p.unit ?? null,
    category: p.category ?? null,
    country: p.country ?? null,
    iranCode: p.iranCode ?? null,
    ...(p.image ? { image: p.image, imageSource: p.imageSource ?? null, imageLicense: p.imageLicense ?? null } : {}),
    source: p.source,
    verified: Boolean(p.verified),
    ...(p.locked ? { locked: true } : {}),
  };
}

const shardIndex = {};
const files = new Map();
for (const [k, products] of [...shards.entries()].sort()) {
  const body = JSON.stringify({ shard: k, products });
  files.set('data/' + k + '.json', body);
  shardIndex[k] = { count: Object.keys(products).length, sha256: sha256Hex(body), bytes: Buffer.byteLength(body) };
}
const pendingCandidates = [...state.candidates.values()].filter((c) => c.status === 'pending')
  .map(({ voters, ...c }) => ({ ...c, votes: voters.length }))
  .sort((a, b) => (a.gtin + a.payloadHash).localeCompare(b.gtin + b.payloadHash));
files.set('candidates.json', JSON.stringify({ threshold: 3, items: pendingCandidates }));

const contentHash = sha256Hex([...files.entries()].map(([f, b]) => f + ':' + sha256Hex(b)).join('\n'));
const prev = await readJson(path.join(OUT, 'index.json'), null);
const version = prev ? (prev.contentHash === contentHash ? prev.version : prev.version + 1) : 1;
const generatedAt = prev && prev.contentHash === contentHash ? prev.generatedAt : new Date().toISOString();
const productCount = state.products.size;
const iranian = [...state.products.keys()].filter((g) => g.padStart(13, '0').startsWith('626')).length;
const index = {
  schema: 1,
  name: 'molido-catalog',
  version,
  generatedAt,
  contentHash,
  productCount,
  iranianProductCount: iranian,
  shardPrefixLength: SHARD_PREFIX_LENGTH,
  shardRule: 'canonical GTIN left-padded to 14 digits, first 6 digits',
  trustOrder: ['admin', 'irancode', 'openfoodfacts/openbeautyfacts/openproductsfacts', 'upcitemdb', 'seed', 'manual'],
  mirrors: [
    'https://hidooch980.github.io/molido-catalog/',
    'https://cdn.jsdelivr.net/gh/hidooch980/molido-catalog@gh-pages/',
    'https://fastly.jsdelivr.net/gh/hidooch980/molido-catalog@gh-pages/',
    'https://raw.githubusercontent.com/hidooch980/molido-catalog/gh-pages/',
  ],
  shards: shardIndex,
};
files.set('index.json', JSON.stringify(index, null, 1));

if (checkOnly) {
  console.log(JSON.stringify({ version, productCount, iranian, images: imageCount, shards: shards.size, stats }, null, 1));
  process.exit(0);
}

await mkdir(path.join(OUT, 'data'), { recursive: true });
for (const f of existsSync(path.join(OUT, 'data')) ? await readdir(path.join(OUT, 'data')) : []) {
  if (!files.has('data/' + f)) await rm(path.join(OUT, 'data', f));
}
for (const [f, b] of files) await writeFile(path.join(OUT, f), b);
// copy approved image thumbnails
await rm(path.join(OUT, 'img'), { recursive: true, force: true });
if (existsSync(path.join(ROOT, 'images'))) {
  for (const [gtin, img] of Object.entries(imageIndex)) {
    if (img.status !== 'approved' || !state.products.has(gtin)) continue;
    const shard = shardKeyFor(gtin);
    const src = path.join(ROOT, 'images', shard, gtin + '.webp');
    if (!existsSync(src)) continue;
    await mkdir(path.join(OUT, 'img', shard), { recursive: true });
    await cp(src, path.join(OUT, 'img', shard, gtin + '.webp'));
  }
}
await writeFile(path.join(OUT, '.nojekyll'), '');
console.log(JSON.stringify({ version, productCount, iranian, shards: shards.size, pendingCandidates: pendingCandidates.length, stats }));
