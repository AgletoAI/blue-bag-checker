#!/usr/bin/env python3
"""Build public/list.json from IKEA's Blue Bag (FRAKTA) offer schedule.

Usage:
  pdftotext -layout data/blue-bag-offer-uk-schedule.pdf data/schedule.txt
  python3 build_list.py data/schedule.txt public/list.json

The schedule has two parts:
  * Product areas (4-digit codes) - any product in these areas is eligible.
  * Selected products (item numbers) - individually listed products.
Selected products are enriched with live data from IKEA's search API.
"""
import json
import re
import sys
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor

API = "https://sik.search.blue.cdtapps.com/gb/en/search-result-page?types=PRODUCT&size=10&q="


def split_cells(line):
    """Return [(start_col, text), ...] for cells separated by 2+ spaces."""
    return [(m.start(), m.group()) for m in re.finditer(r"\S+(?: \S+)*", line)]


def parse(text):
    lines = text.splitlines()
    areas, items = {}, {}
    section = None
    pending = []  # wrapped fragments seen before a numbered row

    for line in lines:
        s = line.strip()
        if not s:
            continue
        if s.startswith("Product area number"):
            section, pending = "areas", []
            continue
        if s.startswith("Selected products"):
            section, pending = "items", []
            continue
        if s.startswith("Item number") or s == "Product area" or s.endswith("Product area") or s == "name":
            continue
        if section is None:
            continue

        cells = split_cells(line)
        first = cells[0][1]

        if section == "areas":
            m = re.fullmatch(r"(\d{4})", first)
            if m and len(cells) >= 2:
                rng = " ".join([p for p in pending] + [c[1] for c in cells[2:]]).strip()
                areas[m.group(1)] = {"name": cells[1][1], "range": rng}
                pending = []
            else:
                pending.append(s)
        else:
            m = re.fullmatch(r"(\d{5,8})", first)
            if m and len(cells) >= 2:
                no = m.group(1).zfill(8)
                name_col = cells[1][0]
                name_parts, area_parts = [], []
                for pl in pending:
                    for col, txt in split_cells(pl):
                        (name_parts if col <= name_col + 6 else area_parts).append(txt)
                name_parts.append(cells[1][1])
                family = cells[2][1] if len(cells) >= 3 else ""
                area_parts += [c[1] for c in cells[3:]]
                items[no] = {
                    "pdfName": " ".join(name_parts),
                    "family": family,
                    "pdfArea": " ".join(area_parts),
                }
                pending = []
            else:
                pending.append(line)
    return areas, items


def lookup(no):
    req = urllib.request.Request(API + no, headers={"User-Agent": "Mozilla/5.0"})
    for attempt in range(3):
        try:
            with urllib.request.urlopen(req, timeout=15) as r:
                d = json.load(r)
            for it in d["searchResultPage"]["products"]["main"]["items"]:
                p = it.get("product") or {}
                if p.get("itemNo") == no or p.get("id") == no:
                    return p
            return None
        except Exception:
            time.sleep(1 + attempt)
    return None


def main():
    src, out = sys.argv[1], sys.argv[2]
    areas, items = parse(open(src, encoding="utf-8").read())
    print(f"parsed {len(areas)} product areas, {len(items)} selected products", file=sys.stderr)

    with ThreadPoolExecutor(8) as ex:
        results = dict(zip(items, ex.map(lookup, items)))

    missing = 0
    for no, p in results.items():
        it = items[no]
        if p:
            bs = p.get("businessStructure") or {}
            it.update(
                name=p.get("name"),
                type=p.get("typeName"),
                measure=p.get("itemMeasureReferenceText"),
                price=(p.get("salesPrice") or {}).get("numeral"),
                image=p.get("mainImageUrl"),
                url=p.get("pipUrl"),
                areaNo=bs.get("productAreaNo"),
            )
        else:
            missing += 1
    print(f"enriched {len(items) - missing}, not found online: {missing}", file=sys.stderr)

    json.dump(
        {
            "offer": "IKEA Family Blue Bag (FRAKTA) offer UK, 5-6 Dec 2026: 50% off eligible items that fit in a large FRAKTA bag (55x37x35 cm), max saving GBP 25 on GBP 50.",
            "source": "https://www.ikea.com/gb/en/files/pdf/b4/2d/b42d32c7/blue-bag-offer-uk-schedule-details.pdf",
            "built": time.strftime("%Y-%m-%d %H:%M"),
            "areas": areas,
            "items": items,
        },
        open(out, "w", encoding="utf-8"),
        ensure_ascii=False,
        separators=(",", ":"),
    )


if __name__ == "__main__":
    main()
