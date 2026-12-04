// usage (repo root): npx tsx engine-check/analysis/slider_by_team.mts <bed> <saved A>[:cell] <saved B>[:cell]
// A minus B game by game (same teams, same seed), split by the measured team:
// is the gain the same for every team, or does it depend on who that team's defenders are?
import fs from 'node:fs';
import { loadBed, buildGames, type Bed } from '../src/measure.mts';

const [bed, specA, specB] = process.argv.slice(2);
const load = (spec: string) => { const i = spec.indexOf(':'); const name = i < 0 ? spec : spec.slice(0, i), cell = i < 0 ? undefined : spec.slice(i + 1);   // the cell name may itself hold colons (i:pnrDef:c:1)
    const cells = JSON.parse(fs.readFileSync(`engine-check/measure/${name}.json`, 'utf8')); const hit = cell ? cells.find((c: any) => c.value === cell) : cells[0]; if (!hit) throw new Error(`no cell "${cell}" in ${name}`); return hit.acc; };
const A = load(specA), B = load(specB);
const bd = loadBed(bed as Bed); const fx: any = bd.fx;
const ids: string[] = fx.teams.map((t: any) => t.id);
const rounds = Math.round(Object.keys(B.xmBy).length / (ids.length * (ids.length - 1)));
const games = buildGames(bd, rounds);

// the measured team's starting five
// optional 4th argument: `pnr` uses the ratings that matter to pick-and-roll coverage (the starting center and both bigs; the other team's ball handlers and roll men)
const PNR = process.argv[5] === 'pnr', HELP = process.argv[5] === 'help', CATCH = process.argv[5] === 'catch', ONBALL = process.argv[5] === 'onball';   // `catch`: the starters' three-point ratings (who the catch-and-shoot instruction would pick)   // `help`: the ratings behind help defense (the engine's help success gate of the starters)
const FEATS = ONBALL ? ['aceIso', 'isoGap', 'restHandle', 'acePass'] as const : CATCH ? ['bestThree', 'threeGap', 'worstThree', 'meanThree'] as const : HELP ? ['bestHelp', 'helpGap', 'meanHelp', 'bestHelpSteal'] as const : PNR ? ['cSpeed', 'cInt', 'cTrap', 'bigSpeed', 'bigInt', 'bigTrap', 'guardTrap'] as const : ['intDef', 'perDef', 'def', 'bigInt', 'defConsist', 'stamina'] as const;
const OPP_FEATS = PNR ? ['escape', 'bestEscape', 'inside', 'outside'] as const : ['inside', 'outside', 'drawFoul', 'ovr'] as const;   // the other team's starting five (what the defense is facing)
const feat = (team: string): Record<string, number> => {
    const [tac] = bd.tacticsFor(team, ids.find(x => x !== team)!);
    const P = (pos: string) => fx.players[tac.starters[pos]];
    const five = ['PG', 'SG', 'SF', 'PF', 'C'].map(P).filter(Boolean);
    const avg = (k: string, ps = five) => ps.reduce((s: number, p: any) => s + (p[k] ?? 0), 0) / ps.length;
    const bigs = [P('PF'), P('C')].filter(Boolean), guards = [P('PG'), P('SG')].filter(Boolean), C = P('C') ?? bigs[0];
    const trap = (p: any) => p.perDef * 0.4 + p.steal * 0.3 + p.agility * 0.3;          // the engine's trap score (SIM_CONFIG.BLITZ)
    const escape = (p: any) => p.handling * 0.5 + p.passVision * 0.25 + p.passIq * 0.25;   // the engine's escape skill of a trapped ball handler
    const mean = (v: number[]) => v.reduce((a, x) => a + x, 0) / v.length;
    return { intDef: avg('intDef'), perDef: avg('perDef'), def: (avg('intDef') + avg('perDef')) / 2, bigInt: avg('intDef', bigs), defConsist: avg('defConsist'), stamina: avg('stamina'),
        inside: (avg('layup') + avg('dunk') + avg('closeShot')) / 3, outside: (avg('threeCorner') + avg('three45') + avg('threeTop')) / 3, drawFoul: avg('drawFoul'), ovr: avg('ovr'),
        cSpeed: C.speed, cInt: C.intDef, cTrap: trap(C), bigSpeed: avg('speed', bigs), bigTrap: mean(bigs.map(trap)), guardTrap: mean(guards.map(trap)),
        escape: mean(guards.map(escape)), bestEscape: Math.max(...five.map(escape)),
        ...(() => { const cl = (x: number) => Math.max(0, Math.min(1, x)); const gate = (p: any) => 100 * cl((p.helpDefIq - 60) / 40) * cl(((p.agility + p.speed) / 2 - 55) / 40);   // help success in percent (SIM_CONFIG.HELP_DEFENSE gates)
            const gs = five.map(gate), top = five[gs.indexOf(Math.max(...gs))]; const rest = gs.filter((_, i) => i !== gs.indexOf(Math.max(...gs)));
            return { bestHelp: Math.max(...gs), meanHelp: mean(gs), helpGap: Math.max(...gs) - mean(rest), bestHelpSteal: top.steal }; })(),
        ...(() => { const t3 = five.map((p: any) => (p.threeCorner + p.three45 + p.threeTop) / 3).sort((a: number, b: number) => b - a);
            return { bestThree: t3[0], worstThree: t3[t3.length - 1], meanThree: mean(t3), threeGap: t3[0] - mean(t3.slice(1)) }; })(),
        ...(() => { const three = (p: any) => (p.threeCorner + p.three45 + p.threeTop) / 3;   // the isolation score on raw ratings, as in the on-ball rules of measure.mts
            const iso = (p: any) => { const ins = (p.closeShot + p.layup + p.dunk) / 3, out = p.midRange * 0.4 + three(p) * 0.6; return p.handling * 0.25 + (Math.max(ins, out) * 0.7 + Math.min(ins, out) * 0.3) * 0.75; };
            const byIso = [...five].sort((a: any, b: any) => iso(b) - iso(a)), ace = byIso[0], rest = byIso.slice(1);
            return { aceIso: iso(ace), isoGap: iso(ace) - mean(rest.map(iso)), restHandle: mean(rest.map((p: any) => p.handling)), acePass: (ace.passVision + ace.passAcc) / 2 }; })() };
};
const F = new Map(ids.map(t => [t, feat(t)]));

