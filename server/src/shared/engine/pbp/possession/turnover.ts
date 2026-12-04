// AUTO-GENERATED from services/game/engine/pbp/possession/turnover.ts — do not edit. Change the client file, then run: node engine-check/mirror.mjs --write
// 포세션 6단계 — 샷클락·턴오버.
// [2026-12-01] possessionHandler.ts에서 옮김(R3, docs/plan/engine-refactor-plan.md). 내용은 그대로다.
import type { TeamState, LivePlayer } from '../pbpTypes.ts';
import type { PlayType } from '../../../types.ts';
import { SIM_CONFIG } from '../../../game/config/constants.ts';
import { interpolateCurve } from '../flowEngine.ts';
import { rnd } from '../../../utils/engineRng.ts';
import { end, next, onBallExposure } from './stage.ts';
import type { PnrCoverage, ScreenResult, StageCtx } from './stage.ts';
import { foulSkillOf, defenderSkillFoulMult } from './fouls.ts';
import type { rollMisconduct } from './fouls.ts';

/**
 * 턴오버/스틸 판정 (인과관계 정상화 재설계)
 *
 * A. 스틸 판정 (수비가 원인 → 턴오버가 결과)
 *    A-1. 온볼 스틸: 주 수비자가 볼 핸들러에게서 직접 탈취
 *    A-2. 패싱레인 스틸: 오프볼 수비자가 패스를 가로챔 (패스 플레이 전용)
 *
 * B. 비강제 턴오버 (공격자 자체 실수, 스틸 아님)
 *    핸들링 실수, 악송구, 밟힘 등
 */
/** 온볼 스틸 확률 — 수비수의 스틸 곡선 − 공격수의 볼 간수(드리블 플레이는 핸들링, 그 밖은 볼 간수) + 블리츠 가산, × 노출 배율.
 *  [2026-12-03] calculateTurnoverChance에서 그대로 빼냄(스틸 지침의 손질 시도가 같은 식을 쓴다) */
export function onBallStealProb(actor: LivePlayer, defender: LivePlayer, playType: PlayType, pnrCoverage: PnrCoverage, transitionCatch: boolean): number {
    const stlCfg = SIM_CONFIG.STEAL;
    const isDribblePlay = !transitionCatch && (playType === 'Iso' || playType === 'Cut' || playType === 'Transition' || playType === 'PnR_Handler');
    const onballBase = interpolateCurve(defender.attr.stl, stlCfg.ONBALL_STEAL_CURVE);
    const ballSkillResist = isDribblePlay
        ? (actor.attr.handling - 70) * stlCfg.BALL_SKILL_RESIST_COEFF
        : (actor.attr.hands - 70) * stlCfg.BALL_SKILL_RESIST_COEFF;
    // PnR 블리츠: 더블팀 압박으로 온볼 스틸 확률 증가
    const blitzBonus = (pnrCoverage === 'blitz' && playType === 'PnR_Handler') ? 0.02 : 0;
    // [2026-11-07] × ONBALL_EXPOSED_MULT — 온볼 스틸 노출을 드리블·포스트·아이솔로 한정하면서 리그 총량 유지 (server 미러)
    return Math.max(0.005, onballBase - ballSkillResist + blitzBonus) * stlCfg.ONBALL_EXPOSED_MULT;
}

