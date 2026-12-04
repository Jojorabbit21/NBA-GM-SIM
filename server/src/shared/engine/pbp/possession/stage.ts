// AUTO-GENERATED from services/game/engine/pbp/possession/stage.ts — do not edit. Change the client file, then run: node engine-check/mirror.mjs --write
// 포세션 단계 함수들이 함께 쓰는 틀(next·end·StageCtx)과 둘 이상의 단계가 쓰는 작은 도우미.
// [2026-12-01] possessionHandler.ts에서 옮김(R3, docs/plan/engine-refactor-plan.md). 내용은 그대로다.
import type { LivePlayer, TeamState, PossessionResult, ClutchContext, GameState } from '../pbpTypes.ts';
import type { PlayType } from '../../../types.ts';
import type { MatchupTable } from '../matchupAssign.ts';
import { SIM_CONFIG } from '../../../game/config/constants.ts';
import { interpolateCurve } from '../flowEngine.ts';
import { rnd } from '../../../utils/engineRng.ts';

/** [2026-12-03] 공 가진 선수가 직접 드리블·포스트업하는 장면인가(온볼 스틸 노출) — 턴오버 단계에 있던 판정을 그대로 옮김. 스틸 지침(자제)이 파울 단계에서도 쓴다.
 *  PnR 핸들러 본인·아이솔·포스트업·속공 볼 운반자·드라이브킥 직접 마무리. 캐치 후 처리는 해당 없음 */
export function onBallExposure(selectedPlayType: string, isKickout: boolean | undefined, transitionRole: string | undefined, helpKicked: boolean | undefined, hasSecondaryActor: boolean): { transitionCatchNow: boolean, onBallExposed: boolean } {
    const transitionCatchNow = (transitionRole === 'runner' || transitionRole === 'trailer') && !helpKicked;
    const onBallExposed = !isKickout && (
        selectedPlayType === 'PnR_Handler' || selectedPlayType === 'Iso' || selectedPlayType === 'PostUp'
        || (selectedPlayType === 'Transition' && !transitionCatchNow)
        || (selectedPlayType === 'DriveKick' && !hasSecondaryActor));
    return { transitionCatchNow, onBallExposed };
}

export type PnrCoverage = 'drop' | 'hedge' | 'blitz' | 'none';

export type ScreenResult = 'clean' | 'partial' | 'fail';

/**
 * [2026-11-15] FIT% — 스크린을 맞은 수비수 쪽 집계(스크리너 쪽 SCRN%의 거울). 판정된 스크린마다 fitFaced +1, 수비수가 스크린에 걸리지 않고
 * 완전히 빠져나간 경우(스크린 판정 'fail')만 fitThru +1. 부분 성공은 빠져나간 것으로 세지 않는다. 판정·확률에는 영향 없음(집계 전용).
 */
export function recordFightThrough(screened: LivePlayer | undefined, result: ScreenResult | undefined): void {
    if (!screened || !result) return;
    screened.fitFaced = (screened.fitFaced || 0) + 1;
    if (result === 'fail') screened.fitThru = (screened.fitThru || 0) + 1;
}

/**
 * [2026-11-15] DRFD(DrivesFaced) — 림·페인트로 드리블 돌파해 오는 선수를 막은 수비수 쪽 집계. 맨투맨(drfd)과 지역방어(drfdZone)는 따로 쌓는다:
 * 지역방어는 림·페인트 공격의 수비수를 골밑 앵커로 정하므로 둘을 합치면 포지션(PF·C)이 순위를 지배한다. 집계 전용.
 */
export function recordDriveFaced(defender: LivePlayer | undefined, isZone: boolean): void {
    if (!defender) return;
    if (isZone) defender.drfdZone = (defender.drfdZone || 0) + 1;
    else defender.drfd = (defender.drfd || 0) + 1;
}

/**
 * [2026-10-24] 스크린 판정 — PnR_Handler / PnR_Roll / PnR_Pop / Handoff.
 * 스크리너 능력(체격 = screener 아키타입 + 타이밍 = offBallMovement) vs 스크린을 받는 수비수(볼을 가진
 * 선수의 수비수)의 회피력(agility·perDef·strength)을 비교해 클린/부분/실패를 뽑고, 결과는 그 플레이의
 * 슈터(핸들러·롤맨·팝퍼·핸드오프 수신자) 슛 성공률 보너스로만 반영한다(SIM_CONFIG.SCREEN).
 * 판정 생략: 킥아웃(슈터가 바뀜) / 스위치(수비가 스크린에 이미 반응 — 매치업 격차로 처리) /
 * 스위치 실수(이미 와이드 오픈 경로).
 */
