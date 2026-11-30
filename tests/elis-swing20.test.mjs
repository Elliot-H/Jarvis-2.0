import assert from 'node:assert';
import fs from 'node:fs';
const DD = fs.mkdtempSync('/tmp/sw20-'); process.env.DATA_DIR = DD;
const SW = await import('../elis-swing20.js');
// random market: 120 stocks over 320 days, some stocks drop out and come back (sparse rows), news and big-gap event days
let sd = 11; const r = () => ((sd = (sd * 16807) % 2147483647) / 2147483647);
const types = {}, px = {}, days = [];
for (let k = 0; k < 120; k++) { types['S' + k] = k % 17 === 0 ? 'ETF' : 'CS'; px['S' + k] = 10 + r() * 90; }
for (let d = 0; d < 320; d++) {
  const date = new Date(Date.UTC(2025, 0, 2) + d * 86400e3 * 1.4).toISOString().slice(0, 10), b = {}, n = {};
  for (const s in px) {
    const jump = r() < 0.01 ? (r() < 0.5 ? 0.08 : -0.08) : 0, o = px[s] * (1 + jump + (r() - 0.5) * 0.01), c = o * (1 + (r() - 0.5) * 0.06);
    px[s] = c; if (r() < 0.08) continue;
    b[s] = [o, Math.max(o, c) * 1.01, Math.min(o, c) * 0.99, c, Math.round((jump ? 8 : 1) * (2e5 + r() * 1e6)), null, null];
    if (r() < 0.2) n[s] = [Math.floor(r() * 3), Math.floor(r() * 3), Math.floor(r() * 2), Math.floor(r() * 2), Math.floor(r() * 2)];
  }
  days.push({ d: date, b, n });
}
// reference: full-history object path vs. the server path (pack rolled day by day, saved and reloaded mid-way)
const ref = SW.featuresLastDay(days, types);
let p = SW.emptyPack(); days.slice(0, 200).forEach(d => SW.rollPack(p, d, types));
p = SW.decodePack(SW.encodePack(p)); days.slice(200).forEach(d => SW.rollPack(p, d, types));
const got = SW.featuresFromPack(p);
assert.equal(got.length, ref.length, 'same candidates'); assert(ref.length > 50, 'enough candidates');
const m = new Map(ref.map(x => [x.s, x]));
for (const g of got) { const e = m.get(g.s); assert(e, g.s); g.x.forEach((v, j) => assert(Object.is(v, e.x[j]) || Math.abs(v - e.x[j]) < 1e-9, `${g.s} ${SW.model().features[j]}: ${v} vs ${e.x[j]}`)); }
assert(!got.some(g => types[g.s] !== 'CS'), 'common stocks only');
// pick: A = most sure, M = most sure among stocks still moving
const pk = SW.pick(got); assert(pk.A.length === Math.min(1, pk.scored) && pk.M.length <= 3 && pk.top.length === Math.min(10, pk.scored), 'picks'); assert(pk.top.every((t, i, a) => !i || a[i - 1].p >= t.p), 'sorted by certainty');
// tree walk: NaN goes the default way
SW.setModel({ features: SW.model().features, trees: [[0, 0.5, 1, 2, 1, -1]] });
assert(SW.predict([NaN]) > 0.7 && SW.predict([0.4]) > 0.7 && SW.predict([0.6]) < 0.3, 'tree walk');
console.log('SWING20 TEST PASSED', { candidates: got.length, A: pk.A.map(x => x.s), M: pk.M.map(x => x.s) });
