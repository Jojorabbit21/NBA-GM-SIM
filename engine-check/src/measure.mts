// League-scale measurement: season tables and one-slider sweeps. Results here are statistics, not fingerprints —
// use them to judge a change that is meant to move results (the check/parity commands judge changes that are not).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { ROOT, loadEngine, loadLedger, runCase, applyConfig, type Case, type EngineName, type Fixture } from './engine.mts';

const DIR = path.join(ROOT, 'engine-check');
export type Bed = 'active' | 'legend';
type Num = Record<string, any>;   // nested objects of numbers only, so that shards merge by plain addition

interface BedData { fx: Fixture; tacticsFor: (team: string, opp: string) => [any, any]; }

export function loadBed(bed: Bed): BedData {
    if (bed === 'active') {
        const fx: any = JSON.parse(fs.readFileSync(path.join(DIR, 'fixtures', 'active.json'), 'utf8'));
        const by = new Map<string, any>(fx.teams.map((t: any) => [t.id, t]));
        return { fx, tacticsFor: (team, opp) => {
            const t = by.get(team); const tactics = structuredClone(t.tactics);
            tactics.sliders = { ...tactics.sliders, ...(t.offVs[opp] ?? {}) };
            return [tactics, t.depth];
        } };
    }
    const fx: Fixture = JSON.parse(fs.readFileSync(path.join(DIR, 'fixtures', 'league.json'), 'utf8'));
    const cases: Case[] = JSON.parse(fs.readFileSync(path.join(DIR, 'fixtures', 'cases.json'), 'utf8'));
    const m = new Map<string, [any, any]>();
    for (const c of cases) if (c.id.startsWith('reg-') && !m.has(c.home)) m.set(c.home, [c.homeTactics, c.homeDepth]);
    return { fx, tacticsFor: team => m.get(team)! };
}

/** Every ordered pair of teams once per round (30 teams → 870 games a round). `target` (sweeps) alternates between home and away. */
/** Player-instruction rules for the measured team: which player of its starting five gets which instruction.
 *  screen rules — startC: the starting center is the screener / bestFin, worstFin: the better or worse finisher of the starting PF and C /
 *  startSF: the starting small forward / noC: the starting center never screens. */
