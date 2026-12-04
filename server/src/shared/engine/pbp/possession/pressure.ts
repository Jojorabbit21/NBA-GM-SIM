// AUTO-GENERATED from services/game/engine/pbp/possession/pressure.ts — do not edit. Change the client file, then run: node engine-check/mirror.mjs --write
// 포세션 3단계 — 압박과 스크린.
// [2026-12-01] possessionHandler.ts에서 옮김(R3, docs/plan/engine-refactor-plan.md). 내용은 그대로다.
import type { LivePlayer, TeamState, PossessionResult, GameState } from '../pbpTypes.ts';
import { SIM_CONFIG } from '../../../game/config/constants.ts';
import { rnd } from '../../../utils/engineRng.ts';
import { interpolateCurve } from '../flowEngine.ts';
import type { MatchupTable } from '../matchupAssign.ts';
import type { PlayType } from '../../../types.ts';
import { resolvePlayAction } from '../playTypes.ts';
import { calculatePossessionTime } from '../timeEngine.ts';
import { getPressZoneEff, getPressFactor, foulTroubleProbMod, foulProneOf, end, resolveScreen, recordFightThrough, recordDriveFaced, next } from './stage.ts';
import type { StageCtx, ScreenResult, PnrCoverage } from './stage.ts';
import type { decideDefense } from './defense.ts';

/**
 * [2026-10-24] 블리츠 트랩 판정 — PnR_Handler + 블리츠 커버리지 전용(SIM_CONFIG.BLITZ).
 * 핸들러(핸들링 주력 + 패스 시야·IQ) vs 트랩 수비 2명(핸들러 수비수 + 스크리너 수비수, perDef·stl·agility 평균) 격차로 탈출 확률.
 * 탈출 실패 = 턴오버(FAIL_STEAL_SHARE 비율은 트랩 수비수 stl 가중 스틸 → 스틸 후 속공 연결), 성공 = 패스아웃(호출부).
 */
// [2026-11-06] gapShift — 스크린 판정 결과에 따른 탈출 격차 보정(SCREEN.BLITZ_ESCAPE_SHIFT, 블리츠만) (server 미러)
export function resolveBlitzTrap(handler: LivePlayer, onBall: LivePlayer, helper?: LivePlayer, gapShift = 0): { escaped: boolean; stealer?: LivePlayer } {
    const c = SIM_CONFIG.BLITZ;
    const skill = handler.attr.handling * c.HANDLER_HANDLING_W
        + handler.attr.passVision * c.HANDLER_PASSVISION_W
        + handler.attr.passIq * c.HANDLER_PASSIQ_W;
    const trappers = helper && helper.playerId !== onBall.playerId ? [onBall, helper] : [onBall];
    const trapScore = (p: LivePlayer) => p.attr.perDef * c.TRAP_PERDEF_W + p.attr.stl * c.TRAP_STL_W + p.attr.agility * c.TRAP_AGILITY_W;
    const trap = trappers.reduce((s, p) => s + trapScore(p), 0) / trappers.length;
    if (rnd() < interpolateCurve(skill - trap + gapShift, c.ESCAPE_CURVE)) return { escaped: true };
    if (rnd() >= c.FAIL_STEAL_SHARE) return { escaped: false };
    const totalStl = trappers.reduce((s, p) => s + Math.max(1, p.attr.stl), 0);
    let r = rnd() * totalStl;
    for (const p of trappers) { r -= Math.max(1, p.attr.stl); if (r <= 0) return { escaped: false, stealer: p }; }
    return { escaped: false, stealer: trappers[trappers.length - 1] };
}

/** [2026-10-24] 블리츠 패스아웃 수신자의 수비수 — 트랩에 가담하지 않은 수비수 중 같은 슬롯, 없으면 helpDefIq 최고(로테이션). */
// [2026-11-11] 수신자의 매치업 배정 수비수가 트랩에 가담하지 않았으면 그 수비수 (이전: 같은 슬롯부터) (server 미러 동일)
export function pickRotationDefender(defTeam: TeamState, matchupTable: MatchupTable, receiver: LivePlayer, excludeIds: (string | undefined)[]): LivePlayer | undefined {
    const pool = defTeam.onCourt.filter(p => !excludeIds.includes(p.playerId));
    if (pool.length === 0) return defTeam.onCourt[0];
    const assigned = matchupTable.get(receiver.playerId);
    if (assigned && !excludeIds.includes(assigned.playerId)) return assigned;
    return pool.find(p => p.position === receiver.position)
        ?? pool.reduce((best, p) => p.attr.helpDefIq > best.attr.helpDefIq ? p : best, pool[0]);
}