export function calculateTurnoverChance(
    offTeam: TeamState,
    defTeam: TeamState,
    actor: LivePlayer,
    defender: LivePlayer,
    playType: PlayType,
    pnrCoverage: PnrCoverage = 'none',
    helpDefender?: LivePlayer,
    helpSuccess: boolean = false,
    passer?: LivePlayer,
    // [2026-10-24] 핸들러가 직접 만드는 슛(PnR_Handler 비킥아웃) — 패스가 없으므로 패싱레인 스틸 대상 아님
    selfCreated: boolean = false,
    // [2026-10-28] 속공 러너·트레일러(패스를 받아 마무리) — 드리블 플레이가 아니라 캐치 플레이로 판정
    transitionCatch: boolean = false,
    // [2026-11-06] PnR 핸들러 본인 슛의 스크린 판정 결과 — 헤지 턴오버 가산은 부분 성공일 때만(클린 = 헤지 무력화, 실패 = 트랩으로 따로 처리).
    // undefined = 판정 없음(이전 동작) (server 미러)
    handlerScreen?: ScreenResult,
    // [2026-11-07] 온볼 스틸 노출 — 공을 가진 선수가 직접 드리블·포스트업할 때만 true(호출부 onBallExposed). 캐치 후 처리는 온볼 스틸 없음 (server 미러)
    onBallExposed: boolean = true,
    // [2026-12-03] 맡은 수비수가 이번 공격에서 놓아줬는지(수비 일관성 판정) — 놓아준 수비수는 스틸도 없다(STEAL.LAPSE_NO_STEAL)
    defenderLapse: boolean = false,
    // [2026-12-03] 패서를 맡은 수비수(매치업 표) — 패싱레인 스틸 후보(STEAL.LANE_PASSER_DEFENDER)
    passerDefender?: LivePlayer,
    // [2026-12-03] 스틸 지침 "자제" — 온볼 스틸 확률 배율(지침 없으면 1)
    onBallStealMult: number = 1
): { isTurnover: boolean, isSteal: boolean, stealer?: LivePlayer, isHelpPlay?: boolean, isLaneSteal?: boolean } {

    const stlCfg = SIM_CONFIG.STEAL;
    const sliders = offTeam.tactics.sliders;
    // [2026-10-23] fullCourtPress 일괄 스틸/레인스틸/턴오버 보너스 삭제 — 프레스는 포세션 시작 단계(resolveFullCourtPress)에서
    // 공 운반자 vs 매치업 수비수 대결로만 작동한다.

    const isPassPlay = !selfCreated && (transitionCatch || playType === 'CatchShoot' || playType === 'Handoff'
        || playType === 'PnR_Handler' || playType === 'PnR_Roll'
        || playType === 'PnR_Pop' || playType === 'Cut'
        || playType === 'OffBallScreen' || playType === 'DriveKick');
    // [2026-08-01] 핸들러로 기능하는 플레이(라이브 드리블 창조) — A-1/B 공통 사용.
    const isDribblePlay = !transitionCatch && (playType === 'Iso' || playType === 'Cut' || playType === 'Transition' || playType === 'PnR_Handler');

    // ================================================================
    // A-1. 온볼 스틸 (주 수비자 → 볼 핸들러 직접 탈취)
    // ================================================================
    const onballProb = onBallStealProb(actor, defender, playType, pnrCoverage, transitionCatch) * onBallStealMult;
    // 공격자 볼스킬 저항: handler로 기능하는 플레이는 handling, 캐치 후 마무리하는 플레이는 hands
    // [2026-08-01 Fix] handling을 플레이타입 무관하게 항상 적용하던 걸 게이팅 — handling은
    // 포지션 편차가 극심해(C 평균 51.5 vs PG 평균 90.6) 포스트업/캐치앤슛 등 액터가 실제로
    // 드리블 핸들러로 기능하지 않는 상황에도 그대로 적용되면 빅맨이 상시 페널티를 먹었음.
    const pnrCfg = SIM_CONFIG.PNR_COVERAGE;

    // [2026-12-03] 놓아준 장면 = 붙지 않은 수비수 → 그 수비수의 온볼·패싱레인 스틸 없음(파울이 0이 되는 것과 같은 규칙). 도움 수비 스틸은 다른 선수라 무관
    const lapsed = stlCfg.LAPSE_NO_STEAL && defenderLapse;
    if (onBallExposed && !lapsed && rnd() < onballProb) {
        return { isTurnover: true, isSteal: true, stealer: defender };
    }

    // ================================================================
    // A-2. 패싱레인 스틸 (오프볼 수비자 → 패스 가로채기, 패스 플레이 전용)
    // ================================================================
    if (isPassPlay) {
        // 패서 패스 정확도 저항 — [2026-08-01 Fix] 가로채이는 건 "던진 패스"이지 받는 사람과
        // 무관함. 기존엔 actor(캐치해서 마무리하는 선수) 본인의 passAcc를 썼는데, 롤맨/캐치앤슛
        // 슈터처럼 패스를 받기만 하는 액터에게 부당한 페널티였음 — 실제 패서(secondaryActor)
        // 기준으로 교체, 패서가 없으면(PnR_Handler 등 본인이 직접 만드는 플레이) actor로 폴백.
        const passResist = ((passer ?? actor).attr.passAcc - 70) * stlCfg.PASSACC_RESIST_COEFF;

        // [2026-12-03] 사용자 결정 — 패스를 가로채는 것은 받는 선수를 맡은 수비수(LANE_RECEIVER_DEFENDER_ONLY)와 패서를 맡은 수비수(LANE_PASSER_DEFENDER).
        //   놓아준 장면 규칙은 놓아줌 판정을 받은 수비수(받는 선수의 수비수)에게만 적용된다.
        //   이전: 그 수비수만 빼고 나머지 4명이 각각 판정 → 패스와 관계없는 선수가 대부분을 가져가고, 정작 받는 선수의 수비수는 가로챌 수 없었다
        const laneCandidates = stlCfg.LANE_RECEIVER_DEFENDER_ONLY
            ? [...(lapsed ? [] : [defender]),
                ...(stlCfg.LANE_PASSER_DEFENDER && passerDefender && passerDefender.playerId !== defender.playerId ? [passerDefender] : [])]
            : defTeam.onCourt.filter(p => p.playerId !== defender.playerId);
        for (const helper of laneCandidates) {

            // passPerc 가중 stl: 패싱레인 읽기 능력 반영
            const effectiveStl = helper.attr.stl * 0.7 + helper.attr.passPerc * 0.3;
            const laneBase = interpolateCurve(effectiveStl, stlCfg.LANE_STEAL_CURVE);
            const laneProb = Math.max(0.001, laneBase - passResist);

            if (rnd() < laneProb) {
                return { isTurnover: true, isSteal: true, stealer: helper, isLaneSteal: true };
            }
        }
    }

    // ================================================================
    // A-3. 헬프 디펜스 스틸 (헬프 성공 시, 전 존/전 플레이타입 공통, 헬퍼 크레딧)
    // [2026-07-30] 슬라이더 기반 flat 보너스 → 헬퍼 개인 스탯 기반 커브로 교체 (블락의 헬프
    // 메커니즘과 동일한 철학: 빈도는 슬라이더가, 강도는 개인 기량이 결정). A-2 패싱레인 스틸과
    // 동일한 effectiveStl/LANE_STEAL_CURVE 재사용 — 헬프 관여도 "패스/드라이브를 읽어내는 능력"과
    // 개념적으로 같아서 별도 상수 없이 그대로 씀.
    // ================================================================
    if (helpDefender && helpSuccess) {
        const effectiveStl = helpDefender.attr.stl * 0.7 + helpDefender.attr.passPerc * 0.3;
        const helpStealBonus = interpolateCurve(effectiveStl, SIM_CONFIG.STEAL.LANE_STEAL_CURVE);
        if (rnd() < helpStealBonus) {
            return { isTurnover: true, isSteal: true, stealer: helpDefender, isHelpPlay: true };
        }
    }

    // ================================================================
    // B. 비강제 턴오버 (공격자 자체 실수, 스틸 기록 없음)
    // ================================================================
    // [2026-10-24] 0.06 → 0.035 — 스틸 구성 재조정(턴오버 총량 유지, 비스틸 실책 5.4 → 3.4 / 스틸 4.65 → 7.3개, 팀당 경기)
    let baseProb = 0.035;

    // 볼무브 리스크: 패스 많이 돌릴수록 실수 확률 증가
    const rawPassRisk = Math.max(0, (sliders.ballMovement - 5) * 0.004);
    const teamAvgVision = offTeam.onCourt.reduce((s, p) => s + p.attr.passVision, 0) / 5;
    const visionDampen = Math.max(0.85, Math.min(1.15, 1 - (teamAvgVision - 70) * 0.005));
    const passRisk = rawPassRisk * visionDampen;

    // 공격자 능력치: 볼스킬/IQ 부족 → 실수
    // [2026-08-01 Fix] handling(오픈코트 드리블 스킬)을 플레이타입 무관하게 항상 반영하던 걸
    // 제거 — handling은 포지션 편차가 극심해서(C 평균 51.5 vs PG 평균 90.6) 라이브 드리블로
    // 직접 만들어내는 플레이가 아닌 포스트업/롤/팝 같은 컨택·캐치 플레이에도 그대로 적용되면
    // 빅맨이 "가드 기준"으로 늘 페널티를 먹는 구조였음. 이제 플레이타입에 따라 관련 스탯만
    // 선택 반영: 드리블 창조 플레이(Iso/Cut/Transition/PnR_Handler)는 handling, 컨택/캐치
    // 플레이(PostUp/PnR_Roll/PnR_Pop)는 hands(포지션 편차 적음: C 78.6 vs PG 86.5)를 사용.
    // (isDribblePlay는 A-1 온볼 스틸에서 이미 선언)
    const isContactPlay = playType === 'PostUp' || playType === 'PnR_Roll' || playType === 'PnR_Pop';
    const ballSkillFactor = isDribblePlay
        ? (70 - actor.attr.handling) * 0.001
        : (70 - actor.attr.hands) * (isContactPlay ? 0.0015 : 0.0005);
    // [2026-08-01 Fix] passIq도 passAcc와 동일한 미스매치 — passIq는 코드베이스 전체에서
    // 예외 없이 "패스하는 사람"의 판단력으로만 쓰임(archetypeSystem/playTypes의 커넥터·킥아웃
    // 보너스·Needle 등). actor(받는 사람) 대신 실제 패서(passer) 기준으로 교체.
    const iqFactor = (70 - (passer ?? actor).attr.passIq) * 0.001;
    // [2026-08-01 Fix] passAccFactor 제거 — A-2와 같은 이유로 actor(받는 사람) 본인의 passAcc가
    // "캐치 후 마무리" 상황(isPassPlay 대부분)에 잘못 반영되고 있었음. 이 리스크는 이미
    // ballSkillFactor의 hands 항목(비드리블 플레이 전부)이 담당하고 있어 중복이라 그대로 삭제.

    // 플레이타입 컨텍스트
    let contextRisk = 0;
    if (playType === 'Transition') {
        contextRisk = 0.03;
        contextRisk += Math.max(0, (70 - ((transitionCatch && passer) ? passer : actor).attr.passAcc)) * 0.001;
    } else if (playType === 'Iso') contextRisk = 0.01;
    else if (playType === 'PostUp') contextRisk = 0.02;

    // PnR 커버리지 압박
    if (pnrCoverage === 'blitz' && playType === 'PnR_Handler') {
        contextRisk += pnrCfg.BLITZ_TOV_BONUS;
    }
    if (pnrCoverage === 'hedge' && playType === 'PnR_Handler' && (handlerScreen === undefined || handlerScreen === 'partial')) {
        contextRisk += pnrCfg.HEDGE_TOV_BONUS;
    }

    // 침착성 (SaveTendency)
    const composureFactor = -(actor.tendencies?.composure ?? 0) * 0.01;

    // 드리블 갭 리스크: speed↑ spdBall↓ 차이 (isDribblePlay는 위에서 이미 선언)
    let dribbleGapRisk = 0;
    if (isDribblePlay) {
        dribbleGapRisk = Math.max(0, actor.attr.speed - actor.attr.spdBall) * 0.001;
    }

    // Needle 아키타입: 패스 플레이 턴오버 감소
    let needleReduction = 0;
    const pmCfg = SIM_CONFIG.PLAYMAKING;
    if (pmCfg.ENABLED && isPassPlay &&
        actor.attr.passAcc >= pmCfg.NEEDLE_PASSACC_THRESHOLD &&
        actor.attr.passIq >= pmCfg.NEEDLE_PASSIQ_THRESHOLD) {
        needleReduction = pmCfg.NEEDLE_TOV_REDUCTION;
    }

    let unforcedProb = baseProb + passRisk + ballSkillFactor + iqFactor
        + contextRisk + composureFactor
        + dribbleGapRisk - needleReduction;

    unforcedProb = Math.max(0.015, Math.min(0.18, unforcedProb));

    if (rnd() < unforcedProb) {
        return { isTurnover: true, isSteal: false };
    }

    // C. 턴오버 없음
    return { isTurnover: false, isSteal: false };
}

