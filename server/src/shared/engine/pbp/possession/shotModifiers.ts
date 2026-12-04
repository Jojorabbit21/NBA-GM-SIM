// AUTO-GENERATED from services/game/engine/pbp/possession/shotModifiers.ts — do not edit. Change the client file, then run: node engine-check/mirror.mjs --write
// 포세션 7단계 — 성공률 가감 합산.
// [2026-12-01] possessionHandler.ts에서 옮김(R3, docs/plan/engine-refactor-plan.md). 내용은 그대로다.
import type { GameState, LivePlayer } from '../pbpTypes.ts';
import { SIM_CONFIG } from '../../../game/config/constants.ts';
import { rnd } from '../../../utils/engineRng.ts';
import { resolveDynamicZone } from '../../shotDistribution.ts';
import { end, resolveScreen, recordFightThrough, next } from './stage.ts';
import { part, beginShotLedger } from '../hitRateLedger.ts';
import { defIntensityMod, threeOffRating, pnrHandlerThreeMod, shotDefenseRating, calculateMatchupGap, MATCHUP_GAP_SCALE, MATCHUP_GAP_HIT_WEIGHT } from '../flowEngine.ts';
import { resolveThreeOpenness } from '../threeOpenness.ts';
import type { ThreeOpenness } from '../threeOpenness.ts';
import type { StageCtx, ScreenResult } from './stage.ts';
import type { rollClockAndTurnover } from './turnover.ts';

/**
 * 모멘텀 런 보너스 계산 (에포크 diff 기반)
 * 런 팀의 hitRate에 소폭 보너스 적용. 타임아웃이 유일한 차단 수단.
 */
export function getMomentumBonus(state: GameState, offTeamId: string): number {
    const m = state.momentum;
    if (!m.activeRun || m.activeRun.teamId !== offTeamId) return 0;

    const diff = offTeamId === state.home.id
        ? m.homeEpochPts - m.awayEpochPts
        : m.awayEpochPts - m.homeEpochPts;

    if (diff < 8)  return 0;
    if (diff < 12) return 0.015; //  8-11pt 런: +1.5%
    if (diff < 16) return 0.025; // 12-15pt 런: +2.5%
    return 0.035;                 // 16pt+  런: +3.5% (상한)
}

