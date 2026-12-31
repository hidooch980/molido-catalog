# Molido Catalog — بانک مرکزی کالای مولیدو (نسخهٔ گیت‌هاب)

کاتالوگ عمومی مشخصات کالا برای «مولیدو فروشگاه». فقط دادهٔ عمومی کالا نگهداری می‌شود:
بارکد (GTIN)، نام فارسی، نام اصلی، برند، واحد، دسته‌بندی، کشور، کد ایران‌کد، منبع و سطح تأیید.
**قیمت، موجودی، فروش، مشتری و هر دادهٔ فروشگاهی هرگز پذیرفته یا منتشر نمی‌شود.**

## نشانی‌ها (به ترتیب اولویت برنامه)

1. GitHub Pages: https://hidooch980.github.io/molido-catalog/
2. jsDelivr: https://cdn.jsdelivr.net/gh/hidooch980/molido-catalog@gh-pages/
3. jsDelivr (Fastly): https://fastly.jsdelivr.net/gh/hidooch980/molido-catalog@gh-pages/
4. raw: https://raw.githubusercontent.com/hidooch980/molido-catalog/gh-pages/

- `index.json` — نسخه، تعداد کالا، فهرست shardها و sha256 هر کدام
- `data/<shard>.json` — shard: GTIN استاندارد که از چپ تا ۱۴ رقم با صفر پر شده، ۶ رقم اول
- `candidates.json` — نام‌های متعارض در انتظار ۳ رأی از فروشگاه‌های مجزا

نمونه: بارکد `6260000252173` → `0626000252173` → shard `062600` → `data/062600.json`.

## ساخت و قوانین ادغام

ورک‌فلوی `.github/workflows/build.yml` (روی push، issue برچسب‌دار، هر ساعت و دستی):
1. `scripts/collect.mjs` سهم فروشگاه‌ها را از relay و issueهای دارای برچسب `catalog-contribution` جمع می‌کند.
2. `scripts/build.mjs` از `source/` + `contributions/` + `inbox/` + `source/admin-overrides.json` shardها را می‌سازد و در شاخهٔ `gh-pages` منتشر می‌کند.

قوانین (همان سرور کاتالوگ):
- رتبهٔ اعتماد: admin > irancode > openfoodfacts/openbeautyfacts/openproductsfacts > upcitemdb > seed > manual
- نام تأییدشدهٔ بلندتر هرگز با نام کوتاه‌تر جایگزین نمی‌شود (به‌جز ویرایش admin).
- نام متعارض با رتبهٔ برابر یا پایین‌تر فقط وقتی جایگزین می‌شود که ۳ فروشگاه مجزا همان مقدار را بفرستند.
- سهم فروشگاه‌ها نمی‌تواند منبع admin/irancode/seed ادعا کند.

## فرستادن سهم (فروشگاه‌ها)

- خودکار: برنامهٔ فروشگاه صف ارسال (outbox) را به relay می‌فرستد.
- دستی: فایل JSON شامل `[{ "gtin": "...", "nameFa": "...", "brand": "..." }]` را در `inbox/` قرار دهید یا issue با برچسب `catalog-contribution` و بلوک json بسازید.