export function resolveInst(fx: Fixture, tactics: any, rule: string, oppTactics?: any): Record<string, any> {
    const st = tactics?.starters ?? {}; const P = (pos: string) => fx.players[st[pos]] as any;
    const fin = (p: any) => (p.layup + p.dunk + p.closeShot) / 3;
    const bigs = [P('PF'), P('C')].filter(Boolean).sort((a, b) => fin(b) - fin(a));
    const one = (p: any, v: number) => p ? { [p.id]: { screen: v } } : {};
    if (rule.startsWith('attr:')) {   // attr:steal=+15 — shift one rating of the five starters (capped 25..99); a yardstick for what a rating is worth
        const [k, d] = rule.slice(5).split('=');
        return Object.fromEntries(['PG', 'SG', 'SF', 'PF', 'C'].map(pos => P(pos)).filter(Boolean).map(p => [p.id, { __attr: { [k]: Math.max(25, Math.min(99, (p[k] ?? 0) + Number(d))) } }]));
    }
    if (rule.startsWith('i:')) {   // i:<instruction>:<who>:<value>[:<attr><op><n>] — who: all | strong (rating ≥ 80) | elite (≥ 88) | good (80-87) | mid (66-79) | weak (< 66) | bigs | guards | c | pf, by the rating that instruction is about;
        //   the optional last part narrows the pick by one rating, e.g. i:pnrDef:bigs:1:speed>=70 or i:pnrDef:bigs:-1:trap<55 (trap = the engine's trap score: perDef × 0.4 + steal × 0.3 + agility × 0.3)
        const [, field, who, val, cond] = rule.split(':'); const v = Number(val);
        const key = field === 'rimDef' ? 'intDef' : field === 'steal' ? 'steal' : field === 'help' ? 'helpDefIq' : 'perDef';
        const cm = cond?.match(/^(\w+)(<|>=)(\d+)$/); if (cond && !cm) throw new Error(`bad condition in ${rule}`);
        const rating = (p: any, k: string) => k === 'trap' ? p.perDef * 0.4 + p.steal * 0.3 + p.agility * 0.3 : p[k];
        const condOk = (p: any) => !cm || (cm[2] === '<' ? rating(p, cm[1]) < Number(cm[3]) : rating(p, cm[1]) >= Number(cm[3]));
        const five = ['PG', 'SG', 'SF', 'PF', 'C'].map(pos => ({ pos, p: P(pos) })).filter(x => x.p);
        const pick = who === 'all' ? five : who === 'strong' ? five.filter(x => x.p[key] >= 80) : who === 'elite' ? five.filter(x => x.p[key] >= 88) : who === 'good' ? five.filter(x => x.p[key] >= 80 && x.p[key] < 88) : who === 'weak' ? five.filter(x => x.p[key] < 66) : who === 'mid' ? five.filter(x => x.p[key] >= 66 && x.p[key] < 80)
            : who === 'bigs' ? five.filter(x => x.pos === 'PF' || x.pos === 'C') : who === 'guards' ? five.filter(x => x.pos === 'PG' || x.pos === 'SG') : who === 'c' ? five.filter(x => x.pos === 'C') : who === 'pf' ? five.filter(x => x.pos === 'PF') : [];
        return Object.fromEntries(pick.filter(x => condOk(x.p)).map(x => [x.p.id, { [field]: v }]));
    }
    switch (rule) {
        case 'base': return {};
        case 'startC': return one(P('C'), 1);
        case 'bestFin': return one(bigs[0], 1);
        case 'worstFin': return one(bigs[bigs.length - 1], 1);
        case 'startSF': return one(P('SF'), 1);
        case 'noC': return one(P('C'), -1);
        // defense — steal instruction on the two starters who defend their own area best / worst (perimeter for guards and wings, interior for bigs)
        case 'stDef2Up': case 'stBadDef2Up': {
            const five = ['PG', 'SG', 'SF', 'PF', 'C'].map(pos => ({ p: P(pos), d: P(pos) ? (pos === 'PF' || pos === 'C' ? P(pos).intDef : P(pos).perDef) : 0 })).filter(x => x.p).sort((a, b) => b.d - a.d);
            return Object.fromEntries((rule === 'stDef2Up' ? five.slice(0, 2) : five.slice(-2)).map(x => [x.p.id, { steal: 1 }]));
        }
        case 'stBadDef2Down': case 'stLowCons2Down': case 'stBest2Down': {   // "restrain" on the two worst area defenders / the two least consistent defenders / the two best stealers
            const key = (pos: string) => rule === 'stBadDef2Down' ? -(pos === 'PF' || pos === 'C' ? P(pos).intDef : P(pos).perDef) : rule === 'stLowCons2Down' ? -P(pos).defConsist : P(pos).steal;
            const five = ['PG', 'SG', 'SF', 'PF', 'C'].filter(pos => P(pos)).sort((a, b) => key(b) - key(a));
            return Object.fromEntries(five.slice(0, 2).map(pos => [P(pos).id, { steal: -1 }]));
        }
        // steal instruction by what a player is: "weak" = on-ball rating (perimeter for guards and wings, interior for bigs) under the reference 72
        // offense — on-ball instructions. ace = the starter with the best isolation score (the engine's formula on the raw ratings); the misfit = the worst ball handler
        //   us* = usage (who holds the ball): 1 up, -1 down, -2 minimum / sp* = shoot or pass with the ball: 1 shoot first, -1 pass first
        case 'usAce': case 'usAce2': case 'usAceRest': case 'usAceRestMin': case 'usAceDown': case 'usAceMin': case 'usWorstUp': case 'usWorstMin': case 'usWorst2Min':
        case 'spAceShoot': case 'spAcePass': case 'spAllShoot': case 'spAllPass': case 'spPasserPass': case 'spPasserShoot': {
            const three = (p: any) => (p.threeCorner + p.three45 + p.threeTop) / 3;
            const iso = (p: any) => { const ins = (p.closeShot + p.layup + p.dunk) / 3, out = p.midRange * 0.4 + three(p) * 0.6; return p.handling * 0.25 + (Math.max(ins, out) * 0.7 + Math.min(ins, out) * 0.3) * 0.75; };
            const five = ['PG', 'SG', 'SF', 'PF', 'C'].map(pos => P(pos)).filter(Boolean);
            const byIso = [...five].sort((a, b) => iso(b) - iso(a)), byHandle = [...five].sort((a, b) => a.handling - b.handling);
            const byPass = [...five].sort((a, b) => (b.passVision + b.passAcc) - (a.passVision + a.passAcc));
            const set = (xs: any[], f: string, v: number) => Object.fromEntries(xs.map(q => [q.id, { [f]: v }]));
            if (rule === 'usAce') return set(byIso.slice(0, 1), 'usage', 1);
            if (rule === 'usAce2') return set(byIso.slice(0, 2), 'usage', 1);
            if (rule === 'usAceRest') return { ...set(byIso.slice(0, 1), 'usage', 1), ...set(byIso.slice(1), 'usage', -1) };
            if (rule === 'usAceRestMin') return { ...set(byIso.slice(0, 1), 'usage', 1), ...set(byIso.slice(1), 'usage', -2) };
            if (rule === 'usAceDown') return set(byIso.slice(0, 1), 'usage', -1);
            if (rule === 'usAceMin') return set(byIso.slice(0, 1), 'usage', -2);
            if (rule === 'usWorstUp') return set(byHandle.slice(0, 1), 'usage', 1);
            if (rule === 'usWorstMin') return set(byHandle.slice(0, 1), 'usage', -2);
            if (rule === 'usWorst2Min') return set(byHandle.slice(0, 2), 'usage', -2);
            if (rule === 'spAceShoot') return set(byIso.slice(0, 1), 'shotPass', 1);
            if (rule === 'spAcePass') return set(byIso.slice(0, 1), 'shotPass', -1);
            if (rule === 'spAllShoot') return set(five, 'shotPass', 1);
            if (rule === 'spAllPass') return set(five, 'shotPass', -1);
            if (rule === 'spPasserPass') return set(byPass.slice(0, 1), 'shotPass', -1);
            return set(byPass.slice(0, 1), 'shotPass', 1);   // spPasserShoot: the best passer told to shoot first
        }
        // offense — catch-and-shoot instruction (who receives and shoots), by the starters' three-point rating (average of corner / 45 / top)
        case 'csBest': case 'csBest2': case 'csWorst': case 'csBestDown': case 'csWorstDown': case 'csWorst2Down': case 'csSmart': case 'csSmart2': {
            const three = (p: any) => (p.threeCorner + p.three45 + p.threeTop) / 3;
            const five = ['PG', 'SG', 'SF', 'PF', 'C'].map(pos => P(pos)).filter(Boolean).sort((a, b) => three(b) - three(a));
            const set = (xs: any[], v: number) => Object.fromEntries(xs.map(p => [p.id, { catchShot: v }]));
            if (rule === 'csBest') return set(five.slice(0, 1), 1);
            if (rule === 'csBest2') return set(five.slice(0, 2), 1);
            if (rule === 'csWorst') return set(five.slice(-1), 1);
            if (rule === 'csBestDown') return set(five.slice(0, 1), -1);
            if (rule === 'csWorstDown') return set(five.slice(-1), -1);
            if (rule === 'csWorst2Down') return set(five.slice(-2), -1);
            if (rule === 'csSmart') return { ...set(five.slice(0, 1), 1), ...set(five.slice(-1), -1) };
            return { ...set(five.slice(0, 2), 1), ...set(five.slice(-2), -1) };   // csSmart2: the two best shooters up, the two worst down
        }
        // defense — help instruction (who goes to help), designated like the screener: by the engine's own help success (helpDefIq gate × athletic gate, SIM_CONFIG.HELP_DEFENSE)
        // and by whom each starter guards (the other team's starter in the same slot — needs oppTactics)
        case 'hpBest': case 'hpBest2': case 'hpMid': case 'hpWorst': case 'hpBestStay': case 'hpWorstStay': case 'hpWorst2Stay': case 'hpShooterStay': case 'hpShooter2Stay': case 'hpNonShooterGo': case 'hpShooterGo': case 'hpSmart': {
            const cl = (x: number) => Math.max(0, Math.min(1, x));
            const succ = (p: any) => cl((p.helpDefIq - 60) / 40) * cl(((p.agility + p.speed) / 2 - 55) / 40);
            const three = (p: any) => (p.threeCorner + p.three45 + p.threeTop) / 3;
            const five = ['PG', 'SG', 'SF', 'PF', 'C'].map(pos => ({ p: P(pos), o: oppTactics?.starters?.[pos] ? fx.players[oppTactics.starters[pos]] as any : undefined })).filter(x => x.p);
            const bySucc = [...five].sort((a, b) => succ(b.p) - succ(a.p));
            const byOppThree = five.filter(x => x.o).sort((a, b) => three(b.o) - three(a.o));   // first = guards the other team's best three-point shooter
            const set = (xs: typeof five, v: number) => Object.fromEntries(xs.map(x => [x.p.id, { help: v }]));
            if (rule === 'hpBest') return set(bySucc.slice(0, 1), 1);
            if (rule === 'hpBest2') return set(bySucc.slice(0, 2), 1);
            if (rule === 'hpMid') return set(bySucc.slice(2, 3), 1);
            if (rule === 'hpWorst') return set(bySucc.slice(-1), 1);
            if (rule === 'hpBestStay') return set(bySucc.slice(0, 1), -1);
            if (rule === 'hpWorstStay') return set(bySucc.slice(-1), -1);
            if (rule === 'hpWorst2Stay') return set(bySucc.slice(-2), -1);
            if (rule === 'hpShooterStay') return set(byOppThree.slice(0, 1), -1);
            if (rule === 'hpShooter2Stay') return set(byOppThree.slice(0, 2), -1);
            if (rule === 'hpNonShooterGo') return set(byOppThree.slice(-1), 1);
            if (rule === 'hpShooterGo') return set(byOppThree.slice(0, 1), 1);
            return { ...set(byOppThree.slice(-1), 1), ...set(byOppThree.slice(0, 1), -1) };   // hpSmart: the defender of the worst shooter helps, the defender of the best shooter stays
        }
        case 'stWeakDown': case 'stStrongDown': case 'stWeakUp': case 'stFit': case 'stFitDown': case 'stFitUp': {
            const five = ['PG', 'SG', 'SF', 'PF', 'C'].filter(pos => P(pos)).map(pos => ({ p: P(pos), d: pos === 'PF' || pos === 'C' ? P(pos).intDef : P(pos).perDef }));
            const set = (xs: typeof five, v: number) => Object.fromEntries(xs.map(x => [x.p.id, { steal: v }]));
            if (rule === 'stWeakDown') return set(five.filter(x => x.d < 72), -1);
            if (rule === 'stStrongDown') return set(five.filter(x => x.d >= 72), -1);
            if (rule === 'stWeakUp') return set(five.filter(x => x.d < 72), 1);
            // "fit": restrain the weak defenders who do not steal much, send the elite thieves who also defend well, leave the rest alone
            const down = five.filter(x => x.d < 66 && x.p.steal <= 65), up = five.filter(x => x.p.steal >= 85 && x.d >= 80);
            return { ...(rule !== 'stFitUp' ? set(down, -1) : {}), ...(rule !== 'stFitDown' ? set(up, 1) : {}) };
        }
        // defense — steal instruction: by each starter's steal rating
        case 'stAllUp': case 'stAllDown': case 'stBestUp': case 'stBest2Up': case 'stWorstUp': case 'stWorst2Up': case 'stWorstDown': case 'stWorst2Down': case 'stSmart': {
            const five = ['PG', 'SG', 'SF', 'PF', 'C'].map(pos => P(pos)).filter(Boolean).sort((a, b) => (b.steal ?? b.stl ?? 0) - (a.steal ?? a.stl ?? 0));
            const set = (xs: any[], v: number) => Object.fromEntries(xs.map(x => [x.id, { steal: v }]));
            if (rule === 'stAllUp') return set(five, 1);
            if (rule === 'stAllDown') return set(five, -1);
            if (rule === 'stBestUp') return set(five.slice(0, 1), 1);
            if (rule === 'stBest2Up') return set(five.slice(0, 2), 1);
            if (rule === 'stWorstUp') return set(five.slice(-1), 1);
            if (rule === 'stWorst2Up') return set(five.slice(-2), 1);
            if (rule === 'stWorstDown') return set(five.slice(-1), -1);
            if (rule === 'stWorst2Down') return set(five.slice(-2), -1);
            return { ...set(five.slice(0, 2), 1), ...set(five.slice(-2), -1) };
        }
        default: throw new Error(`unknown instruction rule ${rule}`);
    }
}

