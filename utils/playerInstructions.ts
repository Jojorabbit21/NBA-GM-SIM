// playerInstructions.ts — 선수별 전술 지침(GameTactics.playerInstructions)의 저장 전 정리. [2026-12-05]
// 저장 검증은 DB 제약 public.player_instructions_valid(migrations/add_player_instructions_check.sql)가 한다.
// 제약에 걸리면 전술 저장이 통째로 실패하므로, 저장 함수(services/multi/roomPersistence.ts)가 보내기 전에 여기서 먼저 정리한다.
import type { GameTactics, PlayerInstruction } from '../types';

type Field = keyof PlayerInstruction;

/**
 * 필드별 허용 값. DB 제약의 목록과 같은 표 — 지침 필드를 늘리면 여기와 마이그레이션의 필드 목록을 같이 고칠 것.
 * (PlayerInstruction에 필드를 더하고 여기를 안 고치면 타입 오류가 난다.)
 */
export const PLAYER_INSTRUCTION_VALUES: { [K in Field]-?: readonly number[] } = {
    usage: [-2, -1, 0, 1],
    shotPass: [-1, 0, 1],
    catchShot: [-1, 0, 1],
    screen: [-1, 0, 1],
    rimDef: [-1, 0, 1],
    contest: [-1, 0, 1],
    pnrDef: [-1, 0, 1],
    help: [-1, 0, 1],
    steal: [-1, 0, 1],
};
export const PLAYER_INSTRUCTION_MAX_PLAYERS = 30;
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * 허용 필드·허용 값만 남기고, 기본(0)과 빈 선수 항목은 지운다. rosterIds를 주면 로스터 밖 선수도 뺀다.
 * 남는 것이 없으면 undefined.
 */
export function sanitizePlayerInstructions(raw: unknown, rosterIds?: Iterable<string>): Record<string, PlayerInstruction> | undefined {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
    const keep = rosterIds ? new Set(rosterIds) : null;
    const out: Record<string, PlayerInstruction> = {};
    let n = 0;
    for (const [id, v] of Object.entries(raw as Record<string, unknown>)) {
        if (n >= PLAYER_INSTRUCTION_MAX_PLAYERS) break;
        if (!ID_RE.test(id) || (keep && !keep.has(id)) || !v || typeof v !== 'object' || Array.isArray(v)) continue;
        const inst: Record<string, number> = {};
        for (const f of Object.keys(PLAYER_INSTRUCTION_VALUES) as Field[]) {
            const x = (v as Record<string, unknown>)[f];
            if (typeof x === 'number' && x !== 0 && PLAYER_INSTRUCTION_VALUES[f].includes(x)) inst[f] = x;
        }
        if (Object.keys(inst).length > 0) { out[id] = inst as PlayerInstruction; n++; }
    }
    return n > 0 ? out : undefined;
}

/** 전술 객체에서 지침만 정리한 사본을 돌려준다. 지침 칸이 없으면 받은 객체 그대로. */
export function withCleanPlayerInstructions<T extends GameTactics | null | undefined>(tactics: T, rosterIds?: Iterable<string>): T {
    if (!tactics || !('playerInstructions' in tactics)) return tactics;
    const clean = sanitizePlayerInstructions(tactics.playerInstructions, rosterIds);
    const next = { ...tactics } as GameTactics;
    if (clean) next.playerInstructions = clean;
    else delete next.playerInstructions;
    return next as T;
}
