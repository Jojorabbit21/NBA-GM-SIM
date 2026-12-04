// Engine check tool — see ../README.md
//   npx tsx engine-check/src/cli.mts <command> [--engine client|server] [--rng global|seed] [--name <baseline>]
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { ROOT, loadEngine, loadLedger, runCase, seededRandom, type Case, type EngineName, type Fixture, type RngMode } from './engine.mts';
import { fingerprint, firstSplit, type GameFingerprint } from './digest.mts';

const DIR = path.join(ROOT, 'engine-check');
const FIXTURE = path.join(DIR, 'fixtures', 'league.json');
const CASES = path.join(DIR, 'fixtures', 'cases.json');
const args = process.argv.slice(2);
const cmd = args[0];
const opt = (k: string, d?: string) => { const i = args.indexOf('--' + k); return i >= 0 ? args[i + 1] : d; };
const engineName = (opt('engine', 'client') as EngineName);
const rngMode = (opt('rng', 'global') as RngMode);
const baselineName = opt('name', `${engineName}-${rngMode}`)!;

const readJson = (f: string) => JSON.parse(fs.readFileSync(f, 'utf8'));

/** The long set: 1,000 games built on the fly from the base fixture (nothing extra is stored).
 *  Every ordered pair of teams (870) plus 130 repeats, each with seed-derived slider and setting variations,
 *  so that rarely taken branches (press, zone, blitz, injuries, short rosters, low stamina) are exercised. */
function buildLongCases(base: Case[], fx: Fixture): Case[] {
    const tactics = new Map<string, [any, any]>();
    for (const c of base) if (c.id.startsWith('reg-') && !tactics.has(c.home)) tactics.set(c.home, [c.homeTactics, c.homeDepth]);
    const ids = fx.teams.map(t => t.id);
    const pairs: [string, string][] = [];
    for (const h of ids) for (const a of ids) if (h !== a) pairs.push([h, a]);
    const out: Case[] = [];
    const eras = ['1990s', '2000s', '2010s', '2020s'];
    for (let i = 0; i < 1000; i++) {
        const [home, away] = pairs[i % pairs.length];
        const r = seededRandom(900000 + i);
        const int = (lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1));
        const sliders = () => {
            const o: Record<string, number> = {};
            for (const k of ['pace', 'ballMovement', 'offReb', 'insideOut', 'pnrFreq', 'shot_3pt', 'shot_mid', 'shot_rim', 'defIntensity', 'helpDef', 'switchFreq', 'defReb', 'zoneFreq', 'zoneUsage', 'fullCourtPress'])
                if (r() < 0.35) o[k] = int(1, 10);
            if (r() < 0.35) o.pnrDefense = int(0, 2);
            return o;
        };
        const settings: Record<string, unknown> = {};
        if (r() < 0.25) Object.assign(settings, { injuriesEnabled: true, injuryFrequency: 3, majorInjuryFrequency: 3 });
        if (r() < 0.10) settings.overtimeEnabled = false;
        if (r() < 0.50) settings.playTypeEra = eras[int(0, 3)];
        const [ht, hd] = tactics.get(home)!, [at, ad] = tactics.get(away)!;
        const c: Case = { id: `long-${String(i + 1).padStart(4, '0')}`, note: 'long set', seed: 500000 + i * 104729, home, away,
            homeTactics: ht, homeDepth: hd, awayTactics: at, awayDepth: ad, settings, homeSliders: sliders(), awaySliders: sliders() };
        if (r() < 0.08) c.rosterSize = int(8, 9);
        if (r() < 0.20) c.startCondition = int(25, 90);
        if (r() < 0.10) c.homeB2B = true;
        out.push(c);
    }
    return out;
}
const loadFixture = (): Fixture => readJson(FIXTURE);
const caseSet = opt('set', 'base');
const loadCases = (): Case[] => {
    const only = opt('only');
    const all: Case[] = caseSet === 'long' ? buildLongCases(readJson(CASES), loadFixture()) : readJson(CASES);
    return only ? all.filter(c => only.split(',').includes(c.id)) : all;
};
const baselinePath = (name: string) => path.join(DIR, 'baseline', `${name}.json`);
const textPath = (name: string) => path.join(DIR, 'baseline', `${name}.lines.json.gz`);

