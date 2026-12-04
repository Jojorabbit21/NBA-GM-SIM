// usage (repo root): node engine-check/analysis/def_scenes.mjs   — needs engine-check/measure/v1-<bed>.json (season --save v1-<bed>)
// Who defends how many shots, and what happens on them — from a saved season measure (per-defender aggregates).
import fs from 'fs';
const Z = ['Rim', 'Paint', 'Mid', '3PT'];
for (const bed of ['active', 'legend']) {
  const fx = JSON.parse(fs.readFileSync(`engine-check/fixtures/${bed === 'active' ? 'active' : 'league'}.json`, 'utf8'));
  const A = JSON.parse(fs.readFileSync(`engine-check/measure/v1-${bed}.json`, 'utf8')).all;
  const byName = new Map(), dup = new Set();
  for (const p of Object.values(fx.players)) { if (byName.has(p.name)) dup.add(p.name); byName.set(p.name, p); }
  const g = A.g;   // team-games
  const rows = [];
  for (const [name, D] of Object.entries(A.def ?? {})) { if (dup.has(name)) continue; const p = byName.get(name); const box = A.playerBox?.[name]; if (!p || !box) continue; rows.push({ name, p, D, P: A.prot?.[name] ?? {}, H: A.helpFoul?.[name] ?? {}, mp: box.mp, pf: box.pf, blk: box.blk }); }
  const sum = (f) => rows.reduce((s, r) => s + f(r), 0);
  const tot = (obj, pre) => Z.reduce((s, z) => s + (obj[pre + z] ?? 0), 0);
  console.log(`\n================ ${bed} (${g} team-games) ================`);
  console.log('per team-game — shots faced by zone (own defender named), own-defender shooting fouls, own blocks:');
  for (const z of Z) console.log(`  ${z.padEnd(6)} shots ${(sum(r => r.D['n_' + z] ?? 0) / g).toFixed(2).padStart(6)}  own fouls ${(sum(r => r.D['f_' + z] ?? 0) / g).toFixed(2).padStart(5)}  (${(100 * sum(r => r.D['f_' + z] ?? 0) / sum(r => r.D['n_' + z] ?? 0)).toFixed(1)}% of shots)  own blocks ${(sum(r => r.D['b_' + z] ?? 0) / g).toFixed(2)}`);
  console.log(`  rim protector engaged on ${(sum(r => tot(r.P, 'n_')) / g).toFixed(2)} rim/paint shots, protector fouls ${(sum(r => tot(r.P, 'f_')) / g).toFixed(2)}, protector blocks ${(sum(r => tot(r.P, 'b_')) / g).toFixed(2)};  help-defender fouls ${(sum(r => Object.values(r.H).reduce((a, b) => a + b, 0)) / g).toFixed(2)}`);
  // by the own defender's rating for the zone (interior for rim/paint, perimeter for mid/3)
  const buckets = [[0, 55], [55, 65], [65, 75], [75, 85], [85, 101]];
  for (const [label, zs, key] of [['Rim', ['Rim'], 'intDef'], ['Paint', ['Paint'], 'intDef'], ['Mid', ['Mid'], 'perDef'], ['3PT', ['3PT'], 'perDef']]) {
    console.log(`\n  ${label} shots by the own defender's ${key}:   share of shots   own foul rate   own block rate   let-go share   FG% allowed (unfouled)`);
    for (const [lo, hi] of buckets) { const rs = rows.filter(r => r.p[key] >= lo && r.p[key] < hi); const s = k => rs.reduce((a, r) => a + zs.reduce((b, z) => b + (r.D[k + z] ?? 0), 0), 0); const n = s('n_'); if (!n) continue;
      console.log(`    ${String(lo).padStart(2)}-${String(hi - 1).padEnd(3)} (${String(rs.length).padStart(3)} players)   ${(100 * n / sum(r => zs.reduce((b, z) => b + (r.D['n_' + z] ?? 0), 0))).toFixed(1).padStart(5)}%          ${(100 * s('f_') / n).toFixed(1).padStart(5)}%          ${(100 * s('b_') / n).toFixed(1).padStart(5)}%          ${(100 * s('l_') / n).toFixed(1).padStart(5)}%        ${(100 * s('m_') / s('a_')).toFixed(1)}%`); }
  }
  console.log(`\n  rim protector by intDef:   engagements/36   foul rate per engagement   block rate per engagement`);
  for (const [lo, hi] of buckets) { const rs = rows.filter(r => r.p.intDef >= lo && r.p.intDef < hi); const n = rs.reduce((a, r) => a + tot(r.P, 'n_'), 0), mp = rs.reduce((a, r) => a + r.mp, 0); if (!n) continue;
    console.log(`    ${String(lo).padStart(2)}-${String(hi - 1).padEnd(3)} (${String(rs.length).padStart(3)} players)   ${(36 * n / mp).toFixed(2).padStart(6)}            ${(100 * rs.reduce((a, r) => a + tot(r.P, 'f_'), 0) / n).toFixed(1).padStart(5)}%                    ${(100 * rs.reduce((a, r) => a + tot(r.P, 'b_'), 0) / n).toFixed(1).padStart(5)}%`); }
  console.log(`\n  per 36 minutes by position:   own-defended rim+paint   mid   3PT   | protector engagements | fouls: own shooting / protector / help / all personal | blocks`);
  for (const pos of ['PG', 'SG', 'SF', 'PF', 'C']) { const rs = rows.filter(r => r.p.position === pos); const mp = rs.reduce((a, r) => a + r.mp, 0); const per = f => (36 * rs.reduce((a, r) => a + f(r), 0) / mp).toFixed(2).padStart(6);
    console.log(`    ${pos.padEnd(3)} ${per(r => (r.D.n_Rim ?? 0) + (r.D.n_Paint ?? 0))}              ${per(r => r.D.n_Mid ?? 0)} ${per(r => r.D['n_3PT'] ?? 0)}   |   ${per(r => tot(r.P, 'n_'))}            |   ${per(r => tot(r.D, 'f_'))} / ${per(r => tot(r.P, 'f_'))} / ${per(r => Object.values(r.H).reduce((a, b) => a + b, 0))} / ${per(r => r.pf)}   | ${per(r => r.blk)}`); }
}
