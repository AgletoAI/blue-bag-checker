'use strict';

const API = 'https://sik.search.blue.cdtapps.com/gb/en/search-result-page?types=PRODUCT';
const CAP = 50;

const $ = (s) => document.querySelector(s);
const video = $('#video'), cam = $('#cam'), statusEl = $('#status'), resultEl = $('#result');

let LIST = { areas: {}, items: {} };
let stream = null, detector = null, scanning = false, ocrBusy = false, gen = 0;
let ignoreNo = '', ignoreUntil = 0, scanStarted = 0;
const IDLE_MS = 90000;
let current = null; // product shown in result card

/* ---------- helpers ---------- */
const fmtNo = (n) => n.length === 8 ? `${n.slice(0, 3)}.${n.slice(3, 6)}.${n.slice(6)}` : n;
const money = (v) => v == null ? '' : '£' + (Math.round(v * 100) / 100).toFixed(v % 1 ? 2 : 0);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const normNo = (n) => String(n || '').replace(/^s/i, '');
function store(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} }
function load(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } }
function setStatus(msg, err) { statusEl.textContent = msg || ''; statusEl.classList.toggle('err', !!err); }
function buzz(p) { try { navigator.vibrate && navigator.vibrate(p); } catch {} }

/* ---------- product data ---------- */
const pcache = new Map(Object.entries(load('pcache', {})));

function slim(p) {
  const bs = p.businessStructure || {};
  return {
    no: normNo(p.itemNo || p.id), name: p.name, type: p.typeName, measure: p.itemMeasureReferenceText || '',
    price: p.salesPrice?.numeral ?? null, image: p.mainImageUrl, url: p.pipUrl,
    areaNo: bs.productAreaNo || null, areaName: bs.productAreaName || null, spr: p.itemType === 'SPR',
  };
}

async function apiSearch(q, size = 10) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 8000);
  try {
    const r = await fetch(`${API}&size=${size}&q=${encodeURIComponent(q)}`, { signal: ctl.signal });
    if (!r.ok) throw new Error('IKEA lookup failed (' + r.status + ')');
    const d = await r.json();
    return (d.searchResultPage?.products?.main?.items || []).map((i) => i.product).filter(Boolean).map(slim);
  } finally { clearTimeout(t); }
}

// Returns product info (from IKEA or the PDF list) or null if unknown item number.
async function getProduct(no) {
  if (pcache.has(no)) return pcache.get(no);
  const sel = LIST.items[no];
  let p = null, err = null;
  try {
    p = (await apiSearch(no)).find((x) => x.no === no) || null;
  } catch (e) { err = e; }
  if (!p && sel) {
    p = { no, name: sel.name || sel.family, type: sel.type || sel.pdfName, measure: sel.measure || '', price: sel.price ?? null,
      image: sel.image, url: sel.url, areaNo: sel.areaNo, areaName: sel.pdfArea, fromList: true };
  }
  if (!p && err) throw err;
  if (p && !p.fromList) {
    pcache.set(no, p);
    if (pcache.size > 400) pcache.delete(pcache.keys().next().value);
    store('pcache', Object.fromEntries(pcache));
  }
  return p;
}

function verdict(p) {
  const sel = LIST.items[p.no];
  if (sel) return { v: 'yes', why: `Individually listed${sel.pdfArea ? ` (${sel.pdfArea})` : ''}` };
  if (p.areaNo && LIST.areas[p.areaNo]) return { v: 'yes', why: `Eligible area: ${LIST.areas[p.areaNo].name} (${p.areaNo})` };
  if (p.areaNo) return { v: 'no', why: `${p.areaName || 'Its product area'} (${p.areaNo}) isn't on the list` };
  return { v: 'maybe', why: "IKEA didn't say which product area this is in — ask staff" };
}

