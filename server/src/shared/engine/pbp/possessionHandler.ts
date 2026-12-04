// AUTO-GENERATED from services/game/engine/pbp/possessionHandler.ts — do not edit. Change the client file, then run: node engine-check/mirror.mjs --write
// 포세션 처리의 진행 함수. 단계별 판정은 ./possession/ 폴더에 있다(순서는 아래 simulatePossession).
// [2026-12-01] possessionHandler.ts에서 옮김(R3, docs/plan/engine-refactor-plan.md). 내용은 그대로다.
import type { GameState, PossessionResult } from './pbpTypes.ts';
import type { PossessionOptions } from './possession/stage.ts';
import { selectPlay } from './possession/playSelection.ts';
import { decideDefense } from './possession/defense.ts';
import { applyPressure } from './possession/pressure.ts';
import { resolveHelp } from './possession/help.ts';
import { rollShootingFoul, rollNonShootingFoul, rollOffensiveFoul, rollMisconduct } from './possession/fouls.ts';
import { rollClockAndTurnover } from './possession/turnover.ts';
import { sumShotModifiers } from './possession/shotModifiers.ts';
import { resolveShot } from './possession/shot.ts';

export function simulatePossession(state: GameState, options?: PossessionOptions): PossessionResult {
    const s1 = selectPlay({ state, options, rerun: simulatePossession });
    if (s1.stop === true) return s1.result;
    const s2 = decideDefense(s1.ctx);
    if (s2.stop === true) return s2.result;
    const s3 = applyPressure(s2.ctx);
    if (s3.stop === true) return s3.result;
    const s4 = resolveHelp(s3.ctx);   // 이 단계는 포세션을 끝내지 않는다
    const s5a = rollShootingFoul(s4.ctx);   // 파울이 나도 보류한다(슛 결과에 따라 앤드원 또는 자유투) — 이 단계는 포세션을 끝내지 않는다
    const s5b = rollNonShootingFoul(s5a.ctx);
    if (s5b.stop === true) return s5b.result;
    const s5c = rollOffensiveFoul(s5b.ctx);
    if (s5c.stop === true) return s5c.result;
    const s5 = rollMisconduct(s5c.ctx);
    if (s5.stop === true) return s5.result;
    const s6 = rollClockAndTurnover(s5.ctx);
    if (s6.stop === true) return s6.result;
    const s7 = sumShotModifiers(s6.ctx);
    if (s7.stop === true) return s7.result;
    return resolveShot(s7.ctx).result;
}
