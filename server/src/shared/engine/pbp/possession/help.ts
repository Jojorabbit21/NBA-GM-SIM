// AUTO-GENERATED from services/game/engine/pbp/possession/help.ts — do not edit. Change the client file, then run: node engine-check/mirror.mjs --write
// 포세션 4단계 — 도움 수비.
// [2026-12-01] possessionHandler.ts에서 옮김(R3, docs/plan/engine-refactor-plan.md). 내용은 그대로다.
import type { TeamState, LivePlayer } from '../pbpTypes.ts';
import type { PlayType } from '../../../types.ts';
import { SIM_CONFIG } from '../../../game/config/constants.ts';
import { rnd } from '../../../utils/engineRng.ts';
import { computeSpacingDev, computeSpacingIndex, SPACING_RESPONSE, spacingHelpMult, spacingSag } from '../spacingResponse.ts';
import { postHelpMult } from '../postMatchup.ts';
import { kickoutMindset, selectZone, resolveFinish } from '../playTypes.ts';
import { findAssignedAttacker } from '../matchupAssign.ts';
import { helpWeightMult, playStyleOf } from '../playerInstructions.ts';
import { foulTroubleProbMod, recordDriveFaced, next } from './stage.ts';
import type { PnrCoverage, StageCtx } from './stage.ts';
import type { applyPressure } from './pressure.ts';

/**
 * [2026-10-25] 림 프로텍터 개입 판정 (Rim/Paint 슛 전용) — 기존 헬프 블락 대체.
 * 1차 수비수를 뺀 코트 위 4명 중 rimProtector(blk·intDef·점프·키, 체력 반영) 가중 룰렛으로 1명 선정 → P_engage 판정.
 * 개입하면 슈팅 파울에 프로텍터 몫이 붙고(개입 대가), 1차 블락이 실패했을 때 개입 블락을 굴린다.
 * 수비 형태별 보정: 지역방어(속공 제외)는 zoneUsage 보너스만 — 지역방어가 자동으로 붙이는 drop에는 드랍 보너스를 주지 않음(이중 부과).
 * 맨투맨 PnR 3종은 실제 커버리지(drop +, blitz −), 맨투맨 비PnR 하프코트는 pnrDefense 슬라이더의 커버리지 분포를 빅맨 위치 성향으로 사용.
 */
export function resolveRimProtector(
    defTeam: TeamState, defender: LivePlayer, preferredZone: string,
    playType: PlayType, pnrCoverage: PnrCoverage, isZone: boolean,
    protectorShift = 0,   // [2026-11-11] 스페이싱 반응 ② 프로텍터 체류 — spacingDev × PROTECTOR_SHIFT (맨투맨 하프코트 외는 0)
): LivePlayer | undefined {
    if (preferredZone !== 'Rim' && preferredZone !== 'Paint') return undefined;
    const cfg = SIM_CONFIG.RIM_PROTECTION;

    const pool = defTeam.onCourt.filter(p => p.playerId !== defender.playerId);
    const weights = pool.map(p => Math.max(0, p.archetypes.rimProtector - cfg.SELECT_FLOOR) ** cfg.SELECT_POWER);
    const total = weights.reduce((a, b) => a + b, 0);
    if (total <= 0) return undefined;
    let r = rnd() * total;
    let protector: LivePlayer | undefined;
    for (let i = 0; i < pool.length; i++) {
        if (weights[i] <= 0) continue;
        protector = pool[i];
        r -= weights[i];
        if (r <= 0) break;
    }
    if (!protector) return undefined;

    const sliders = defTeam.tactics.sliders;
    let engage = cfg.ENGAGE_BASE
        + (protector.attr.helpDefIq - 75) * cfg.ENGAGE_HELP_IQ // [2026-10-27] helpDef 슬라이더 항 제거 — 헬프 빈도의 대가(킥아웃)가 닿지 않는 이득이었음
        + protectorShift; // [2026-11-11] 스페이싱 반응 ② 프로텍터 체류
    const isHalfCourt = playType !== 'Transition';
    if (isZone) {
        if (isHalfCourt) engage += (sliders.zoneUsage - 1) * cfg.ZONE_USAGE_BONUS;
    } else if (playType === 'PnR_Handler' || playType === 'PnR_Roll' || playType === 'PnR_Pop') {
        if (pnrCoverage === 'drop') engage += cfg.DROP_ENGAGE_BONUS;
        else if (pnrCoverage === 'blitz') engage -= cfg.BLITZ_ENGAGE_PENALTY;
    } else if (isHalfCourt) {
        const pnrDef = Math.max(0, Math.min(2, Math.round(sliders.pnrDefense)));
        const [dropPct, , blitzPct] = SIM_CONFIG.PNR_COVERAGE.DIST[pnrDef] || SIM_CONFIG.PNR_COVERAGE.DIST[1];
        engage += (dropPct - blitzPct) * cfg.NON_PNR_DROP_TENDENCY;
    }
    engage = Math.max(cfg.ENGAGE_MIN, Math.min(cfg.ENGAGE_MAX, engage)) * foulTroubleProbMod(protector.pf);

    return rnd() < engage ? protector : undefined;
}

