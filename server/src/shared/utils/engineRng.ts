// AUTO-GENERATED from utils/engineRng.ts — do not edit. Change the client file, then run: node engine-check/mirror.mjs --write
// engineRng.ts — the single source of randomness for the game engine. [2026-12-01]
// Every dice roll in the engine goes through rnd(). Without a seed it is Math.random (production behaviour,
// unchanged). With SimSettings.rngSeed the whole game replays identically — used by engine-check/ to prove that
// a refactor did not change results. See docs/plan/engine-refactor-plan.md (R1).
// No imports on purpose (this file is imported by utils/ and the engine alike).
// Server mirror: server/src/shared/utils/engineRng.ts

type Rng = () => number;

let current: Rng | null = null;
// Keyed by the GameState object so the state itself stays plain data (it is cloned / serialized elsewhere).
const games = new WeakMap<object, Rng>();

/** Uniform random number in [0, 1) from the active game's generator (Math.random when the game has no seed). */
export function rnd(): number {
    return current ? current() : Math.random();
}

/** Seeded generator (sfc32, state filled by splitmix32). Same seed = same sequence on every runtime. */
export function createSeededRng(seed: number): Rng {
    let s = (seed >>> 0) || 0x9e3779b9;
    const mix = () => {
        s = (s + 0x9e3779b9) | 0;
        let t = s ^ (s >>> 16); t = Math.imul(t, 0x21f0aaad);
        t ^= t >>> 15; t = Math.imul(t, 0x735a2d97);
        return (t ^ (t >>> 15)) >>> 0;
    };
    let a = mix(), b = mix(), c = mix(), d = mix();
    const next = () => {
        a |= 0; b |= 0; c |= 0; d |= 0;
        const t = (((a + b) | 0) + d) | 0;
        d = (d + 1) | 0;
        a = b ^ (b >>> 9);
        b = (c + (c << 3)) | 0;
        c = (c << 21) | (c >>> 11);
        c = (c + t) | 0;
        return (t >>> 0) / 4294967296;
    };
    for (let i = 0; i < 12; i++) next();
    return next;
}

/** Call at the very start of game creation (team setup already rolls dice). A number seeds the game; anything else leaves it on Math.random. */
export function beginGameRng(seed?: number | null): void {
    current = (typeof seed === 'number' && Number.isFinite(seed)) ? createSeededRng(seed) : null;
}

/** Call once the game state object exists — ties the generator started by beginGameRng to that state. */
export function bindGameRng(state: object): void {
    if (current) games.set(state, current);
}

/** Call at every entry point that advances a game, so rnd() draws from that game's generator. */
export function useGameRng(state: object): void {
    current = games.get(state) ?? null;
}
