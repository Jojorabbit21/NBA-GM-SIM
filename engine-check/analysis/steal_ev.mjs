// usage (repo root): node engine-check/analysis/steal_ev.mjs [value of one beaten scene, default 0.1]   — formula preview only (written for the 12-03 baseline-risk trial)
// Analytic preview: per on-ball scene value of each steal-instruction level for every starter (not a measurement).
import fs from 'fs';
const curve = [[40, 0.030], [55, 0.040], [70, 0.052], [80, 0.060], [85, 0.067], [90, 0.075], [95, 0.085], [99, 0.095]];
const interp = (x, c) => { if (x <= c[0][0]) return c[0][1]; for (let i = 1; i < c.length; i++) if (x <= c[i][0]) { const [x0, y0] = c[i - 1], [x1, y1] = c[i]; return y0 + (y1 - y0) * (x - x0) / (x1 - x0); } return c[c.length - 1][1]; };
const K = 2.2, REF = 72, SLOPE = 0.01, BASE = 0.35, Vs = 1.3, Vb = Number(process.argv[2] ?? 0.1), Vf = 0.1;
const skillMult = (s, interior) => Math.max(0.2, Math.min(2.6, 1 - 0.40 * (s - (interior ? 69 : 71)) / 10));
function ev(steal, skill, resistRef, interior) {
  const p = Math.max(0.005, interp(steal, curve) - (resistRef - 70) * 0.001) * 2.4;
  const foul = 0.5 * p * skillMult(skill, interior);
  const wBase = Math.max(0, (REF - skill) * SLOPE), wUp = Math.max(0.10, Math.min(0.70, BASE + (REF - skill) * SLOPE));
  const pu = p * (1 + K * p), pd = p * Math.max(0, 1 - K * p);
  return { p, foul, wBase,
    base: p * Vs - foul * Vf - (1 - p) * wBase * Vb,
    up: pu * Vs - foul * (1 + K * p) * Vf - (1 - pu) * wUp * Vb,
    down: pd * Vs };
}
for (const bed of ['active', 'legend']) {
  const fx = JSON.parse(fs.readFileSync(`engine-check/fixtures/${bed === 'active' ? 'active' : 'league'}.json`, 'utf8'));
  let starters = [];
  if (bed === 'active') for (const t of fx.teams) for (const [pos, id] of Object.entries(t.tactics.starters)) starters.push({ pos, p: fx.players[id], team: t.name });
  else { const cases = JSON.parse(fs.readFileSync('engine-check/fixtures/cases.json', 'utf8')); const seen = new Set(); for (const c of cases) if (c.id.startsWith('reg-') && !seen.has(c.home)) { seen.add(c.home); for (const [pos, id] of Object.entries(c.homeTactics.starters)) starters.push({ pos, p: fx.players[id], team: c.home }); } }
  starters = starters.filter(x => x.p);
  const rows = starters.map(({ pos, p }) => { const big = pos === 'PF' || pos === 'C'; const skill = big ? p.intDef : p.perDef; const e = ev(p.steal, skill, big ? 78 : 86, big); return { name: p.name, pos, steal: p.steal, perDef: p.perDef, intDef: p.intDef, skill, ...e, dDown: e.down - e.base, dUp: e.up - e.base }; });
  const n = rows.length, cnt = f => rows.filter(f).length;
  console.log(`\n== ${bed}: ${n} starters | on-ball skill < 72: ${cnt(r => r.skill < 72)} | < 62: ${cnt(r => r.skill < 62)} | perDef<72 among G/W: ${cnt(r => !['PF','C'].includes(r.pos) && r.perDef < 72)} of ${cnt(r => !['PF','C'].includes(r.pos))}`);
  console.log(`   restrain better than none: ${cnt(r => r.dDown > 0.001)} | aggressive better than none: ${cnt(r => r.dUp > 0.001)} | neither: ${cnt(r => r.dDown <= 0.001 && r.dUp <= 0.001)}`);
  console.log(`   mean baseline beaten prob among all starters: ${(rows.reduce((s, r) => s + r.wBase, 0) / n * 100).toFixed(1)}%  | mean p ${(rows.reduce((s, r) => s + r.p, 0) / n * 100).toFixed(1)}%`);
  const show = (title, list) => { console.log('  ' + title); for (const r of list) console.log(`     ${r.name.padEnd(18)} ${r.pos.padEnd(3)} steal ${String(r.steal).padStart(2)} skill ${String(r.skill).padStart(2)} | p ${(r.p * 100).toFixed(1)}% beaten ${(r.wBase * 100).toFixed(0)}% reach foul ${(r.foul * 100).toFixed(1)}% | restrain ${(r.dDown * 100).toFixed(2)} aggressive ${(r.dUp * 100).toFixed(2)} (pts per 100 on-ball scenes)`); };
  show('restrain helps most:', [...rows].sort((a, b) => b.dDown - a.dDown).slice(0, 8));
  show('aggressive helps most:', [...rows].sort((a, b) => b.dUp - a.dUp).slice(0, 6));
  show('restrain hurts most:', [...rows].sort((a, b) => a.dDown - b.dDown).slice(0, 4));
}