/* ---------- packing ---------- */
const P = window.BagPack;
let allow = load('allow', 10); // cm items may stick out above the rim
const maxH = () => P.BAG.H + allow;
const dimTxt = (d) => d.map((n) => +(+n).toFixed(1)).join('×');
function dimsOf(b) {
  if (b.dims) return { d: b.dims, est: false, upright: /plant/i.test(b.type || '') };
  const m = b.measure || pcache.get(b.no)?.measure || LIST.items[b.no]?.measure;
  return P.parseDims(m, b.type);
}
function unitsOf(list) { // one unit per physical item (qty expanded)
  const out = [];
  list.forEach((b, i) => {
    const dm = dimsOf(b);
    for (let k = 0; k < (b.qty || 1); k++) out.push({ ...b, i, k, d: dm?.d, est: dm?.est, upright: dm?.upright, p: Math.round((b.price || 0) * 100) });
  });
  return out;
}
function bagFitFor(p) {
  const dm = P.parseDims(p.measure, p.type);
  if (!dm) return 'Size not listed — add it and set its packed size to check the fit';
  const inBag = bag.some((b) => b.no === p.no);
  const units = unitsOf(bag).filter((u) => u.d);
  if (!inBag) units.push({ ...p, i: -1, d: dm.d, est: dm.est, upright: dm.upright });
  const r = P.pack(units, maxH(), 20);
  const est = dm.est ? ' (size estimated)' : '';
  if (r.unplaced.length) return (bag.length && !inBag ? "Won't fit with what's already in your bag" : "Doesn't fit in the bag") + est;
  const over = Math.ceil(r.height - P.BAG.H);
  const withBag = bag.length && !inBag ? ' with your other items' : '';
  return (over > 0 ? `Fits${withBag}, sticking out ${over} cm` : `Fits in the bag${withBag}`) + est;
}

/* ---------- result card ---------- */
let currentSource = '';
function showResult(p, source = currentSource) {
  current = p; currentSource = source;
  const { v, why } = verdict(p);
  const total = bag.reduce((s, b) => s + (b.price || 0) * b.qty, 0);
  const label = { yes: 'YES — on the list', no: 'NO — not on the list', maybe: 'NOT SURE' }[v];
  const ico = { yes: '✓', no: '✕', maybe: '?' }[v];
  const inBag = bag.some((b) => b.no === p.no);
  resultEl.className = 'card ' + v;
  resultEl.innerHTML = `
    <div class="verdict"><span class="ico" aria-hidden="true">${ico}</span><span>${label}</span></div>
    <div class="prod">
      ${p.image ? `<img src="${esc(p.image)}" alt="">` : ''}
      <div class="t">
        <div class="name">${esc(p.name || 'Item')}</div>
        <div class="sub">${esc(p.type || '')}</div>
        <div class="sub">${fmtNo(p.no)}${p.spr ? ' · multi-pack combo' : ''}</div>
        ${p.price != null ? `<div class="price">${money(p.price)} <span class="sub">→ ${v === 'yes' ? money(p.price / 2) : 'no discount'}</span></div>` : ''}
      </div>
    </div>
    <ul class="facts">
      <li><b>Why</b><span>${esc(why)}</span></li>
      <li><b>Size</b><span>${esc(p.measure || 'Not listed')}</span></li>
      <li><b>Bag</b><span>${esc(bagFitFor(p))}${v !== 'no' && !inBag && p.price != null ? ` · total would be ${money(total + p.price)} of £${CAP}` : ''}</span></li>
      ${p.url ? `<li><b>Link</b><span><a href="${esc(p.url)}" target="_blank" rel="noopener">Product page</a>${source ? ` · found via ${esc(source)}` : ''}</span></li>` : ''}
    </ul>
    <div class="actions">
      <button type="button" id="addBtn" ${v === 'no' || inBag ? 'disabled' : ''}>${inBag ? 'In bag ✓' : 'Add to bag'}</button>
      <button type="button" class="primary" id="nextBtn">Scan next</button>
    </div>`;
  resultEl.hidden = false;
  $('#addBtn').onclick = () => { addToBag(p); showResult(p, source); };
  $('#nextBtn').onclick = () => { resume(); };
  setStatus('');
}