/** [2026-11-16] 막판(남은 시간 4초 미만)에 몰려 슛을 못 던질 확률 — 남은 시간이 짧을수록, 슛 IQ가 낮을수록 높다.
 *  deliberate = 의도한 시간 운영(샷클락이 꺼진 상황의 공격·샷클락 끝까지·시간 끌기) → DELIBERATE_MULT. 상수 LATE_SHOT_CLOCK.NO_SHOT (server 미러 동일) */
export function getNoShotChance(actor: LivePlayer, remaining: number, deliberate: boolean): number {
    const N = SIM_CONFIG.LATE_SHOT_CLOCK.NO_SHOT;
    const base = interpolateCurve(remaining, N.FAIL_CURVE);
    if (base <= 0) return 0;
    // 비율식 — 슛 IQ가 IQ_HALF만큼 오를 때마다 절반(바닥·천장 없음, 확률 상한은 N.MAX)
    const iqMult = Math.pow(0.5, (actor.attr.shotIq - N.IQ_PIVOT) / N.IQ_HALF);
    return Math.min(N.MAX, base * iqMult * (deliberate ? N.DELIBERATE_MULT : 1));
}

/** 6. 샷클락·턴오버 — 샷클락 바이얼레이션·슛 없이 종료, 스틸·실책 */
export function rollClockAndTurnover(c: StageCtx<typeof rollMisconduct>) {
    const { state, options, offTeam, defTeam, selectedPlayType, actor, secondaryActor, isKickout, transitionRole, isZone, defender, isSwitch, pnrCoverage, pressActive, press, handlerScreen, calcCoverage, lateLeft, helpDefender, helpSuccess, helpDefenderId, helpKicked, bFoul, offFoulConfig } = c;
    // 3.7 Shot Clock Violation Check (수비 전술 + 공격 볼무브 트레이드-오프)
    const offSliders = offTeam.tactics.sliders;
    const defSliders = defTeam.tactics.sliders;
    // [Fix 2026-07-26] defIntensity 연동 제거 — defIntensity는 FG%/파울/체력에만 관여.
    // fullCourtPress로 이전: 1단계 0%p ~ 10단계 +0.4%p (2026-10-18 ×0.4 축소, 이전 +1.0%p)
    // [2026-07-26] 존 디펜스와 풀코트 프레스 상충 — zoneFreq 높을수록 press 효과 감쇠(최대 50%)
    const pressEffectivenessSC = 1 - (defSliders.zoneFreq - 1) * SIM_CONFIG.ZONE_DEFENSE.PRESS_ZONE_DAMPEN_PER_LEVEL;
    // [2026-10-23] 프레스가 적용된 포세션에서만, 뚫린 경우 제외
    const pressShotClockBonus = (pressActive && !press?.beaten)
        ? Math.max(0, defSliders.fullCourtPress - 1) * offFoulConfig.PRESS_SHOT_CLOCK_FACTOR * pressEffectivenessSC
        : 0;
    // [2026-07-26] zoneUsage 항목 제거 — 인과관계 없음(존은 개인압박 약함 → 오히려 셋업시간 늘려주는 쪽)
    const shotClockChance = offFoulConfig.SHOT_CLOCK_BASE
        + Math.max(0, 5 - offSliders.pace) * offFoulConfig.SHOT_CLOCK_LOW_PACE_FACTOR
        + offSliders.ballMovement * offFoulConfig.SHOT_CLOCK_HIGH_BM_FACTOR
        + pressShotClockBonus;

    if (SIM_CONFIG.LATE_SHOT_CLOCK.NO_SHOT.ENABLED) {
        // [2026-11-16] 막판에 몰려 슛을 못 던짐(사용자 결정) — 일정 확률 주사위 대신 "촉박한 시간에 슛을 던지느냐 못 던지느냐"를 슛 IQ가 정한다.
        //   남은 시간(lateLeft)이 4초 미만일 때만. 샷클락이 켜져 있으면 샷클락 바이얼레이션(턴오버), 꺼져 있으면 슛 없이 피리어드 종료(clockExpire 'noShot', 기록 없음).
        //   페이스·프레스는 포제션 시간을 늘려 막판에 몰리게 하는 것으로만 반영(볼 무브먼트는 포제션 시간에 미반영 — 별도 과제).
        //   결승 공격(minHitRate)과 풋백(lateLeft 미산정)은 대상 아님 (server 미러 참조)
        if (!bFoul && options?.minHitRate === undefined) {
            // 의도한 시간 운영 = 시간을 일부러 다 쓰는 공격(샷클락 끝까지·시간 끌기) + 샷클락이 꺼진 상황의 모든 공격(남은 시간에 맞춰 던지는 슛)
            const deliberate = state.gameClock <= state.shotClock
                || state.clockMode === 'lastShot' || state.clockMode === 'fullClock' || state.clockMode === 'milk' || state.clockMode === 'milkMax';
            const noShotChance = getNoShotChance(actor, lateLeft, deliberate);
            if (noShotChance > 0 && rnd() < noShotChance) {
                if (state.gameClock > state.shotClock) {
                    return end({
                        type: 'shotClockViolation' as const,
                        offTeam, defTeam, actor,
                        points: 0 as const, isAndOne: false, playType: selectedPlayType, isSwitch, isZone,
                        helpDefenderId,
                    });
                }
                return end({
                    type: 'clockExpire' as const,
                    offTeam, defTeam, actor,
                    points: 0 as const, isAndOne: false, playType: selectedPlayType, isSwitch, isZone,
                    expireSeconds: Math.ceil(state.gameClock), expireKind: 'noShot' as const,
                    helpDefenderId,
                });
            }
        }
    // [2026-10-18] 게임클락이 샷클락보다 적게 남으면 샷클락이 꺼지므로 바이올레이션 불가
    // [2026-11-05] 서두르기·2-for-1 공격(timeEngine clockMode)은 일찍 슛하므로 샷클락 바이올레이션 없음 (server 미러 참조) — 이전: '시간이 없습니다' 직후 24초 바이올레이션
    } else if (!bFoul && state.gameClock > state.shotClock && state.clockMode !== 'hurry' && state.clockMode !== 'twoForOne' && rnd() < shotClockChance) {
        return end({
            type: 'shotClockViolation' as const,
            offTeam, defTeam, actor,
            points: 0 as const, isAndOne: false, playType: selectedPlayType, isSwitch, isZone,
            helpDefenderId,
        });
    }

    // 4. Turnover / Steal Check (Enhanced Logic with Baseline + Context)
    // [2026-10-24] PnR_Handler 비킥아웃 = 핸들러 본인 슛 — secondaryActor는 스크리너라 패서가 아님.
    // 턴오버(패스 능력·패싱레인 스틸)·슛 품질 보정(시야·전달)·어시스트에 스크리너를 쓰지 않는다.
    const isHandlerSelf = selectedPlayType === 'PnR_Handler' && !isKickout;
    const shotPasser = isHandlerSelf ? undefined : secondaryActor;
    // [2026-11-07] 온볼 스틸은 공을 가진 선수가 직접 드리블·포스트업할 때만 — PnR 핸들러 본인·아이솔·포스트업·속공 볼 운반자·드라이브킥 직접 마무리.
    //   캐치 후 처리(캐치앤슛·롤·팝·컷·오프스크린·핸드오프 수신·풋백·킥아웃/패스아웃 수신·속공 러너/트레일러)는 온볼 스틸 없음 (server 미러)
    const { transitionCatchNow, onBallExposed } = onBallExposure(selectedPlayType, isKickout, transitionRole, helpKicked, !!secondaryActor);
    // [2026-12-03] 스틸 지침(선수 지침, 사용자 결정) — 그 선수가 공 가진 선수를 맡은 장면의 온볼 스틸에만 적용(패싱레인 스틸은 제외). 스틸 주사위는 평소대로 한 번.
    //   적극(1): 온볼 스틸 확률 × (1 + REWARD_K × 원래 확률) — 뺏을 만한 장면일수록 크게 늘고, 가능성이 낮은 장면은 거의 안 는다.
    //            대가는 아래(손질 파울이 따라 늘고, 뺏지 못한 장면에서 수비 실력이 낮을수록 자주 제쳐진다).
    //   자제(−1): 손을 뻗지 않는다 — 온볼 스틸 확률 × (1 − REWARD_K × 원래 확률)(적극의 거울: 굴러온 공만 뺏는다), 손질 파울 없음, 제쳐짐 없음.
    //            스틸 좋은 선수일수록 잃는 것이 크고, 스틸이 낮은 선수는 거의 잃지 않는다.
    const stealInst = defender ? (defTeam.tactics.playerInstructions?.[defender.playerId]?.steal ?? 0) : 0;
    const stealBase = onBallExposed ? onBallStealProb(actor, defender, selectedPlayType, calcCoverage, transitionCatchNow) : 0;
    const gCfg = SIM_CONFIG.STEAL.GAMBLE;
    const noReach = stealInst === -1;
    const stealMult = stealInst === 1 ? 1 + gCfg.REWARD_K * stealBase : noReach ? Math.max(0, 1 - gCfg.REWARD_K * stealBase) : 1;
    const tovResult = calculateTurnoverChance(offTeam, defTeam, actor, defender, selectedPlayType, calcCoverage, helpDefender, helpSuccess && !helpKicked, shotPasser, isHandlerSelf,
        transitionCatchNow,
        isHandlerSelf ? handlerScreen : undefined,
        onBallExposed, c.defenderLapse === true,
        shotPasser ? c.matchupTable?.get(shotPasser.playerId) : undefined,
        stealMult);

    if (!bFoul && tovResult.isTurnover) {
        // [2026-11-07] 패스 차단 턴오버는 패스한 선수의 턴오버(기록 규칙) — 이전엔 받으려던 선수(actor)에게 기록됐음.
        //   받으려던 선수는 passTarget으로 해설에만 쓴다. 패서가 없으면(드라이브 직접 마무리 등) 그대로 actor (server 미러)
        const laneToPasser = !!tovResult.isLaneSteal && !!shotPasser;
        // [2026-11-07] 플레이타입 집계도 패서의 플레이로 — 킥아웃·패스아웃은 킥한 선수의 플레이 그대로(selectedPlayType), 롤·팝 피드는 PnR 핸들러,
        //   캐치앤슛·컷·오프스크린 피드는 패서가 따로 하는 플레이가 없어 플레이타입 집계에서 제외(null — Synergy 기타와 같은 취급).
        //   드라이브킥(드라이버)·핸드오프(빅)·속공(볼 운반자)은 패서의 플레이가 그 플레이 자체라 그대로 (server 미러)
        let statPlayType: PlayType | null | undefined;
        if (laneToPasser && !isKickout) {
            if (selectedPlayType === 'PnR_Roll' || selectedPlayType === 'PnR_Pop') statPlayType = 'PnR_Handler';
            else if (selectedPlayType === 'CatchShoot' || selectedPlayType === 'Cut' || selectedPlayType === 'OffBallScreen') statPlayType = null;
        }
        return end({
            type: 'turnover',
            offTeam, defTeam, actor: laneToPasser && shotPasser ? shotPasser : actor,
            defender: tovResult.stealer || defender, // Assign credit to helper if Shadow trait triggered
            isSteal: tovResult.isSteal,
            isHelpPlay: tovResult.isHelpPlay,
            points: 0, isAndOne: false, playType: selectedPlayType, isSwitch, isZone,
            pnrCoverage: pnrCoverage !== 'none' ? pnrCoverage : undefined,
            helpDefenderId,
            isLaneSteal: tovResult.isLaneSteal,
            passTarget: laneToPasser ? actor : undefined,
            statPlayType,
        });
    }
    // [2026-12-03] 손질 파울(사용자 결정) — 스틸을 노리는 만큼 파울도 난다. 공 가진 선수를 맡은 장면에서, 확률 = 그 장면의 온볼 스틸 확률(적극 배율 포함)
    //   × PER_STEAL × 수비 실력 파울 배율(잘 막을수록 적게 — 슈팅 파울과 같은 식) × 파울 트러블 배율. 자제한 선수는 손을 뻗지 않으므로 없다.
    const rfCfg = SIM_CONFIG.STEAL.REACH_FOUL;
    if (rfCfg.ENABLED && !noReach && !bFoul && onBallExposed && c.defenderLapse !== true) {
        const interior = c.isInteriorZone || selectedPlayType === 'PostUp';
        if (rnd() < rfCfg.PER_STEAL * stealBase * stealMult * defenderSkillFoulMult(foulSkillOf(defender, interior), interior) * c.foulProbMod) {
            return end({
                type: 'foul',
                offTeam, defTeam, actor, defender, points: 0, isAndOne: false, playType: selectedPlayType, isSwitch, isZone,
                helpDefenderId,
            });
        }
    }
    // 적극: 뺏지 못한 장면의 일부에서 제쳐진다(= 놓아준 장면과 같은 처리: 견제와 블락이 약해진다) — 확률 = BEATEN_BASE + (REF − 수비 실력) × SLOPE (MIN~MAX).
    //   수비 실력 = 슛 위치 기준(골밑·페인트 슛이나 포스트업이면 골밑 수비, 그 밖은 외곽 수비). 지침이 없거나 자제한 선수는 해당 없음.
    let reachBeaten = false;
    if (stealInst === 1 && !bFoul && onBallExposed && c.defenderLapse !== true) {
        const interior = c.isInteriorZone || selectedPlayType === 'PostUp';
        if (rnd() < Math.max(gCfg.BEATEN_MIN, Math.min(gCfg.BEATEN_MAX, gCfg.BEATEN_BASE + (gCfg.BEATEN_REF - foulSkillOf(defender, interior)) * gCfg.BEATEN_SLOPE))) { c.defenderLapse = true; reachBeaten = true; }
    }
    return next(Object.assign(c, { shotPasser, reachBeaten }));
}