export function buildGames(bd: BedData, rounds: number, over?: Record<string, number>, settings?: Record<string, unknown>, inst?: string): { c: Case; target: 'home' | 'away' }[] {
    const ids = bd.fx.teams.map(t => t.id); const out: { c: Case; target: 'home' | 'away' }[] = [];
    let i = 0;
    for (let r = 0; r < rounds; r++) for (const home of ids) for (const away of ids) {
        if (home === away) continue;
        const [ht, hd] = bd.tacticsFor(home, away), [at, ad] = bd.tacticsFor(away, home);
        const target = (i + r) % 2 === 0 ? 'home' : 'away';
        const c: Case = { id: `m-${i}`, note: '', seed: 7000003 + i * 104729, home, away, homeTactics: ht, homeDepth: hd, awayTactics: at, awayDepth: ad, settings };
        if (over) { if (target === 'home') c.homeSliders = over; else c.awaySliders = over; }
        if (inst) { if (target === 'home') c.homeInst = resolveInst(bd.fx, ht, inst, at); else c.awayInst = resolveInst(bd.fx, at, inst, ht); }
        out.push({ c, target }); i++;
    }
    return out;
}

const inc = (o: Num, k: string, v = 1) => { o[k] = (o[k] ?? 0) + v; };
const sub = (o: Num, k: string): Num => (o[k] ??= {});
export function merge(a: Num, b: Num): Num {
    for (const [k, v] of Object.entries(b)) { if (typeof v === 'number') a[k] = (a[k] ?? 0) + v; else a[k] = merge(a[k] ?? {}, v); }
    return a;
}

const BOX = ['pts', 'fga', 'fgm', 'p3a', 'p3m', 'fta', 'ftm', 'tov', 'offReb', 'defReb', 'ast', 'stl', 'blk', 'pf'] as const;
const SCREEN_PLAYS = new Set(['PnR_Handler', 'PnR_Roll', 'PnR_Pop', 'Handoff', 'OffBallScreen']);
const bucket = (v: number) => v < 65 ? 'd<65' : v < 75 ? 'd65-74' : v < 85 ? 'd75-84' : 'd85+';

/** Expected points of one shot record — rate × value; a fouled shot or a blocked shot keeps its real outcome. */
const xShot = (s: any) => { const m = s.meta, val = m.zone === '3PT' ? 3 : 2; return m.foul ? (m.made ? val : 0) : m.blocked ? 0 : s.rate * val; };
const xPts = (t: { box: any[]; shots: any[] }) => t.shots.reduce((a, s) => a + xShot(s), 0) + t.box.reduce((a, p) => a + (p.ftm ?? 0), 0);
const STEAL_INST = (v: any) => v && typeof v === 'object' && v.steal !== undefined;

/** One team's offense in one game (so: what the other team's defense allowed). */
function addSide(S: Num, box: any[], play: Record<string, any> | undefined, shots: any[], attrOf: Map<string, any>, withPlayers: boolean) {
    inc(S, 'g');
    for (const p of box) { for (const k of BOX) inc(S, k, p[k] ?? 0); if (p.mp > 0) { inc(S, 'condSum', p.condition ?? 0); inc(S, 'condN'); } }
    for (const p of box) { if (!(p.mp > 0)) continue; const P = sub(sub(S, 'byPos'), p.position ?? '?'); inc(P, 'mp', p.mp); inc(P, 'pf', p.pf ?? 0); inc(P, 'fta', p.fta ?? 0); inc(P, 'pts', p.pts ?? 0); inc(P, 'stl', p.stl ?? 0); inc(P, 'fo', (p.pf ?? 0) >= 6 ? 1 : 0); inc(P, 'pf5', (p.pf ?? 0) >= 5 ? 1 : 0); inc(P, 'n'); }
    if (withPlayers) for (const p of box) { if (!(p.mp > 0)) continue; const B = sub(sub(S, 'playerBox'), p.playerName ?? p.name ?? p.playerId); for (const k of ['pts', 'fga', 'fgm', 'fta', 'mp', 'stl', 'tov', 'pf', 'blk']) inc(B, k, p[k] ?? 0); inc(B, 'g'); }
    for (const p of box) { const n = (p.scrClean ?? 0) + (p.scrPartial ?? 0) + (p.scrFail ?? 0); if (!n) continue; const X = sub(sub(S, 'screens'), p.position ?? '?'); inc(X, 'clean', p.scrClean ?? 0); inc(X, 'partial', p.scrPartial ?? 0); inc(X, 'fail', p.scrFail ?? 0); }   // judged screens by the screener's position
    for (const [pt, v] of Object.entries(play ?? {})) { const P = sub(sub(S, 'play'), pt); for (const k of ['poss', 'pts', 'fga', 'fgm', 'fta', 'tov']) inc(P, k, (v as any)[k] ?? 0); }
    for (const s of shots) {
        const m = s.meta; const dAll = attrOf.get(m.defender);
        // expected points of the shot: its make rate instead of the make/miss coin (fouled or blocked shots keep what happened) — takes most of the luck out of a margin
        inc(S, 'xfg', xShot(s));
        if (m.lapse) inc(S, 'lapse');
        if (withPlayers) {   // per defender: shots he defended as the own defender, by zone — fouls he committed on them, his blocks, how often he had let go; and the same for the engaged rim protector
            if (m.defender) { const D = sub(sub(S, 'def'), m.defender); inc(D, 'n_' + m.zone); inc(D, 'x_' + m.zone, s.rate); if (m.foul && m.foulRole === 'primary') inc(D, 'f_' + m.zone); if (m.blocked && !m.helpBlock) inc(D, 'b_' + m.zone); if (m.lapse) inc(D, 'l_' + m.zone); if (!m.foul && m.made) inc(D, 'm_' + m.zone); if (!m.foul) inc(D, 'a_' + m.zone); }
            if (m.protector) { const P = sub(sub(S, 'prot'), m.protector); inc(P, 'n_' + m.zone); if (m.foul && m.foulRole === 'protector') inc(P, 'f_' + m.zone); if (m.blocked && m.helpBlock) inc(P, 'b_' + m.zone); }
            if (m.foul && m.foulRole === 'help' && m.fouler) inc(sub(sub(S, 'helpFoul'), m.fouler), m.zone);
        }
        if (!m.foul && m.lapse !== undefined) { const L = sub(sub(S, 'blkLapse'), `${m.zone}/${m.lapse ? 'lapse' : 'stay'}`); inc(L, 'n'); inc(L, 'rate', s.rate); if (m.blocked) inc(L, m.helpBlock ? 'help' : 'own'); }   // unfouled shots: blocked by the own defender or by the rim protector, split by whether the own defender had let go
        if (m.reachBeaten) { inc(S, 'beaten'); inc(sub(S, 'beatenPos'), dAll?.position ?? '?'); }   // the on-ball defender reached for a steal and was beaten (steal instruction / baseline risk)
        {   // every shot attempt, fouled or not: who defended it and which modifiers applied
            const D = sub(sub(S, 'shotZ'), m.zone); inc(D, 'n'); inc(D, 'foul', m.foul ? 1 : 0); inc(D, 'rate', s.rate);
            if (dAll) { inc(D, 'dn'); inc(D, 'intDef', dAll.intDef); inc(D, 'perDef', dAll.perDef); inc(D, 'blkAttr', dAll.blk); inc(D, 'height', dAll.height); }
            for (const it of s.items) {
                if (it.kind === 'set' || it.id === 'preShotSum' || it.id === 'and1Make') continue;
                const v = it.kind === 'mul' ? it.value - 1 : it.value; if (Math.abs(v) < 1e-12) continue;
                inc(sub(sub(S, 'modsZ'), m.zone), it.id, v);
            }
            const PZ = sub(sub(S, 'playZ'), m.playType); inc(PZ, m.zone);
            if (SCREEN_PLAYS.has(m.playType) && !m.isZone) {   // screen plays against man defense: switched or not, and what was applied to the shot
                const st = m.isBotchedSwitch ? 'botched' : m.isSwitch ? 'switch' : (m.pnrCoverage && m.pnrCoverage !== 'none') ? m.pnrCoverage : 'stay';
                for (const key of [`${m.playType}/${st}`, `ALL/${m.isBotchedSwitch ? 'botched' : m.isSwitch ? 'switch' : 'noSwitch'}`]) {
                    const W = sub(sub(S, 'sw'), key); inc(W, 'n'); inc(W, 'rate', s.rate); inc(W, 'foul', m.foul ? 1 : 0); inc(W, 'three', m.zone === '3PT' ? 1 : 0);
                    if (!(m.foul && !m.made)) { inc(W, 'fga'); inc(W, 'fgm', m.made ? 1 : 0); inc(W, 'pts', m.made ? (m.zone === '3PT' ? 3 : 2) : 0); }
                    if (m.openness) inc(W, 'o_' + m.openness);
                    for (const it of s.items) { if (it.kind === 'set' || it.id === 'preShotSum' || it.id === 'and1Make') continue; const v = it.kind === 'mul' ? it.value - 1 : it.value; if (Math.abs(v) < 1e-12) continue; inc(sub(W, 'mods'), it.id, v); }
                }
            }
            if (m.pnrCoverage && m.pnrCoverage !== 'none' && !m.isSwitch && !m.isZone) {   // pick-and-roll against man defense, not switched: the shots by the coverage that was drawn and by who the screener's defender was
                const sd = attrOf.get(m.screenerDef); const val = m.zone === '3PT' ? 3 : 2, ftp = (attrOf.get(m.player)?.ft ?? 75) / 100;
                const x = m.foul ? (m.made ? val + ftp : val * ftp) : m.blocked ? 0 : s.rate * val;   // expected points of the shot, free throws included
                for (const key of [`play:${m.playType}/${m.pnrCoverage}`, `pos:${sd?.position ?? '?'}/${m.pnrCoverage}`,
                    `spd:${!sd ? '?' : sd.speed < 55 ? 'a<55' : sd.speed < 70 ? 'b55-69' : 'c70+'}/${m.pnrCoverage}`, `int:${!sd ? '?' : sd.intDef < 75 ? 'a<75' : sd.intDef < 88 ? 'b75-87' : 'c88+'}/${m.pnrCoverage}`,
                    `trap:${!sd ? '?' : (sd.perDef * 0.4 + sd.steal * 0.3 + sd.agility * 0.3) < 55 ? 'a<55' : (sd.perDef * 0.4 + sd.steal * 0.3 + sd.agility * 0.3) < 68 ? 'b55-67' : 'c68+'}/${m.pnrCoverage}`]) {
                    const W = sub(sub(S, 'pnr'), key); inc(W, 'n'); inc(W, 'x', x); inc(W, 'foul', m.foul ? 1 : 0); inc(W, 'rimPaint', m.zone === 'Rim' || m.zone === 'Paint' ? 1 : 0);
                }
            }
            {   const val = m.zone === '3PT' ? 3 : 2, ftp = (attrOf.get(m.player)?.ft ?? 75) / 100;
                const PX = sub(sub(S, 'playX'), m.playType + (m.shotType === 'CatchShoot' && m.zone === '3PT' ? '/cs3' : ''));   // shots by play, catch-and-shoot threes apart: count and expected points (free throws included)
                inc(PX, 'n'); inc(PX, 'x', m.foul ? (m.made ? val + ftp : val * ftp) : m.blocked ? 0 : s.rate * val); }
            {   // help defense on this shot: no attempt / attempt failed / succeeded / succeeded and the ball was kicked out to the man the helper had left
                const val = m.zone === '3PT' ? 3 : 2, ftp = (attrOf.get(m.player)?.ft ?? 75) / 100;
                const x = m.foul ? (m.made ? val + ftp : val * ftp) : m.blocked ? 0 : s.rate * val;   // expected points of the shot, free throws included
                const st = !m.helper ? 'none' : m.helpKick ? 'kick' : m.helpOk ? 'ok' : 'fail';
                const H = sub(sub(S, 'help'), st); inc(H, 'n'); inc(H, 'x', x); inc(H, 'three', m.zone === '3PT' ? 1 : 0); inc(H, 'rimPaint', m.zone === 'Rim' || m.zone === 'Paint' ? 1 : 0);
                if (m.helper) { const hp = attrOf.get(m.helper); const P2 = sub(sub(S, 'helpPos'), hp?.position ?? '?'); inc(P2, 'n'); if (m.helpOk) inc(P2, 'ok'); if (m.helpKick) inc(P2, 'kick'); }
                if (m.helpKick) { const sh = attrOf.get(m.player); const t3 = sh ? (sh.threeCorner + sh.three45 + sh.threeTop) / 3 : NaN;   // kick-out shots by how well the man who was left shoots threes
                    const K = sub(sub(S, 'kickBy'), !sh ? '?' : t3 < 65 ? 'a<65' : t3 < 80 ? 'b65-79' : 'c80+'); inc(K, 'n'); inc(K, 'x', x); inc(K, 'three', m.zone === '3PT' ? 1 : 0); }
            }
            if (withPlayers) { const PP = sub(sub(S, 'playerPlay'), m.player); inc(PP, m.playType); inc(PP, 'made:' + m.playType, m.made ? 1 : 0); }   // who finishes which play
        }
        if (m.foul && !m.made) { inc(S, 'fouledMiss'); continue; }   // not a field-goal attempt
        const Z = sub(sub(S, 'zone'), m.zone); inc(Z, 'a'); inc(Z, 'm', m.made ? 1 : 0); inc(Z, 'exp', s.rate); inc(Z, 'blk', m.blocked ? 1 : 0);
        if (m.zone !== '3PT') continue;
        const T = sub(S, 'three');
        for (const key of [`type:${m.shotType}`, `play:${m.playType}`, `pt:${m.playType}/${m.shotType}`, ...(m.openness ? [`open:${m.openness}`, `ot:${m.openness}/${m.shotType}`, `po:${m.playType}/${m.openness}`] : [])]) { const t = sub(T, key); inc(t, 'a'); inc(t, 'm', m.made ? 1 : 0); inc(t, 'exp', s.rate); }
        const d = attrOf.get(m.defender); const db = sub(sub(S, 'threeByDef'), d ? bucket(d.perDef) : 'none'); inc(db, 'a'); inc(db, 'm', m.made ? 1 : 0); inc(db, 'exp', s.rate);
        for (const it of s.items) {
            if (it.kind === 'set' || it.id === 'preShotSum') continue;
            const v = it.kind === 'mul' ? it.value - 1 : it.value; if (Math.abs(v) < 1e-12) continue;
            const t = sub(sub(S, 'mods3'), it.id); inc(t, 'n'); inc(t, 'sum', v);
        }
        if (withPlayers) { const P = sub(sub(S, 'shooters'), m.player); const cs = m.shotType === 'CatchShoot' ? 'cs' : 'pu'; inc(P, cs + 'A'); inc(P, cs + 'M', m.made ? 1 : 0); inc(P, cs + 'Exp', s.rate);
            if (m.openness) inc(P, cs + '_' + m.openness); if (d) { inc(P, cs + 'Def', d.perDef); inc(P, cs + 'DefN'); } }
    }
}