/* ---------- lookup flows ---------- */
let lookupSeq = 0;
async function tryCandidates(cands, source, { quiet } = {}) {
  const seq = ++lookupSeq;
  for (const no of cands.slice(0, 6)) {
    if (!/^\d{8}$/.test(no)) continue;
    let p = null;
    try { p = await getProduct(no); }
    catch (e) { setStatus(`Couldn't reach IKEA to check ${fmtNo(no)} (${e.message})`, true); return false; }
    if (quiet && (seq !== lookupSeq || !scanning)) return false;
    if (p) {
      ignoreNo = no;
      pause();
      cam.classList.add('hit'); setTimeout(() => cam.classList.remove('hit'), 600);
      buzz(verdict(p).v === 'yes' ? 60 : [40, 60, 40]);
      showResult(p, source);
      return true;
    }
  }
  if (!quiet) setStatus(`No IKEA product found for ${cands.map(fmtNo).join(', ')}`, true);
  return false;
}

function candidatesFromRaw(raw) {
  const out = [];
  const add = (c) => { if (c && /^\d{8}$/.test(c) && !out.includes(c)) out.push(c); };
  const url = raw.match(/\/p\/[^?#\s]*?-s?(\d{8})\b/i);
  if (url) add(url[1]);
  for (const m of raw.matchAll(/(\d{3})[.\s-](\d{3})[.\s-](\d{2})(?!\d)/g)) add(m[1] + m[2] + m[3]);
  const d = raw.replace(/\D/g, '');
  if (d.length === 8) add(d);
  const ai = raw.match(/\(?240\)?(\d{8})/);
  if (ai) add(ai[1]);
  if (d.length > 8) for (let i = 0; i + 8 <= d.length; i++) add(d.slice(i, i + 8));
  return out;
}

async function manualQuery(q) {
  q = q.trim();
  if (!q) return;
  const digits = q.replace(/[\s.\-]/g, '');
  $('#results').hidden = true;
  if (/^s?\d{8}$/i.test(digits)) {
    setStatus('Checking ' + fmtNo(normNo(digits)) + '…');
    const ok = await tryCandidates([normNo(digits)], 'typed number');
    if (!ok && !statusEl.classList.contains('err')) setStatus('Not found', true);
    return;
  }
  if (/^\d+$/.test(digits)) { setStatus('Article numbers have 8 digits, like 123.456.78', true); return; }
  setStatus('Searching…');
  try {
    const items = await apiSearch(q, 24);
    renderSearch(items, q);
    setStatus(items.length ? '' : 'Nothing found for “' + q + '”', !items.length);
  } catch (e) { setStatus("Couldn't reach IKEA: " + e.message, true); }
}

function renderSearch(items) {
  const el = $('#results');
  el.innerHTML = items.map((p, i) => {
    const { v } = verdict(p);
    return `<button class="row" type="button" data-i="${i}">
      ${p.image ? `<img src="${esc(p.image)}" alt="" loading="lazy">` : ''}
      <div class="t"><div><b>${esc(p.name)}</b> ${esc(p.type || '')}</div>
      <div class="s">${fmtNo(p.no)} · ${money(p.price)} · ${esc(p.measure)}</div></div>
      <span class="chip ${v}">${{ yes: 'YES', no: 'NO', maybe: '?' }[v]}</span></button>`;
  }).join('');
  el.hidden = !items.length;
  el.querySelectorAll('.row').forEach((b) => b.onclick = () => {
    const p = items[+b.dataset.i];
    pcache.set(p.no, p);
    pause(); showResult(p, 'search'); resultEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
}

/* ---------- camera ---------- */
async function startCamera(scan = true) {
  $('#camStart').hidden = true;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
    });
  } catch (e) {
    $('#camStart').hidden = false;
    $('#camHint').textContent = !window.isSecureContext
      ? 'Camera needs HTTPS — open the https:// link' : 'Camera blocked: ' + (e.message || e.name) + ' — type the number below instead';
    return;
  }
  video.srcObject = stream;
  await video.play().catch(() => {});
  const track = stream.getVideoTracks()[0];
  const caps = track.getCapabilities ? track.getCapabilities() : {};
  try { if (caps.focusMode && caps.focusMode.includes('continuous')) await track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }); } catch {}
  $('#torchBtn').hidden = !caps.torch;
  await setupDetector();
  if (scan) resume(); else pause();
}

function stopCamera() {
  scanning = false;
  cam.classList.remove('scanning');
  if (stream) stream.getTracks().forEach((t) => t.stop());
  stream = null;
  $('#torchBtn').setAttribute('aria-pressed', 'false');
}

