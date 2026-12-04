// usage (repo root): node engine-check/analysis/onball_cells.mjs <saved inst name, e.g. inst-onball-active> [rule whose players to show in every cell, e.g. usAce = the ace alone]
// On-ball instructions by cell: the measured team's own offense and the lines of the instructed players, each against the first cell, game by game.
import fs from 'fs';
const [name, showRule] = process.argv.slice(2);
const cells = JSON.parse(fs.readFileSync(`engine-check/measure/${name}.json`, 'utf8'));
const B = cells[0].acc;
const paired = (x, y) => { let n = 0, s1 = 0, s2 = 0; for (const id of Object.keys(y)) { if (x[id] === undefined) continue; const d = x[id] - y[id]; n++; s1 += d; s2 += d * d; } const m = s1 / n; return `${m >= 0 ? '+' : ''}${m.toFixed(2)} ±${Math.sqrt(Math.max(0, s2 / n - m * m) / n).toFixed(2)}`; };
const f = (v, d = 2) => Number.isFinite(v) ? v.toFixed(d) : '-';
const ONBALL = ['Iso', 'PnR_Handler', 'PostUp'];
console.log(`${name} — the measured team's own offense, per game${showRule ? ' (player columns: the players picked by ' + showRule + ')' : ''}\n`);
console.log('cell'.padEnd(16) + 'Δ expected margin'.padStart(18) + ' | own xPts   AST    TOV   kick-out shots | instructed players (base > this): n   on-ball shots/g   all shots/g   exp pts per shot | per 36: pts   FGA   AST   TOV   TS%   stamina');
for (const { value, acc } of cells) {
    const T = acc.target, g = T.g; const r = showRule ?? value; const ps = acc.pickShots?.[r], psB = B.pickShots?.[r], pk = acc.pick?.[r], pkB = B.pick?.[r];   // the same players in every cell when a rule is named
    const onb = (x) => ONBALL.reduce((s, k) => s + (x.play?.[k] ?? 0), 0) / x.g;
    const per36 = (k, d = 1) => `${f(36 * pkB[k] / pkB.mp, d)} > ${f(36 * pk[k] / pk.mp, d)}`;
    const ts = (x) => 100 * x.pts / (2 * (x.fga + 0.44 * x.fta));
    const kick = Object.entries(T.help ?? {}).filter(([k]) => k === 'kick').reduce((s, [, v]) => s + v.n, 0) / g;
    const inst = ps && psB && pk && pkB ? `${f(pk.g / g, 0)}   ${f(onb(psB), 1)} > ${f(onb(ps), 1)}   ${f(psB.n / psB.g, 1)} > ${f(ps.n / ps.g, 1)}   ${f(psB.x / psB.n, 3)} > ${f(ps.x / ps.n, 3)} | ${per36('pts')}   ${per36('fga')}   ${per36('ast')}   ${per36('tov', 2)}   ${f(ts(pkB), 1)} > ${f(ts(pk), 1)}   ${f(pkB.cond / pkB.g, 1)} > ${f(pk.cond / pk.g, 1)}` : '';
    console.log(value.padEnd(16) + (acc === B ? '' : paired(acc.xmBy, B.xmBy)).padStart(18) + ` | ${f((T.xfg + T.ftm) / g, 1).padStart(8)}  ${f(T.ast / g, 1).padStart(5)}  ${f(T.tov / g, 2).padStart(5)}  ${f(kick, 2).padStart(8)}       | ${inst}`);
}