/** Runs a slice of games and returns the additive totals. */
export async function runSlice(engine: EngineName, bed: Bed, games: { c: Case; target: 'home' | 'away' }[], mode: 'season' | 'sweep', cfg?: Record<string, unknown>, probes?: string[]): Promise<Num> {
    await applyConfig(engine, cfg);
    const bd = loadBed(bed); const run = await loadEngine(engine); const led = await loadLedger(engine);
    const attrOf = new Map<string, any>(); const seen = new Set<string>();
    for (const p of Object.values(bd.fx.players)) { if (seen.has(p.name)) attrOf.delete(p.name); else { attrOf.set(p.name, p); seen.add(p.name); } }
    const acc: Num = {};
    for (const { c, target } of games) {
        const sink: any[] = []; led.configureLedger({ sink });
        const res = runCase(run, bd.fx, c, 'seed');
        const side = (id: string) => sink.filter(s => s.meta.team === id);
        const H = { box: res.homeBox, play: res.playTypeStats?.[c.home], shots: side(c.home) }, A = { box: res.awayBox, play: res.playTypeStats?.[c.away], shots: side(c.away) };
        if (mode === 'season') {
            for (const t of [H, A]) addSide(sub(acc, 'all'), t.box, t.play, t.shots, attrOf, true);
            const W = sub(acc, 'teams'); const h = sub(W, c.home), a = sub(W, c.away);
            inc(h, 'g'); inc(a, 'g'); inc(h, 'pf', res.homeScore); inc(h, 'pa', res.awayScore); inc(a, 'pf', res.awayScore); inc(a, 'pa', res.homeScore);
            inc(res.homeScore > res.awayScore ? h : a, 'w'); inc(acc, 'homeWins', res.homeScore > res.awayScore ? 1 : 0);
        } else {
            const [T, O] = target === 'home' ? [H, A] : [A, H];
            addSide(sub(acc, 'target'), T.box, T.play, T.shots, attrOf, false);
            for (const rule of ['startC', 'bestFin', 'worstFin', 'startSF']) {   // the lines of the players the rules would pick, in every cell (so the base cell has them too)
                const pid = Object.keys(resolveInst(bd.fx, target === 'home' ? c.homeTactics : c.awayTactics, rule))[0]; const row = pid && T.box.find((p: any) => p.playerId === pid || p.id === pid);
                if (row && row.mp > 0) { const X = sub(sub(acc, 'probe'), rule); for (const k of ['pts', 'fga', 'fgm', 'fta', 'mp']) inc(X, k, row[k] ?? 0); inc(X, 'g'); }
            }
            addSide(sub(acc, 'opp'), O.box, O.play, O.shots, attrOf, false);
            const xm = xPts(T) - xPts(O); inc(acc, 'xMarginSum', xm); inc(acc, 'xMarginSq', xm * xm);
            sub(acc, 'xmBy')[c.id] = xm; sub(acc, 'mBy')[c.id] = (res.homeScore - res.awayScore) * (target === 'home' ? 1 : -1);   // per game, so two cells can be compared game by game (same teams, same seed)
            for (const rule of probes ?? []) {   // the lines of the players each steal rule of this run would instruct — recorded in every cell, so the base cell has them too
                const picks = resolveInst(bd.fx, target === 'home' ? c.homeTactics : c.awayTactics, rule, target === 'home' ? c.awayTactics : c.homeTactics);
                {   // the shots the players this rule picks took, in every cell: how many, what they were worth, how many were catch-and-shoot threes, and by play
                    const names = new Set(Object.entries(picks).filter(([, v]) => v && !(v as any).__attr).map(([pid]) => (bd.fx.players[pid] as any)?.name));
                    const X = sub(sub(acc, 'pickShots'), rule); inc(X, 'g');
                    for (const s of T.shots) { const m = s.meta; if (!names.has(m.player)) continue; const val = m.zone === '3PT' ? 3 : 2, ftp = (attrOf.get(m.player)?.ft ?? 75) / 100;
                        inc(X, 'n'); inc(X, 'x', m.foul ? (m.made ? val + ftp : val * ftp) : m.blocked ? 0 : s.rate * val); inc(X, 'three', m.zone === '3PT' ? 1 : 0); inc(X, 'cs3', m.zone === '3PT' && m.shotType === 'CatchShoot' ? 1 : 0); inc(sub(X, 'play'), m.playType); }
                }
                {   // how often the players this rule picks went to help, in every cell (from the shots the other team took)
                    const names = new Set(Object.entries(picks).filter(([, v]) => v && !(v as any).__attr).map(([pid]) => (bd.fx.players[pid] as any)?.name));
                    const X = sub(sub(acc, 'pickHelp'), rule); inc(X, 'g');
                    for (const s of O.shots) { const m = s.meta; if (!m.helper || !names.has(m.helper)) continue; inc(X, 'n'); if (m.helpOk) inc(X, 'ok'); if (m.helpKick) inc(X, 'kick'); }
                }
                for (const [pid, v] of Object.entries(picks)) { if (!v || (v as any).__attr) continue; const row = T.box.find((p: any) => p.playerId === pid || p.id === pid);
                    if (row && row.mp > 0) { const X = sub(sub(acc, 'pick'), rule); for (const k of ['stl', 'pf', 'mp', 'pts', 'blk', 'fga', 'fgm', 'p3a', 'p3m', 'fta', 'ftm', 'ast', 'tov']) inc(X, k, row[k] ?? 0); inc(X, 'cond', row.condition ?? 0); inc(X, 'g'); } }
            }
            const margin = (res.homeScore - res.awayScore) * (target === 'home' ? 1 : -1);
            inc(acc, 'marginSum', margin); inc(acc, 'marginSq', margin * margin); inc(acc, 'wins', margin > 0 ? 1 : 0);
        }
        inc(acc, 'games');
    }
    led.configureLedger({ sink: null });
    return acc;
}