async function setupDetector() {
  if (detector) return;
  const want = ['qr_code', 'code_128', 'ean_13', 'ean_8', 'code_39', 'upc_a', 'itf', 'data_matrix'];
  try {
    let BD = window.BarcodeDetector;
    if (!BD) BD = (await import('https://cdn.jsdelivr.net/npm/barcode-detector@3.2.5/ponyfill/+esm')).BarcodeDetector;
    const supported = await BD.getSupportedFormats();
    detector = new BD({ formats: want.filter((f) => supported.includes(f)) });
  } catch (e) {
    detector = null; // OCR still works
  }
}

function resume() {
  if (!stream) { startCamera(); return; }
  cam.classList.remove('is-paused');
  cam.classList.add('scanning');
  ignoreUntil = Date.now() + 5000; // don't instantly re-show the item just shown
  scanStarted = Date.now();
  $('#camHint').textContent = 'Point at the price tag — barcode or the 123.456.78 number';
  if (!scanning) { scanning = true; const g = ++gen; barcodeLoop(g); ocrLoop(g); }
}
const live = (g) => scanning && g === gen;
const skip = (no) => no === ignoreNo && Date.now() < ignoreUntil;
function idleCheck() {
  if (Date.now() - scanStarted > IDLE_MS) { pause(); $('#camHint').textContent = 'Paused to save battery — tap to scan'; return true; }
  return false;
}

function pause() {
  scanning = false;
  cam.classList.remove('scanning');
  if (stream) cam.classList.add('is-paused');
}

async function barcodeLoop(g) {
  while (live(g)) {
    if (idleCheck()) return;
    if (detector && video.readyState >= 2) {
      try {
        const codes = await detector.detect(video);
        for (const c of codes) {
          if (!live(g)) return;
          const cands = candidatesFromRaw(c.rawValue || '').filter((n) => !skip(n));
          if (cands.length) {
            setStatus('Barcode read — checking…');
            if (await tryCandidates(cands, 'barcode', { quiet: true })) return;
            setStatus('');
          }
        }
      } catch {}
    }
    await new Promise((r) => setTimeout(r, 120));
  }
}

const grab = document.createElement('canvas');
function drawFrame() {
  const vw = video.videoWidth, vh = video.videoHeight;
  if (!vw) return false;
  // Crop to the on-screen guide box (+ margin). Video uses object-fit: cover.
  const vr = video.getBoundingClientRect(), gr = $('#cam .guide').getBoundingClientRect();
  const s = Math.max(vr.width / vw, vr.height / vh);
  const ox = (vw * s - vr.width) / 2, oy = (vh * s - vr.height) / 2, m = 16;
  const cx = Math.max(0, (gr.left - vr.left - m + ox) / s), cy = Math.max(0, (gr.top - vr.top - m + oy) / s);
  const cw = Math.min(vw - cx, (gr.width + 2 * m) / s), ch = Math.min(vh - cy, (gr.height + 2 * m) / s);
  const scale = Math.min(1, 1280 / cw);
  grab.width = Math.round(cw * scale); grab.height = Math.round(ch * scale);
  grab.getContext('2d').drawImage(video, cx, cy, cw, ch, 0, 0, grab.width, grab.height);
  return true;
}

/* OCR: uses the optional self-hosted server (server.py) when present,
   otherwise runs Tesseract in the browser - no server needed. */
