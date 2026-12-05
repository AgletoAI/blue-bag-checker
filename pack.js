'use strict';
/* Bag packing for the FRAKTA bag (55 x 37 cm floor, 35 cm to the rim).
   Items may stick out above the rim by an allowance. Pure functions, no DOM. */
(function (root) {
  const BAG = { W: 55, D: 37, H: 35 };
  const EPS = 1e-6;

  // "40x21x17 cm" -> {d:[40,21,17]}; "⌀13 cm" -> estimated; "55x37x35 cm/71 l" -> first part only.
  function parseDims(measure, type) {
    if (!measure) return null;
    const seg = String(measure).split(/cm/i)[0];
    const nums = (seg.match(/\d+(?:[.,]\d+)?/g) || []).map((n) => parseFloat(n.replace(',', '.'))).filter((n) => n > 0);
    if (!nums.length) return null;
    const upright = /plant/i.test(type || ''); // keep plants upright
    if (/⌀/.test(seg)) {
      const dia = nums[0];
      if (nums.length >= 2) return { d: [dia, dia, nums[1]], est: false, upright };
      return { d: [dia, dia, upright ? Math.max(25, Math.round(dia * 2.5)) : dia], est: true, upright };
    }
    if (nums.length >= 3) return { d: nums.slice(0, 3), est: false, upright };
    if (nums.length === 2 && Math.max(...nums) <= 60) return { d: [nums[0], nums[1], 3], est: true, upright: false };
    if (nums.length === 1 && nums[0] <= 20) return { d: [nums[0], nums[0], nums[0]], est: true, upright };
    return null;
  }

  function orients(d, upright) {
    const [a, b, c] = d;
    const all = upright ? [[a, b, c], [b, a, c]] : [[a, b, c], [a, c, b], [b, a, c], [b, c, a], [c, a, b], [c, b, a]];
    const seen = new Set();
    return all.filter((o) => { const k = o.join('x'); if (seen.has(k)) return false; seen.add(k); return true; });
  }

  function less(a, b) {
    for (let i = 0; i < a.length; i++) { if (a[i] < b[i] - EPS) return true; if (a[i] > b[i] + EPS) return false; }
    return false;
  }

  // Placement policies (lower score wins):
  //  0: raise the overall stack least, then lowest, then into a corner
  //  1: fill the floor first, standing items up to save floor space
  //  2: stay below the rim if possible, then lowest
  const POLICIES = [
    (top, t, z, w, d, x, y) => [Math.max(top, t), z, t, x + y],
    (top, t, z, w, d, x, y) => [z, w * d, t, x + y],
    (top, t, z, w, d, x, y) => [t > BAG.H + EPS ? 1 : 0, z, t, x + y],
  ];

  // Greedy placement of items in the given order using one policy.
  function packOrder(items, maxH, policy = 0) {
    const score = POLICIES[policy];
    const placed = [], unplaced = [];
    let top = 0;
    for (const it of items) {
      let best = null;
      const xs = new Set([0]), ys = new Set([0]);
      for (const p of placed) { xs.add(p.x + p.w); ys.add(p.y + p.d); }
      for (const [w, d, h] of orients(it.d, it.upright)) {
        if (w > BAG.W + EPS || d > BAG.D + EPS || h > maxH + EPS) continue;
        const cx = [...xs, BAG.W - w], cy = [...ys, BAG.D - d];
        for (const x of cx) {
          if (x < -EPS || x + w > BAG.W + EPS) continue;
          for (const y of cy) {
            if (y < -EPS || y + d > BAG.D + EPS) continue;
            let z = 0;
            for (const p of placed) {
              if (x < p.x + p.w - EPS && p.x < x + w - EPS && y < p.y + p.d - EPS && p.y < y + d - EPS) z = Math.max(z, p.z + p.h);
            }
            const t = z + h;
            if (t > maxH + EPS) continue;
            const sc = score(top, t, z, w, d, x, y);
            if (!best || less(sc, best.score)) best = { score: sc, x, y, z, w, d, h };
          }
        }
      }
      if (best) {
        placed.push({ ...it, x: best.x, y: best.y, z: best.z, w: best.w, d: best.d, h: best.h });
        top = Math.max(top, best.z + best.h);
      } else unplaced.push(it);
    }
    return { placed, unplaced, height: top };
  }

  function rng(seed) { // mulberry32, deterministic so the plan doesn't jump around
    return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  const vol = (it) => it.d[0] * it.d[1] * it.d[2];
  const worse = (a, b) => { // is packing a worse than b?
    const ua = a.unplaced.reduce((s, i) => s + vol(i), 0), ub = b.unplaced.reduce((s, i) => s + vol(i), 0);
    if (a.unplaced.length !== b.unplaced.length) return a.unplaced.length > b.unplaced.length;
    if (Math.abs(ua - ub) > EPS) return ua > ub;
    return a.height > b.height + EPS;
  };

  // Try several orderings and keep the best packing.
  function pack(items, maxH, tries = 40) {
    if (!items.length) return { placed: [], unplaced: [], height: 0 };
    const sorted = (f) => [...items].sort((a, b) => f(b) - f(a));
    const orders = [
      sorted(vol),
      sorted((i) => Math.max(...i.d)),
      sorted((i) => { const s = [...i.d].sort((a, b) => b - a); return s[0] * s[1]; }),
      sorted((i) => Math.min(...i.d)),
    ];
    const r = rng(items.length * 7919 + 17);
    for (let k = 0; k < tries; k++) {
      const o = [...orders[k % 2]];
      for (let i = o.length - 1; i > 0; i--) { if (r() < 0.5) { const j = Math.floor(r() * (i + 1)); [o[i], o[j]] = [o[j], o[i]]; } }
      orders.push(o);
    }
    let best = null;
    for (const o of orders) {
      for (let pol = 0; pol < POLICIES.length; pol++) {
        const res = packOrder(o, maxH, pol);
        if (!best || worse(best, res)) best = res;
      }
      if (!best.unplaced.length && best.height <= BAG.H * 0.5) break;
    }
    return best;
  }

  // Subset of items whose total is as close to capPence as possible (without
  // going over) that also fits in the bag. units: [{p: pence, ...item}]
  function bestSubset(units, maxH, capPence = 5000, budgetMs = 400) {
    const t0 = Date.now();
    const n = units.length;
    const reach = new Array(capPence + 1).fill(null);
    reach[0] = { prev: -1, idx: -1 };
    for (let i = 0; i < n; i++) {
      const p = units[i].p;
      if (!(p > 0)) continue;
      for (let s = capPence; s >= p; s--) if (!reach[s] && reach[s - p]) reach[s] = { prev: s - p, idx: i };
    }
    let tried = 0;
    for (let s = capPence; s > 0; s--) {
      if (!reach[s]) continue;
      const pick = [];
      for (let k = s; k > 0; k = reach[k].prev) pick.push(units[reach[k].idx]);
      const res = pack(pick, maxH, 8);
      tried++;
      if (!res.unplaced.length) return { items: pick, pence: s, packing: res };
      if (Date.now() - t0 > budgetMs || tried > 200) break;
    }
    return null;
  }

  root.BagPack = { BAG, parseDims, pack, bestSubset };
})(typeof window !== 'undefined' ? window : globalThis);