export function resolveScreen(
    playType: PlayType,
    actor: LivePlayer,
    secondaryActor: LivePlayer | undefined,
    defender: LivePlayer,
    defTeam: TeamState,
    matchupTable: MatchupTable,  // [2026-11-11] 매치업 배정 표
    isKickout: boolean,
    isSwitch: boolean,
    isBotchedSwitch: boolean,
    isZone: boolean,
    offBallScreener?: LivePlayer,   // [2026-12-02] 오프볼 스크린의 스크리너(SCREEN.OFFBALL_JUDGED)
): { result?: ScreenResult; bonus: number; screener?: LivePlayer; screened?: LivePlayer } {
    const cfg = SIM_CONFIG.SCREEN;
    if (!cfg.ENABLED || isKickout || isSwitch || isBotchedSwitch) return { bonus: 0 };

    let screener: LivePlayer | undefined;
    let screened: LivePlayer | undefined;
    if (playType === 'PnR_Handler' || playType === 'Handoff') {
        // 볼 가진 actor가 스크린을 쓰고, secondaryActor가 스크리너(PnR_Handler)/핸드오프 빅(Handoff)
        screener = secondaryActor;
        screened = defender;
    } else if (playType === 'PnR_Roll' || playType === 'PnR_Pop') {
        // actor 본인이 스크리너 — 스크린을 받는 건 핸들러(secondaryActor)의 수비수
        screener = actor;
        const handler = secondaryActor;
        // [2026-11-11] 핸들러의 수비수 = 매치업 배정 표 (이전: 같은 슬롯 조회, 표에 없으면 그대로)
        const assigned = handler ? matchupTable.get(handler.playerId) : undefined;
        screened = assigned && assigned.playerId !== defender.playerId
            ? assigned
            : handler
                ? defTeam.onCourt.find(p => p.position === handler.position && p.playerId !== defender.playerId)
                : undefined;
    } else if (playType === 'OffBallScreen' && cfg.OFFBALL_JUDGED && offBallScreener) {
        // 슈터(actor)의 수비수가 스크린을 맞는다
        screener = offBallScreener;
        screened = defender;
    } else {
        return { bonus: 0 };
    }
    if (!screener || !screened) return { bonus: 0 };

    const power = screener.archetypes.screener * cfg.PHYSIQUE_WEIGHT + screener.attr.offBallMovement * cfg.TIMING_WEIGHT;
    const evade = screened.attr.agility * cfg.EVADE_AGILITY + screened.attr.perDef * cfg.EVADE_PERDEF + screened.attr.strength * cfg.EVADE_STRENGTH;
    const gap = power - evade;
    const pClean = interpolateCurve(gap, cfg.CLEAN_CURVE);
    const pFail = interpolateCurve(gap, cfg.FAIL_CURVE);

    const r = rnd();
    const result: ScreenResult = r < pClean ? 'clean' : r < 1 - pFail ? 'partial' : 'fail';
    const handlerScale = result === 'clean' ? cfg.HANDLER_CLEAN_BONUS : result === 'partial' ? cfg.HANDLER_PARTIAL_BONUS : -cfg.HANDLER_FAIL_PENALTY;
    const base = (playType === 'OffBallScreen' || cfg.FINISHER_LIKE_HANDLER) ? handlerScale
        : result === 'clean' ? cfg.CLEAN_BONUS : result === 'partial' ? cfg.PARTIAL_BONUS : 0;
    return { result, bonus: base * (isZone ? cfg.ZONE_MULT : 1), screener, screened };
}

/** 지역 방어 비중에 따른 프레스 효과 감쇠(zoneFreq 1 = 1.0 ~ 10 = 0.5). */
export function getPressZoneEff(defTeam: TeamState): number {
    return 1 - (defTeam.tactics.sliders.zoneFreq - 1) * SIM_CONFIG.ZONE_DEFENSE.PRESS_ZONE_DAMPEN_PER_LEVEL;
}

/** 프레스 계수 f — (fullCourtPress-1)/9, 지역 방어 비중만큼 감쇠. 1단계 = 0. */
export function getPressFactor(defTeam: TeamState): number {
    return Math.max(0, defTeam.tactics.sliders.fullCourtPress - 1) * getPressZoneEff(defTeam) / 9;
}

/** [2026-10-25] 파울 트러블 → 파울/개입 확률 배율 (FOUL_TROUBLE.PROB_MOD) */
/** [2026-11-16] 파울 성향(foulProneness) 읽기 — 수비 의지 재설계(SIM_CONFIG.DEFENSIVE_MOTOR)가 켜져 있으면 성향을 폐지해 항상 0.
 *  끄면 재설계 전 값 그대로 (client·server 미러) */
export function foulProneOf(p: LivePlayer | undefined): number {
    return SIM_CONFIG.DEFENSIVE_MOTOR.ENABLED ? 0 : (p?.tendencies?.foulProneness ?? 0);
}

export function foulTroubleProbMod(pf: number): number {
    const ft = SIM_CONFIG.FOUL_TROUBLE;
    return pf >= 5 ? ft.PROB_MOD[5] : pf >= 4 ? ft.PROB_MOD[4] : pf >= 3 ? ft.PROB_MOD[3] : 1.0;
}

// [2026-12-01] 포세션 처리를 단계 함수로 나눔(docs/plan/engine-refactor-plan.md R3). 판정 순서·수치·무작위 호출 순서는 그대로다.
//   단계 함수는 앞 단계까지의 값(c)을 받아 자기 값을 더해 넘기거나(next), 포세션을 끝낸다(end). 순서는 맨 아래 simulatePossession에 있다.
/** 다음 단계로 — 이번 단계가 정한 값을 같은 기록지(c)에 적어 넘긴다(포세션마다 객체 하나만 쓴다). */
export const next = <T,>(ctx: T) => ({ stop: false as const, ctx });

/** 포세션 종료 — 결과를 돌려주고 뒤 단계는 굴리지 않는다. */
export const end = (result: PossessionResult) => ({ stop: true as const, result });

/** simulatePossession이 받는 옵션. */
export type PossessionOptions = { minHitRate?: number; clutchContext?: ClutchContext; reAttack?: boolean };

/** 첫 단계가 받는 값. rerun = 같은 공격 안에서 처음부터 다시(슛 포기 뒤 재공격) — 단계 파일이 진행 함수를 직접 임포트하지 않게 넘겨받는다. */
export type PossessionInput = { state: GameState; options?: PossessionOptions; rerun: (state: GameState, options?: PossessionOptions) => PossessionResult };

/** 단계 함수가 다음 단계에 넘기는 값의 타입. */
export type StageCtx<F extends (c: any) => unknown> = ReturnType<F> extends infer R ? (R extends { stop: false; ctx: infer C } ? C : never) : never;
