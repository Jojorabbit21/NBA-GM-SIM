// usage (repo root): node engine-check/analysis/paired.mjs <saved inst A>[:cell] <saved inst B>[:cell]   — A minus B, game by game (same teams, same seed); cell defaults to the first
import fs from 'fs';
const load = (spec) => { const [name, cell] = spec.split(':'); const cells = JSON.parse(fs.readFileSync(`engine-check/measure/${name}.json`, 'utf8')); return (cell ? cells.find(c => c.value === cell) : cells[0]).acc; };
const [a, b] = process.argv.slice(2).map(load);
const pair = (x, y) => { let n = 0, s1 = 0, s2 = 0; for (const id of Object.keys(y)) { if (x[id] === undefined) continue; const d = x[id] - y[id]; n++; s1 += d; s2 += d * d; } const m = s1 / n; return `${m >= 0 ? '+' : ''}${m.toFixed(2)} ±${Math.sqrt(Math.max(0, s2 / n - m * m) / n).toFixed(2)} (${n} games)`; };
const side = (acc) => `allowed FTA ${(acc.opp.fta / acc.opp.g).toFixed(1)}, own fouls ${(acc.target.pf / acc.target.g).toFixed(1)}, allowed TS ${(100 * acc.opp.pts / (2 * (acc.opp.fga + 0.44 * acc.opp.fta))).toFixed(1)}`;
console.log(`${process.argv[2]} − ${process.argv[3]}:  margin ${pair(a.mBy, b.mBy)}   expected margin ${pair(a.xmBy, b.xmBy)}   | ${side(a)}  vs  ${side(b)}`);