let ocrMode = null; // null = unknown, 'server' or 'local'
let tessLoading = null;
const ART_RE = /(?<!\d)(\d{3})\s?[.,·:'\-\s]\s?(\d{3})\s?[.,·:'\-\s]\s?(\d{2})(?!\d)/g;
const BARE_RE = /(?<![\d.,])(\d{8})(?![\d.,])/g;
function candidatesFromText(text) {
  const out = [];
  for (const m of text.matchAll(ART_RE)) { const c = m[1] + m[2] + m[3]; if (!out.includes(c)) out.push(c); }
  for (const m of text.matchAll(BARE_RE)) if (!out.includes(m[1])) out.push(m[1]);
  return out;
}
function loadScript(src) {
  return new Promise((res, rej) => {
    const el = document.createElement('script');
    el.src = src; el.onload = res; el.onerror = () => rej(new Error('could not load ' + src));
    document.head.appendChild(el);
  });
}
function getTesseract() {
  tessLoading ??= (async () => {
    setStatus('Loading the text reader (first scan only)…');
    if (!window.Tesseract) await loadScript('https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js');
    const w = await Tesseract.createWorker('eng', 1);
    await w.setParameters({ tessedit_pageseg_mode: '11' }); // sparse text
    setStatus('');
    return w;
  })().catch((e) => { tessLoading = null; setStatus('Text reader failed to load: ' + e.message, true); throw e; });
  return tessLoading;
}
async function readFrame() {
  if (!drawFrame()) return [];
  if (ocrMode !== 'local') {
    try {
      const blob = await new Promise((r) => grab.toBlob(r, 'image/jpeg', 0.8));
      const r = await fetch('api/ocr', { method: 'POST', body: blob, headers: { 'Content-Type': 'image/jpeg' } });
      if (r.ok) { ocrMode = 'server'; return (await r.json()).candidates; }
      if (ocrMode === 'server' || ![404, 405, 501].includes(r.status)) return [];
    } catch (e) {
      if (ocrMode === 'server') return [];
    }
    ocrMode = 'local';
  }
  const worker = await getTesseract();
  const { data } = await worker.recognize(grab);
  return candidatesFromText(data.text || '');
}

async function ocrLoop(g) {
  while (live(g)) {
    if (!ocrBusy && video.readyState >= 2) {
      ocrBusy = true;
      try {
        const candidates = await readFrame();
        const fresh = candidates.filter((c) => !skip(c));
        if (live(g) && fresh.length) {
          setStatus('Read ' + fmtNo(fresh[0]) + ' — checking…');
          if (await tryCandidates(fresh, 'tag text', { quiet: true })) { ocrBusy = false; return; }
          setStatus('');
        }
      } catch {}
      ocrBusy = false;
    }
    await new Promise((r) => setTimeout(r, 500));
  }
}

$('#torchBtn').onclick = async () => {
  const b = $('#torchBtn'), on = b.getAttribute('aria-pressed') !== 'true';
  try { await stream.getVideoTracks()[0].applyConstraints({ advanced: [{ torch: on }] }); b.setAttribute('aria-pressed', String(on)); } catch {}
};
$('#camStart').onclick = () => startCamera();
cam.addEventListener('click', (e) => { if (e.target.closest('button')) return; if (!scanning && stream) resume(); });
let restartOnShow = false;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { restartOnShow = !!stream; stopCamera(); }
  else if (restartOnShow) { restartOnShow = false; startCamera(resultEl.hidden); }
});

/* ---------- bag ---------- */
let bag = load('bag', []);
function addToBag(p) {
  if (bag.some((b) => b.no === p.no)) return;
  bag.push({ no: p.no, name: p.name, type: p.type, price: p.price, image: p.image, measure: p.measure, qty: 1 });
  store('bag', bag); renderBag();
}
function renderBag() {
  const total = bag.reduce((s, b) => s + (b.price || 0) * b.qty, 0);
  const counted = Math.min(total, CAP), saving = counted / 2;
  $('#bagPill').textContent = bag.length ? `Bag ${money(total)} · −${money(saving)}` : 'Bag £0';
  const el = $('#bag');
  if (!bag.length) { el.innerHTML = '<div class="empty">Add eligible items to track the £50 cap (max £25 off).</div>'; return; }
  el.innerHTML = `
    <div class="sum"><span>Eligible total</span><b>${money(total)}</b>
      <span>You save (50% of first £${CAP})</span><span class="big">${money(saving)}</span>
      ${total > CAP ? `<span class="sub" style="grid-column:1/-1;color:var(--maybe)">Over the £${CAP} cap by ${money(total - CAP)} — extra items are full price</span>`
        : `<span class="sub" style="grid-column:1/-1;color:var(--muted)">${money(CAP - total)} left before the cap</span>`}
    </div>
    <div class="meter"><i style="width:${Math.min(100, total / CAP * 100)}%"></i></div>
    ${bag.map((b, i) => `<div class="row">
      ${b.image ? `<img src="${esc(b.image)}" alt="" loading="lazy">` : ''}
      <div class="t"><div><b>${esc(b.name)}</b> ${esc(b.type || '')}</div><div class="s">${fmtNo(b.no)} · ${money(b.price)}${b.qty > 1 ? ' × ' + b.qty : ''} ${sizeChip(b, i)}</div></div>
      <button class="x" type="button" data-q="${i}" aria-label="Add another">+</button>
      <button class="x" type="button" data-i="${i}" aria-label="Remove">−</button></div>`).join('')}
    <button class="linkbtn" type="button" id="clearBag">Clear bag</button>
    <div id="pack"></div>`;
  el.querySelectorAll('[data-s]').forEach((b) => b.onclick = () => editSize(+b.dataset.s));
  renderPack();
  el.querySelectorAll('[data-i]').forEach((b) => b.onclick = () => {
    const it = bag[+b.dataset.i]; if (it.qty > 1) it.qty--; else bag.splice(+b.dataset.i, 1);
    store('bag', bag); renderBag(); if (current) showResult(current);
  });
  el.querySelectorAll('[data-q]').forEach((b) => b.onclick = () => { bag[+b.dataset.q].qty++; store('bag', bag); renderBag(); if (current) showResult(current); });
  $('#clearBag').onclick = () => { if (confirm('Clear the bag?')) { bag = []; store('bag', bag); renderBag(); if (current) showResult(current); } };
}
$('#bagPill').onclick = () => $('#bagH').scrollIntoView({ behavior: 'smooth' });