/** Splits the games over worker processes (each runs `_slice`) and adds the totals up. */
export async function runParallel(engine: EngineName, bed: Bed, spec: { rounds: number; over?: Record<string, number>; inst?: string; settings?: Record<string, unknown>; mode: 'season' | 'sweep'; off?: string[]; cfg?: Record<string, unknown>; probes?: string[] }, jobs: number): Promise<Num> {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-measure-'));
    const specFile = path.join(tmp, 'spec.json'); fs.writeFileSync(specFile, JSON.stringify({ engine, bed, ...spec }));
    const cli = path.join(DIR, 'src', 'cli.mts');
    const outs = await Promise.all(Array.from({ length: jobs }, (_, j) => new Promise<Num>((resolve, reject) => {
        const out = path.join(tmp, `out-${j}.json`);
        const ch = spawn('npx', ['tsx', cli, '_slice', '--spec', specFile, '--shard', `${j}/${jobs}`, '--out', out], { cwd: ROOT, stdio: ['ignore', 'ignore', 'pipe'] });
        let err = ''; ch.stderr!.on('data', d => { err += d; });   // the engine's import-time notices are noise unless the worker fails
        ch.on('exit', code => code === 0 ? resolve(JSON.parse(fs.readFileSync(out, 'utf8'))) : reject(new Error(`worker ${j} exited with ${code}\n${err.slice(-2000)}`)));
    })));
    fs.rmSync(tmp, { recursive: true, force: true });
    return outs.reduce((a, b) => merge(a, b), {});
}

// ── Reading the totals ──────────────────────────────────────────────────────────────────────────────────────
const f1 = (v: number) => v.toFixed(1), f2 = (v: number) => v.toFixed(2);
const pc = (m: number, a: number) => a ? (100 * m / a).toFixed(1) : '  -  ';

/** Per-team-game numbers of one side. */
export function sideSummary(S: Num): Record<string, number> {
    const g = S.g; const poss = S.fga + 0.44 * S.fta - S.offReb + S.tov;
    const z = S.zone ?? {}; const za = (k: string) => z[k]?.a ?? 0, zm = (k: string) => z[k]?.m ?? 0;
    const fgaL = za('Rim') + za('Paint') + za('Mid') + za('3PT');
    return {
        pts: S.pts / g, poss: poss / g, ortg: 100 * S.pts / poss, ts: 100 * S.pts / (2 * (S.fga + 0.44 * S.fta)),
        fga: S.fga / g, fgPct: 100 * S.fgm / S.fga, p3a: S.p3a / g, p3Pct: 100 * S.p3m / S.p3a, p3Share: 100 * S.p3a / S.fga,
        fta: S.fta / g, ftPct: 100 * S.ftm / S.fta, tov: S.tov / g, orb: S.offReb / g, ast: S.ast / g, stl: S.stl / g, blk: S.blk / g, pf: S.pf / g,
        rimShare: 100 * za('Rim') / fgaL, paintShare: 100 * za('Paint') / fgaL, midShare: 100 * za('Mid') / fgaL,
        rimPct: 100 * zm('Rim') / za('Rim'), paintPct: 100 * zm('Paint') / za('Paint'), midPct: 100 * zm('Mid') / za('Mid'),
        cond: S.condSum / S.condN,
    };
}

const LABEL: Record<string, string> = { pts: 'points', poss: 'possessions', ortg: 'off. rating', ts: 'TS%', fga: 'FGA', fgPct: 'FG%', p3a: '3PA', p3Pct: '3P%', p3Share: '3PA share of FGA',
    fta: 'FTA', ftPct: 'FT%', tov: 'turnovers', orb: 'off. rebounds', ast: 'assists', stl: 'steals', blk: 'blocks', pf: 'fouls',
    rimShare: 'rim share', paintShare: 'paint share', midShare: 'mid share', rimPct: 'rim FG%', paintPct: 'paint FG%', midPct: 'mid FG%', cond: 'stamina at the end' };

function pearson(xs: number[], ys: number[]): number {
    const n = xs.length, mx = xs.reduce((a, b) => a + b, 0) / n, my = ys.reduce((a, b) => a + b, 0) / n;
    let sxy = 0, sxx = 0, syy = 0; for (let i = 0; i < n; i++) { sxy += (xs[i] - mx) * (ys[i] - my); sxx += (xs[i] - mx) ** 2; syy += (ys[i] - my) ** 2; }
    return sxy / Math.sqrt(sxx * syy);
}

/** Shooter-level numbers: how well the three-point rating explains 3P%, and what the catch-and-shoot / pull-up gap is. */
function shooterStats(S: Num, fx: Fixture) {
    const byName = new Map<string, any>(); for (const p of Object.values(fx.players)) byName.set(p.name, p);
    const rows = Object.entries(S.shooters ?? {}).map(([name, v]: [string, any]) => {
        const p = byName.get(name); const a = (v.csA ?? 0) + (v.puA ?? 0), m = (v.csM ?? 0) + (v.puM ?? 0);
        return { name, a, pct: a ? m / a : 0, rating: p ? (p.threeCorner + p.three45 + p.threeTop) / 3 : NaN };
    }).filter(r => Number.isFinite(r.rating));
    const min = Math.max(100, 0.25 * Math.max(...rows.map(r => r.a)));
    const q = rows.filter(r => r.a >= min);
    return { qualified: q.length, minAttempts: Math.round(min), corr: pearson(q.map(r => r.rating), q.map(r => r.pct)),
        top: [...q].sort((a, b) => b.pct - a.pct).slice(0, 5).map(r => `${r.name} ${(100 * r.pct).toFixed(1)} (${r.rating.toFixed(0)})`) };
}

