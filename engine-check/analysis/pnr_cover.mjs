// usage (repo root): node engine-check/analysis/pnr_cover.mjs <saved inst name, e.g. inst-pnr-active> [more saved names — their first cell is added as a row]
// Pick-and-roll defense by coverage. For each cell: how often each coverage was drawn against the measured team's man defense (shots only —
// a trapped ball handler who loses the ball never shoots, so trap turnovers show up in the "allowed" columns instead), the expected points of those shots,
// and what the team allowed on the three pick-and-roll plays overall (points per possession, turnovers).
import fs from 'fs';
const names = process.argv.slice(2);
const cellsOf = (name) => JSON.parse(fs.readFileSync(`engine-check/measure/${name}.json`, 'utf8'));
const rows = cellsOf(names[0]).map(c => ({ label: c.value, acc: c.acc }));
for (const n of names.slice(1)) rows.push({ label: n, acc: cellsOf(n)[0].acc });
const B = rows[0].acc;
const paired = (x, y) => { let n = 0, s1 = 0, s2 = 0; for (const id of Object.keys(y)) { if (x[id] === undefined) continue; const d = x[id] - y[id]; n++; s1 += d; s2 += d * d; } const m = s1 / n; return `${m >= 0 ? '+' : ''}${m.toFixed(2)} ±${Math.sqrt(Math.max(0, s2 / n - m * m) / n).toFixed(2)}`; };
const COV = ['drop', 'hedge', 'blitz'];
const f = (v, d = 2) => Number.isFinite(v) ? v.toFixed(d) : '-';
const group = (acc, prefix) => { const P = acc.opp.pnr ?? {}, g = acc.opp.g; const out = {}; for (const [k, w] of Object.entries(P)) { if (!k.startsWith(prefix)) continue; const [key, cov] = k.slice(prefix.length).split('/'); (out[key] ??= {})[cov] = { n: w.n / g, x: w.x / w.n, rp: w.rimPaint / w.n, foul: w.foul / w.n }; } return out; };

console.log(`${names[0]} — pick-and-roll against the measured team's man defense (not switched), per game\n`);
console.log('cell'.padEnd(30) + 'Δ expected margin'.padStart(18) + ' | shots after drop / hedge / blitz (expected pts per shot)'.padEnd(64) + '| allowed: handler poss  PPP   TOV | roll PPP | pop PPP | all PnR pts | team TOV forced, steals');
for (const { label, acc } of rows) {
    const g = acc.opp.g, pl = acc.opp.play; const all = {}; for (const k of ['play:PnR_Handler', 'play:PnR_Roll', 'play:PnR_Pop']) for (const c of COV) { const w = (acc.opp.pnr ?? {})[`${k}/${c}`]; if (!w) continue; (all[c] ??= { n: 0, x: 0 }); all[c].n += w.n; all[c].x += w.x; }
    const cov = COV.map(c => all[c] ? `${f(all[c].n / g, 1).padStart(5)} (${f(all[c].x / all[c].n, 3)})` : '    - (-)').join('  ');
    const pp = (k) => pl[k] ? pl[k].pts / pl[k].poss : NaN; const pnrPts = ['PnR_Handler', 'PnR_Roll', 'PnR_Pop'].reduce((s, k) => s + (pl[k]?.pts ?? 0), 0) / g;
    console.log(label.padEnd(30) + (acc === B ? '' : paired(acc.xmBy, B.xmBy)).padStart(18) + ' | ' + cov.padEnd(62) + `| ${f(pl.PnR_Handler.poss / g, 1).padStart(21)} ${f(pp('PnR_Handler'), 3)} ${f(pl.PnR_Handler.tov / g, 2).padStart(5)} | ${f(pp('PnR_Roll'), 3).padStart(8)} | ${f(pp('PnR_Pop'), 3).padStart(7)} | ${f(pnrPts, 2).padStart(11)} | ${f(acc.opp.tov / g, 2)}, ${f(acc.target.stl / g, 2)}`);
}

const table = (title, prefix, order) => {
    console.log(`\n${title} — base cell: shots per game and expected points per shot`);
    const G = group(B, prefix); const keys = order ?? Object.keys(G).sort();
    console.log(''.padEnd(14) + COV.map(c => c.padStart(22)).join(''));
    for (const k of keys) { if (!G[k]) continue; console.log(k.padEnd(14) + COV.map(c => G[k][c] ? `${f(G[k][c].n, 2).padStart(8)}  ${f(G[k][c].x, 3)}  rim/paint ${f(100 * G[k][c].rp, 0)}%`.padStart(22) : '-'.padStart(22)).join('')); }
};
table('by play', 'play:', ['PnR_Handler', 'PnR_Roll', 'PnR_Pop']);
table("by the screener defender's position", 'pos:', ['C', 'PF', 'SF', 'SG', 'PG']);
table("by the screener defender's speed", 'spd:');
table("by the screener defender's interior defense", 'int:');
table("by the screener defender's trap score (perDef × 0.4 + steal × 0.3 + agility × 0.3)", 'trap:');