function sizeChip(b, i) {
  const dm = dimsOf(b);
  const cls = !dm ? 'none' : dm.est ? 'est' : '';
  const txt = !dm ? 'set size' : dimTxt(dm.d) + ' cm' + (dm.est ? ' (est.)' : '');
  return `<button class="size ${cls}" type="button" data-s="${i}" aria-label="Edit packed size">${txt} ✎</button>`;
}
function editSize(i) {
  const b = bag[i], dm = dimsOf(b);
  const v = prompt(`Packed size of ${b.name} ${b.type || ''} in cm (length x width x height).\nLeave empty to use the listed size.`, dm ? dm.d.join('x') : '');
  if (v == null) return;
  const nums = (v.match(/\d+(?:[.,]\d+)?/g) || []).map((n) => parseFloat(n.replace(',', '.')));
  if (!v.trim()) delete b.dims;
  else if (nums.length === 3 && nums.every((n) => n > 0)) b.dims = nums;
  else { alert('Enter three numbers, e.g. 40x30x10'); return; }
  store('bag', bag); renderBag(); if (current) showResult(current);
}

const COLORS = ['#4e79a7', '#f28e2b', '#e15759', '#59a14f', '#b07aa1', '#edc948', '#76b7b2', '#ff9da7', '#9c755f', '#3b8bc2'];
const colorOf = (u) => COLORS[u.i % COLORS.length];
function where(u) {
  const cx = u.x + u.w / 2, cy = u.y + u.d / 2, W = P.BAG.W, D = P.BAG.D;
  const h = cx < W / 3 ? 'left' : cx > (2 * W) / 3 ? 'right' : '';
  const d = cy < D / 3 ? 'front' : cy > (2 * D) / 3 ? 'back' : '';
  return [d, h].filter(Boolean).join('-') || 'middle';
}
function packSvgs(res) {
  const { W, D, H } = P.BAG;
  const SH = Math.max(H + allow, Math.ceil(res.height)) + 1;
  const label = (u, x, y) => `<text x="${x}" y="${y}" class="lbl">${u.n}</text>`;
  const byTop = [...res.placed].sort((a, b) => a.z + a.h - (b.z + b.h)), byDepth = [...res.placed].sort((a, b) => b.y - a.y);
  const top = byTop.map((u) => `<rect x="${u.x}" y="${D - u.y - u.d}" width="${u.w}" height="${u.d}" fill="${colorOf(u)}" class="box"/>`).join('')
    + byTop.map((u) => label(u, u.x + u.w / 2, D - u.y - u.d / 2)).join('');
  const side = byDepth.map((u) => `<rect x="${u.x}" y="${SH - u.z - u.h}" width="${u.w}" height="${u.h}" fill="${colorOf(u)}" class="box"/>`).join('')
    + byDepth.map((u) => label(u, u.x + u.w / 2, SH - u.z - u.h / 2)).join('');
  return `<div class="views">
    <figure><svg viewBox="-1 -1 ${W + 2} ${D + 2}" role="img" aria-label="Top view of the bag"><rect x="0" y="0" width="${W}" height="${D}" class="bagline"/>${top}</svg><figcaption>Top view (front at bottom)</figcaption></figure>
    <figure><svg viewBox="-1 -1 ${W + 2} ${SH + 1}" role="img" aria-label="Side view of the bag"><rect x="0" y="${SH - H}" width="${W}" height="${H}" class="bagline"/>
      ${side}<line x1="-1" x2="${W + 1}" y1="${SH - H}" y2="${SH - H}" class="rim"/>${allow ? `<line x1="-1" x2="${W + 1}" y1="${SH - H - allow}" y2="${SH - H - allow}" class="limit"/>` : ''}</svg>
      <figcaption>Front view (dashed = rim${allow ? ', red = limit' : ''})</figcaption></figure></div>`;
}
function renderPack() {
  const el = $('#pack');
  if (!el) return;
  const units = unitsOf(bag), sized = units.filter((u) => u.d), unsized = units.filter((u) => !u.d);
  const res = P.pack(sized, maxH());
  const total = units.reduce((s, u) => s + u.p, 0) / 100;
  const over = Math.ceil(res.height - P.BAG.H);
  const used = Math.round((res.placed.reduce((s, u) => s + u.w * u.d * u.h, 0) / (P.BAG.W * P.BAG.D * P.BAG.H)) * 100);
  const [cls, head] = res.unplaced.length ? ['no', `${res.unplaced.length} item${res.unplaced.length > 1 ? 's don’t' : ' doesn’t'} fit`]
    : over > 0 ? ['maybe', `Everything fits, sticking out ${over} cm`] : ['yes', 'Everything fits inside the bag'];
  const order = [...res.placed].sort((a, b) => a.z - b.z || b.y - a.y || a.x - b.x);
  order.forEach((u, n) => { u.n = n + 1; });
  let combo = '';
  if (total > CAP || res.unplaced.length) {
    const fixedP = unsized.reduce((s, u) => s + u.p, 0); // no size: assume they're kept and fit
    const best = fixedP < CAP * 100 ? P.bestSubset(sized, maxH(), CAP * 100 - fixedP) : null;
    if (best) {
      const keep = new Map();
      [...best.items, ...unsized].forEach((u) => keep.set(u.i, (keep.get(u.i) || 0) + 1));
      const leave = bag.map((b, i) => ({ b, n: b.qty - (keep.get(i) || 0) })).filter((x) => x.n > 0);
      const pence = best.pence + fixedP;
      combo = `<div class="combo"><b>Closest to £${CAP} that fits: ${money(pence / 100)} → save ${money(pence / 200)}</b><br>
        Leave out: ${leave.map((x) => `${esc(x.b.name)}${x.n > 1 ? ' ×' + x.n : ''} (${money(x.b.price)})`).join(', ') || 'nothing'}${total > CAP && !res.unplaced.length ? ` — or buy them at full price` : ''}</div>`;
    }
  }
  el.innerHTML = `
    <div class="head ${cls}">${head}</div>
    <div class="sub">${used}% of the bag used${total < CAP ? ` · ${money(CAP - total)} to go to reach £${CAP}` : ''}</div>
    ${res.placed.length ? packSvgs(res) : ''}
    ${order.length ? `<ol>${order.map((u) => `<li><span class="num" style="background:${colorOf(u)}">${u.n}</span><span><b>${esc(u.name)}</b> ${esc(u.type || '')} — footprint ${dimTxt([u.w, u.d])} cm, ${+u.h.toFixed(1)} cm tall · ${u.z > 0.5 ? `stacked ${Math.round(u.z)} cm up` : 'on the floor'}, ${where(u)}${u.est ? ' · <i>estimated size</i>' : ''}</span></li>`).join('')}</ol>` : ''}
    ${res.unplaced.length ? `<div class="warn">Won't fit: ${res.unplaced.map((u) => esc(u.name) + ' (' + dimTxt(u.d) + ' cm)').join(', ')}</div>` : ''}
    ${unsized.length ? `<div class="warn">${unsized.length} item${unsized.length > 1 ? 's have' : ' has'} no size, so ${unsized.length > 1 ? "they aren't" : "it isn't"} in the plan. Tap “set size” to add the packed size.</div>` : ''}
    ${combo}
    <label class="opts">Allow sticking out above the rim
      <select id="allowSel">${[0, 5, 10, 15, 20, 30].map((v) => `<option value="${v}" ${v === allow ? 'selected' : ''}>${v} cm</option>`).join('')}</select></label>
    <div class="sub" style="margin-top:6px">Uses product sizes from IKEA — tap a size to enter the box size if it differs. Staff decide what counts as fitting.</div>`;
  $('#allowSel').onchange = (e) => { allow = +e.target.value; store('allow', allow); renderPack(); if (current) showResult(current); };
}

/* ---------- list browser ---------- */
function renderList(filter = '') {
  const f = filter.trim().toLowerCase();
  const areas = Object.entries(LIST.areas).filter(([k, a]) => !f || k.includes(f) || a.name.toLowerCase().includes(f) || a.range.toLowerCase().includes(f));
  const items = Object.entries(LIST.items).filter(([k, it]) => !f || k.includes(f.replace(/\./g, '')) ||
    `${it.pdfName} ${it.name} ${it.type} ${it.pdfArea}`.toLowerCase().includes(f));
  $('#listBody').innerHTML = `
    <div class="empty" style="padding-bottom:0"><b>${areas.length} product areas</b> — anything in these areas counts if it fits in the bag:</div>
    <div class="areas">${areas.map(([k, a]) => `<div>${esc(a.name)} <span>${k}</span></div>`).join('')}</div>
    <div class="empty" style="padding-bottom:4px"><b>${items.length} individually listed products</b>:</div>
    ${items.slice(0, 300).map(([k, it]) => `<button class="row" type="button" data-no="${k}">
      ${it.image ? `<img src="${esc(it.image)}" alt="" loading="lazy">` : ''}
      <div class="t"><div>${it.name ? `<b>${esc(it.name)}</b> ${esc(it.type)}` : `<b>${esc(it.pdfName)}</b>`}</div>
      <div class="s">${fmtNo(k)}${it.price != null ? ' · ' + money(it.price) : ''} · ${esc(it.pdfArea)}</div></div></button>`).join('')}`;
  $('#listBody').querySelectorAll('[data-no]').forEach((b) => b.onclick = async () => {
    const p = await getProduct(b.dataset.no).catch(() => null);
    if (p) { pause(); showResult(p, 'list'); resultEl.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
  });
}
$('#listInfo').addEventListener('toggle', (e) => { if (e.target.open) renderList($('#listFilter').value); });
$('#listFilter').addEventListener('input', (e) => renderList(e.target.value));

/* ---------- boot ---------- */
$('#manual').onsubmit = (e) => { e.preventDefault(); $('#q').blur(); manualQuery($('#q').value); };

(async function boot() {
  renderBag();
  try {
    LIST = await (await fetch('list.json')).json();
    renderBag();
    $('#foot').innerHTML = `<b>Unofficial tool — not affiliated with or endorsed by IKEA.</b> List: IKEA UK Blue Bag offer schedule (${Object.keys(LIST.areas).length} areas, ${Object.keys(LIST.items).length} products) · <a href="${esc(LIST.source)}" target="_blank" rel="noopener">official PDF</a>. 50% off eligible items that fit in a large FRAKTA bag (55×37×35 cm) in original packaging, up to £50 spend (max £25 off). IKEA Family, in-store only, scan the offer QR at a staffed checkout. Staff have the final say on fit. <a href="https://github.com/AgletoAI/blue-bag-checker" target="_blank" rel="noopener">Source code</a>`;
  } catch (e) { setStatus("Couldn't load the eligible list: " + e.message, true); }
  if (!navigator.mediaDevices?.getUserMedia) { $('#camHint').textContent = 'No camera access here — type the article number below'; return; }
  startCamera();
})();

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
