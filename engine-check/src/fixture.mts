// Builds the frozen fixture once: players already mapped to runtime objects, teams, room settings,
// and the 80 cases with both teams' tactics pre-computed. This is the only step that touches the DB.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, type Case } from './engine.mts';

const ROOM_ID = '1acb6203-c99f-46e5-8516-aae6c1e5d339';   // source room (test league, 30 teams x 10 players)

function readEnv(): Record<string, string> {
    const text = fs.readFileSync(path.join(ROOT, '.env'), 'utf8');
    return Object.fromEntries(text.split('\n').filter(l => l.includes('=')).map(l => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim().replace(/^["']|["']$/g, '')]));
}

export async function buildFixture(fixturePath: string, casesPath: string) {
    const env = readEnv();
    const url = env.REACT_APP_SUPABASE_URL, key = env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) throw new Error('.env needs REACT_APP_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY');
    // The config readers below use these (archetype config is readable only when authenticated).
    process.env.REACT_APP_SUPABASE_URL = url; process.env.REACT_APP_SUPABASE_ANON_KEY = key;
    (globalThis as any).Bun ??= { env: { SUPABASE_URL: url, SUPABASE_SERVICE_ROLE_KEY: key } };
    // The server's Supabase client refuses to load on Node 20 without a WebSocket; realtime is never used here.
    (globalThis as any).WebSocket ??= class {};

    const { createClient } = await import(path.join(ROOT, 'node_modules/@supabase/supabase-js/dist/index.mjs'));
    const sb = createClient(url, key, { auth: { persistSession: false } });
    const cfgC: any = await import(path.join(ROOT, 'services/admin/gameConfigService.ts'));
    await cfgC.preloadGameConfig();
    if (!Object.keys(cfgC.getWeightConfigSync() ?? {}).length) throw new Error('archetype config did not load');
    const cfgS: any = await import(path.join(ROOT, 'server/src/shared/services/admin/gameConfigService.ts'));
    await cfgS.preloadGameConfig();
    const { mapRawPlayerToRuntimePlayer } = await import(path.join(ROOT, 'services/dataMapper.ts'));
    const { planAiTeam } = await import(path.join(ROOT, 'server/src/shared/game/tactics/aiCoach/aiCoachPlan.ts'));

    const one = async (q: any) => { const { data, error } = await q; if (error) throw error; return data; };
    const room = await one(sb.from('rooms').select('sim_settings, tendency_seed, coaching_staff').eq('id', ROOM_ID).single());
    const teamsRaw: any[] = await one(sb.from('league_teams').select('team_slug, team_name, roster').eq('room_id', ROOM_ID).order('team_slug'));
    const members: any[] = await one(sb.from('room_members').select('team_id, tactics, depth_chart, is_ai').eq('room_id', ROOM_ID));
    const ids = [...new Set(teamsRaw.flatMap(t => t.roster ?? []))];
    const rows: any[] = [];
    for (let i = 0; i < ids.length; i += 100) rows.push(...await one(sb.from('meta_players').select('*').in('id', ids.slice(i, i + 100))));

    const players: Record<string, any> = {};
    for (const r of rows) players[r.id] = JSON.parse(JSON.stringify(mapRawPlayerToRuntimePlayer(r, true, true)));
    const teams = teamsRaw.map(t => ({ id: t.team_slug, name: t.team_name, roster: (t.roster as string[]).filter(id => players[id]) }));
    const memberOf = new Map(members.filter(m => m.team_id).map(m => [m.team_id, m]));

    // Engine-facing settings as the server passes them (simRunner.ts): room settings + batch flags.
    const settings = { ...(room.sim_settings ?? {}), autoTimeoutAllTeams: true, overtimeEnabled: true };
    delete (settings as any).engineProfile;

    const teamObj = (id: string) => { const t = teams.find(x => x.id === id)!; return { id: t.id, name: t.name, roster: t.roster.map(pid => structuredClone(players[pid])) }; };
    const tacticsFor = (id: string, oppId: string) => {
        const m: any = memberOf.get(id); const team = teamObj(id), opp = teamObj(oppId);
        if (m?.is_ai) {
            try { const { plan } = planAiTeam(team as any, m.tactics, { opponentRoster: opp.roster, offense: false } as any); if (plan) return [plan.tactics, plan.depthChart]; } catch { /* fall through */ }
        }
        return [m?.tactics ?? null, m?.depth_chart ?? null];
    };

    const cases: Case[] = [];
    const add = (id: string, note: string, hi: number, ai: number, extra: Partial<Case> = {}) => {
        const home = teams[hi % teams.length].id, away = teams[ai % teams.length].id;
        const [homeTactics, homeDepth] = tacticsFor(home, away), [awayTactics, awayDepth] = tacticsFor(away, home);
        cases.push({ id, note, seed: 1000 + cases.length * 7919, home, away, homeTactics, homeDepth, awayTactics, awayDepth, ...extra });
    };
    const n = teams.length;
    for (let i = 0; i < n; i++) add(`reg-${String(i * 2 + 1).padStart(2, '0')}`, 'regular', i, i + 7);
    for (let i = 0; i < n; i++) add(`reg-${String(i * 2 + 2).padStart(2, '0')}`, 'regular', i, i + 13);
    cases.sort((a, b) => a.id.localeCompare(b.id)).forEach((c, i) => { c.seed = 1000 + i * 7919; });
    const sp = (id: string, note: string, hi: number, ai: number, extra: Partial<Case>) => add(`sp-${id}`, note, hi, ai, extra);
    sp('ot-off', 'overtime disabled (buzzer finish)', 0, 3, { settings: { overtimeEnabled: false } });
    sp('press-10', 'home full-court press 10', 1, 4, { homeSliders: { fullCourtPress: 10 } });
    sp('press-both', 'both teams press 8', 2, 5, { homeSliders: { fullCourtPress: 8 }, awaySliders: { fullCourtPress: 8 } });
    sp('zone-10', 'home zone frequency and usage 10', 3, 6, { homeSliders: { zoneFreq: 10, zoneUsage: 10 } });
    sp('zone-both', 'both teams zone 10', 4, 7, { homeSliders: { zoneFreq: 10, zoneUsage: 10 }, awaySliders: { zoneFreq: 10, zoneUsage: 1 } });
    sp('blitz', 'home PnR defense blitz', 5, 8, { homeSliders: { pnrDefense: 2 }, awaySliders: { pnrFreq: 9 } });
    sp('drop', 'home PnR defense drop', 6, 9, { homeSliders: { pnrDefense: 0 }, awaySliders: { pnrFreq: 9 } });
    sp('int-10', 'home defensive intensity 10', 7, 10, { homeSliders: { defIntensity: 10 } });
    sp('int-1', 'home defensive intensity 1', 8, 11, { homeSliders: { defIntensity: 1 } });
    sp('help-10', 'home help defense 10, switch 10', 9, 12, { homeSliders: { helpDef: 10, switchFreq: 10 } });
    sp('pace-10', 'both pace 10', 10, 13, { homeSliders: { pace: 10 }, awaySliders: { pace: 10 } });
    sp('pace-1', 'both pace 1, ball movement 10', 11, 14, { homeSliders: { pace: 1, ballMovement: 10 }, awaySliders: { pace: 1, ballMovement: 10 } });
    sp('inside', 'home inside-heavy, away outside-heavy', 12, 15, { homeSliders: { insideOut: 2, shot_rim: 9, offReb: 10 }, awaySliders: { insideOut: 9, shot_3pt: 10, defReb: 1 } });
    sp('roster-8', '8-man rosters, engine-built tactics', 13, 16, { rosterSize: 8 });
    sp('roster-8b', '8-man rosters, low starting stamina', 14, 17, { rosterSize: 8, startCondition: 70 });
    sp('tired', 'starting stamina 60, home back-to-back', 15, 18, { startCondition: 60, homeB2B: true });
    sp('injury', 'injuries enabled at 3x', 16, 19, { settings: { injuriesEnabled: true, injuryFrequency: 3 }, startCondition: 55 });
    sp('era-2020', 'play-type era 2020s', 17, 20, { settings: { playTypeEra: '2020s' } });
    sp('era-2010', 'play-type era 2010s', 18, 21, { settings: { playTypeEra: '2010s' } });
    sp('era-2000', 'play-type era 2000s, home advantage 0.02', 19, 22, { settings: { playTypeEra: '2000s', homeAdvantage: 0.02 } });

    // Injuries are rare, so three extra games use seeds found (by search) to contain at least one injury.
    const inj = cases.find(c => c.id === 'sp-injury')!;
    for (const [k, seed] of [['a', 50003], ['b', 50004], ['c', 50005]] as const) {
        cases.push({ ...inj, id: `sp-injury-${k}`, note: 'injuries at 3x, starting stamina 30 (seed chosen so that an injury occurs)', seed,
            startCondition: 30, settings: { injuriesEnabled: true, injuryFrequency: 3, majorInjuryFrequency: 3 } });
    }

    // Time-based tactic sets (second set by minute, clutch set). AI tactics carry none, so they are layered on regular games.
    // Seeds were found by search so that the sets change the game (for the clutch cases: so that the clutch set itself does).
    const sets = (id: string, note: string, from: string, seed: number, extra: Partial<Case>) =>
        cases.push({ ...cases.find(c => c.id === from)!, id: `sp-sets-${id}`, note, seed, ...extra });
    sets('alt', 'home second tactic set in Q2 and Q4 (pace 9, threes 10, press 6)', 'reg-05', 70000,
        { homeSets: { alt: { pace: 9, shot_3pt: 10, fullCourtPress: 6 }, schedule: ('1'.repeat(12) + '2'.repeat(12)).repeat(2) } });
    sets('clutch', 'both teams clutch set', 'reg-11', 71003,
        { homeSets: { clutch: { defIntensity: 10, helpDef: 9, pace: 2 } }, awaySets: { clutch: { shot_3pt: 10, ballMovement: 1, pnrFreq: 9 } } });
    sets('all', 'home second + clutch sets, away second set and a disabled clutch set', 'reg-17', 72003,
        { homeSets: { alt: { zoneFreq: 9, zoneUsage: 9, insideOut: 2 }, clutch: { pnrDefense: 2, defIntensity: 9 }, schedule: '2'.repeat(24) + '1'.repeat(24) },
          awaySets: { alt: { pace: 10, offReb: 10 }, schedule: '1'.repeat(6) + '2'.repeat(42), clutch: { shot_3pt: 1 }, clutchEnabled: false } });

    const fixture = {
        meta: { source: 'test league room snapshot', players: Object.keys(players).length, teams: teams.length, note: 'frozen copy — regenerate only on purpose (README)' },
        settings, tendencySeed: room.tendency_seed ?? '', coachingStaff: room.coaching_staff ?? null, players, teams,
    };
    fs.writeFileSync(fixturePath, JSON.stringify(fixture));
    fs.writeFileSync(casesPath, JSON.stringify(cases));
    const kb = (f: string) => (fs.statSync(f).size / 1024).toFixed(0) + ' KB';
    console.log(`fixture: ${Object.keys(players).length} players, ${teams.length} teams (${kb(fixturePath)}); cases: ${cases.length} (${kb(casesPath)})`);
    console.log('missing tactics:', cases.filter(c => !c.homeTactics || !c.awayTactics).map(c => c.id).join(',') || 'none');
}


// ── Active bed ──────────────────────────────────────────────────────────────────────────────────────────────
// Real current rosters (meta_players.base_team_id) with the settings of the active-league room: no normalization,
// 2020s play types. This is the bed for comparing against real league numbers. Every team runs AI coach tactics:
// the lineup and rotation are fixed per team, the offense sliders are planned per opponent (as the server does).
const ACTIVE_ROOM_ID = '8e594b57-6b37-4cdb-81f1-b5ed3365f8ea';

export async function buildActiveFixture(fixturePath: string) {
    const env = readEnv();
    const url = env.REACT_APP_SUPABASE_URL, key = env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) throw new Error('.env needs REACT_APP_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY');
    process.env.REACT_APP_SUPABASE_URL = url; process.env.REACT_APP_SUPABASE_ANON_KEY = key;
    (globalThis as any).Bun ??= { env: { SUPABASE_URL: url, SUPABASE_SERVICE_ROLE_KEY: key } };
    (globalThis as any).WebSocket ??= class {};

    const { createClient } = await import(path.join(ROOT, 'node_modules/@supabase/supabase-js/dist/index.mjs'));
    const sb = createClient(url, key, { auth: { persistSession: false } });
    const cfgC: any = await import(path.join(ROOT, 'services/admin/gameConfigService.ts'));
    await cfgC.preloadGameConfig();
    const cfgS: any = await import(path.join(ROOT, 'server/src/shared/services/admin/gameConfigService.ts'));
    await cfgS.preloadGameConfig();
    const { mapRawPlayerToRuntimePlayer } = await import(path.join(ROOT, 'services/dataMapper.ts'));
    const { planAiTeam } = await import(path.join(ROOT, 'server/src/shared/game/tactics/aiCoach/aiCoachPlan.ts'));

    const one = async (q: any) => { const { data, error } = await q; if (error) throw error; return data; };
    const room = await one(sb.from('rooms').select('sim_settings, tendency_seed, coaching_staff').eq('id', ACTIVE_ROOM_ID).single());
    const names: any[] = await one(sb.from('league_teams').select('team_slug, team_name').eq('room_id', ACTIVE_ROOM_ID));
    const rows: any[] = [];
    for (let from = 0; ; from += 1000) {
        const page: any[] = await one(sb.from('meta_players').select('*').not('base_team_id', 'is', null).order('id').range(from, from + 999));
        rows.push(...page); if (page.length < 1000) break;
    }
    const players: Record<string, any> = {}; const rosterOf = new Map<string, string[]>();
    for (const r of rows) {
        if (r.retired) continue;
        players[r.id] = JSON.parse(JSON.stringify(mapRawPlayerToRuntimePlayer(r, false, true)));   // base ratings, fixed OVR
        rosterOf.set(r.base_team_id, [...(rosterOf.get(r.base_team_id) ?? []), r.id]);
    }
    const ids = [...rosterOf.keys()].sort();
    const teamObj = (id: string) => ({ id, name: id, roster: rosterOf.get(id)!.map(pid => structuredClone(players[pid])) });
    const settings = { ...(room.sim_settings ?? {}), autoTimeoutAllTeams: true, overtimeEnabled: true };
    delete (settings as any).engineProfile;

    const teams = ids.map(id => {
        const base = planAiTeam(teamObj(id) as any, null, {} as any).plan;
        if (!base) throw new Error(`AI coach produced no plan for ${id}`);
        const offVs: Record<string, Record<string, number>> = {};
        for (const opp of ids) {
            if (opp === id) continue;
            const p = planAiTeam(teamObj(id) as any, null, { opponentRoster: teamObj(opp).roster } as any).plan!;
            const rest = (t: any) => JSON.stringify({ ...t, sliders: null });
            if (rest(p.tactics) !== rest(base.tactics) || JSON.stringify(p.depthChart) !== JSON.stringify(base.depthChart))
                throw new Error(`${id} vs ${opp}: the plan differs beyond sliders — store whole plans instead`);
            const d: Record<string, number> = {};
            for (const [k, v] of Object.entries(p.tactics.sliders as Record<string, number>)) if ((base.tactics.sliders as any)[k] !== v) d[k] = v;
            offVs[opp] = d;
        }
        return { id, name: names.find(n => n.team_slug === id)?.team_name ?? id, roster: rosterOf.get(id)!, tactics: base.tactics, depth: base.depthChart, offVs };
    });
    const fixture = {
        meta: { source: 'current rosters (meta_players.base_team_id) + active-league room settings', players: Object.keys(players).length, teams: teams.length,
            note: 'frozen copy — regenerate only on purpose (README)' },
        settings, tendencySeed: room.tendency_seed ?? '', coachingStaff: room.coaching_staff ?? null, players, teams,
    };
    fs.writeFileSync(fixturePath, JSON.stringify(fixture));
    console.log(`active fixture: ${Object.keys(players).length} players, ${teams.length} teams (${(fs.statSync(fixturePath).size / 1024).toFixed(0)} KB)`);
    console.log('roster sizes:', teams.map(t => `${t.id} ${t.roster.length}`).join(', '));
    console.log('settings:', JSON.stringify({ normalization: (settings as any).normalization, playTypeEra: (settings as any).playTypeEra, leagueContext: (settings as any).leagueContext }));
}
