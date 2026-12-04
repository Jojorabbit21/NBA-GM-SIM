// usage (repo root): node engine-check/analysis/help_cells.mjs <saved inst name, e.g. inst-help-active>
// Help defense by cell: what the measured team's defense did on the other team's shots (help attempts, successes, kick-outs to the man the helper left),
// what each kind of shot was worth, and how often the instructed players were the helper. Turnovers forced by a help steal are not shots, so they show up in steals only.
import fs from 'fs';
const [name] = process.argv.slice(2);
const cells = JSON.parse(fs.readFileSync(`engine-check/measure/${name}.json`, 'utf8'));
const B = cells[0].acc;
const paired = (x, y) => { let n = 0, s1 = 0, s2 = 0; for (const id of Object.keys(y)) { if (x[id] === undefined) continue; const d = x[id] - y[id]; n++; s1 += d; s2 += d * d; } const m = s1 / n; return `${m >= 0 ? '+' : ''}${m.toFixed(2)} ±${Math.sqrt(Math.max(0, s2 / n - m * m) / n).toFixed(2)}`; };
const f = (v, d = 2) => Number.isFinite(v) ? v.toFixed(d) : '-';
const H = (acc, k) => (acc.opp.help ?? {})[k] ?? { n: 0, x: 0, three: 0, rimPaint: 0 };

console.log(`${name} — help defense of the measured team, per game\n`);
console.log('cell'.padEnd(18) + 'Δ expected margin'.padStart(18) + ' | help on shots: attempts  success%  kick-outs | pts per shot: no help  failed  success  kick-out | allowed xPts  TOV  own stl  fouls | instructed players: helps/g (base > this)  success%  kick-outs/g  stl/36');
for (const { value, acc } of cells) {
    const g = acc.opp.g, none = H(acc, 'none'), fail = H(acc, 'fail'), ok = H(acc, 'ok'), kick = H(acc, 'kick');
    const att = fail.n + ok.n + kick.n;
    const ph = acc.pickHelp?.[value], phB = B.pickHelp?.[value], pk = acc.pick?.[value], pkB = B.pick?.[value];
    const inst = ph ? `${f((phB?.n ?? 0) / (phB?.g ?? 1), 1)} > ${f(ph.n / ph.g, 1)}   ${f(100 * (ph.ok ?? 0) / Math.max(1, ph.n), 0)}%   ${f((phB?.kick ?? 0) / (phB?.g ?? 1), 2)} > ${f((ph.kick ?? 0) / ph.g, 2)}   ${pk && pkB ? f(36 * pkB.stl / pkB.mp, 2) + ' > ' + f(36 * pk.stl / pk.mp, 2) : ''}` : '';
    console.log(value.padEnd(18) + (acc === B ? '' : paired(acc.xmBy, B.xmBy)).padStart(18)
        + ` | ${f(att / g, 1).padStart(22)}  ${f(100 * (ok.n + kick.n) / att, 1).padStart(7)}  ${f(kick.n / g, 2).padStart(9)}`
        + ` | ${f(none.x / none.n, 3).padStart(21)}  ${f(fail.x / fail.n, 3).padStart(6)}  ${f(ok.x / ok.n, 3).padStart(7)}  ${f(kick.x / kick.n, 3).padStart(8)}`
        + ` | ${f((acc.opp.xfg + acc.opp.ftm) / g, 1).padStart(12)}  ${f(acc.opp.tov / g, 2)}  ${f(acc.target.stl / g, 2).padStart(7)}  ${f(acc.target.pf / g, 1).padStart(5)} | ${inst}`);
}
const g = B.opp.g;
console.log('\nbase cell — who helps (by the helper\'s position): share of attempts, success%, kick-outs per game');
const HP = B.opp.helpPos ?? {}; const tot = Object.values(HP).reduce((s, v) => s + v.n, 0);
for (const pos of ['PG', 'SG', 'SF', 'PF', 'C']) { const v = HP[pos]; if (!v) continue; console.log(`  ${pos.padEnd(3)} ${f(100 * v.n / tot, 1).padStart(5)}%   ${f(v.n / g, 1).padStart(5)}/g   success ${f(100 * (v.ok ?? 0) / v.n, 1).padStart(5)}%   kick-outs ${f((v.kick ?? 0) / g, 2)}/g`); }
console.log('\nbase cell — kick-out shots by the three-point rating of the man who was left: shots per game, expected points per shot, share that are threes');
const KB = B.opp.kickBy ?? {};
for (const k of Object.keys(KB).sort()) { const v = KB[k]; console.log(`  ${k.padEnd(8)} ${f(v.n / g, 2).padStart(5)}/g   ${f(v.x / v.n, 3)}   threes ${f(100 * v.three / v.n, 0)}%`); }