const rows: { team: string; opp: string; d: number }[] = [];
for (const { c, target } of games) { const a = A.xmBy[c.id], b = B.xmBy[c.id]; if (a === undefined || b === undefined) continue; rows.push({ team: target === 'home' ? c.home : c.away, opp: target === 'home' ? c.away : c.home, d: a - b }); }
const mean = (v: number[]) => v.reduce((s, x) => s + x, 0) / v.length;
const sd = (v: number[]) => { const m = mean(v); return Math.sqrt(v.reduce((s, x) => s + (x - m) ** 2, 0) / (v.length - 1)); };
const all = rows.map(r => r.d);
const sg = (v: number, d = 2) => (v >= 0 ? '+' : '') + v.toFixed(d);
console.log(`${bed}: ${specA} − ${specB}   all teams ${sg(mean(all))} ±${(sd(all) / Math.sqrt(all.length)).toFixed(2)} (${all.length} games, ${rounds} rounds)`);

// spread between teams, with the part that game-to-game noise alone would produce taken out
const by = new Map<string, number[]>(); for (const r of rows) (by.get(r.team) ?? by.set(r.team, []).get(r.team)!).push(r.d);
const tm = [...by].map(([team, v]) => ({ team, m: mean(v), n: v.length, s2: sd(v) ** 2 }));
const pooled = mean(tm.map(t => t.s2)), nBar = mean(tm.map(t => t.n));
const observed = sd(tm.map(t => t.m)) ** 2, noise = pooled / nBar;
const Q = tm.reduce((s, t) => s + t.n * (t.m - mean(all)) ** 2, 0) / pooled;
console.log(`  between teams: team means spread SD ${Math.sqrt(observed).toFixed(2)} (noise alone would give ${Math.sqrt(noise).toFixed(2)}) → real spread SD ≈ ${Math.sqrt(Math.max(0, observed - noise)).toFixed(2)};  Q ${Q.toFixed(1)} on ${tm.length - 1} df (no real spread → ${tm.length - 1} ± ${Math.sqrt(2 * (tm.length - 1)).toFixed(1)})`);

const byOpp = new Map<string, number[]>(); for (const r of rows) (byOpp.get(r.opp) ?? byOpp.set(r.opp, []).get(r.opp)!).push(r.d);
for (const k of OPP_FEATS) {   // same split, by who the opponent is
    const x = rows.map(r => F.get(r.opp)![k]), mx = mean(x), my = mean(all);
    let sxx = 0, sxy = 0; for (let i = 0; i < x.length; i++) { sxx += (x[i] - mx) ** 2; sxy += (x[i] - mx) * (all[i] - my); }
    const b = sxy / sxx; let sse = 0; for (let i = 0; i < x.length; i++) sse += (all[i] - my - b * (x[i] - mx)) ** 2;
    const se = Math.sqrt(sse / (x.length - 2) / sxx);
    const order = [...ids].sort((p, q) => F.get(p)![k] - F.get(q)![k]); const third = Math.floor(order.length / 3);
    const grp = (ts: string[]) => { const v = ts.flatMap(t => byOpp.get(t) ?? []); return `${sg(mean(v))} ±${(sd(v) / Math.sqrt(v.length)).toFixed(2)} (${k} ${mean(ts.map(t => F.get(t)![k])).toFixed(0)})`; };
    console.log(`  vs opp ${k.padEnd(9)} per +10: ${sg(b * 10)} ±${(se * 10).toFixed(2)} (t ${(b / se).toFixed(1)})   bottom third ${grp(order.slice(0, third))}   middle ${grp(order.slice(third, order.length - third))}   top third ${grp(order.slice(order.length - third))}`);
}
for (const k of FEATS) {
    const x = rows.map(r => F.get(r.team)![k]), mx = mean(x), my = mean(all);
    let sxx = 0, sxy = 0; for (let i = 0; i < x.length; i++) { sxx += (x[i] - mx) ** 2; sxy += (x[i] - mx) * (all[i] - my); }
    const b = sxy / sxx; let sse = 0; for (let i = 0; i < x.length; i++) sse += (all[i] - my - b * (x[i] - mx)) ** 2;
    const se = Math.sqrt(sse / (x.length - 2) / sxx);
    const order = [...tm].sort((p, q) => F.get(p.team)![k] - F.get(q.team)![k]); const third = Math.floor(order.length / 3);
    const grp = (ts: typeof tm) => { const v = ts.flatMap(t => by.get(t.team)!); return `${sg(mean(v))} ±${(sd(v) / Math.sqrt(v.length)).toFixed(2)} (${k} ${mean(ts.map(t => F.get(t.team)![k])).toFixed(0)})`; };
    console.log(`  by ${k.padEnd(10)} per +10: ${sg(b * 10)} ±${(se * 10).toFixed(2)} (t ${(b / se).toFixed(1)})   bottom third ${grp(order.slice(0, third))}   middle ${grp(order.slice(third, order.length - third))}   top third ${grp(order.slice(order.length - third))}`);
}
