# Blue Bag Checker: IKEA Blue Bag offer (Fill your FRAKTA bag) eligibility scanner

Free, open-source phone web app for the **IKEA UK Blue Bag (FRAKTA) offer** (IKEA Family,
5–6 December 2026): point your camera at a price tag and it tells you straight away whether the
item is on the eligible list.

**Open it:** https://agletoai.github.io/blue-bag-checker/ — then use *Add to Home screen* to
keep it like an app. No account, no install, no ads.

> Unofficial. Not affiliated with, endorsed by, or connected to IKEA. Always check with
> staff at the checkout; they have the final say.

## What it does

- **Scan a price tag.** It reads the barcode/QR code, or the printed article number
  (`123.456.78`), and shows **YES / NO**, with the product photo, price and half price.
- **Type instead.** Enter an article number or search by product name.
- **Explains why.** For example, “Eligible area: Candleholders (1631)” or “Individually listed”.
- **Size hint.** Compares the product size with the bag (55 × 37 × 35 cm).
- **Bag tally.** Tracks your total against the £50 cap (maximum £25 off).
- **Packing planner.** Works out how to fit your items into the 55 × 37 cm bag floor, with
  an adjustable allowance for sticking out above the rim. Shows top and front views and the
  order to pack in. Each scanned item shows whether it still fits with what you've got.
- **Closest to £50.** If you're over £50 or something won't fit, it suggests the combination
  that fits and gets closest to £50.
- **Browse the list.** All 106 eligible product areas and 297 individually listed products, also
  as a [plain web page](https://agletoai.github.io/blue-bag-checker/list.html).

## How it works

The eligible list (`list.json`) comes from IKEA's published offer schedule. It has a set of
product-area codes plus some individually listed item numbers.

Price tags don't show the product area, so the app looks the item up on IKEA's public product
search. That search returns the item's product area, which is then checked against the list.

Everything runs in your browser:
- Barcodes are read with the browser's built-in detector, or with
  [zxing-wasm](https://github.com/Sec-ant/zxing-wasm).
- Text is read with [Tesseract.js](https://github.com/naptha/tesseract.js), downloaded once
  (~7 MB).
- Camera images never leave your phone.

## Keywords

IKEA Blue Bag offer · Fill your FRAKTA bag · FRAKTA bag 50% off · IKEA 50% off what fits in
the bag · IKEA Family offer December 2026 · IKEA blue bag eligible items list · IKEA price tag
scanner · IKEA bag deal UK

## Self-hosting (optional)

It's a static site: serve the folder over HTTPS, which the camera needs. `server.py` also
does server-side OCR with the `tesseract` CLI, which is faster on slow phones. The app uses
it automatically when present.

    pip install pillow   # plus the tesseract binary
    python3 server.py    # http://127.0.0.1:8792

## Updating the list

    pdftotext -layout schedule.pdf schedule.txt
    python3 tools/build_list.py schedule.txt list.json
    python3 tools/build_seo.py   # regenerates list.html, sitemap.xml and the index.html area list

## License

MIT
