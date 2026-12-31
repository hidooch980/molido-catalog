#!/usr/bin/env node
// Downloads Open Food Facts / Open Beauty Facts / Open Products Facts front images
// (CC BY-SA, attribution kept) and stores small WebP thumbnails in images/<shard>/<gtin>.webp.
// Input: JSONL lines {gtin, code, folder, lang, rev, size, db} produced from the official daily exports.
import { readFile, writeFile, mkdir, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { shardKeyFor } from './lib.mjs';

const require = createRequire(process.env.SHARP_REQUIRE_FROM ?? import.meta.url);
const sharp = require('sharp');
const ROOT = path.resolve(new URL('..', import.meta.url).pathname);
const input = process.argv[2];
const HOSTS = { off: 'https://images.openfoodfacts.org', obf: 'https://images.openbeautyfacts.org', opf: 'https://images.openproductsfacts.org' };
const SOURCE = { off: 'Open Food Facts', obf: 'Open Beauty Facts', opf: 'Open Products Facts' };
const lines = (await readFile(input, 'utf8')).split('\n').filter(Boolean).map((l) => JSON.parse(l));
const indexPath = path.join(ROOT, 'images/index.json');
const index = existsSync(indexPath) ? JSON.parse(await readFile(indexPath, 'utf8')) : {};
let ok = 0, fail = 0, skip = 0;
const queue = [...lines];
async function worker() {
  while (queue.length) {
    const it = queue.shift();
    const shard = shardKeyFor(it.gtin);
    const out = path.join(ROOT, 'images', shard, `${it.gtin}.webp`);
    if (existsSync(out) && index[it.gtin]) { skip++; continue; }
    const url = `${HOSTS[it.db]}/images/products/${it.folder}/front_${it.lang}.${it.rev}.${it.size}.jpg`;
    try {
      const res = await fetch(url, { headers: { 'user-agent': 'MolidoCatalog/1.0 (https://github.com/hidooch980/molido-catalog)' } });
      if (!res.ok) { fail++; continue; }
      const buf = Buffer.from(await res.arrayBuffer());
      let q = 72, webp;
      for (;;) {
        webp = await sharp(buf).rotate().resize(256, 256, { fit: 'inside', withoutEnlargement: true }).webp({ quality: q }).toBuffer();
        if (webp.length <= 25 * 1024 || q <= 40) break;
        q -= 8;
      }
      await mkdir(path.dirname(out), { recursive: true });
      await writeFile(out, webp);
      index[it.gtin] = { path: `img/${shard}/${it.gtin}.webp`, source: SOURCE[it.db], license: 'CC BY-SA (Open Food Facts contributors)', sourceUrl: url, bytes: webp.length, status: 'approved' };
      ok++;
      await new Promise((r) => setTimeout(r, 150));
    } catch { fail++; }
  }
}
await Promise.all([worker(), worker(), worker()]);
await mkdir(path.join(ROOT, 'images'), { recursive: true });
const sorted = Object.fromEntries(Object.entries(index).sort());
await writeFile(indexPath, JSON.stringify(sorted, null, 1) + '\n');
console.log(JSON.stringify({ ok, fail, skip, total: Object.keys(index).length }));
