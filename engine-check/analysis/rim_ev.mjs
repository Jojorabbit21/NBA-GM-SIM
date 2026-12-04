// usage (repo root): node engine-check/analysis/rim_ev.mjs   — formula preview only, needs engine-check/measure/v1-<bed>.json
// Analytic preview (not a measurement): what ±2 intensity steps on own-defended rim/paint shots would be worth for each starter, from his real shot counts.
import fs from 'fs';
const interp = (x, c) => { if (x <= c[0][0]) return c[0][1]; for (let i = 1; i < c.length; i++) if (x <= c[i][0]) { const [x0, y0] = c[i - 1], [x1, y1] = c[i]; return y0 + (y1 - y0) * (x - x0) / (x1 - x0); } return c[c.length - 1][1]; };
const CURVE_INT = [[-50, 0], [-25, 0.20], [-15, 0.45], [5, 0.75], [15, 1.0]];
const mult = s => Math.max(0.2, Math.min(2.6, 1 - 0.40 * (s - 69) / 10));
const STEP = 2, V_FOUL = 0.55, OFF_REF = 78;   // points a shooting foul costs the defense on a rim/paint shot (rough), typical finisher rating
for (const bed of ['active', 'legend']) {
  const fx = JSON.parse(fs.readFileSync(`engine-check/fixtures/${bed === 'active' ? 'active' : 'league'}.json`, 'utf8'));
  const A = JSON.parse(fs.readFileSync(`engine-check/measure/v1-${bed}.json`, 'utf8')).all;
  let starters = [];
  if (bed === 'active') for (const t of fx.teams) for (const [pos, id] of Object.entries(t.tactics.starters)) starters.push({ pos, p: fx.players[id] });
  else { const cases = JSON.parse(fs.readFileSync('engine-check/fixtures/cases.json', 'utf8')); const seen = new Set(); for (const c of cases) if (c.id.startsWith('reg-') && !seen.has(c.home)) { seen.add(c.home); for (const [pos, id] of Object.entries(c.homeTactics.starters)) starters.push({ pos, p: fx.players[id] }); } }
  const rows = [];
  for (const { pos, p } of starters) { if (!p) continue; const D = A.def?.[p.name], box = A.playerBox?.[p.name]; if (!D || !box) continue;
    const n = (D.n_Rim ?? 0) + (D.n_Paint ?? 0), f = (D.f_Rim ?? 0) + (D.f_Paint ?? 0), per36 = 36 * n / box.mp;
    const dContest = STEP * 0.006 * interp(p.intDef - OFF_REF, CURVE_INT);            // hit rate taken off per shot when "aggressive"
    const dFoul = STEP * (5 * 0.006 / 4.5) * mult(p.intDef) * (1 / 0.85);              // foul rate added per shot when "aggressive"
    const up = (dContest * 2 - dFoul * V_FOUL) * per36;                                 // points per 36 for "aggressive"; "restrain" is the mirror
    rows.push({ name: p.name, pos, intDef: p.intDef, per36, foulRate: f / n, dContest, dFoul, up });
  }
  const n = rows.length;
  console.log(`\n== ${bed}: ${n} starters — "aggressive" helps ${rows.filter(r => r.up > 0.02).length}, "restrain" helps ${rows.filter(r => r.up < -0.02).length}, about nothing ${rows.filter(r => Math.abs(r.up) <= 0.02).length}`);
  const show = (t, l) => { console.log('  ' + t); for (const r of l) console.log(`     ${r.name.padEnd(18)} ${r.pos.padEnd(3)} intDef ${String(r.intDef).padStart(2)} | rim+paint shots/36 ${r.per36.toFixed(1).padStart(5)}, fouls on ${(100 * r.foulRate).toFixed(1).padStart(4)}% | per shot: contest ${(100 * r.dContest).toFixed(2)}%p, fouls ${(100 * r.dFoul).toFixed(2)}%p | aggressive ${r.up >= 0 ? '+' : ''}${r.up.toFixed(2)} pts/36`); };
  show('aggressive helps most:', [...rows].sort((a, b) => b.up - a.up).slice(0, 5));
  show('restrain helps most:', [...rows].sort((a, b) => a.up - b.up).slice(0, 6));
  const by = (lo, hi) => { const rs = rows.filter(r => r.intDef >= lo && r.intDef < hi); return rs.length ? `${lo}-${hi - 1}: ${rs.length} starters, mean ${(rs.reduce((s, r) => s + r.up, 0) / rs.length).toFixed(2)}` : ''; };
  console.log('  mean "aggressive" value (pts/36) by intDef:  ' + [[0, 55], [55, 66], [66, 80], [80, 90], [90, 101]].map(([a, b]) => by(a, b)).join(' | '));
}
