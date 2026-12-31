// Molido central catalog — shared normalization, trust and merge rules.
// Mirrors apps/catalog-server (conflict-engine.ts / normalize.ts) in the private store source.
import { createHash } from 'node:crypto';

export const SOURCE_TRUST_RANK = {
  admin: 100,
  irancode: 80,
  openfoodfacts: 60,
  openbeautyfacts: 60,
  openproductsfacts: 60,
  upcitemdb: 50,
  seed: 40,
  manual: 20,
};
export const SOURCES = Object.keys(SOURCE_TRUST_RANK);
export const VOTE_THRESHOLD = 3;
export const SHARD_PREFIX_LENGTH = 6;

const PERSIAN_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';

export function toAsciiDigits(value) {
  return String(value ?? '')
    .replace(/[۰-۹]/g, (d) => String(PERSIAN_DIGITS.indexOf(d)))
    .replace(/[٠-٩]/g, (d) => String(ARABIC_DIGITS.indexOf(d)));
}

export function normalizePersianText(value, maxLen = 240) {
  return String(value ?? '')
    .replace(/[يى]/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/ة/g, 'ه')
    .replace(/[\u0640\u064b-\u0652\u200f\u200e]/g, '')
    .replace(/\u200c{2,}/g, '\u200c')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

export function normalizeCompareKey(value) {
  if (!value) return '';
  return toAsciiDigits(normalizePersianText(value, 300))
    .replace(/\u200c/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function cleanOptionalText(value, maxLen) {
  if (typeof value !== 'string') return null;
  const n = normalizePersianText(value, maxLen);
  return n.length > 0 ? n : null;
}

export function isValidGtin(raw) {
  const digits = toAsciiDigits(raw).replace(/\D/g, '');
  if (![8, 12, 13, 14].includes(digits.length)) return false;
  let sum = 0;
  for (let i = digits.length - 2, w = 3; i >= 0; i--, w = w === 3 ? 1 : 3) sum += Number(digits[i]) * w;
  return (10 - (sum % 10)) % 10 === Number(digits[digits.length - 1]);
}

export function canonicalGtin(raw) {
  const digits = toAsciiDigits(raw).replace(/\D/g, '');
  if (!isValidGtin(digits)) return null;
  if (digits.length === 14 && digits.startsWith('0')) return digits.slice(1);
  if (digits.length === 12) return '0' + digits;
  return digits;
}

/** Shard key: canonical GTIN left-padded to 14 digits, first SHARD_PREFIX_LENGTH digits. */
export function shardKeyFor(gtin) {
  return gtin.padStart(14, '0').slice(0, SHARD_PREFIX_LENGTH);
}

export function gs1CountryFromGtin(gtin) {
  const digits = toAsciiDigits(gtin).replace(/\D/g, '');
  if (digits.length < 8) return null;
  const code = digits.length === 14 ? digits.slice(1) : digits.padStart(13, '0');
  const p3 = Number(code.slice(0, 3));
  if (Number.isNaN(p3)) return null;
  if (p3 === 626) return 'ایران';
  if (p3 >= 0 && p3 <= 19) return 'آمریکا و کانادا';
  if (p3 >= 30 && p3 <= 39) return 'آمریکا';
  if (p3 >= 60 && p3 <= 139) return 'آمریکا و کانادا';
  if (p3 >= 300 && p3 <= 379) return 'فرانسه';
  if (p3 === 380) return 'بلغارستان';
  if (p3 >= 400 && p3 <= 440) return 'آلمان';
  if ((p3 >= 450 && p3 <= 459) || (p3 >= 490 && p3 <= 499)) return 'ژاپن';
  if (p3 >= 460 && p3 <= 469) return 'روسیه';
  if (p3 === 471) return 'تایوان';
  if (p3 === 489) return 'هنگ‌کنگ';
  if (p3 >= 500 && p3 <= 509) return 'بریتانیا';
  if (p3 === 520 || p3 === 521) return 'یونان';
  if (p3 === 528) return 'لبنان';
  if (p3 === 529) return 'قبرس';
  if (p3 === 540 || (p3 >= 541 && p3 <= 549)) return 'بلژیک و لوکزامبورگ';
  if (p3 === 560) return 'پرتغال';
  if (p3 >= 570 && p3 <= 579) return 'دانمارک';
  if (p3 === 590) return 'لهستان';
  if (p3 === 599) return 'مجارستان';
  if (p3 === 600 || p3 === 601) return 'آفریقای جنوبی';
  if (p3 === 621) return 'سوریه';
  if (p3 === 622) return 'مصر';
  if (p3 === 625) return 'اردن';
  if (p3 === 627) return 'کویت';
  if (p3 === 628) return 'عربستان';
  if (p3 === 629) return 'امارات';
  if (p3 >= 640 && p3 <= 649) return 'فنلاند';
  if (p3 >= 690 && p3 <= 699) return 'چین';
  if (p3 >= 700 && p3 <= 709) return 'نروژ';
  if (p3 >= 730 && p3 <= 739) return 'سوئد';
  if (p3 === 750) return 'مکزیک';
  if (p3 >= 760 && p3 <= 769) return 'سوئیس';
  if (p3 >= 789 && p3 <= 790) return 'برزیل';
  if (p3 >= 800 && p3 <= 839) return 'ایتالیا';
  if (p3 >= 840 && p3 <= 849) return 'اسپانیا';
  if (p3 >= 868 && p3 <= 869) return 'ترکیه';
  if (p3 >= 870 && p3 <= 879) return 'هلند';
  if (p3 === 880) return 'کره جنوبی';
  if (p3 === 885) return 'تایلند';
  if (p3 === 888) return 'سنگاپور';
  if (p3 === 890) return 'هند';
  if (p3 === 893) return 'ویتنام';
  if (p3 === 896) return 'پاکستان';
  if (p3 === 899) return 'اندونزی';
  if (p3 >= 900 && p3 <= 919) return 'اتریش';
  if (p3 >= 930 && p3 <= 939) return 'استرالیا';
  if (p3 >= 940 && p3 <= 949) return 'نیوزیلند';
  if (p3 === 955) return 'مالزی';
  return null;
}

export function sanitizeImageUrl(raw) {
  if (typeof raw !== 'string') return null;
  const t = raw.trim();
  if (!t || t.length > 512) return null;
  try {
    const u = new URL(t);
    if (u.protocol !== 'https:') return null;
    const h = u.hostname.toLowerCase();
    if (h === 'localhost' || h === '127.0.0.1' || h.startsWith('10.') || h.startsWith('192.168.') || h.endsWith('.local')) return null;
    return u.toString();
  } catch { return null; }
}

export const FORBIDDEN_COMMERCIAL_FIELDS = [
  'price', 'pricerial', 'saleprice', 'purchaseprice', 'costprice', 'costrial', 'buyprice', 'sellprice',
  'stock', 'stockqty', 'quantityonhand', 'inventory', 'qty',
  'sales', 'salescount', 'revenue', 'profit',
  'customer', 'customername', 'customerphone', 'customerid', 'supplierprice', 'supplier',
  'phone', 'mobile', 'address', 'storename', 'shopname',
];

export function findForbiddenFields(payload) {
  if (!payload || typeof payload !== 'object') return [];
  const set = new Set(FORBIDDEN_COMMERCIAL_FIELDS);
  return Object.keys(payload).filter((k) => set.has(k.toLowerCase()));
}

export function sha256Hex(input) {
  return createHash('sha256').update(input).digest('hex');
}

export function candidatePayloadHash(i) {
  return sha256Hex([
    normalizeCompareKey(i.nameFa), normalizeCompareKey(i.originalName),
    normalizeCompareKey(i.brand), normalizeCompareKey(i.unit), normalizeCompareKey(i.category),
  ].join('|'));
}

export function isVerifiedSource(source) {
  return source === 'admin' || source === 'irancode';
}

export function mapEnrichedSource(raw) {
  const s = String(raw ?? '').toLowerCase();
  if (s.includes('irancode') || s.includes('ایران‌کد')) return 'irancode';
  if (s.includes('beauty')) return 'openbeautyfacts';
  if (s.includes('products')) return 'openproductsfacts';
  if (s.includes('food') || s === 'off') return 'openfoodfacts';
  return 'seed';
}

/** Allowed fields in a contribution item. Anything else is dropped (privacy by allow-list). */
export const CONTRIBUTION_FIELDS = ['gtin', 'barcode', 'nameFa', 'originalName', 'brand', 'unit', 'category', 'country', 'iranCode', 'imageUrl', 'source'];

/**
 * Validate + normalize one contribution item. Returns { ok, item } or { ok:false, reason }.
 */
export function normalizeContribution(raw, { allowPrivilegedSource = false } = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, reason: 'not_object' };
  const forbidden = findForbiddenFields(raw);
  if (forbidden.length) return { ok: false, reason: 'commercial_fields:' + forbidden.join(',') };
  const gtin = canonicalGtin(String(raw.gtin ?? raw.barcode ?? ''));
  if (!gtin) return { ok: false, reason: 'invalid_gtin' };
  const nameFa = normalizePersianText(raw.nameFa ?? raw.name ?? '', 240);
  if (nameFa.length < 2) return { ok: false, reason: 'missing_name' };
  if (!/[\p{L}]/u.test(nameFa)) return { ok: false, reason: 'name_without_letters' };
  if (/^[\d\s]+$/.test(nameFa) || nameFa.replace(/\D/g, '') === gtin) return { ok: false, reason: 'name_is_barcode' };
  let source = typeof raw.source === 'string' ? raw.source.toLowerCase().trim() : 'manual';
  if (!SOURCES.includes(source)) source = 'manual';
  // Shops can only claim open-data or manual sources; admin/irancode/seed are reserved for the owner.
  if (!allowPrivilegedSource && ['admin', 'seed'].includes(source)) source = 'manual';
  if (!allowPrivilegedSource && source === 'irancode') source = 'manual';
  const iranCodeRaw = cleanOptionalText(raw.iranCode, 16);
  return {
    ok: true,
    item: {
      gtin,
      nameFa,
      originalName: cleanOptionalText(raw.originalName, 240),
      brand: cleanOptionalText(raw.brand, 120),
      unit: cleanOptionalText(raw.unit, 60),
      category: cleanOptionalText(raw.category, 140),
      country: cleanOptionalText(raw.country, 80) ?? gs1CountryFromGtin(gtin),
      iranCode: iranCodeRaw && /^\d{8,16}$/.test(iranCodeRaw) ? iranCodeRaw : null,
      imageUrl: sanitizeImageUrl(raw.imageUrl),
      source,
    },
  };
}

function pickNameFa(existing, incomingNameFa, incomingSource) {
  const same = normalizeCompareKey(existing.nameFa) === normalizeCompareKey(incomingNameFa);
  if (same) {
    if (incomingNameFa.length > existing.nameFa.length) return { nameFa: incomingNameFa, replaced: true, conflict: false };
    return { nameFa: existing.nameFa, replaced: false, conflict: false };
  }
  if (incomingSource === 'admin') return { nameFa: incomingNameFa, replaced: true, conflict: false };
  if (existing.verified && incomingNameFa.length < existing.nameFa.length) {
    return { nameFa: existing.nameFa, replaced: false, conflict: true };
  }
  if (SOURCE_TRUST_RANK[incomingSource] > SOURCE_TRUST_RANK[existing.source]) {
    return { nameFa: incomingNameFa, replaced: true, conflict: false };
  }
  return { nameFa: existing.nameFa, replaced: false, conflict: true };
}

function mergeBlankFields(existing, incoming, preferIncoming) {
  const pick = (cur, inc) => {
    if (!inc) return cur ?? null;
    if (!cur) return inc;
    if (preferIncoming && inc.length >= cur.length) return inc;
    return cur;
  };
  const merged = {
    originalName: pick(existing.originalName, incoming.originalName),
    brand: pick(existing.brand, incoming.brand),
    unit: pick(existing.unit, incoming.unit),
    category: pick(existing.category, incoming.category),
    country: pick(existing.country, incoming.country),
    iranCode: pick(existing.iranCode, incoming.iranCode),
    imageUrl: pick(existing.imageUrl, incoming.imageUrl),
  };
  const changed = Object.keys(merged).some((k) => merged[k] !== (existing[k] ?? null));
  return { merged, changed };
}

/**
 * In-memory catalog state: products Map, candidates Map (key gtin|hash).
 * actor: { type: 'store'|'admin'|'system', id }
 */
export function processSubmission(state, input, actor, opts = {}) {
  const voteThreshold = Math.max(2, opts.voteThreshold ?? VOTE_THRESHOLD);
  const gtin = input.gtin;
  const source = input.source;
  const existing = state.products.get(gtin);

  if (!existing) {
    const created = {
      gtin, nameFa: input.nameFa, originalName: input.originalName, brand: input.brand, unit: input.unit,
      category: input.category, country: input.country, iranCode: input.iranCode, imageUrl: input.imageUrl,
      source, verified: isVerifiedSource(source), locked: false,
    };
    state.products.set(gtin, created);
    return { action: 'created', product: created };
  }

  if (existing.locked && actor.type !== 'admin') return { action: 'ignored_locked', product: existing };

  const nameDecision = pickNameFa(existing, input.nameFa, source);
  const preferIncoming = actor.type === 'admin' || SOURCE_TRUST_RANK[source] > SOURCE_TRUST_RANK[existing.source];
  const fieldMerge = mergeBlankFields(existing, input, preferIncoming);

  if (!nameDecision.conflict) {
    if (!nameDecision.replaced && !fieldMerge.changed) return { action: 'unchanged', product: existing };
    const updated = {
      ...existing,
      nameFa: nameDecision.nameFa,
      ...fieldMerge.merged,
      source: preferIncoming ? source : existing.source,
      verified: existing.verified || isVerifiedSource(source),
    };
    state.products.set(gtin, updated);
    return { action: nameDecision.replaced ? 'updated' : 'merged', product: updated };
  }

  let current = existing;
  if (fieldMerge.changed) {
    current = { ...existing, ...fieldMerge.merged };
    state.products.set(gtin, current);
  }

  const pHash = candidatePayloadHash(input);
  const key = gtin + '|' + pHash;
  const cand = state.candidates.get(key) ?? {
    gtin, payloadHash: pHash, nameFa: input.nameFa, originalName: input.originalName, brand: input.brand,
    unit: input.unit, category: input.category, country: input.country, iranCode: input.iranCode,
    imageUrl: input.imageUrl, source, voters: [], status: 'pending',
  };
  const voters = new Set(cand.voters);
  voters.add(actor.id);
  cand.voters = Array.from(voters).sort();
  cand.votes = cand.voters.length;
  state.candidates.set(key, cand);

  const canPromote = cand.votes >= voteThreshold && cand.status === 'pending'
    && !(current.verified && input.nameFa.length < current.nameFa.length);

  if (canPromote) {
    const promoted = {
      ...current,
      nameFa: cand.nameFa,
      originalName: cand.originalName ?? current.originalName,
      brand: cand.brand ?? current.brand,
      unit: cand.unit ?? current.unit,
      category: cand.category ?? current.category,
      country: cand.country ?? current.country,
      iranCode: cand.iranCode ?? current.iranCode,
      imageUrl: cand.imageUrl ?? current.imageUrl,
      source: SOURCE_TRUST_RANK[cand.source] >= SOURCE_TRUST_RANK[current.source] ? cand.source : current.source,
      verified: true,
    };
    state.products.set(gtin, promoted);
    cand.status = 'promoted';
    return { action: 'promoted', product: promoted, candidate: cand };
  }
  return { action: 'candidate', product: current, candidate: cand };
}
