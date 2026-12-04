// usage (repo root): node engine-check/analysis/cell_parts.mjs <saved inst name, e.g. inst4-rimDef-active>
// Break a saved instruction measurement into parts: what the defense allowed by zone (expected FG%), fouls, free throws, and the instructed team's own offense.
import fs from 'fs';
const [name] = process.argv.slice(2);
const cells = JSON.parse(fs.readFileSync(`engine-check/measure/${name}.json`, 'utf8'));
const B = cells[0].acc;
const row = (acc) => { const O = acc.opp, T = acc.target, g = O.g; const z = k => O.zone?.[k] ?? { a: 0, m: 0, exp: 0 };
  const ip = { a: z('Rim').a + z('Paint').a, exp: z('Rim').exp + z('Paint').exp }, pe3 = z('3PT'), mid = z('Mid');
  return { ipA: ip.a / g, ipX: 100 * ip.exp / ip.a, midA: mid.a / g, midX: 100 * mid.exp / mid.a, p3A: pe3.a / g, p3X: 100 * pe3.exp / pe3.a, fta: O.fta / g, pf: T.pf / g, tov: O.tov / g, xAllowed: (O.xfg + O.ftm) / g, xOwn: (T.xfg + T.ftm) / g, ownTov: T.tov / g, cond: T.condSum / T.condN }; };
const b = row(B); const f = (v, d = 2) => (v >= 0 ? '+' : '') + v.toFixed(d);
console.log(`${name}\nbase: rim+paint ${b.ipA.toFixed(1)} FGA at expected ${b.ipX.toFixed(2)}% | mid ${b.midA.toFixed(1)} at ${b.midX.toFixed(2)}% | 3PT ${b.p3A.toFixed(1)} at ${b.p3X.toFixed(2)}% | FTA ${b.fta.toFixed(1)} | own fouls ${b.pf.toFixed(1)} | allowed xPts ${b.xAllowed.toFixed(1)} | own xPts ${b.xOwn.toFixed(1)} | stamina ${b.cond.toFixed(1)}`);
console.log('rule'.padEnd(20) + 'rim+paint xFG%'.padStart(15) + 'mid xFG%'.padStart(10) + '3PT xFG%'.padStart(10) + 'FTA'.padStart(7) + 'fouls'.padStart(7) + 'opp TOV'.padStart(9) + 'allowed xPts'.padStart(14) + 'own xPts'.padStart(10) + 'stamina'.padStart(9));
for (const { value, acc } of cells.slice(1)) { const r = row(acc);
  console.log(value.padEnd(20) + f(r.ipX - b.ipX).padStart(15) + f(r.midX - b.midX).padStart(10) + f(r.p3X - b.p3X).padStart(10) + f(r.fta - b.fta).padStart(7) + f(r.pf - b.pf).padStart(7) + f(r.tov - b.tov).padStart(9) + f(r.xAllowed - b.xAllowed).padStart(14) + f(r.xOwn - b.xOwn).padStart(10) + f(r.cond - b.cond, 1).padStart(9)); }
