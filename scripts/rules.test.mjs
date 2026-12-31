import test from 'node:test';
import assert from 'node:assert/strict';
import { canonicalGtin, normalizeContribution, processSubmission, shardKeyFor } from './lib.mjs';

const fresh = () => ({ products: new Map(), candidates: new Map() });
const item = (o) => normalizeContribution(o, { allowPrivilegedSource: true }).item;

test('canonical gtin and shard key', () => {
  assert.equal(canonicalGtin('6260000252173'), '6260000252173');
  assert.equal(canonicalGtin('6260000252174'), null);
  assert.equal(shardKeyFor('6260000252173'), '062600');
  assert.equal(shardKeyFor('01234565'), '000000');
});

test('longer verified name is never replaced by a shorter one', () => {
  const s = fresh();
  processSubmission(s, item({ gtin: '6260000252173', nameFa: 'نودل فوری با طعم مرغ شف‌هو ۶۵ گرم', source: 'irancode' }), { type: 'system', id: 'seed' });
  const r = processSubmission(s, item({ gtin: '6260000252173', nameFa: 'نودل', source: 'admin' }), { type: 'admin', id: 'owner' });
  // admin wins even when shorter (admin is the owner) — but a non-admin higher source cannot shorten
  assert.equal(r.action, 'updated');
  const s2 = fresh();
  processSubmission(s2, item({ gtin: '6260000252173', nameFa: 'نودل فوری با طعم مرغ شف‌هو ۶۵ گرم', source: 'irancode' }), { type: 'system', id: 'seed' });
  const r2 = processSubmission(s2, item({ gtin: '6260000252173', nameFa: 'نودل مرغ', source: 'irancode' }), { type: 'store', id: 'a' });
  assert.notEqual(s2.products.get('6260000252173').nameFa, 'نودل مرغ');
  assert.equal(r2.action, 'candidate');
});

test('higher trust source wins over manual', () => {
  const s = fresh();
  processSubmission(s, item({ gtin: '6260000252173', nameFa: 'نام دستی فروشگاه', source: 'manual' }), { type: 'store', id: 'a' });
  const r = processSubmission(s, item({ gtin: '6260000252173', nameFa: 'نام رسمی ایران کد کالا', source: 'irancode' }), { type: 'system', id: 'seed' });
  assert.equal(r.action, 'updated');
  assert.equal(s.products.get('6260000252173').nameFa, 'نام رسمی ایران کد کالا');
});

test('conflict needs 3 distinct store votes', () => {
  const s = fresh();
  const g = '6260000252173';
  processSubmission(s, item({ gtin: g, nameFa: 'نام اول کالا', source: 'manual' }), { type: 'store', id: 'seedstore' });
  const alt = item({ gtin: g, nameFa: 'نام دوم متفاوت کالا', source: 'manual' });
  assert.equal(processSubmission(s, alt, { type: 'store', id: 's1' }).action, 'candidate');
  assert.equal(processSubmission(s, alt, { type: 'store', id: 's1' }).action, 'candidate'); // same store, no extra vote
  assert.equal(processSubmission(s, alt, { type: 'store', id: 's2' }).action, 'candidate');
  assert.equal(s.products.get(g).nameFa, 'نام اول کالا');
  assert.equal(processSubmission(s, alt, { type: 'store', id: 's3' }).action, 'promoted');
  assert.equal(s.products.get(g).nameFa, 'نام دوم متفاوت کالا');
});

test('contributions reject commercial fields and privileged sources', () => {
  assert.equal(normalizeContribution({ gtin: '6260000252173', nameFa: 'کالا', price: 1000 }).ok, false);
  assert.equal(normalizeContribution({ gtin: '6260000252173', nameFa: '6260000252173' }).ok, false);
  const n = normalizeContribution({ gtin: '6260000252173', nameFa: 'کالای تست', source: 'admin' });
  assert.equal(n.ok, true);
  assert.equal(n.item.source, 'manual');
});
