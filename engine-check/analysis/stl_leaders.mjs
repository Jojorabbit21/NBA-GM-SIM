// usage (repo root): node engine-check/analysis/stl_leaders.mjs   — compares saved seasons stl-off-<bed> and stl3-on-<bed>
import fs from 'fs';
for (const bed of ['active', 'legend']) {
  const L = n => JSON.parse(fs.readFileSync(`engine-check/measure/${n}-${bed}.json`, 'utf8')).all;
  const off = L('stl-off'), on = L('stl3-on');
  console.log(`\n== ${bed}: steals per 36 by position (before > after)`);
  for (const pos of ['PG', 'SG', 'SF', 'PF', 'C']) console.log(pos.padEnd(4), (off.byPos[pos].stl / off.byPos[pos].mp * 36).toFixed(2), '>', (on.byPos[pos].stl / on.byPos[pos].mp * 36).toFixed(2));
  const rows = S => Object.entries(S.playerBox).filter(([, v]) => v.mp / v.g >= 24 && v.g >= 60).map(([n, v]) => ({ n, spg: v.stl / v.g, mpg: v.mp / v.g }));
  const a = rows(off).sort((x, y) => y.spg - x.spg), b = rows(on).sort((x, y) => y.spg - x.spg);
  const bm = new Map(b.map(r => [r.n, r.spg])), am = new Map(a.map(r => [r.n, r.spg]));
  console.log('top 10 after (SPG after, before):'); for (const r of b.slice(0, 10)) console.log('  ', r.n.padEnd(22), r.spg.toFixed(2), (am.get(r.n) ?? NaN).toFixed(2));
  console.log('top 5 before (SPG before, after):'); for (const r of a.slice(0, 5)) console.log('  ', r.n.padEnd(22), r.spg.toFixed(2), (bm.get(r.n) ?? NaN).toFixed(2));
  const q = (arr, p) => arr[Math.floor(arr.length * p)].spg.toFixed(2);
  console.log('rank 1 / 10 / 30 / median:', 'before', q(a, 0), a[9].spg.toFixed(2), a[29].spg.toFixed(2), q(a, .5), '| after', q(b, 0), b[9].spg.toFixed(2), b[29].spg.toFixed(2), q(b, .5));
}
