// Fingerprints of a simulated game: one digest for the whole result, plus a rolling digest per PBP line
// so a mismatch can be located.
import { createHash } from 'node:crypto';

/** Keys dropped before hashing — not part of the game content. */
const DROP_KEYS: Record<string, Set<string>> = {
    pbpShotEvents: new Set(['id']),   // `shot_${Date.now()}_${random}` (visUtils.ts)
};

function canonical(value: unknown, drop?: Set<string>): unknown {
    if (Array.isArray(value)) return value.map(v => canonical(v, drop));
    if (value && typeof value === 'object') {
        const out: Record<string, unknown> = {};
        for (const k of Object.keys(value as object).sort()) {
            if (drop?.has(k)) continue;
            const v = (value as Record<string, unknown>)[k];
            if (v === undefined || typeof v === 'function') continue;
            out[k] = canonical(v, DROP_KEYS[k] ?? drop);
        }
        return out;
    }
    if (typeof value === 'number' && Number.isNaN(value)) return 'NaN';
    return value;
}

export function canonicalJson(value: unknown): string {
    return JSON.stringify(canonical(value));
}

export function sha(text: string, len = 64): string {
    return createHash('sha256').update(text).digest('hex').slice(0, len);
}

export interface GameFingerprint {
    digest: string;          // whole result
    score: string;           // "home-away"
    lines: number;           // PBP line count
    lineChain: string[];     // rolling 8-hex digest after each PBP line
    lineText: string[];      // PBP lines as one-line text (for showing where two runs split)
}

function lineOf(log: any): string {
    return [log.quarter, log.timeRemaining, log.teamId ?? '', log.type ?? '', log.homeScore ?? '', log.awayScore ?? '', log.text ?? ''].join(' | ');
}

export function fingerprint(result: any): GameFingerprint {
    const logs: any[] = result.pbpLogs ?? [];
    const lineChain: string[] = [];
    const lineText: string[] = [];
    let prev = '';
    for (const log of logs) {
        prev = sha(prev + canonicalJson(log), 8);
        lineChain.push(prev);
        lineText.push(lineOf(log));
    }
    return {
        digest: sha(canonicalJson(result)),
        score: `${result.homeScore}-${result.awayScore}`,
        lines: logs.length,
        lineChain,
        lineText,
    };
}

/** Index of the first PBP line where two chains differ, or -1 when identical. */
export function firstSplit(a: string[], b: string[]): number {
    const n = Math.min(a.length, b.length);
    for (let i = 0; i < n; i++) if (a[i] !== b[i]) return i;
    return a.length === b.length ? -1 : n;
}