/** 트랩 확률 — TRAP_MIN_LEVEL 미만 0, 이상은 TRAP_MIN_RATE→TRAP_MAX_RATE 선형(10단계), 지역 방어 감쇠. */
export function getTrapRate(defTeam: TeamState): number {
    const C = SIM_CONFIG.FULL_COURT_PRESS;
    const lvl = defTeam.tactics.sliders.fullCourtPress;
    if (lvl < C.TRAP_MIN_LEVEL) return 0;
    const t = Math.min(1, (lvl - C.TRAP_MIN_LEVEL) / Math.max(1, 10 - C.TRAP_MIN_LEVEL));
    return (C.TRAP_MIN_RATE + (C.TRAP_MAX_RATE - C.TRAP_MIN_RATE) * t) * getPressZoneEff(defTeam);
}

export function weightedScore(p: LivePlayer, weights: Record<string, number>): number {
    let v = 0;
    for (const [k, w] of Object.entries(weights)) v += ((p.attr as any)[k] ?? 50) * w;
    return v;
}

export interface PressOutcome {
    result?: PossessionResult;   // 프레스 단계에서 포세션이 끝난 경우(턴오버/파울)
    beaten: boolean;             // 1대1 뚫림 또는 트랩 탈출
    hitBonus: number;            // 이번 포세션 슛 성공률 가산
    shootingFoulBonus: number;   // 이번 포세션 슈팅 파울 확률 가산
    extraTime: number;           // 버틴 포세션의 추가 소요 시간(초)
}

/**
 * [2026-10-23] 풀코트 프레스 단계 — 포세션 시작 시 1회.
 * 공 운반자 = 공격팀 코트 위 핸들러 점수 1위, 1차 수비 = 스토퍼(에이스가 운반할 때) → 같은 슬롯 매치업.
 * fullCourtPress ≥ TRAP_MIN_LEVEL이면 getTrapRate() 확률로 트랩(보조 = 남은 1~3번 자리 중 도움 수비 점수 1위).
 * 상대 공격 리바운드로 이어진 포세션은 프레스를 설 수 없으므로 호출하지 않는다.
 */