export function printSeason(acc: Num, fx: Fixture, base?: Num) {
    const S = acc.all, s = sideSummary(S), b = base ? sideSummary(base.all) : null;
    console.log(`${acc.games} games (${S.g} team-games), home win ${pc(acc.homeWins, acc.games)}%`);
    console.log('\nper team-game'.padEnd(26) + 'now'.padStart(8) + (b ? 'base'.padStart(8) + 'diff'.padStart(8) : ''));
    for (const k of Object.keys(LABEL)) console.log(LABEL[k].padEnd(25) + f1(s[k]).padStart(8) + (b ? f1(b[k]).padStart(8) + ((s[k] - b[k] >= 0 ? '+' : '') + f2(s[k] - b[k])).padStart(8) : ''));

    if (S.byPos) {
        console.log('\nby position'.padEnd(13) + 'fouls/36'.padStart(10) + 'FTA/36'.padStart(9) + 'pts/36'.padStart(9) + 'fouled out per team-game'.padStart(27) + '5+ fouls'.padStart(10) + (base?.all.byPos ? '   | base: fouls/36  FTA/36  pts/36  fouled out' : ''));
        let fo = 0, bfo = 0;
        for (const pos of ['PG', 'SG', 'SF', 'PF', 'C']) { const t = S.byPos[pos], bt = base?.all.byPos?.[pos]; if (!t) continue; fo += t.fo; bfo += bt?.fo ?? 0;
            console.log(pos.padEnd(12) + f2(36 * t.pf / t.mp).padStart(10) + f2(36 * t.fta / t.mp).padStart(9) + f1(36 * t.pts / t.mp).padStart(9) + (t.fo / S.g).toFixed(3).padStart(27) + (t.pf5 / S.g).toFixed(3).padStart(10)
                + (bt ? '   |       ' + f2(36 * bt.pf / bt.mp).padStart(8) + f2(36 * bt.fta / bt.mp).padStart(8) + f1(36 * bt.pts / bt.mp).padStart(8) + (bt.fo / base!.all.g).toFixed(3).padStart(12) : '')); }
        console.log(`fouled out per team-game, all positions: ${(fo / S.g).toFixed(3)}` + (base?.all.byPos ? `  (base ${(bfo / base!.all.g).toFixed(3)})` : ''));
        if (S.xfg !== undefined) console.log(`expected field-goal points per team-game: ${f2(S.xfg / S.g)}` + (base?.all.xfg !== undefined ? `  (base ${f2(base!.all.xfg / base!.all.g)}, diff ${((S.xfg / S.g - base!.all.xfg / base!.all.g) >= 0 ? '+' : '') + f2(S.xfg / S.g - base!.all.xfg / base!.all.g)})` : ''));
        if (S.blkLapse) {
            console.log('\nblocks by whether the own defender had let go (unfouled shots, per team-game)   shots   own blk  (rate)   protector blk   make rate if unblocked');
            for (const z of ['Rim', 'Paint', 'Mid', '3PT']) for (const k of ['stay', 'lapse']) { const L = S.blkLapse[`${z}/${k}`]; if (!L) continue;
                console.log(`  ${(z + ' / ' + (k === 'lapse' ? 'let go' : 'stayed')).padEnd(18)}` + f2(L.n / S.g).padStart(62) + f2((L.own ?? 0) / S.g).padStart(10) + `(${(100 * (L.own ?? 0) / L.n).toFixed(1)}%)`.padStart(9) + f2((L.help ?? 0) / S.g).padStart(16) + `${(100 * L.rate / L.n).toFixed(1)}%`.padStart(26)); }
        }
        if (S.lapse !== undefined) console.log(`shots with the defender let go: ${f2((S.lapse ?? 0) / S.g)} per team-game, of them beaten while reaching: ${f2((S.beaten ?? 0) / S.g)}`
            + (S.beatenPos ? '  by defender position ' + ['PG', 'SG', 'SF', 'PF', 'C'].map(p => `${p} ${f2((S.beatenPos[p] ?? 0) / S.g)}`).join(' ') : '')
            + (base?.all.lapse !== undefined ? `  (base: ${f2(base!.all.lapse / base!.all.g)}, ${f2((base!.all.beaten ?? 0) / base!.all.g)})` : ''));
    }
    const row = (label: string, t: Num | undefined, tot: number, bt?: Num, btot?: number) => {
        if (!t && !bt) return; const a = t?.a ?? 0, m = t?.m ?? 0;
        let line = label.padEnd(32) + (100 * a / tot).toFixed(1).padStart(7) + '%' + pc(m, a).padStart(8) + pc(t?.exp ?? 0, a).padStart(8);
        if (bt && btot) line += (100 * bt.a / btot).toFixed(1).padStart(9) + '%' + pc(bt.m, bt.a).padStart(8);
        console.log(line);
    };
    const T = S.three ?? {}, BT = base?.all.three ?? {}; const tot = S.zone['3PT'].a, btot = base?.all.zone['3PT'].a;
    const head = (title: string) => console.log(`\n${title}`.padEnd(33) + 'share'.padStart(8) + '3P%'.padStart(8) + 'exp.'.padStart(8) + (base ? 'base sh.'.padStart(10) + '3P%'.padStart(8) : ''));
    const keys = (pre: string) => [...new Set([...Object.keys(T), ...Object.keys(BT)])].filter(k => k.startsWith(pre)).sort((x, y) => (T[y]?.a ?? 0) - (T[x]?.a ?? 0));
    head('threes by shot type'); for (const k of keys('type:')) row(k.slice(5), T[k], tot, BT[k], btot);
    head('threes by play'); for (const k of keys('play:')) row(k.slice(5), T[k], tot, BT[k], btot);
    head('threes by play / shot type'); for (const k of keys('pt:')) if ((T[k]?.a ?? 0) / tot >= 0.01) row(k.slice(3), T[k], tot, BT[k], btot);
    if (keys('open:').length) {
        head('threes by openness'); for (const k of ['open:wide', 'open:open', 'open:contest']) row(k.slice(5), T[k], tot, BT[k], btot);
        head('threes by openness / shot type'); for (const k of keys('ot:')) row(k.slice(3), T[k], tot, BT[k], btot);
        head('threes by play / openness'); for (const k of keys('po:').sort()) if ((T[k]?.a ?? 0) / tot >= 0.005) row(k.slice(3), T[k], tot, BT[k], btot);
    }
    head('threes by defender perimeter defense'); for (const k of ['d<65', 'd65-74', 'd75-84', 'd85+', 'none']) row(k, S.threeByDef?.[k], tot, base?.all.threeByDef?.[k], btot);

    console.log('\nmodifiers on threes'.padEnd(27) + 'applied'.padStart(9) + 'avg when on'.padStart(13) + 'avg all'.padStart(10) + (base ? 'base all'.padStart(10) : ''));
    const M = S.mods3 ?? {}, BM = base?.all.mods3 ?? {};
    for (const id of [...new Set([...Object.keys(M), ...Object.keys(BM)])].sort((x, y) => Math.abs(M[y]?.sum ?? 0) - Math.abs(M[x]?.sum ?? 0))) {
        const t = M[id] ?? { n: 0, sum: 0 }; if (id === 'and1Make') continue;
        console.log(id.padEnd(26) + ((100 * t.n / tot).toFixed(1) + '%').padStart(9) + (t.n ? (100 * t.sum / t.n).toFixed(2) : '').padStart(13) + (100 * t.sum / tot).toFixed(2).padStart(10) + (BM[id] && btot ? (100 * BM[id].sum / btot).toFixed(2).padStart(10) : ''));
    }

    console.log('\nplay types'.padEnd(21) + 'share'.padStart(8) + 'PPP'.padStart(7) + 'TOV%'.padStart(7) + (base ? 'base sh.'.padStart(10) + 'PPP'.padStart(7) : ''));
    const P = S.play ?? {}, BP = base?.all.play ?? {}; const ptot = Object.values(P).reduce((a: number, v: any) => a + v.poss, 0) as number;
    const bptot = Object.values(BP).reduce((a: number, v: any) => a + v.poss, 0) as number;
    for (const k of Object.keys(P).sort((x, y) => P[y].poss - P[x].poss)) console.log(k.padEnd(20) + ((100 * P[k].poss / ptot).toFixed(1) + '%').padStart(8) + f2(P[k].pts / P[k].poss).padStart(7) + pc(P[k].tov, P[k].poss).padStart(7)
        + (BP[k] ? ((100 * BP[k].poss / bptot).toFixed(1) + '%').padStart(10) + f2(BP[k].pts / BP[k].poss).padStart(7) : ''));

    const sh = shooterStats(S, fx);
    {   // threes pooled by shooter group: does a group shoot above or below what its rating says, and how open is it?
        const byName = new Map<string, any>(); for (const p of Object.values(fx.players)) byName.set(p.name, p);
        for (const kind of ['cs', 'pu']) {
            const G: Record<string, Record<string, number>> = {}; const q: [number, number][] = [];
            for (const [name, v] of Object.entries(S.shooters ?? {}) as [string, any][]) { const p = byName.get(name); const a = v[kind + 'A'] ?? 0; if (!p || !a) continue;
                const sp = (p.speed + p.agility) / 2; const rating = (p.threeCorner + p.three45 + p.threeTop) / 3;
                if (a >= 200) q.push([a, v[kind + 'M'] ?? 0]);
                for (const g of [`pos ${p.position}`, sp < 70 ? 'speed <70' : sp < 80 ? 'speed 70-79' : 'speed 80+', rating < 80 ? 'rating <80' : rating < 84 ? 'rating 80-83' : rating < 88 ? 'rating 84-87' : rating < 92 ? 'rating 88-91' : 'rating 92+']) {
                    const t = G[g] ??= { a: 0, m: 0, r: 0, w: 0, c: 0, d: 0, dn: 0, e: 0 }; t.a += a; t.m += v[kind + 'M'] ?? 0; t.r += rating * a; t.e += v[kind + 'Exp'] ?? 0;
                    t.w += v[kind + '_wide'] ?? 0; t.c += v[kind + '_contest'] ?? 0; t.d += v[kind + 'Def'] ?? 0; t.dn += v[kind + 'DefN'] ?? 0; } }
            console.log(`\n${kind === 'cs' ? 'catch-and-shoot' : 'pull-up'} threes by shooter group`.padEnd(41) + 'share'.padStart(7) + '3P%'.padStart(7) + 'exp.'.padStart(7) + 'rating'.padStart(8) + 'wide'.padStart(7) + 'contest'.padStart(9) + 'def.rating'.padStart(12));
            const all = Object.entries(G).filter(([g]) => g.startsWith('pos')).reduce((x, [, t]) => x + t.a, 0);
            for (const g of Object.keys(G).sort()) { const t = G[g]; console.log(g.padEnd(40) + (100 * t.a / all).toFixed(1).padStart(6) + '%' + pc(t.m, t.a).padStart(7) + pc(t.e, t.a).padStart(7) + (t.r / t.a).toFixed(1).padStart(8)
                + pc(t.w, t.a).padStart(7) + pc(t.c, t.a).padStart(9) + (t.dn ? (t.d / t.dn).toFixed(1) : '').padStart(12)); }
            if (q.length > 5) { const ps = q.map(([a, m]) => 100 * m / a).sort((x, y) => x - y); const n = ps.length; const mean = ps.reduce((x, y) => x + y, 0) / n;
                const sd = Math.sqrt(ps.reduce((x, y) => x + (y - mean) ** 2, 0) / n); const noise = 100 * Math.sqrt(q.reduce((x, [a, m]) => x + (m / a) * (1 - m / a) / a, 0) / n);
                console.log(`players with 200+: ${n}; p10 ${ps[Math.floor(n / 10)].toFixed(1)} median ${ps[Math.floor(n / 2)].toFixed(1)} p90 ${ps[Math.floor(9 * n / 10)].toFixed(1)}; sd ${sd.toFixed(2)}, sampling noise ${noise.toFixed(2)}, true spread about ${Math.sqrt(Math.max(0, sd * sd - noise * noise)).toFixed(2)}`); }
        }
    }
    const cs = T['type:CatchShoot'], pu = T['type:Pullup'];
    console.log(`\nshooters: ${sh.qualified} with ${sh.minAttempts}+ threes — rating vs 3P% correlation ${f2(sh.corr)}; catch-and-shoot minus pull-up ${f1(100 * (cs.m / cs.a - pu.m / pu.a))}%p`);
    console.log(`best 3P%: ${sh.top.join(', ')}`);
    if (base) { const bs = shooterStats(base.all, fx); console.log(`base: correlation ${f2(bs.corr)}; best ${bs.top.slice(0, 3).join(', ')}`); }
    const W = Object.values(acc.teams ?? {}).map((t: any) => t.w / t.g).sort((x, y) => y - x);
    console.log(`team win%: best ${f1(100 * W[0])}, worst ${f1(100 * W[W.length - 1])}`);
}