interface Baseline { meta: Record<string, unknown>; cases: Record<string, Omit<GameFingerprint, 'lineText'>>; }

async function runAll(engine: EngineName, rng: RngMode, cases: Case[]) {
    const fx = loadFixture();
    const run = await loadEngine(engine);
    const out = new Map<string, GameFingerprint>();
    const t0 = Date.now();
    for (const c of cases) out.set(c.id, fingerprint(runCase(run, fx, c, rng)));
    return { out, ms: Date.now() - t0 };
}

function compare(label: string, a: Map<string, Pick<GameFingerprint, 'digest' | 'lineChain' | 'score'>>, b: Map<string, GameFingerprint>, aText?: Record<string, string[]>): number {
    let same = 0; const bad: string[] = [];
    for (const [id, fb] of b) {
        const fa = a.get(id);
        if (!fa) { bad.push(`${id}: not in ${label}`); continue; }
        if (fa.digest === fb.digest) { same++; continue; }
        if (!fa.lineChain.length) { bad.push(`${id}: differs  [${fa.score} vs ${fb.score}]`); continue; }
        const at = firstSplit(fa.lineChain, fb.lineChain);
        const lines = [`${id}: ${at < 0 ? 'PBP lines identical, result differs elsewhere (box / shot events / rotation)' : `splits at PBP line ${at + 1}`}  [${fa.score} vs ${fb.score}]`];
        if (at >= 0) {
            if (aText?.[id]) lines.push(`    ${label.padEnd(8)} ${aText[id][at] ?? '(end)'}`);
            lines.push(`    ${'now'.padEnd(8)} ${fb.lineText[at] ?? '(end)'}`);
        }
        bad.push(lines.join('\n'));
    }
    console.log(`${same} / ${b.size} identical`);
    for (const m of bad) console.log(m);
    return b.size - same;
}

const strip = (f: GameFingerprint) => ({ digest: f.digest, score: f.score, lines: f.lines, lineChain: f.lineChain });

// --off id,id : switch hit-rate modifiers off for this run (experiments only — results will differ from the baseline).
const offIds = opt('off')?.split(',').filter(Boolean) ?? [];
if (offIds.length) {
    const led = await loadLedger(cmd === 'parity' ? 'client' : engineName);
    const unknown = offIds.filter(id => !(id in led.SHOT_MODIFIERS));
    if (unknown.length) { console.error(`unknown modifier id: ${unknown.join(', ')}\nknown: ${Object.keys(led.SHOT_MODIFIERS).join(', ')}`); process.exit(2); }
    led.configureLedger({ disabled: offIds });
    if (cmd === 'parity') (await loadLedger('server')).configureLedger({ disabled: offIds });
    console.log(`modifiers off: ${offIds.join(', ')}`);
}

// --cfg '{"THREE_OPENNESS.ENABLED":true}' : SIM_CONFIG overrides for season / sweep (experiments only).
const cfgOver: Record<string, unknown> | undefined = opt('cfg') ? JSON.parse(opt('cfg')!) : undefined;
if (cfgOver && !['season', 'sweep', '_slice'].includes(cmd)) { const { applyConfig } = await import('./engine.mts'); await applyConfig('client', cfgOver); if (cmd === 'parity' || engineName === 'server') await applyConfig('server', cfgOver); }

const pct = (v: number) => (v * 100).toFixed(1);
const signed = (v: number) => (v >= 0 ? '+' : '−') + Math.abs(v * 100).toFixed(1);

/** Replays one shot's ledger and returns the rate it leads to (parts are the breakdown of preShotSum and are not replayed). */
function replayLedger(items: { id: string; kind: string; value: number }[]): { rate: number; partsGap: number } {
    let r = 0, parts = 0, pre: number | null = null;
    for (const it of items) {
        if (it.kind === 'part') parts += it.value;
        else if (it.id === 'and1Make') continue;                    // applied to the make roll, not to the rate
        else if (it.kind === 'set') r = it.value;
        else if (it.kind === 'mul') r *= it.value;
        else { if (it.id === 'preShotSum') pre = it.value; r += it.value; if (it.id === 'zoneOffset') r = Math.max(0.01, Math.min(0.99, r)); }
    }
    return { rate: r, partsGap: pre === null ? 0 : Math.abs(parts - pre) };
}