export function resolveFullCourtPress(state: GameState, offTeam: TeamState, defTeam: TeamState, playType: PlayType, matchupTable: MatchupTable): PressOutcome {
    const none: PressOutcome = { beaten: false, hitBonus: 0, shootingFoulBonus: 0, extraTime: 0 };
    const f = getPressFactor(defTeam);
    if (f <= 0 || offTeam.onCourt.length === 0 || defTeam.onCourt.length === 0) return none;
    const C = SIM_CONFIG.FULL_COURT_PRESS;
    const level = defTeam.tactics.sliders.fullCourtPress;
    const tier = C.HIGH_LEVEL_MULT[level] ?? 1;          // 9~10단계 이득·위험 배율
    const foulTier = C.HIGH_LEVEL_FOUL_MULT[level] ?? 1;

    // 지친 프레스 수비수(체력 THRESHOLD 미만)는 수비 점수가 떨어지고 파울이 는다 — 엘리트 수비수는 체력이 남아 있으면 그대로
    const fatigueShort = (p: LivePlayer) => Math.max(0, C.FATIGUE_THRESHOLD - p.currentCondition) / 100;
    const rawDefScore = (p: LivePlayer) => weightedScore(p, C.DEFENDER_WEIGHTS);
    const defScore = (p: LivePlayer) => rawDefScore(p) * Math.max(C.FATIGUE_DEF_MULT_MIN, 1 - fatigueShort(p) * C.FATIGUE_DEF_PENALTY);
    const foulMult = (p: LivePlayer) => (1 + fatigueShort(p) * C.FATIGUE_FOUL_PENALTY)
        * Math.max(C.FOUL_CONSIST_MIN, Math.min(C.FOUL_CONSIST_MAX, 1 - ((SIM_CONFIG.SHOOTING_FOUL.FOUL_SKILL_ABILITY_ONLY ? p.attr.perDef : p.attr.defConsist) - C.FOUL_CONSIST_NEUTRAL) * C.FOUL_CONSIST_SLOPE))
        * Math.max(C.FOUL_DEF_MIN, Math.min(C.FOUL_DEF_MAX, 1 - (rawDefScore(p) - C.FOUL_DEF_NEUTRAL) * C.FOUL_DEF_SLOPE));
    // [2026-11-13] 프레스 파울에도 파울 트러블 조심(FOUL_TROUBLE.PROB_MOD) — 하프코트 파울·림 프로텍터와 같은 규칙.
    //   이전엔 프레스만 빠져 있어 5파울 가드도 평소대로 손을 뻗다 퇴장당했다 (server 미러 동일)
    const pressFoulMult = (p: LivePlayer) => foulMult(p) * foulTroubleProbMod(p.pf);
    const handlerScore = (p: LivePlayer) => weightedScore(p, C.HANDLER_WEIGHTS);
    const carrier = offTeam.onCourt.reduce((best, p) => handlerScore(p) > handlerScore(best) ? p : best);
    let pressDef: LivePlayer | undefined;
    if (carrier.playerId === offTeam.acePlayerId && defTeam.tactics.stopperId) {
        pressDef = defTeam.onCourt.find(p => p.playerId === defTeam.tactics.stopperId);
    }
    // [2026-11-11] 운반자의 매치업 배정 수비수 (이전: 같은 슬롯 조회) (server 미러 동일)
    if (!pressDef) pressDef = matchupTable.get(carrier.playerId);
    if (!pressDef) pressDef = defTeam.onCourt[Math.floor(rnd() * defTeam.onCourt.length)];

    const end = (type: 'turnover' | 'foul', who: LivePlayer, isSteal: boolean, pressEvent: PossessionResult['pressEvent']): PressOutcome => {
        state.preSampledPossessionTime = Math.min(state.gameClock, 3 + Math.floor(rnd() * 4));
        return {
            ...none,
            result: {
                type, offTeam, defTeam, actor: carrier, defender: who, isSteal,
                points: 0, isAndOne: false, playType, isSwitch: false, isZone: false, pressEvent,
            },
        };
    };

    // 트랩 (TRAP_MIN_LEVEL 이상, 가끔)
    const trapRate = getTrapRate(defTeam) * tier;
    if (trapRate > 0 && rnd() < trapRate) {
        const perim = defTeam.onCourt.filter(p => p.playerId !== pressDef!.playerId && (p.position === 'PG' || p.position === 'SG' || p.position === 'SF'));
        const pool = perim.length > 0 ? perim : defTeam.onCourt.filter(p => p.playerId !== pressDef!.playerId);
        const trapper = pool.length > 0
            ? pool.reduce((best, p) => weightedScore(p, C.TRAP_HELPER_WEIGHTS) > weightedScore(best, C.TRAP_HELPER_WEIGHTS) ? p : best)
            : pressDef;
        const offTrap = weightedScore(carrier, C.TRAP_OFF_WEIGHTS);
        const defTrap = defScore(pressDef) * 0.4 + defScore(trapper) * 0.4 + ((pressDef.attr.stl + trapper.attr.stl) / 2) * 0.2;
        const pTov = Math.max(C.TRAP_TOV_MIN, Math.min(C.TRAP_TOV_MAX, C.TRAP_TOV_BASE - (offTrap - defTrap) * C.TRAP_TOV_SLOPE * tier));
        const pFoul = foulTier * (C.TRAP_FOUL_BASE + C.TRAP_FOUL_EXTRA * f * f)
            * (1 + (foulProneOf(pressDef) + foulProneOf(trapper)) * 0.25)
            * (pressFoulMult(pressDef) + pressFoulMult(trapper)) / 2;
        const r = rnd();
        if (r < pTov) {
            const stealer = rnd() < pressDef.attr.stl / Math.max(1, pressDef.attr.stl + trapper.attr.stl) ? pressDef : trapper;
            return end('turnover', stealer, true, 'trapSteal');
        }
        if (r < pTov + pFoul) {
            // [2026-11-13] 트랩 파울은 각자 자기 파울 배율 비율로 배정 — 이전 50:50은 좋은 수비수가 동료 몫의 절반을 떠안았다.
            //   비율 배정이면 수비수별 기대 파울 = 기본 확률 × ½ × 본인 배율 (총 트랩 파울 수는 그대로) (server 미러 동일)
            const mPd = pressFoulMult(pressDef), mTr = pressFoulMult(trapper);
            const pdShare = mPd / Math.max(1e-6, mPd + mTr);
            return end('foul', rnd() < pdShare ? pressDef : trapper, false, 'trapFoul');
        }
        return { beaten: true, hitBonus: C.ESCAPE_HIT_BONUS * tier, shootingFoulBonus: C.ESCAPE_SHOOTING_FOUL_BONUS, extraTime: 0 };
    }

    // 1대1 압박
    const gap = handlerScore(carrier) - defScore(pressDef);
    if (rnd() < tier * f * interpolateCurve(gap, C.BREAK_CURVE)) {
        return { beaten: true, hitBonus: C.BREAK_HIT_BONUS * tier, shootingFoulBonus: 0, extraTime: 0 };
    }
    const pTov1 = f * Math.max(0, Math.min(C.PRESSURE_TOV_MAX, C.PRESSURE_TOV_BASE - gap * C.PRESSURE_TOV_SLOPE * tier));
    if (rnd() < pTov1) return end('turnover', pressDef, rnd() < C.PRESSURE_TOV_STEAL_SHARE, 'pressTurnover');
    const clean = Math.max(C.REACH_IN_CLEAN_MIN, 1 - (pressDef.attr.stl - 70) / 75);
    if (rnd() < foulTier * C.REACH_IN_MAX * f * f * clean * pressFoulMult(pressDef)) return end('foul', pressDef, false, 'pressFoul');
    return { ...none, extraTime: Math.round(f * C.HOLD_EXTRA_TIME_MAX) };
}