/** 7. 성공률 가감 합산 — 지역방어·패서·랍·속공·스크린 보정을 더해 hitBonusSum을 만든다 */
export function sumShotModifiers(c: StageCtx<typeof rollClockAndTurnover>) {
    beginShotLedger();
    const { state, offTeam, defTeam, sliders, selectedPlayType, actor, secondaryActor, preferredZone, bonusHitRate, shotType, isKickout, transitionRole, isZone, matchupTable, defender, isSwitch, isBotchedSwitch, pnrCoverage, press, handlerScreen, lateClockPenalty, helpDefenderId, helpKicked, helpHitRatePenalty, rimContestMod, spacingSagMod, bFoul, foulDefPenalty, shotPasser, calcCoverage, screenerDefender, defenderLapse, screener } = c;
    // 5. Shot Calculation
    // [2026-07-26 전면 재설계] Zone Defense Modifiers — 존/맨투맨 진짜 트레이드오프 + 플레이타입별 카운터
    // Transition은 하프코트 셋업 전이라 존 개념 자체가 성립 안 함 → 전부 미적용
    const zdCfg = SIM_CONFIG.ZONE_DEFENSE;
    const zoneUsage = defTeam.tactics.sliders.zoneUsage;
    const isZoneEligible = selectedPlayType !== 'Transition';

    // 인테리어 억제 (Rim/Paint/Mid 한정, zoneUsage=10 숙련 -1.5%p ~ zoneUsage=1 미숙 +1.2%p)
    const interiorZoneMod = (isZone && isZoneEligible && (preferredZone === 'Rim' || preferredZone === 'Paint' || preferredZone === 'Mid'))
        ? (5 - zoneUsage) * zdCfg.INTERIOR_COEFF
        : 0;

    // 3점 오픈 보너스 (zoneUsage와 같은 방향 — 골밑 몰빵할수록 외곽이 더 열림)
    const threeOpenZoneMod = (isZone && isZoneEligible && preferredZone === '3PT')
        ? (zoneUsage - 1) * zdCfg.THREE_OPEN_PER_LEVEL
        : 0;

    // 플레이타입별 존/맨투맨 카운터 (zoneUsage 또는 switchFreq 스케일)
    let playTypeZoneMod = 0;
    if (isZone && isZoneEligible) {
        if (selectedPlayType === 'Iso') playTypeZoneMod = -(zoneUsage - 1) * zdCfg.ISO_ZONE_PENALTY_PER_LEVEL;
        else if (selectedPlayType === 'PostUp') playTypeZoneMod = -(zoneUsage - 1) * zdCfg.POSTUP_ZONE_PENALTY_PER_LEVEL;
        else if (selectedPlayType === 'Cut') playTypeZoneMod = (zoneUsage - 1) * zdCfg.CUT_ZONE_BONUS_PER_LEVEL;
        else if (selectedPlayType === 'CatchShoot') playTypeZoneMod = (zoneUsage - 1) * zdCfg.CATCHSHOOT_ZONE_BONUS_PER_LEVEL;
        else if (selectedPlayType === 'DriveKick') playTypeZoneMod = (zoneUsage - 1) * zdCfg.DRIVEKICK_ZONE_BONUS_PER_LEVEL;
        else if (selectedPlayType === 'OffBallScreen') playTypeZoneMod = -(zoneUsage - 1) * zdCfg.OFFBALLSCREEN_ZONE_PENALTY_PER_LEVEL;
    } else if (!isZone && isZoneEligible && selectedPlayType === 'OffBallScreen') {
        // 맨투맨 전용: 스크린이 개인 수비수를 떼어내는 효과 — switchFreq 낮을수록 큼
        playTypeZoneMod = (10 - defTeam.tactics.sliders.switchFreq) * zdCfg.OFFBALLSCREEN_MAN_BONUS_PER_LEVEL;
    }

    const zoneQualityMod = interiorZoneMod + threeOpenZoneMod + playTypeZoneMod;

    // [2026-11-16] 샷 디서플린(shotDiscipline)의 슛 성공률 보정 제거(사용자 결정) — 이름은 '슛 절제'인데 실제로는 모든 슛에 값 × 1.5%p를 더하는
    //   숨은 성공률 보정이었다(선수 간 표준편차 ±0.5%p, 리그 야투율에 +0.14~0.20%p). 슛 절제는 슛 IQ의 역할로 본다.
    //   이전: const shotDiscMod = (actor.tendencies?.shotDiscipline ?? 0) * 0.015; 를 아래 성공률 가감 합계에 더했음 (server 미러 동일)

    // [2026-11-15] 자존심(ego)의 슛 성공률 보정 제거 — ego는 계약 협상용 성향이라 경기 엔진에는 쓰지 않는다(사용자 결정).
    //   이전: ego × (3 − 코트 위 옵션 순위)/2 × 1.5%p (1옵션 +1.5%p ~ 5옵션 −1.5%p). (server 미러 동일)

    // [A-1] 어시스트 퀄리티: 패서의 passVision이 높으면 슈터가 더 좋은 위치에서 캐치
    // [2026-11-13] 본인 창출 슛(아이솔·포스트업, 킥아웃 제외)은 패서 성공률 보너스 없음 — 패서는 공을 건넸을 뿐 (5-1 D4)
    const bonusPasser = (!isKickout && (selectedPlayType === 'Iso' || selectedPlayType === 'PostUp')) ? undefined : shotPasser;
    const assistQualityMod = bonusPasser
        ? (bonusPasser.attr.passVision - 70) * 0.001
        : 0;

    // [A-3] CatchShoot/Handoff 오픈 탐지: 패서 시야가 넓으면 더 좋은 오픈 찬스
    let openDetectionMod = 0;
    if (secondaryActor && (selectedPlayType === 'CatchShoot' || selectedPlayType === 'Handoff'
        || selectedPlayType === 'OffBallScreen' || selectedPlayType === 'DriveKick')) {
        openDetectionMod = (secondaryActor.attr.passVision - 70) * 0.0015;
    }

    // [B-2] 어시스트 전달 퀄리티: 패서의 passAcc가 높으면 슈터가 리듬 유지
    const deliveryQualityMod = bonusPasser
        ? (bonusPasser.attr.passAcc - 70) * 0.0008
        : 0;

    // [B-4] PnR 랍패스 메카닉: PnR_Roll + Rim + Dunk/Layup → 랍 시도/성공 판정
    let lobBonus = 0;
    // [2026-10-28] 속공 러너(패스 받은 마무리)도 앨리웁 대상 — 커버리지 항은 PnR에만 해당(속공은 'none')
    if (!bFoul && (selectedPlayType === 'PnR_Roll' || (selectedPlayType === 'Transition' && transitionRole === 'runner' && !helpKicked)) && preferredZone === 'Rim'
        && (shotType === 'Dunk' || shotType === 'Layup') && secondaryActor) {
        const handler = secondaryActor;
        const roller = actor;

        // 랍 시도 확률: 롤러 수직, 핸들러 시야, 수비 커버리지
        let lobChance = 0.15;
        lobChance += (roller.attr.vertical - 70) * 0.003;
        lobChance += (handler.attr.passVision - 70) * 0.002;
        if (pnrCoverage === 'blitz') lobChance += 0.10;
        if (pnrCoverage === 'drop') lobChance -= 0.08;
        lobChance = Math.max(0.05, Math.min(0.45, lobChance));

        if (rnd() < lobChance) {
            // 랍 성공 판정: passAcc가 핵심
            const lobSuccessRate = Math.max(0.15, Math.min(0.90,
                0.50
                + (handler.attr.passAcc - 70) * 0.008
                + (roller.attr.hands - 70) * 0.004
                + (roller.attr.vertical - 70) * 0.003
            ));

            if (rnd() < lobSuccessRate) {
                lobBonus = 0.08; // 성공: 이지 피니시 보너스
            } else {
                // 실패: 악송구 턴오버
                return end({
                    type: 'turnover',
                    offTeam, defTeam, actor, defender,
                    isSteal: false,
                    points: 0, isAndOne: false,
                    playType: selectedPlayType, isSwitch, isZone,
                    pnrCoverage: pnrCoverage !== 'none' ? pnrCoverage : undefined,
                    helpDefenderId,
                });
            }
        }
    }

    // --- PLAYMAKING ARCHETYPE BONUSES (패서 히든 아키타입) ---
    let playmakingBonus = 0;
    const pmCfg = SIM_CONFIG.PLAYMAKING;
    if (pmCfg.ENABLED && bonusPasser) {
        const pa = bonusPasser.attr;

        // G-1. Clairvoyant: 어시스트 시 슈터 hitRate +2%
        if (pa.passIq >= pmCfg.CLAIRVOYANT_PASSIQ_THRESHOLD &&
            pa.passVision >= pmCfg.CLAIRVOYANT_PASSVISION_THRESHOLD &&
            pa.passAcc >= pmCfg.CLAIRVOYANT_PASSACC_THRESHOLD) {
            playmakingBonus += pmCfg.CLAIRVOYANT_HITRATE_BONUS;
        }

        // G-2. Overseer: PnR_Roll/PnR_Pop 시 롤러 hitRate +3%
        if ((selectedPlayType === 'PnR_Roll' || selectedPlayType === 'PnR_Pop') &&
            pa.passIq >= pmCfg.OVERSEER_PASSIQ_THRESHOLD &&
            pa.passAcc >= pmCfg.OVERSEER_PASSACC_THRESHOLD) {
            playmakingBonus += pmCfg.OVERSEER_PNR_ROLLER_BONUS;
        }
    }

    // 3PT 서브존 결정 (hitRate에 개별 능력치 적용 + 스탯 기록 일관성)
    const subZone = resolveDynamicZone(actor, preferredZone as 'Rim' | 'Paint' | 'Mid' | '3PT');

    // [New 2026-07] defReb/offReb 속공 트레이드오프 B — 방금 우리 수비 리바운드로 시작된 Transition에서,
    // 상대(방금 슛 쏜 팀)의 offReb에 따라 대칭적 보너스/페널티 부여.
    // 상대offReb≥7(크래시 하드) → 수비 전환이 늦어 우리 속공에 보너스
    // 상대offReb<5(백코트 전념) → 이미 수비가 준비돼 있어 우리 속공에 페널티
    const drtCfg2 = SIM_CONFIG.DEF_REB_TRANSITION;
    // [2026-10-24] 라이브볼 스틸에서 이어진 속공 — 수비 복귀 전 찬스
    const stealTransitionBonus = (SIM_CONFIG.STEAL_TRANSITION.ENABLED && state.lastEntryWasSteal && selectedPlayType === 'Transition'
        // [2026-10-25] 골밑 마무리 한정 — 수비 복귀 전 쉬운 레이업/덩크 보너스가 속공 3점에도 붙어 3점 시도의 19%가 기대 42%였음
        && (preferredZone === 'Rim' || preferredZone === 'Paint'))
        ? SIM_CONFIG.STEAL_TRANSITION.HIT_BONUS : 0;
    // [2026-10-25] 진입 방식별 속공 질(SIM_CONFIG.TRANSITION_ENTRY) — 수비 리바운드 진입 +, 데드볼 진입 −, 스틸 진입은 위 stealTransitionBonus
    const teHitCfg = SIM_CONFIG.TRANSITION_ENTRY;
    const transitionEntryBonus = (!teHitCfg.ENABLED || selectedPlayType !== 'Transition' || state.lastEntryWasSteal) ? 0
        : state.lastEntryWasDefReb ? teHitCfg.DEF_REB_HIT_BONUS
        : teHitCfg.DEAD_BALL_HIT_BONUS;
    // [2026-10-25] 속공 러너 스피드 보정(SIM_CONFIG.TRANSITION_SPEED) — 림·페인트 마무리 한정(수비보다 먼저 골밑 도착)
    const tsCfg = SIM_CONFIG.TRANSITION_SPEED;
    const transitionSpeedBonus = (tsCfg.ENABLED && selectedPlayType === 'Transition' && (preferredZone === 'Rim' || preferredZone === 'Paint'))
        ? Math.max(-tsCfg.CAP, Math.min(tsCfg.CAP, ((actor.attr.speed + actor.attr.spdBall) / 2 - tsCfg.CENTER) * tsCfg.COEFF)) : 0;
    let defRebSuccessBonus = 0;
    if (state.lastEntryWasDefReb && selectedPlayType === 'Transition') {
        const oppOffReb = defTeam.tactics.sliders.offReb;
        if (oppOffReb >= drtCfg2.SUCCESS_THRESHOLD) {
            defRebSuccessBonus = (oppOffReb - drtCfg2.SUCCESS_THRESHOLD) * drtCfg2.SUCCESS_BONUS_PER_LEVEL;
        } else if (oppOffReb < drtCfg2.RETREAT_THRESHOLD) {
            defRebSuccessBonus = -(drtCfg2.RETREAT_THRESHOLD - oppOffReb) * drtCfg2.RETREAT_PENALTY_PER_LEVEL;
        }
        // [2026-10-26] 트레이드오프 D — 우리 defReb>5(박스아웃 인원 추가)면 속공 출발이 늦어 성공률 감소
        if (sliders.defReb > drtCfg2.BOXOUT_THRESHOLD) {
            defRebSuccessBonus -= (sliders.defReb - drtCfg2.BOXOUT_THRESHOLD) * drtCfg2.BOXOUT_PENALTY_PER_LEVEL;
        }
    }

    // [2026-10-24] 스크린 판정 (PnR 3종 + Handoff) — 슛 성공률 보너스로만 반영
    // [2026-11-06] PnR_Handler는 위(2.34)에서 이미 판정·집계 — 핸들러 본인 슛이면 HANDLER 보너스(실패는 감점), 패스아웃·킥아웃 슛은 0 (server 미러)
    const sCfg = SIM_CONFIG.SCREEN;
    const screen: { result?: ScreenResult; bonus: number; screener?: LivePlayer; screened?: LivePlayer } = selectedPlayType === 'PnR_Handler'
        ? { bonus: (!isKickout && handlerScreen)
            ? (handlerScreen === 'clean' ? sCfg.HANDLER_CLEAN_BONUS : handlerScreen === 'partial' ? sCfg.HANDLER_PARTIAL_BONUS : -sCfg.HANDLER_FAIL_PENALTY) * (isZone ? sCfg.ZONE_MULT : 1)
            : 0 }
        : resolveScreen(selectedPlayType, actor, secondaryActor, defender, defTeam, matchupTable, !!isKickout, isSwitch, isBotchedSwitch, isZone, screener);
    // [2026-11-15] FIT% — 같은 판정을 스크린을 맞은 수비수 쪽에도 집계(판정 생략 장면은 result 가 없어 집계되지 않는다)
    recordFightThrough(screen.screened, screen.result);
    // [2026-10-28] SCRN% 집계 — 판정된 스크린 결과(clean/partial/fail)를 스크리너 박스스코어에 누적한다.
    // 판정 생략(킥아웃·스위치·미스 스위치·스크린 아닌 플레이)은 result 가 없어 집계되지 않는다. 판정 로직은 건드리지 않는다.
    if (screen.result && screen.screener) {
        const sc = screen.screener;
        if (screen.result === 'clean') sc.scrClean = (sc.scrClean || 0) + 1;
        else if (screen.result === 'partial') sc.scrPartial = (sc.scrPartial || 0) + 1;
        else sc.scrFail = (sc.scrFail || 0) + 1;
    }

    // [2026-12-01] 3점 오픈 단계(SIM_CONFIG.THREE_OPENNESS) — 3점에 붙던 '열림' 가산을 모아 단계를 한 번 정한다.
    //   모은 가산(플레이 기본·지역방어·오픈 감지·프레스·스크린·수비 강도·드롭/헤지 핸들러)은 아래 합계와 성공률 계산에서 빠진다.
    let openness: ThreeOpenness | undefined;
    const absorb = SIM_CONFIG.THREE_OPENNESS.ENABLED && preferredZone === '3PT';
    if (absorb) {
        const handlerSelf = (selectedPlayType === 'PnR_Handler' && !isKickout) ? handlerScreen : undefined;
        const shift = bonusHitRate + zoneQualityMod + openDetectionMod + (press?.hitBonus ?? 0) + screen.bonus
            - defIntensityMod(defTeam, defender, threeOffRating(actor, subZone), '3PT')
            + pnrHandlerThreeMod(selectedPlayType, calcCoverage, handlerSelf, screenerDefender)
            // 속도 격차(슈터 − 수비수) — 예전 크기 × GAP_MULT. 빠른 슈터는 더 자주 열리고, 느린 수비수는 더 자주 늦는다
            + Math.max(-1, Math.min(1, calculateMatchupGap(actor, defender, '3PT') / MATCHUP_GAP_SCALE)) * MATCHUP_GAP_HIT_WEIGHT * SIM_CONFIG.THREE_OPENNESS.GAP_MULT
            // 수비수 개인의 외곽 수비 — 예전에 성공률에서 직접 깎던 크기 그대로, 붙는 빈도로
            - (shotDefenseRating(defender, '3PT') - SIM_CONFIG.THREE_OPENNESS.DEF_REF) * (SIM_CONFIG.SHOT_DEFENSE.CONTEST[shotType ?? 'Pullup'] ?? 1) * SIM_CONFIG.SHOOTING.THREE_DEF_COEFF;
        openness = resolveThreeOpenness(shotType, shift, isBotchedSwitch || defenderLapse === true || (transitionRole === 'trailer' && !helpKicked));
    }

    // 성공률 가감 합계 — 아래 슛 판단(예상 성공률)과 실제 성공률 계산이 같은 값을 쓴다
    // [2026-12-01] 항목마다 등록부(hitRateLedger.ts)를 거친다 — 더하는 순서와 값은 이전 한 줄 덧셈과 같다.
    const hitBonusSum = part('playBase', absorb ? 0 : bonusHitRate) + part('zoneDefense', absorb ? 0 : zoneQualityMod) + part('momentum', getMomentumBonus(state, offTeam.id))
        + part('defenderFoulTrouble', foulDefPenalty) + part('passerVision', assistQualityMod) + part('openDetection', absorb ? 0 : openDetectionMod)
        + part('passDelivery', deliveryQualityMod) + part('lob', lobBonus) + part('playmakingArchetype', playmakingBonus)
        + part('morale', ((actor.morale - 50) / 50) * 0.018) + part('helpContest', helpHitRatePenalty) + part('rimContest', rimContestMod)
        + part('defRebTradeoff', defRebSuccessBonus) + part('stealTransition', stealTransitionBonus) + part('transitionEntry', transitionEntryBonus)
        + part('transitionSpeed', transitionSpeedBonus) + part('pressResult', absorb ? 0 : (press?.hitBonus ?? 0)) - part('lateShotClock', lateClockPenalty, -1)
        + part('screenResult', absorb ? 0 : screen.bonus) + part('spacingSag', spacingSagMod);
    return next(Object.assign(c, { subZone, screen, hitBonusSum, openness }));
}