/** What changed on the defended side between two sweep cells: per zone, per modifier, per play. */
export function printCellDiff(label: string, base: Num, cell: Num) {
    const B = base.opp, C = cell.opp; const g = (S: Num) => S.g;
    const sb = sideSummary(B), sc = sideSummary(C);
    console.log(`\n=== ${label}: what the defense allowed (per game), base -> this, diff`);
    for (const k of ['pts', 'poss', 'ortg', 'fga', 'p3a', 'fta', 'tov', 'orb', 'blk']) console.log(`${LABEL[k].padEnd(16)}${f1(sb[k]).padStart(8)}${f1(sc[k]).padStart(8)}${((sc[k] - sb[k] >= 0 ? '+' : '') + f2(sc[k] - sb[k])).padStart(8)}`);
    const ptsFrom = (S: Num) => ({ three: 3 * S.p3m / g(S), two: 2 * (S.fgm - S.p3m) / g(S), ft: S.ftm / g(S) });
    const pb = ptsFrom(B), pc2 = ptsFrom(C);
    console.log(`points from: twos ${f1(pb.two)} -> ${f1(pc2.two)} (${f2(pc2.two - pb.two)}), threes ${f1(pb.three)} -> ${f1(pc2.three)} (${f2(pc2.three - pb.three)}), free throws ${f1(pb.ft)} -> ${f1(pc2.ft)} (${f2(pc2.ft - pb.ft)})`);
    console.log('\nzone'.padEnd(8) + 'shots/g'.padStart(16) + 'FG%'.padStart(14) + 'calc. rate'.padStart(14) + 'fouled'.padStart(14) + 'blocked'.padStart(14) + 'def. interior'.padStart(16) + 'def. block'.padStart(14));
    const pair = (a: number, b: number, d = 1) => `${a.toFixed(d)}>${b.toFixed(d)}`.padStart(14);
    for (const z of ['Rim', 'Paint', 'Mid', '3PT']) { const b = B.shotZ?.[z], c = C.shotZ?.[z], zb = B.zone?.[z], zc = C.zone?.[z]; if (!b || !c) continue;
        console.log(z.padEnd(7) + pair(b.n / g(B), c.n / g(C)).padStart(16) + pair(100 * zb.m / zb.a, 100 * zc.m / zc.a) + pair(100 * b.rate / b.n, 100 * c.rate / c.n) + pair(100 * b.foul / b.n, 100 * c.foul / c.n) + pair(100 * zb.blk / zb.a, 100 * zc.blk / zc.a)
            + pair(b.intDef / b.dn, c.intDef / c.dn).padStart(16) + pair(b.blkAttr / b.dn, c.blkAttr / c.dn)); }
    console.log('\nmodifier change by zone (%p, averaged over all shots of the zone; only changes of 0.1 or more)');
    console.log('modifier'.padEnd(22) + ['Rim', 'Paint', 'Mid', '3PT'].map(z => z.padStart(9)).join(''));
    const ids = new Set<string>(); for (const z of ['Rim', 'Paint', 'Mid', '3PT']) for (const id of [...Object.keys(B.modsZ?.[z] ?? {}), ...Object.keys(C.modsZ?.[z] ?? {})]) ids.add(id);
    const dz = (id: string, z: string) => 100 * ((C.modsZ?.[z]?.[id] ?? 0) / (C.shotZ?.[z]?.n ?? 1) - (B.modsZ?.[z]?.[id] ?? 0) / (B.shotZ?.[z]?.n ?? 1));
    for (const id of [...ids].sort((x, y) => Math.abs(dz(y, 'Rim')) + Math.abs(dz(y, 'Paint')) - Math.abs(dz(x, 'Rim')) - Math.abs(dz(x, 'Paint')))) {
        const v = ['Rim', 'Paint', 'Mid', '3PT'].map(z => dz(id, z)); if (Math.max(...v.map(Math.abs)) < 0.1) continue;
        console.log(id.padEnd(22) + v.map(x => ((x >= 0 ? '+' : '') + x.toFixed(2)).padStart(9)).join('')); }
    console.log('\nplay'.padEnd(16) + 'share'.padStart(14) + 'PPP'.padStart(14) + 'TOV%'.padStart(14) + 'FTA/poss'.padStart(14));
    const tb = Object.values(B.play).reduce((x: number, v: any) => x + v.poss, 0) as number, tc = Object.values(C.play).reduce((x: number, v: any) => x + v.poss, 0) as number;
    for (const k of Object.keys(B.play).sort((x, y) => B.play[y].poss - B.play[x].poss)) { const b = B.play[k], c = C.play[k]; if (!c) continue;
        console.log(k.padEnd(15) + pair(100 * b.poss / tb, 100 * c.poss / tc) + pair(b.pts / b.poss, c.pts / c.poss, 2) + pair(100 * b.tov / b.poss, 100 * c.tov / c.poss) + pair(b.fta / b.poss, c.fta / c.poss, 2)); }
}

