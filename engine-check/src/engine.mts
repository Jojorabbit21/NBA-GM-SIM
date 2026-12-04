// Loads one of the two engine copies and runs a fixture case on it.
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export type EngineName = 'client' | 'server';
export type RngMode = 'global' | 'seed';

const ENTRY: Record<EngineName, string> = {
    client: 'services/game/engine/pbp/main.ts',
    server: 'server/src/shared/engine/pbp/main.ts',
};

const LEDGER: Record<EngineName, string> = {
    client: 'services/game/engine/pbp/hitRateLedger.ts',
    server: 'server/src/shared/engine/pbp/hitRateLedger.ts',
};

const CONFIG: Record<EngineName, string> = {
    client: 'services/game/config/constants.ts',
    server: 'server/src/shared/game/config/constants.ts',
};

/** Experiments only: overrides SIM_CONFIG values of one engine copy in this process. Keys are dotted paths ("THREE_OPENNESS.ENABLED"). */
export async function applyConfig(name: EngineName, over: Record<string, unknown> | undefined): Promise<void> {
    if (!over || !Object.keys(over).length) return;
    const { SIM_CONFIG } = await import(path.join(ROOT, CONFIG[name]));
    for (const [key, value] of Object.entries(over)) {
        const parts = key.split('.'); let o: any = SIM_CONFIG;
        for (const k of parts.slice(0, -1)) { if (!(k in o)) throw new Error(`SIM_CONFIG has no "${key}"`); o = o[k]; }
        const last = parts[parts.length - 1]; if (!(last in o)) throw new Error(`SIM_CONFIG has no "${key}"`);
        o[last] = value;
    }
}

/** The hit-rate ledger module of the same engine copy (same module instance the engine itself uses). */
export async function loadLedger(name: EngineName): Promise<any> {
    return import(path.join(ROOT, LEDGER[name]));
}

export async function loadEngine(name: EngineName): Promise<(...args: any[]) => any> {
    if (name === 'server') {
        // The server tree reads Bun.env and creates a Supabase client at import time. Nothing here connects:
        // every fixture player carries a fixed OVR, so the cached archetype config is never consulted.
        (globalThis as any).Bun ??= { env: { SUPABASE_URL: 'http://127.0.0.1:9', SUPABASE_SERVICE_ROLE_KEY: 'engine-check-offline' } };
        (globalThis as any).WebSocket ??= class {};
    }
    const mod = await import(path.join(ROOT, ENTRY[name]));
    if (typeof mod.runFullGameSimulation !== 'function') throw new Error(`runFullGameSimulation not found in ${ENTRY[name]}`);
    return mod.runFullGameSimulation;
}

/** Small seeded generator (mulberry32) — used only by this tool to replace the global Math.random. */
export function seededRandom(seed: number): () => number {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6D2B79F5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

export interface Fixture {
    meta: Record<string, unknown>;
    settings: Record<string, unknown>;
    tendencySeed: string;
    coachingStaff: unknown;
    players: Record<string, any>;                       // runtime Player objects (already mapped)
    teams: { id: string; name: string; roster: string[] }[];
}

/** Time-based tactic sets: `alt` / `clutch` are slider overrides on top of the main set; `schedule` is the 48-char minute map. */
export interface TacticSetsPatch { alt?: Record<string, number>; clutch?: Record<string, number>; schedule?: string; clutchEnabled?: boolean }

export interface Case {
    id: string;
    note: string;
    seed: number;
    home: string;
    away: string;
    homeTactics: any; homeDepth: any;
    awayTactics: any; awayDepth: any;
    settings?: Record<string, unknown>;                 // merged over fixture settings
    homeSliders?: Record<string, number>;               // merged over homeTactics.sliders
    awaySliders?: Record<string, number>;
    homeInst?: Record<string, any>;                      // player instructions (tactics.playerInstructions) of the home team
    awayInst?: Record<string, any>;
    homeSets?: TacticSetsPatch;                         // time-based tactic sets layered on homeTactics
    awaySets?: TacticSetsPatch;
    rosterSize?: number;                                // keep only the first N of each roster (by fixed OVR order)
    startCondition?: number;                            // starting stamina for every player
    homeB2B?: boolean;
}

function buildTeam(fx: Fixture, teamId: string, c: Case) {
    const t = fx.teams.find(x => x.id === teamId);
    if (!t) throw new Error(`team ${teamId} not in fixture`);
    let roster = t.roster.map(id => structuredClone(fx.players[id]));
    if (c.rosterSize) roster = [...roster].sort((a, b) => b.ovr - a.ovr || a.id.localeCompare(b.id)).slice(0, c.rosterSize);
    for (const p of roster) { p.condition = c.startCondition ?? 100; p.health = 'Healthy'; }
    const inst = teamId === c.home ? c.homeInst : c.awayInst;   // an instruction entry may carry `__attr` (rating overrides for experiments, e.g. "what is +15 steal worth")
    if (inst) for (const p of roster) { const ov = inst[p.id]?.__attr; if (ov) Object.assign(p, ov); }
    return { id: t.id, name: t.name, city: '', logo: '', conference: 'East', division: '', wins: 0, losses: 0,
        budget: 1.5e8, salaryCap: 1.4e8, luxuryTaxLine: 1.7e8, roster };
}

function withSliders(tactics: any, over?: Record<string, number>, sets?: TacticSetsPatch, inst?: Record<string, any>) {
    const t = structuredClone(tactics);
    if (t && inst) t.playerInstructions = { ...(t.playerInstructions ?? {}), ...inst };
    if (t && over) t.sliders = { ...t.sliders, ...over };
    if (t && sets) {
        if (sets.alt) t.altSliders = { ...t.sliders, ...sets.alt };
        if (sets.clutch) t.clutchSliders = { ...t.sliders, ...sets.clutch };
        if (sets.schedule) t.sliderSchedule = sets.schedule;
        if (sets.clutchEnabled !== undefined) t.clutchEnabled = sets.clutchEnabled;
    }
    return t;
}

/** Runs one case. `global` swaps Math.random for a seeded generator; `seed` passes simSettings.rngSeed (after R1-4). */
export function runCase(run: (...args: any[]) => any, fx: Fixture, c: Case, rng: RngMode): any {
    const home = buildTeam(fx, c.home, c), away = buildTeam(fx, c.away, c);
    // A trimmed roster no longer matches the saved rotation, so the engine builds tactics itself.
    const pick = (tactics: any, depth: any) => c.rosterSize ? [undefined, null] : [tactics, structuredClone(depth)];
    const [ht, hd] = pick(withSliders(c.homeTactics, c.homeSliders, c.homeSets, c.homeInst), c.homeDepth);
    const [at, ad] = pick(withSliders(c.awayTactics, c.awaySliders, c.awaySets, c.awayInst), c.awayDepth);
    const settings: Record<string, unknown> = { ...fx.settings, ...(c.settings ?? {}) };
    if (rng === 'seed') settings.rngSeed = c.seed;
    const realRandom = Math.random;
    if (rng === 'global') Math.random = seededRandom(c.seed);
    try {
        return run(home, away, home.id, ht, c.homeB2B === true, false, hd, ad, fx.tendencySeed, settings, fx.coachingStaff, at, false);
    } finally {
        Math.random = realRandom;
    }
}
