#!/usr/bin/env python3
"""Generate crawlable pages from list.json: list.html, sitemap.xml, and the
static product-area list inside index.html (between SEO:AREAS markers).

  python3 tools/build_seo.py
"""
import html
import json
import os
import re
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SITE = "https://agletoai.github.io/blue-bag-checker/"
esc = html.escape


def fmt(no):
    return f"{no[:3]}.{no[3:6]}.{no[6:]}" if len(no) == 8 else no


def main():
    data = json.load(open(os.path.join(ROOT, "list.json"), encoding="utf-8"))
    areas, items = data["areas"], data["items"]
    today = time.strftime("%Y-%m-%d")

    # 1. Area list inside index.html
    idx_path = os.path.join(ROOT, "index.html")
    idx = open(idx_path, encoding="utf-8").read()
    area_html = ", ".join(esc(a["name"]) for a in areas.values())
    idx = re.sub(r"(<!--SEO:AREAS-->).*?(<!--/SEO:AREAS-->)", lambda m: m.group(1) + area_html + m.group(2), idx, flags=re.S)
    idx = re.sub(r"(<!--SEO:COUNTS-->).*?(<!--/SEO:COUNTS-->)",
                 lambda m: m.group(1) + f"{len(areas)} product areas and {len(items)} individually listed products" + m.group(2), idx, flags=re.S)
    open(idx_path, "w", encoding="utf-8").write(idx)

    # 2. list.html
    area_rows = "\n".join(
        f"<tr><td>{esc(k)}</td><td>{esc(a['name'])}</td><td>{esc(a['range'])}</td></tr>" for k, a in areas.items())
    item_rows = []
    for no, it in sorted(items.items(), key=lambda kv: (kv[1].get("pdfArea", ""), kv[1].get("name") or kv[1]["pdfName"])):
        name = f"{it['name']} {it.get('type') or ''}".strip() if it.get("name") else it["pdfName"]
        price = f"£{it['price']:g}" if it.get("price") is not None else ""
        item_rows.append(
            f"<tr><td>{fmt(no)}</td><td>{esc(name)}</td><td>{esc(it.get('measure') or '')}</td><td>{price}</td><td>{esc(it.get('pdfArea', ''))}</td></tr>")
    page = f"""<!doctype html>
<html lang="en-GB">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>IKEA Blue Bag Offer Eligible Items List – Fill Your FRAKTA Bag 50% Off (UK, 5–6 Dec 2026)</title>
<meta name="description" content="Full list of items eligible for the IKEA UK Family Blue Bag (Fill your FRAKTA bag) offer on 5–6 December 2026: {len(areas)} product areas and {len(items)} named products, 50% off up to £50.">
<link rel="canonical" href="{SITE}list.html">
<meta name="theme-color" content="#161a22">
<link rel="icon" href="icon.svg" type="image/svg+xml">
<meta property="og:type" content="website">
<meta property="og:title" content="IKEA Blue Bag offer – full eligible items list (UK)">
<meta property="og:description" content="Every product area and named product in the IKEA UK Fill your FRAKTA bag 50% off offer, 5–6 Dec 2026. Free scanner included.">
<meta property="og:url" content="{SITE}list.html">
<meta property="og:image" content="{SITE}og.png">
<meta name="twitter:card" content="summary_large_image">
<style>
:root {{ --bg:#f5f6f8; --card:#fff; --fg:#15171a; --muted:#5d6470; --line:#e1e4e8; --accent:#5b4bdb; }}
@media (prefers-color-scheme: dark) {{ :root {{ --bg:#0f1114; --card:#1a1d22; --fg:#eceef1; --muted:#9aa2ad; --line:#2b3038; --accent:#a59bff; }} }}
body {{ margin:0; background:var(--bg); color:var(--fg); font:16px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif; }}
header {{ background:#161a22; color:#fff; padding:14px 16px; }}
header a {{ color:#fff; font-weight:700; text-decoration:none; }}
main {{ max-width:900px; margin:0 auto; padding:8px 16px 40px; }}
h1 {{ font-size:24px; line-height:1.25; }} h2 {{ font-size:19px; margin-top:28px; }}
a {{ color:var(--accent); }}
.cta {{ display:inline-block; background:var(--accent); color:#fff; padding:12px 18px; border-radius:12px; font-weight:700; text-decoration:none; }}
@media (prefers-color-scheme: dark) {{ .cta {{ color:#14112e; }} }}
.tbl {{ overflow-x:auto; background:var(--card); border:1px solid var(--line); border-radius:12px; }}
table {{ border-collapse:collapse; width:100%; font-size:14px; }}
th, td {{ text-align:left; padding:7px 10px; border-top:1px solid var(--line); vertical-align:top; }}
th {{ border-top:0; color:var(--muted); font-weight:600; }}
td:first-child {{ font-variant-numeric:tabular-nums; white-space:nowrap; }}
.muted {{ color:var(--muted); font-size:14px; }}
</style>
</head>
<body>
<header><a href="./">← Blue Bag Checker</a></header>
<main>
<h1>IKEA Blue Bag offer: full list of eligible items (UK, 5–6 December 2026)</h1>
<p>IKEA Family members get <b>50% off eligible items that fit in a large blue FRAKTA bag</b> (55 × 37 × 35 cm, in original packaging), on up to £50 of eligible items. That is a maximum saving of £25. The offer is in-store only at IKEA UK stores on 5 and 6 December 2026.</p>
<p>An item is eligible if it is in one of the <b>{len(areas)} product areas</b> below, or is one of the <b>{len(items)} named products</b>, and it fits in the bag.</p>
<p><a class="cta" href="./">Scan a price tag to check an item →</a></p>
<p class="muted">Unofficial list, rebuilt from IKEA's published offer schedule (<a href="{esc(data['source'])}" rel="nofollow">official PDF</a>). Prices are IKEA's online prices when this list was built ({esc(data.get('built', today))}). The checkout staff have the final say. Not affiliated with IKEA.</p>

<h2>Eligible product areas ({len(areas)})</h2>
<p class="muted">Anything in these areas qualifies if it fits in the bag. A product's area isn't printed on the price tag; <a href="./">the checker</a> looks it up for you.</p>
<div class="tbl"><table><thead><tr><th>Code</th><th>Product area</th><th>Range</th></tr></thead><tbody>
{area_rows}
</tbody></table></div>

<h2>Individually listed products ({len(items)})</h2>
<div class="tbl"><table><thead><tr><th>Article no.</th><th>Product</th><th>Size</th><th>Price</th><th>Group</th></tr></thead><tbody>
{chr(10).join(item_rows)}
</tbody></table></div>
<p>Found this useful? <a href="https://buymeacoffee.com/harryaitimm" rel="noopener">Buy me a coffee</a></p>
<p class="muted">IKEA and FRAKTA are trademarks of Inter IKEA Systems B.V. This independent, open-source tool is not affiliated with or endorsed by IKEA. <a href="https://github.com/AgletoAI/blue-bag-checker">Source code</a>.</p>
</main>
</body>
</html>
"""
    open(os.path.join(ROOT, "list.html"), "w", encoding="utf-8").write(page)

    # 3. sitemap.xml
    open(os.path.join(ROOT, "sitemap.xml"), "w").write(f"""<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>{SITE}</loc><lastmod>{today}</lastmod><changefreq>daily</changefreq><priority>1.0</priority></url>
  <url><loc>{SITE}list.html</loc><lastmod>{today}</lastmod><changefreq>daily</changefreq><priority>0.8</priority></url>
</urlset>
""")
    print(f"list.html: {len(areas)} areas, {len(items)} items; index.html areas injected; sitemap.xml written")


if __name__ == "__main__":
    main()