/** One line per slider value: what the target team gained, what its defense allowed, and what it paid. */
export function printSweep(slider: string, cells: { value: string; acc: Num }[]) {
    console.log(`\n${slider}`);
    console.log('value'.padEnd(7) + 'games'.padStart(6) + 'margin'.padStart(8) + '±se'.padStart(6) + 'win%'.padStart(7) + ' | allowed:' + 'pts'.padStart(7) + 'TS%'.padStart(6) + '3P%'.padStart(6) + '3PA'.padStart(6) + '2P%'.padStart(6) + 'FTA'.padStart(6) + 'TOV'.padStart(6)
        + ' | own:' + 'pts'.padStart(7) + 'fouls'.padStart(6) + 'stamina'.padStart(8) + ' | allowed threes wide/open/contest');
    for (const { value, acc } of cells) {
        const n = acc.games, mean = acc.marginSum / n, se = Math.sqrt((acc.marginSq / n - mean * mean) / n);
        const o = sideSummary(acc.opp), t = sideSummary(acc.target); const O = acc.opp;
        const twoPct = 100 * (O.fgm - O.p3m) / (O.fga - O.p3a);
        console.log(value.padEnd(7) + String(n).padStart(6) + ((mean >= 0 ? '+' : '') + f2(mean)).padStart(8) + f2(se).padStart(6) + pc(acc.wins, n).padStart(7) + '           '
            + f1(o.pts).padStart(6) + f1(o.ts).padStart(6) + f1(o.p3Pct).padStart(6) + f1(o.p3a).padStart(6) + f1(twoPct).padStart(6) + f1(o.fta).padStart(6) + f1(o.tov).padStart(6)
            + '       ' + f1(t.pts).padStart(6) + f1(t.pf).padStart(6) + f1(t.cond).padStart(8)
            + (O.three?.['open:wide'] ? '   ' + ['wide', 'open', 'contest'].map(k => { const x = O.three[`open:${k}`] ?? { a: 0, m: 0 }; return `${(100 * x.a / O.zone['3PT'].a).toFixed(0)}%/${pc(x.m, x.a)}`; }).join('  ') : ''));
    }
}

/** Own offense of the measured team under each instruction rule, against the first rule. */
export function printInst(cells: { value: string; acc: Num }[]) {
    const plays = ['PnR_Handler', 'PnR_Roll', 'PnR_Pop', 'OffBallScreen'];
    console.log('\nrule'.padEnd(11) + 'games'.padStart(6) + 'margin'.padStart(8) + '±se'.padStart(6) + 'vs base'.padStart(9) + ' | own:' + 'pts'.padStart(7) + 'TS%'.padStart(6) + 'TOV'.padStart(6) + ' | PPP' + plays.map(p => p.replace('PnR_', '').padStart(14)).join('') + ' | that player (base > this): min, pts/36, FGA/36, TS%');
    const m0 = cells[0].acc.marginSum / cells[0].acc.games; const B = cells[0].acc;
    const line = (X: any) => X ? [X.mp / X.g, 36 * X.pts / X.mp, 36 * X.fga / X.mp, 100 * X.pts / (2 * (X.fga + 0.44 * X.fta))] : null;
    for (const { value, acc } of cells) {
        const n = acc.games, mean = acc.marginSum / n, se = Math.sqrt((acc.marginSq / n - mean * mean) / n); const t = sideSummary(acc.target), T = acc.target;
        const key = value === 'noC' ? 'startC' : value; const a = line(B.probe?.[key]), b = line(acc.probe?.[key]);
        console.log(value.padEnd(10) + String(n).padStart(6) + ((mean >= 0 ? '+' : '') + f2(mean)).padStart(8) + f2(se).padStart(6) + ((mean - m0 >= 0 ? '+' : '') + f2(mean - m0)).padStart(9) + '       ' + f1(t.pts).padStart(6) + f1(t.ts).padStart(6) + f1(t.tov).padStart(6) + '      '
            + plays.map(p => { const v = T.play?.[p]; return (v ? `${f2(v.pts / v.poss)} (${f1(v.poss / T.g)})` : '-').padStart(14); }).join('')
            + (a && b && value !== 'base' ? '   ' + a.map((x, i) => `${f1(x)}>${f1(b[i])}`.padStart(12)).join('') : ''));
    }
}

/** Defense of the measured team under each instruction rule: what it allowed, against the first rule. */
export function printInstDef(cells: { value: string; acc: Num }[]) {
    // Δ columns: this cell minus the first, game by game (same teams, same seed) — Δx uses expected points (every unfouled, unblocked shot counted at its make rate)
    console.log('\nrule'.padEnd(20) + 'games'.padStart(6) + 'margin'.padStart(8) + '±se'.padStart(6) + ' |' + 'Δmargin'.padStart(8) + '±se'.padStart(6) + 'Δx'.padStart(8) + '±se'.padStart(6) + ' | allowed:' + 'pts'.padStart(6) + 'xPts'.padStart(7) + 'TS%'.padStart(6) + 'FTA'.padStart(6) + 'TOV'.padStart(6) + ' | own' + 'fouls'.padStart(6) + 'stl'.padStart(6) + 'beaten'.padStart(7) + ' | instructed players (base > this):' + 'n/team'.padStart(7) + 'stl/36'.padStart(12) + 'fouls/36'.padStart(12) + 'blk/36'.padStart(12) + 'min'.padStart(12));
    const B = cells[0].acc;
    const paired = (a: Record<string, number> | undefined, b: Record<string, number> | undefined) => {
        if (!a || !b) return null; let n = 0, s1 = 0, s2 = 0;
        for (const id of Object.keys(b)) { if (a[id] === undefined) continue; const d = a[id] - b[id]; n++; s1 += d; s2 += d * d; }
        const m = s1 / n; return { m, se: Math.sqrt(Math.max(0, s2 / n - m * m) / n) };
    };
    const sg = (v: number) => (v >= 0 ? '+' : '') + f2(v);
    for (const { value, acc } of cells) {
        const n = acc.games, mean = acc.marginSum / n, se = Math.sqrt((acc.marginSq / n - mean * mean) / n); const o = sideSummary(acc.opp), O = acc.opp, t = sideSummary(acc.target);
        const dm = acc === B ? null : paired(acc.mBy, B.mBy), dx = acc === B ? null : paired(acc.xmBy, B.xmBy);
        const a = B.pick?.[value], b = acc.pick?.[value];
        console.log(value.padEnd(19) + String(n).padStart(6) + sg(mean).padStart(8) + f2(se).padStart(6) + '  ' + (dm ? sg(dm.m).padStart(8) + f2(dm.se).padStart(6) : ''.padStart(14)) + (dx ? sg(dx.m).padStart(8) + f2(dx.se).padStart(6) : ''.padStart(14))
            + '           ' + f1(o.pts).padStart(6) + f1(((O.xfg ?? 0) + O.ftm) / O.g).padStart(7) + f1(o.ts).padStart(6) + f1(o.fta).padStart(6) + f1(o.tov).padStart(6) + '      ' + f1(t.pf).padStart(6) + f2(acc.target.stl / acc.target.g).padStart(6) + f2((O.beaten ?? 0) / O.g).padStart(7)
            + (a && b ? '                                   ' + f2(b.g / n).padStart(7) + `${f2(36 * a.stl / a.mp)}>${f2(36 * b.stl / b.mp)}`.padStart(12) + `${f2(36 * a.pf / a.mp)}>${f2(36 * b.pf / b.mp)}`.padStart(12) + `${f2(36 * (a.blk ?? 0) / a.mp)}>${f2(36 * (b.blk ?? 0) / b.mp)}`.padStart(12) + `${f1(a.mp / a.g)}>${f1(b.mp / b.g)}`.padStart(12) : ''));
    }
}
