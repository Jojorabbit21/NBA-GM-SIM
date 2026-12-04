// usage (repo root): node engine-check/analysis/catch_cells.mjs <saved inst name, e.g. inst-catch-active>
// An offensive instruction by cell: the measured team's own offense (expected points, threes, catch-and-shoot threes) and the shots of the instructed players
// (how many, what they were worth, per-36 lines), each against the first cell, game by game.
import fs from 'fs';
const [name] = process.argv.slice(2);
const cells = JSON.parse(fs.readFileSync(`engine-check/measure/${name}.json`, 'utf8'));
const B = cells[0].acc;
const paired = (x, y) => { let n = 0, s1 = 0, s2 = 0; for (const id of Object.keys(y)) { if (x[id] === undefined) continue; const d = x[id] - y[id]; n++; s1 += d; s2 += d * d; } const m = s1 / n; return `${m >= 0 ? '+' : ''}${m.toFixed(2)} ±${Math.sqrt(Math.max(0, s2 / n - m * m) / n).toFixed(2)}`; };
const f = (v, d = 2) => Number.isFinite(v) ? v.toFixed(d) : '-';
const cs3 = (acc) => { let n = 0, x = 0; for (const [k, v] of Object.entries(acc.target.playX ?? {})) if (k.endsWith('/cs3')) { n += v.n; x += v.x; } return { n, x }; };

console.log(`${name} — the measured team's own offense, per game\n`);
console.log('cell'.padEnd(18) + 'Δ expected margin'.padStart(18) + ' | own xPts   3PA   exp 3P%   catch-and-shoot 3s (exp pts each)   TOV | instructed players: shots/g (base > this)   exp pts per shot   3s/g   c&s 3s/g   | per 36: pts   FGA   3PA   TS%');
for (const { value, acc } of cells) {
    const T = acc.target, g = T.g, z3 = T.zone?.['3PT'] ?? { a: 0, exp: 0 }, c = cs3(acc);
    const ps = acc.pickShots?.[value], psB = B.pickShots?.[value], pk = acc.pick?.[value], pkB = B.pick?.[value];
    const per36 = (k, d = 1) => pk && pkB ? `${f(36 * pkB[k] / pkB.mp, d)} > ${f(36 * pk[k] / pk.mp, d)}` : '';
    const ts = (x) => 100 * x.pts / (2 * (x.fga + 0.44 * x.fta));
    const inst = ps && psB ? `${f(psB.n / psB.g, 1)} > ${f(ps.n / ps.g, 1)}   ${f(psB.x / psB.n, 3)} > ${f(ps.x / ps.n, 3)}   ${f(psB.three / psB.g, 2)} > ${f(ps.three / ps.g, 2)}   ${f(psB.cs3 / psB.g, 2)} > ${f(ps.cs3 / ps.g, 2)}   | ${per36('pts')}   ${per36('fga')}   ${per36('p3a')}   ${pk && pkB ? f(ts(pkB), 1) + ' > ' + f(ts(pk), 1) : ''}` : '';
    console.log(value.padEnd(18) + (acc === B ? '' : paired(acc.xmBy, B.xmBy)).padStart(18)
        + ` | ${f((T.xfg + T.ftm) / g, 1).padStart(8)}  ${f(T.p3a / g, 1).padStart(5)}  ${f(100 * z3.exp / z3.a, 2).padStart(8)}  ${f(c.n / g, 1).padStart(8)} (${f(c.x / c.n, 3)})`.padEnd(70) + `${f(T.tov / g, 2).padStart(8)} | ${inst}`);
}
const g = B.target.g;
console.log('\nbase cell — own shots by play: shots per game, expected points per shot (free throws included)');
const PX = B.target.playX ?? {};
for (const k of Object.keys(PX).sort((a, b) => PX[b].n - PX[a].n)) console.log(`  ${k.padEnd(22)} ${f(PX[k].n / g, 1).padStart(5)}/g   ${f(PX[k].x / PX[k].n, 3)}`);