/** [2026-10-23] 샷클락 막판(잔여 4초 미만) 슛 성공률 페널티 — 클러치 능력으로 최대 MITIGATION_MAX만큼 감쇄. */
export function getLateShotClockPenalty(actor: LivePlayer, remaining: number): number {
    const L = SIM_CONFIG.LATE_SHOT_CLOCK;
    const base = interpolateCurve(remaining, L.PENALTY_CURVE);
    if (base <= 0) return 0;
    const a = actor.attr;
    // [2026-11-16] 클러치 능력 = 인탱저블만(사용자 결정, flowEngine 클러치 보정과 같은 정의). 이전: (intangibles×0.50 + offConsist×0.30 + shotIq×0.20) / 100 (server 미러 동일)
    const clutchRating = a.intangibles / 100 + (actor.tendencies?.clutchGene ?? 0) * 0.05;
    const mitigation = Math.max(0, Math.min(1, (clutchRating - L.CLUTCH_NEUTRAL) / L.CLUTCH_RANGE)) * L.MITIGATION_MAX;
    return base * (1 - mitigation);
}

/** 3. 압박과 스크린 — 풀코트 프레스, 핸들러 스크린 판정, 블리츠·헤지 트랩, 포세션 시간·막판 샷클락 */
export function applyPressure(c: StageCtx<typeof decideDefense>) {
    const { state, reAttack, offTeam, defTeam, sliders, selectedPlayType, isZone, matchupTable, isSwitch, isBotchedSwitch, pnrCoverage, screenerDefender } = c;
    let { actor, secondaryActor, preferredZone, bonusHitRate, shotType, isKickout, drivers, defender } = c;
    // 2.3 [2026-10-23] 풀코트 프레스 (상대 공격 리바운드로 이어진 포세션 제외)
    // [2026-10-24] 스틸 직후도 제외 — 공을 뺏긴 팀은 프레스를 설 시간이 없음
    // [2026-11-04] 프런트코트 인바운드(비보너스 파울·플래그런트·마지막 2분 타임아웃 전진 등)도 제외 — 백코트를 거치지 않음 (server 미러 참조)
    const pressActive = !state.lastEntryWasOffReb && !state.lastEntryWasSteal && state.inbound?.spot !== 'frontcourt';
    state.pressActiveThisPossession = pressActive && getPressFactor(defTeam) > 0;
    const press = (pressActive && !reAttack) ? resolveFullCourtPress(state, offTeam, defTeam, selectedPlayType, matchupTable) : null;
    if (press?.result) return end(press.result);

    // 2.34 [2026-11-06] PnR 핸들러 스크린 판정을 슛 순간 → 커버리지 결정 직후로 (server 미러). 결과가 트랩·턴오버·슛으로 이어진다.
    //   클린: 헤지 무력화(감점 없음)·드롭 풀업 보너스 유지·블리츠 트랩 탈출 쉬움 / 부분: 헤지 감점 그대로·드롭 보너스 유지
    //   실패: 헤지 = 더블팀 트랩 / 드롭 풀업 보너스 없음 / 블리츠 트랩 탈출 어려움. 핸들러 본인 슛 성공률은 SCREEN.HANDLER_*.
    //   (이전: 판정은 슛 순간에만, 보너스 클린 +5 / 부분 +2 / 실패 0 — 스크리너가 나빠도 항상 이득). 스위치·미스 스위치는 판정 없음(그대로).
    let handlerScreen: ScreenResult | undefined;
    if (selectedPlayType === 'PnR_Handler' && !isKickout && defender) {
        const hs = resolveScreen(selectedPlayType, actor, secondaryActor, defender, defTeam, matchupTable, false, isSwitch, isBotchedSwitch, isZone);
        handlerScreen = hs.result;
        recordFightThrough(hs.screened, hs.result);   // [2026-11-15] FIT% — 핸들러 스크린도 여기서 한 번만 집계
        // [2026-10-28] SCRN% 집계 — 핸들러 스크린은 여기서 한 번만(턴오버·트랩으로 끝난 포세션 포함)
        if (hs.result && hs.screener) {
            const sc = hs.screener;
            if (hs.result === 'clean') sc.scrClean = (sc.scrClean || 0) + 1;
            else if (hs.result === 'partial') sc.scrPartial = (sc.scrPartial || 0) + 1;
            else sc.scrFail = (sc.scrFail || 0) + 1;
        }
    }

    // 2.35 [2026-10-24] 블리츠 트랩 (PnR_Handler + 블리츠) — 실패 = 턴오버/스틸(스틸이면 STEAL_TRANSITION 속공 연결),
    // 성공 = 패스아웃(스크리너 4대3 또는 위크사이드 노마크). 패스아웃 이후엔 커버리지 보정을 적용하지 않음(calcCoverage).
    // [2026-11-06] 헤지 + 스크린 실패도 트랩(빅맨과 핸들러 수비수가 함께 볼에 붙음). 블리츠는 스크린 결과로 탈출 격차 ±BLITZ_ESCAPE_SHIFT,
    //   헤지 실패 트랩은 이미 실패의 결과라 탈출 보정 없음(이중 부과 방지) (server 미러)
    let calcCoverage: PnrCoverage = pnrCoverage;
    const isBlitzTrapPlay = pnrCoverage === 'blitz';
    const isHedgeTrapPlay = pnrCoverage === 'hedge' && handlerScreen === 'fail';
    if (SIM_CONFIG.BLITZ.ENABLED && selectedPlayType === 'PnR_Handler' && (isBlitzTrapPlay || isHedgeTrapPlay) && !isKickout && secondaryActor && defender) {
        const shiftCfg = SIM_CONFIG.SCREEN.BLITZ_ESCAPE_SHIFT;
        const gapShift = isBlitzTrapPlay ? (handlerScreen === 'clean' ? shiftCfg : handlerScreen === 'fail' ? -shiftCfg : 0) : 0;
        const trap = resolveBlitzTrap(actor, defender, screenerDefender, gapShift);
        if (!trap.escaped) {
            return end({
                type: 'turnover',
                offTeam, defTeam, actor,
                defender: trap.stealer ?? defender,
                isSteal: !!trap.stealer,
                points: 0, isAndOne: false, playType: selectedPlayType, isSwitch, isZone,
                pnrCoverage,
                isBlitzTrap: true,
            });
        }
        const trapIds = [defender.playerId, screenerDefender?.playerId];
        const passCtx = resolvePlayAction(offTeam, 'PnR_Handler', sliders, { handler: actor, screener: secondaryActor });
        ({ actor, secondaryActor, preferredZone, bonusHitRate, shotType, isKickout } = passCtx);
        defender = pickRotationDefender(defTeam, matchupTable, actor, trapIds);
        calcCoverage = 'none';
        handlerScreen = undefined;   // 패스아웃 — 이후 슛은 수신자
        drivers = undefined;         // 패스아웃 — 핸들러는 돌파하지 못했다
    }
    if (!defender) {
        return end({
            type: 'turnover', offTeam, defTeam, actor, defender: actor,
            points: 0, isAndOne: false, playType: selectedPlayType,
            isSwitch: false, isZone: false,
        });
    }

    // [2026-11-15] DRFD — 돌파한 선수마다 그 선수를 막는 수비수에게 +1. 트랩(블리츠·헤지 실패)에 걸린 포세션은 위에서 끝났고 패스아웃은 drivers 를 비웠다.
    //   돌파한 선수가 actor면 위에서 확정된 defender(스위치 반영), 아니면(드라이브킥에서 킥아웃한 드라이버) 매치업 표의 그 선수 수비수. 집계 전용.
    if (drivers) {
        for (const d of drivers) recordDriveFaced(d.playerId === actor.playerId ? defender : matchupTable.get(d.playerId), isZone);
    }

    // 2.4 [2026-10-23] 이번 포세션 소요 시간을 슛 판정 전에 미리 뽑는다(liveEngine이 그대로 사용).
    // 프레스를 버틴 포세션은 넘어오는 데 쓴 시간만큼 길어지고(하프코트 샷클락도 그만큼 줄어듦), 뚫리면 짧아진다.
    let lateClockPenalty = 0;
    // [2026-11-16] 슛 시점에 먼저 끝나는 시계의 남은 시간(초) — 막판 감점과 "슛을 못 던짐" 판정(3.7)이 같이 쓴다. Infinity = 해당 없음
    let lateLeft = Infinity;
    {
        const extra = press?.extraTime ?? 0;
        // [2026-11-16] 프레스를 버티며 쓴 시간은 두 시계에서 똑같이 빠진다(하프코트 공격이 그만큼 늦게 시작) — 이전엔 샷클락만 줄여 계산해서,
        //   샷클락이 꺼진 마지막 공격(게임클락 기준 "0~2초 남기고 슛")에 프레스 시간이 그대로 얹혀 항상 0초에 슛했다. 감점이 없던 때는 티가 안 났지만
        //   이제는 최대 감점·못 던짐 판정이 프레스만으로 걸리므로 바로잡는다. USE_SHORTER_CLOCK false = 예전 계산 (server 미러 참조)
        const gcCut = extra && SIM_CONFIG.LATE_SHOT_CLOCK.USE_SHORTER_CLOCK ? Math.min(extra, Math.max(0, state.gameClock - 1)) : 0;
        if (extra) { state.shotClock -= extra; state.gameClock -= gcCut; }
        let t = calculatePossessionTime(state, offTeam.tactics.sliders, selectedPlayType, reAttack);
        if (extra) { state.shotClock += extra; state.gameClock += gcCut; t = Math.min(state.gameClock, t + extra); }
        if (press?.beaten) t = Math.max(Math.min(4, state.gameClock), t - SIM_CONFIG.FULL_COURT_PRESS.BREAK_TIME_CUT);
        state.preSampledPossessionTime = t;
        if (SIM_CONFIG.LATE_SHOT_CLOCK.USE_SHORTER_CLOCK) {
            // [2026-11-16] 샷클락이 꺼진 상황(남은 경기 시간 ≤ 샷클락)은 게임클락이 샷클락 노릇을 한다 — 같은 곡선으로 감점.
            //   피리어드 막판 급한 슛(endShotRush)도 남은 시간에 따라 같은 곡선(이전: 최대 고정). 풋백은 리바운드 직후 바로 올리는 슛이라 제외 (server 미러 참조)
            if (selectedPlayType !== 'Putback') {
                lateLeft = Math.min(state.shotClock, state.gameClock) - t;
                lateClockPenalty = getLateShotClockPenalty(actor, lateLeft);
            }
        } else {
            // 예전 범위: 게임클락이 샷클락보다 적게 남으면 샷클락이 꺼진 상태 — 페널티 없음
            if (state.gameClock > state.shotClock) { lateLeft = state.shotClock - t; lateClockPenalty = getLateShotClockPenalty(actor, lateLeft); }
            if (state.endShotRush) lateClockPenalty = getLateShotClockPenalty(actor, 0);   // [2026-11-05] 피리어드 막판 급한 슛 — 막판 슛 페널티 최대
        }
    }
    return next(Object.assign(c, { pressActive, press, handlerScreen, calcCoverage, lateClockPenalty, lateLeft, actor, secondaryActor, preferredZone, bonusHitRate, shotType, isKickout, defender }));
}