if (cmd === 'run') {
    // One game, printed — smoke test that the engine runs from the fixture alone.
    const c = loadCases().find(x => x.id === (opt('case') ?? 'reg-01'))!;
    const res = runCase(await loadEngine(engineName), loadFixture(), c, rngMode);
    const f = fingerprint(res);
    console.log(`${c.id} ${c.home} vs ${c.away}  ${f.score}  lines ${f.lines}  digest ${f.digest.slice(0, 16)}`);
    console.log('result keys:', Object.keys(res).join(', '));
} else if (cmd === 'baseline') {
    const cases = loadCases();
    const { out, ms } = await runAll(engineName, rngMode, cases);
    const base: Baseline = { meta: { engine: engineName, rng: rngMode, node: process.version, cases: cases.length }, cases: {} };
    const text: Record<string, string[]> = {};
    const slim = caseSet === 'long';   // 1,000 games: keep the digest and score only
    for (const [id, f] of out) { base.cases[id] = slim ? { digest: f.digest, score: f.score, lines: f.lines, lineChain: [] } : strip(f); if (!slim) text[id] = f.lineText; }
    fs.writeFileSync(baselinePath(baselineName), JSON.stringify(base));
    if (!slim) fs.writeFileSync(textPath(baselineName), zlib.gzipSync(JSON.stringify(text)));
    console.log(`baseline "${baselineName}" saved: ${cases.length} games in ${(ms / 1000).toFixed(1)}s`);
} else if (cmd === 'check') {
    const base: Baseline = readJson(baselinePath(baselineName));
    const text = fs.existsSync(textPath(baselineName)) ? JSON.parse(zlib.gunzipSync(fs.readFileSync(textPath(baselineName))).toString()) : undefined;
    const { out, ms } = await runAll(engineName, rngMode, loadCases());
    console.log(`check ${engineName} (${rngMode}) against "${baselineName}" — ${(ms / 1000).toFixed(1)}s`);
    const diff = compare('baseline', new Map(Object.entries(base.cases)) as any, out, text);
    process.exit(diff ? 1 : 0);
} else if (cmd === 'repeat') {
    // Same engine twice — anything that differs is a source of non-determinism other than the seeded generator.
    const cases = loadCases();
    const a = await runAll(engineName, rngMode, cases), b = await runAll(engineName, rngMode, cases);
    console.log(`repeat ${engineName} (${rngMode}) — ${((a.ms + b.ms) / 1000).toFixed(1)}s`);
    const text = Object.fromEntries([...a.out].map(([id, f]) => [id, f.lineText]));
    process.exit(compare('first', a.out, b.out, text) ? 1 : 0);
} else if (cmd === 'parity') {
    const cases = loadCases();
    const a = await runAll('client', rngMode, cases), b = await runAll('server', rngMode, cases);
    console.log(`parity client vs server (${rngMode}) — client ${(a.ms / 1000).toFixed(1)}s, server ${(b.ms / 1000).toFixed(1)}s`);
    const text = Object.fromEntries([...a.out].map(([id, f]) => [id, f.lineText]));
    process.exit(compare('client', a.out, b.out, text) ? 1 : 0);
} else if (cmd === 'diff') {
    // Lines around the first split of one case, baseline vs now.
    const id = args[1]; const span = Number(opt('span', '5'));
    const base: Baseline = readJson(baselinePath(baselineName));
    const text: Record<string, string[]> = JSON.parse(zlib.gunzipSync(fs.readFileSync(textPath(baselineName))).toString());
    const c = loadCases().find(x => x.id === id); if (!c) throw new Error(`case ${id} not found`);
    const f = fingerprint(runCase(await loadEngine(engineName), loadFixture(), c, rngMode));
    const at = firstSplit(base.cases[id].lineChain, f.lineChain);
    if (at < 0) { console.log(f.digest === base.cases[id].digest ? 'identical' : 'PBP lines identical, result differs elsewhere'); }
    else for (let i = Math.max(0, at - span); i <= at + span; i++) {
        const mark = i < at ? ' ' : i === at ? '>' : ' ';
        console.log(`${mark} ${String(i + 1).padStart(4)}  baseline  ${text[id][i] ?? ''}`);
        if (i >= at) console.log(`${mark} ${String(i + 1).padStart(4)}  now       ${f.lineText[i] ?? ''}`);
    }
} else if (cmd === 'explain') {
    // Why was this shot X%? Prints the ledger of shots in one game.  --case id [--player name] [--n count] [--zone 3PT]
    const led = await loadLedger(engineName); const sink: any[] = []; led.configureLedger({ sink });
    const c = loadCases().find(x => x.id === (opt('case') ?? 'reg-01')); if (!c) throw new Error('case not found');
    runCase(await loadEngine(engineName), loadFixture(), c, rngMode);
    const who = opt('player'), zone = opt('zone'), limit = Number(opt('n', '3'));
    const shots = sink.filter(s => (!who || String(s.meta.player).includes(who)) && (!zone || s.meta.zone === zone)).slice(0, limit);
    console.log(`${c.id}: ${sink.length} shots recorded, showing ${shots.length}`);
    for (const s of shots) {
        const m = s.meta; const mm = Math.floor(m.gameClock / 60), ss = String(Math.floor(m.gameClock % 60)).padStart(2, '0');
        console.log(`\nQ${m.quarter} ${mm}:${ss}  ${m.player} (${m.team})  ${m.zone}${m.subZone ? ' ' + m.subZone : ''} · ${m.shotType} · ${m.playType}  vs ${m.defender ?? '-'}  →  ${pct(s.rate)}%  ${m.blocked ? 'blocked' : m.made ? 'made' : 'missed'}${m.foul ? ' (foul)' : ''}`);
        const ordered = [...s.items.filter((it: any) => it.id === 'base'), ...s.items.filter((it: any) => it.id !== 'base')];   // base first, then the pre-shot parts
        for (const it of ordered) {
            const d = led.SHOT_MODIFIERS[it.id];
            if (it.kind !== 'set' && it.kind !== 'mul' && Math.abs(it.value) < 1e-12) continue;      // nothing applied
            if (it.id === 'preShotSum') continue;                                                    // shown through its parts
            const val = it.kind === 'set' ? `= ${pct(it.value)}` : it.kind === 'mul' ? `× ${it.value.toFixed(3)}` : signed(it.value);
            console.log(`   ${val.padStart(8)}  ${d.group.padEnd(6, '　')} ${d.label}`);
        }
    }
} else if (cmd === 'ledger') {
    // Checks that every shot's ledger adds up to its rate, and prints how often and how much each modifier applies.
    const led = await loadLedger(engineName); const sink: any[] = []; led.configureLedger({ sink });
    const fx = loadFixture(); const run = await loadEngine(engineName);
    for (const c of loadCases()) runCase(run, fx, c, rngMode);
    let bad = 0, worst = 0; const stat: Record<string, { n: number; sum: number; abs: number }> = {};
    for (const s of sink) {
        const { rate, partsGap } = replayLedger(s.items);
        const gap = Math.max(Math.abs(rate - s.rate), partsGap); worst = Math.max(worst, gap); if (gap > 1e-9) bad++;
        for (const it of s.items) { if (it.kind === 'set' || it.id === 'preShotSum') continue; const v = it.kind === 'mul' ? it.value - 1 : it.value;
            if (Math.abs(v) < 1e-12) continue; const t = stat[it.id] ??= { n: 0, sum: 0, abs: 0 }; t.n++; t.sum += v; t.abs += Math.abs(v); }
    }
    console.log(`${sink.length} shots; ledger does not add up for ${bad}; largest gap ${worst.toExponential(1)}`);
    console.log('id'.padEnd(22) + 'group'.padEnd(10) + 'applied'.padStart(9) + '  avg when applied'.padStart(18) + '  avg over all shots'.padStart(20));
    for (const id of Object.keys(led.SHOT_MODIFIERS)) { const t = stat[id]; const d = led.SHOT_MODIFIERS[id]; if (d.group === '기준') continue;
        console.log(id.padEnd(22) + d.group.padEnd(10) + (t ? (100 * t.n / sink.length).toFixed(1) + '%' : '0%').padStart(9) + (t ? signed(t.sum / t.n) + '%p' : '').padStart(18) + (t ? signed(t.sum / sink.length) + '%p' : '').padStart(20)); }
    process.exit(bad ? 1 : 0);
} else if (cmd === 'speed') {
    const cases = loadCases(); const reps = Number(opt('reps', '3'));
    const fx = loadFixture(); const run = await loadEngine(engineName);
    for (const c of cases.slice(0, 5)) runCase(run, fx, c, rngMode);   // warm-up
    const t0 = Date.now(), c0 = process.cpuUsage(); let n = 0;
    for (let r = 0; r < reps; r++) for (const c of cases) { runCase(run, fx, c, rngMode); n++; }
    const s = (Date.now() - t0) / 1000, cpu = process.cpuUsage(c0).user / 1e6;
    // CPU time is the number to compare — wall time moves with whatever else the machine is doing.
    console.log(`${engineName}: ${n} games, cpu ${cpu.toFixed(1)}s = ${(n / cpu).toFixed(1)} games/cpu-s  (wall ${s.toFixed(1)}s = ${(n / s).toFixed(1)} games/s)`);
} else if (cmd === '_slice') {
    // Worker of `season` / `sweep` (measure.mts runParallel) — not meant to be run by hand.
    const M = await import('./measure.mts'); const spec = readJson(opt('spec')!);
    if (spec.off?.length) (await loadLedger(spec.engine)).configureLedger({ disabled: spec.off });
    const [j, n] = opt('shard')!.split('/').map(Number);
    const games = M.buildGames(M.loadBed(spec.bed), spec.rounds, spec.over, spec.settings, spec.inst).filter((_: unknown, i: number) => i % n === j);
    fs.writeFileSync(opt('out')!, JSON.stringify(await M.runSlice(spec.engine, spec.bed, games, spec.mode, spec.cfg, spec.probes)));
} else if (cmd === 'season') {
    // League table of one engine state.  --bed active|legend --rounds 1 (870 games each) [--save name] [--vs name] [--jobs n]
    const M = await import('./measure.mts'); const os = await import('node:os');
    const bed = opt('bed', 'active') as any, rounds = Number(opt('rounds', '1')), jobs = Number(opt('jobs', String(Math.max(1, Math.min(8, os.cpus().length - 2)))));
    const t0 = Date.now();
    const acc = await M.runParallel(engineName, bed, { rounds, mode: 'season', off: offIds, cfg: cfgOver }, jobs);
    console.log(`season ${engineName} on "${bed}" — ${((Date.now() - t0) / 1000).toFixed(0)}s with ${jobs} workers`);
    const measurePath = (n: string) => path.join(DIR, 'measure', `${n}.json`);
    const vs = opt('vs'); M.printSeason(acc, M.loadBed(bed).fx, vs ? readJson(measurePath(vs)) : undefined);
    if (opt('save')) { fs.mkdirSync(path.join(DIR, 'measure'), { recursive: true }); fs.writeFileSync(measurePath(opt('save')!), JSON.stringify(acc)); console.log(`saved as "${opt('save')}"`); }
} else if (cmd === 'sweep') {
    // One slider at a time on one team (alternating home / away), every other slider as planned.
    //   --sliders defIntensity,helpDef --values 1,5,10 --bed active --rounds 4 [--save name]
    const M = await import('./measure.mts'); const os = await import('node:os');
    const bed = opt('bed', 'active') as any, rounds = Number(opt('rounds', '4')), jobs = Number(opt('jobs', String(Math.max(1, Math.min(8, os.cpus().length - 2)))));
    const sliders = (opt('sliders') ?? 'defIntensity,helpDef,switchFreq,pnrDefense,zoneUsage,fullCourtPress,defReb').split(',');
    const saved: Record<string, unknown> = {};
    for (const sl of sliders) {
        const values = (opt('values') ?? (sl === 'pnrDefense' ? '0,1,2' : '1,5,10')).split(',').map(Number);
        const cells = [];
        for (const v of values) {
            const over: Record<string, number> = { [sl]: v }; if (sl === 'zoneUsage') over.zoneFreq = v;   // zone needs both to be on
            cells.push({ value: String(v), acc: await M.runParallel(engineName, bed, { rounds, over, mode: 'sweep', off: offIds, cfg: cfgOver }, jobs) });
        }
        M.printSweep(sl, cells); saved[sl] = cells;
    }
    if (opt('save')) { fs.mkdirSync(path.join(DIR, 'measure'), { recursive: true }); fs.writeFileSync(path.join(DIR, 'measure', `${opt('save')}.json`), JSON.stringify(saved)); console.log(`saved as "${opt('save')}"`); }
} else if (cmd === 'cells') {
    // Arbitrary slider combinations on one team, each compared in detail with the first.
    //   --combos 'zoneFreq=5,zoneUsage=5;zoneFreq=10,zoneUsage=10' --bed legend --rounds 4
    const M = await import('./measure.mts'); const os = await import('node:os');
    const bed = opt('bed', 'active') as any, rounds = Number(opt('rounds', '4')), jobs = Number(opt('jobs', String(Math.max(1, Math.min(8, os.cpus().length - 2)))));
    const combos = opt('combos')!.split(';').map(c => Object.fromEntries(c.split(',').map(kv => { const [k, v] = kv.split('='); return [k, Number(v)]; })));
    const cells = [];
    for (const over of combos) cells.push({ value: Object.entries(over).map(([k, v]) => `${k}=${v}`).join(','), acc: await M.runParallel(engineName, bed, { rounds, over, mode: 'sweep', off: offIds, cfg: cfgOver }, jobs) });
    M.printSweep(`combinations on "${bed}"`, cells.map((c, i) => ({ value: `#${i}`, acc: c.acc })));
    cells.forEach((c, i) => console.log(`#${i} = ${c.value}`));
    for (const c of cells.slice(1)) M.printCellDiff(`${c.value}  vs  ${cells[0].value}`, cells[0].acc, c.acc);
    if (opt('save')) { fs.mkdirSync(path.join(DIR, 'measure'), { recursive: true }); fs.writeFileSync(path.join(DIR, 'measure', `${opt('save')}.json`), JSON.stringify(cells)); }
} else if (cmd === 'inst') {
    // Player instructions on one team (alternating home / away), each rule compared with the first.
    //   --rules base,startC,bestFin,worstFin,startSF,noC --bed active --rounds 4 [--save name]
    const M = await import('./measure.mts'); const os = await import('node:os');
    const bed = opt('bed', 'active') as any, rounds = Number(opt('rounds', '4')), jobs = Number(opt('jobs', String(Math.max(1, Math.min(8, os.cpus().length - 2)))));
    const cells = [];
    //   --over 'switchFreq=10' sets sliders of the measured team in every cell, --side def prints what the team allowed
    const over = opt('over') ? Object.fromEntries(opt('over')!.split(',').map(kv => { const [k, v] = kv.split('='); return [k, Number(v)]; })) : undefined;
    const rules = (opt('rules') ?? 'base,startC,bestFin,worstFin,startSF,noC').split(','); const probes = rules.filter(r => r !== 'base' && !r.startsWith('attr:'));   // also record the lines of the players each instruction rule picks
    for (const rule of rules) cells.push({ value: rule, acc: await M.runParallel(engineName, bed, { rounds, inst: rule, over, mode: 'sweep', off: offIds, cfg: cfgOver, probes }, jobs) });
    console.log(`player instructions on "${bed}", ${rounds} rounds${over ? ', ' + opt('over') : ''}`); if (opt('side') === 'def') M.printInstDef(cells); else M.printInst(cells);
    if (opt('save')) { fs.mkdirSync(path.join(DIR, 'measure'), { recursive: true }); fs.writeFileSync(path.join(DIR, 'measure', `${opt('save')}.json`), JSON.stringify(cells)); }
} else if (cmd === 'fixture') {
    if (opt('bed') === 'active') await (await import('./fixture.mts')).buildActiveFixture(path.join(DIR, 'fixtures', 'active.json'));
    else await (await import('./fixture.mts')).buildFixture(FIXTURE, CASES);
} else {
    console.log('commands: fixture | run [--case id] | baseline | check | repeat | parity | diff <case> | speed | explain --case id [--player name] [--zone 3PT] [--n 3] | ledger\noptions: --engine client|server  --rng global|seed  --set base|long  --name <baseline>  --only id,id  --off modifierId,modifierId');
    process.exit(cmd ? 1 : 0);
}
process.exit(0);
