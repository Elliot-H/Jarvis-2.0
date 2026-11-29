import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
const DD = fs.mkdtempSync('/tmp/sim-'); process.env.DATA_DIR = DD; fs.mkdirSync(path.join(DD, 'elis'), { recursive: true });
const H = await import('../elis-hunt.js'), S = await import('../elis-sim.js');
// a world with a modest real edge in one setup: 58% right, winners run to +1.5R, losers stopped at -1R
let sd = 5; const r = () => ((sd = (sd * 16807) % 2147483647) / 2147483647);
for (const y of ['2022', '2023', '2024', '2025', '2026']) { const arr = []; for (let d = 0; d < 240; d++) { const T = Date.parse(`${y}-01-03T15:00:00Z`) + d * 864e5;
  for (let i = 0; i < 30; i++) { const f = Object.fromEntries(H.KEYS.map(k => [k, 'v' + Math.floor(r() * 3)])); let p = 0.5; if (r() < 0.1) { f.dbOfi30 = 'ask side draining fast'; p = 0.62; }
    const up = r() < p, Rl = up ? 1.5 : -1.05, Rs = up ? -1.05 : 1.5; arr.push({ T, sym: 'S' + i, v: H.KEYS.map(k => f[k]), sw: ['up', 'up', 'up'], t: ['up', 'up', 'up'], r: [[Rl, Rs], [Rl, Rs], [Rl, Rs]], m: 0 }); } }
  H.saveSamples(y, arr); }
H.clearCache(); const rep = await S.run({ simYear: '2026' }); console.log(S.text(rep)); console.log(rep.trades.slice(0, 3));
assert(rep.result.trades > 50 && rep.result.end > 3000 && rep.chosenOn.to === '2025-12-31' && rep.trades.every(t => t.d >= '2026-01-01'), 'chosen on earlier years, simulated on 2026 only, finds the edge');
console.log('SIM TEST PASSED');