/** 4. 도움 수비 — 스페이싱, 헬프 시도·성공, 헬프 킥아웃, 림 프로텍터 개입 */
export function resolveHelp(c: StageCtx<typeof applyPressure>) {
    const { state, offTeam, defTeam, sliders, selectedPlayType, isZone, matchupTable, pnrCoverage, postBattle } = c;
    let { actor, secondaryActor, preferredZone, bonusHitRate, shotType, isKickout, defender } = c;
    // 2.5 Help Defense Resolution (통합 판정 — 파울/턴오버/hitRate/블락 공통 사용)
    // [New 2026-07] 코트 전 구역 적용, 헬퍼 명시적 지정(존별 포지션 풀 + 랜덤), IQ×신체 이중 게이트
    const helpCfg = SIM_CONFIG.HELP_DEFENSE;
    const helpDefLevel = defTeam.tactics.sliders.helpDef;
    // [2026-11-11] 스페이싱 반응 — 오프볼 4명의 외곽 위협이 시대 기준보다 낮으면 헬프·프로텍터·세깅이 강해지고 높으면 약해진다
    // (맨투맨 하프코트만, 3점 미적용). 산식·근거는 spacingResponse.ts / docs/plan/spacing-help-plan.md
    const spacingDev = computeSpacingDev(computeSpacingIndex(offTeam, actor, sliders), state.simSettings?.playTypeEra, !isZone && selectedPlayType !== 'Transition');
    // [2026-11-11] 포스트업 매치업 — 맨투맨 포스트업은 포스트 대결 우위만큼 더블팀(헬프 시도)이 몰린다(총량은 helpDef 그대로).
    // 스페이싱 배율과 곱하고 상한은 한 번만 적용
    const helpAttemptChance = Math.min(SPACING_RESPONSE.HELP_ATTEMPT_CAP,
        (helpCfg.ATTEMPT_BASE + (helpDefLevel - 1) * helpCfg.ATTEMPT_PER_LEVEL) * spacingHelpMult(spacingDev)
        * (postBattle ? postHelpMult(postBattle, state.simSettings?.playTypeEra) : 1));
    // [2026-10-27] 킥아웃 슛(이미 헬프를 끌어낸 뒤의 패스)에는 헬프 판정 생략 — 2차 로테이션 없음
    const helpAttempted = rnd() < helpAttemptChance && !isKickout;

    let helpDefender: LivePlayer | undefined;
    let helpSuccess = false;

    if (helpAttempted) {
        // [2026-07-29] switchFreq가 높을수록(스위치 위주 수비 = 수비수 전원이 유동적 로테이션에
        // 익숙) 헬프 풀이 존별 포지션 제한 없이 온코트 전원으로 확장될 확률이 생김 — 기존
        // switchChance(스크린 스위치 확률, switchFreq*0.05)와 동일 스케일로 통일해 임의의
        // 새 계수를 도입하지 않음.
        const universalHelpChance = defTeam.tactics.sliders.switchFreq * 0.05;
        const useFullPool = rnd() < universalHelpChance;

        const zonePositions = helpCfg.ZONE_POSITIONS[preferredZone] ?? [];
        let helperPool = useFullPool
            ? defTeam.onCourt.filter(p => p.playerId !== defender.playerId)
            : defTeam.onCourt.filter(p => p.playerId !== defender.playerId && zonePositions.includes(p.position));
        if (helperPool.length === 0) {
            helperPool = defTeam.onCourt.filter(p => p.playerId !== defender.playerId);
        }
        if (helperPool.length > 0) {
            // [2026-07-30] Rim/Paint 풀을 전 포지션으로 열어둔 대신(ZONE_POSITIONS), 헬퍼 "선정"
            // 자체를 helpDefIq 가중 룰렛으로 바꿈 — 눈치 빠른 선수가 실제로 로테이션에 나설
            // 확률부터 높아야 한다는 논의 반영. 기존엔 풀 안에서 완전 균등 랜덤이라, 팀 앵커든
            // 눈치 없는 백업이든 뽑힐 확률이 같았음.
            // [2026-12-04] 선수 지침 도움 수비 — 지침 받은 선수의 추첨 가중치에 배율(적극 가담 × 2, 자리 지킴 ÷ 2, playerInstructions.ts). 지침이 없으면 × 1
            const helpW = (p: LivePlayer) => Math.max(1, p.attr.helpDefIq) * helpWeightMult(defTeam, p);
            const totalHelpIq = helperPool.reduce((sum, p) => sum + helpW(p), 0);
            let iqRoll = rnd() * totalHelpIq;
            helpDefender = helperPool[helperPool.length - 1];
            for (const p of helperPool) {
                iqRoll -= helpW(p);
                if (iqRoll <= 0) { helpDefender = p; break; }
            }

            const iqFactor = Math.max(0, Math.min(1,
                (helpDefender.attr.helpDefIq - helpCfg.IQ_GATE_MIN) / (helpCfg.IQ_GATE_MAX - helpCfg.IQ_GATE_MIN)));
            const avgPhys = (helpDefender.attr.agility + helpDefender.attr.speed) / 2;
            const physFactor = Math.max(0, Math.min(1,
                (avgPhys - helpCfg.PHYS_GATE_MIN) / (helpCfg.PHYS_GATE_MAX - helpCfg.PHYS_GATE_MIN)));
            helpSuccess = rnd() < (iqFactor * physFactor);
        }
    }
    // 체력 소모(fatigueSystem.ts로 전달)용 ID — 시도만 해도 적용, 성공 여부 무관
    const helpDefenderId = (helpAttempted && helpDefender) ? helpDefender.playerId : undefined;
    // hitRate 감소분(성공 시에만, 전 구역 공통) — bonusHitRate 합산에 사용
    // [2026-07-30] 슬라이더 무관 고정값 — 빈도는 helpDefLevel(ATTEMPT_BASE/PER_LEVEL)이 이미 결정
    // 2.55 [2026-10-27] 헬프 킥아웃 (SIM_CONFIG.HELP_KICKOUT) — 헬퍼가 비운 선수에게 패스, 1회 한정
    let helpKicked = false;
    const hkCfg = SIM_CONFIG.HELP_KICKOUT;
    // [2026-10-28] 더블팀 = 헬프 "성공"일 때만(시도만으로는 안 함) + 3점은 직접 만든 풀업만 + 확률에 playStyle 마인드 반영
    if (hkCfg.ENABLED && helpAttempted && helpDefender && helpSuccess && !isKickout
        && (preferredZone === 'Rim' || preferredZone === 'Paint' || preferredZone === 'Mid'
            || (preferredZone === '3PT' && shotType === 'Pullup'))) {
        const passing = (actor.attr.passVision + actor.attr.passAcc) / 2;
        const passingNorm = Math.max(0, Math.min(1, (passing - hkCfg.PASSING_MIN) / (hkCfg.PASSING_MAX - hkCfg.PASSING_MIN)));
        const hkChance = (hkCfg.PROB_MIN + (hkCfg.PROB_MAX - hkCfg.PROB_MIN) * passingNorm) * kickoutMindset(playStyleOf(offTeam, actor));   // [2026-12-04] 선수 지침 ② 슛·패스 반영(지침이 없으면 성향 그대로)
        if (rnd() < hkChance) {
            const others = offTeam.onCourt.filter(p => p.playerId !== actor.playerId);
            // [2026-11-11] 헬퍼가 비운 선수 = 매치업 배정 표에서 헬퍼가 막던 공격수 (이전: 헬퍼와 같은 슬롯의 공격수) (server 미러 동일)
            const open = findAssignedAttacker(matchupTable, others, helpDefender)
                ?? others.find(p => p.position === helpDefender!.position) ?? others[Math.floor(rnd() * others.length)];
            if (open) {
                secondaryActor = actor;
                actor = open;
                const koZone = selectZone(['3PT', 'Mid', 'Paint', 'Rim'], open, sliders);
                if (koZone === 'Rim' || koZone === 'Paint') {
                    // 클로즈아웃 공략 돌파
                    const fin = resolveFinish(open, 'drive', sliders, koZone, 'created');
                    preferredZone = fin.zone;
                    shotType = fin.shotType;
                    bonusHitRate = hkCfg.DRIVE_BONUS;
                    recordDriveFaced(helpDefender, isZone);   // [2026-11-15] DRFD — 클로즈아웃 나온 헬퍼를 상대로 한 돌파
                } else {
                    preferredZone = koZone;
                    shotType = koZone === '3PT' ? 'CatchShoot' : 'Jumper';
                    bonusHitRate = hkCfg.OPEN_BONUS;
                }
                isKickout = true;
                defender = helpDefender; // 비운 자리로 돌아오는 헬퍼가 클로즈아웃
                helpKicked = true;
            }
        }
    }
    const helpHitRatePenalty = (helpAttempted && helpSuccess && !helpKicked) ? -helpCfg.HITRATE_PENALTY : 0;

    // 2.6 [2026-10-25] 림 프로텍터 개입 판정 (Rim/Paint) — 파울(개입 대가)·블락 공통 사용, 상세는 resolveRimProtector
    const rimProtector = resolveRimProtector(defTeam, defender, preferredZone, selectedPlayType, pnrCoverage, isZone, spacingDev * SPACING_RESPONSE.PROTECTOR_SHIFT);
    // [2026-11-11] 블록 외 견제 (client·server 미러) — 개입 = 프로텍터 intDef 비례 감점(도움 수비 감점 대체), 비개입 림·페인트 = 오픈 보너스.
    //   산식·근거는 SIM_CONFIG.RIM_PROTECTION.CONTEST_* 주석.
    let rimContestMod = 0;
    if (preferredZone === 'Rim' || preferredZone === 'Paint') {
        const rc = SIM_CONFIG.RIM_PROTECTION;
        if (rimProtector) {
            const contest = Math.max(rc.CONTEST_MIN, Math.min(rc.CONTEST_MAX,
                rc.CONTEST_BASE + (rimProtector.attr.intDef - rc.CONTEST_REF) * rc.CONTEST_SLOPE));
            rimContestMod = -contest * (preferredZone === 'Paint' ? rc.CONTEST_PAINT_MULT : 1);
            if (helpHitRatePenalty !== 0) rimContestMod += helpCfg.HITRATE_PENALTY;   // 도움 수비 감점 대체
        } else {
            rimContestMod = rc.OPEN_BONUS * (preferredZone === 'Paint' ? rc.OPEN_PAINT_MULT : 1);
        }
    }
    // [2026-11-11] 스페이싱 반응 ③ 세깅 — 림·페인트 성공률 이동(킥아웃 슛 제외), 아래 calculateHitRate 합산에 들어감
    const spacingSagMod = spacingSag(spacingDev, preferredZone, isKickout);
    return next(Object.assign(c, { helpCfg, helpAttempted, helpDefender, helpSuccess, helpDefenderId, helpKicked, helpHitRatePenalty, rimProtector, rimContestMod, spacingSagMod, actor, secondaryActor, preferredZone, bonusHitRate, shotType, isKickout, defender }));
}
