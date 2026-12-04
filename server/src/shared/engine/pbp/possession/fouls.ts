// AUTO-GENERATED from services/game/engine/pbp/possession/fouls.ts — do not edit. Change the client file, then run: node engine-check/mirror.mjs --write
// 포세션 5단계 — 파울.
// [2026-12-01] possessionHandler.ts에서 옮김(R3, docs/plan/engine-refactor-plan.md). 내용은 그대로다.
import type { LivePlayer, PossessionResult } from '../pbpTypes.ts';
import { defIntensityOf } from '../playerInstructions.ts';
import { SIM_CONFIG } from '../../../game/config/constants.ts';
import { rnd } from '../../../utils/engineRng.ts';
import { conditionSkillFactor } from '../archetypeSystem.ts';
import { interpolateCurve, calculateMatchupGap, MATCHUP_GAP_SCALE } from '../flowEngine.ts';
import { POST_MATCHUP, postOffensiveFoulMult } from '../postMatchup.ts';
import { foulProneOf, foulTroubleProbMod, end, next } from './stage.ts';
import type { StageCtx } from './stage.ts';
import type { resolveHelp } from './help.ts';

/** [2026-11-13] 수비 실력 파울 배율 — 잘 막는 수비수일수록 파울이 적고 못 막을수록 많다. skill = 장면 기준 수비 실력
 *  (골밑: intDef×0.65+defConsist×0.35, 외곽: perDef×0.65+defConsist×0.35), 기준점(PIVOT)이 ×1 (client·server 미러) */
/** [2026-11-17] 파울 실력 — 수비 능력치만(골밑 수비 / 외곽 수비). SHOOTING_FOUL.FOUL_SKILL_ABILITY_ONLY false = 이전(능력 65% + 수비 일관성 35%) (client·server 미러) */
export function foulSkillOf(p: LivePlayer, interior: boolean): number {
    const ability = interior ? p.attr.intDef : p.attr.perDef;
    return SIM_CONFIG.SHOOTING_FOUL.FOUL_SKILL_ABILITY_ONLY ? ability : ability * 0.65 + p.attr.defConsist * 0.35;
}

export function defenderSkillFoulMult(skill: number, interior: boolean): number {
    const c = SIM_CONFIG.SHOOTING_FOUL.DEFENDER_SKILL_MULT;
    const max = SIM_CONFIG.SHOOTING_FOUL.WEAK_DEFENDER_FOULS_MORE ? c.MAX : Math.min(1, c.MAX);   // 못 막는다고 파울이 늘지는 않는다
    return Math.max(c.MIN, Math.min(max, 1 - c.SLOPE * (skill - (interior ? c.PIVOT_INTERIOR : c.PIVOT_PERIMETER)) / 10));
}

// [2026-11-11] 자유투 패키지 ④ 공 없는 자리싸움 파울 대상 추첨 (server 미러 참조) — 리바운드 존재감
// ((offReb 또는 defReb + boxOut + strength)/3 − OFF_BALL_PRESENCE_BASE, 최소 1)^지수 가중. 상수는 SIM_CONFIG.NON_SHOOTING_FOUL.OFF_BALL_*
export function pickByReboundPresence(pool: LivePlayer[], offense: boolean): LivePlayer {
    const ns = SIM_CONFIG.NON_SHOOTING_FOUL;
    const pow = offense ? ns.OFF_BALL_FOULED_POW : ns.OFF_BALL_FOULER_POW;
    const w = pool.map(p => Math.pow(Math.max(1, ((offense ? p.attr.offReb : p.attr.defReb) + p.attr.boxOut + p.attr.strength) / 3 - ns.OFF_BALL_PRESENCE_BASE), pow));
    let r = rnd() * w.reduce((a, b) => a + b, 0);
    for (let i = 0; i < pool.length; i++) { r -= w[i]; if (r <= 0) return pool[i]; }
    return pool[pool.length - 1];
}

/** 5-1. 슈팅 파울 — 수비수 놓아주기 판정, 슈팅 파울 확률(보류: 슛이 들어가면 앤드원, 빗나가면 자유투) */
export function rollShootingFoul(c: StageCtx<typeof resolveHelp>) {
    const { offTeam, defTeam, selectedPlayType, actor, secondaryActor, preferredZone, shotType, isKickout, isZone, defender, isSwitch, press, helpCfg, helpAttempted, helpDefender, helpDefenderId, helpKicked, rimProtector } = c;
    // 3. Shooting Foul Check (존별 단일 확률 + drawFoul 커브)
    // 이중 게이트(baseFoul × shootingRatio) 제거 → 존별 직접 슈팅파울 확률
    // [2026-11-13] 슈팅 파울 보류 — 파울이 나면 바로 자유투로 끝내지 않고, 아래 슛 판정에서 성공(성공률 × AND1_MAKE_FACTOR)이면 앤드원,
    //   실패면 이 자유투 결과를 돌려준다. 보류 중에는 원래 파울 포세션에서 일어나지 않던 사건(비슈팅 파울·차징·스크린 파울·
    //   테크니컬·플래그런트·싸움·샷클락·턴오버·랍 실패·블록)을 건너뛴다 (docs/plan/shooter-selection-plan.md 5-15, client·server 미러)
    let bFoul: PossessionResult | null = null;
    // [2026-11-16] 수비 의지 — 맡은 수비수가 이번 공격에서 놓아주는지 한 번 판정(확률 = LAPSE_BASE × (1 − 의지)).
    //   놓아주면 그 수비수의 파울이 없고 슛 견제가 약해진다. 제대로 붙으면 파울 확률 ÷ (1 − LAPSE_BASE) → 평균 수비수의 파울 총량 유지.
    //   도움 수비·림 프로텍터·자리싸움 몫은 이 판정과 무관 (SIM_CONFIG.DEFENSIVE_MOTOR 주석, client·server 미러)
    const motorCfg = SIM_CONFIG.DEFENSIVE_MOTOR;
    const defenderLapse = motorCfg.ENABLED
        && rnd() < (motorCfg.CONSISTENCY_LAPSE.ENABLED
            // [2026-11-17] 수비 일관성 재설계(사용자 결정) — 놓아줄 확률 = (100 − 수비 일관성 × 체력 배율) × PER_POINT × (1 − 수비 의지).
            //   체력 배율은 아키타입 점수와 같은 식(conditionSkillFactor) — 지치면 일관성이 높은 선수도 더 놓아준다. 수비 의지(숨은 성향, 폭 ±0.5)는 그 확률을 ±50% 흔든다.
            ? Math.min(1, Math.max(0, Math.min(1, (100 - defender.attr.defConsist * conditionSkillFactor(defender.currentCondition)) * motorCfg.CONSISTENCY_LAPSE.PER_POINT)) * (1 - (defender.tendencies?.defensiveMotor ?? 0)))
            : Math.max(0, motorCfg.LAPSE_BASE - motorCfg.LAPSE_BASE * (defender.tendencies?.defensiveMotor ?? 0)));
    const motorFoulMult = !motorCfg.ENABLED ? 1 : defenderLapse ? 0 : 1 / (1 - motorCfg.LAPSE_BASE);
    const defIntensity = defIntensityOf(defTeam, defender, preferredZone);   // [2026-12-02] 수비 강도 지침이 있으면 그 수비수·그 구역의 값
    const offFoulConfig = SIM_CONFIG.FOUL_EVENTS;
    const sFoulCfg = SIM_CONFIG.SHOOTING_FOUL;

    // 존별 기본 슈팅파울 확률
    let shootingFoulRate = preferredZone === 'Rim' ? sFoulCfg.BASE_RATE_RIM
        : preferredZone === 'Paint' ? sFoulCfg.BASE_RATE_PAINT
        : preferredZone === 'Mid' ? sFoulCfg.BASE_RATE_MID
        : sFoulCfg.BASE_RATE_3PT;

    // drawFoul 커브 보정 (존별 스케일링)
    // [2026-11-17] 리그 상대 정규화 폐지 — 파울 유도 오프셋(11-15)도 함께 없앴다. 능력치 그대로 곡선에 넣는다 (client·server 미러)
    const drawFoulBonus = interpolateCurve(actor.attr.drFoul, sFoulCfg.DRAW_FOUL_CURVE);
    const zoneScale = sFoulCfg.ZONE_CURVE_SCALE[preferredZone] ?? 1.0;
    shootingFoulRate += drawFoulBonus * zoneScale;

    // [2026-07-30] 수비자 파울회피 스킬 커브 — 슈터의 drFoul만 반영되고 수비자의 컨테스트 기술은
    // 전혀 반영 안 되던 비대칭을 해소. 포지션이 아니라 존 기준으로 분리(스위치/미스매치도 자연스럽게
    // 처리됨) — Rim/Paint는 intDef, Mid/3PT는 perDef 주력 + defConsist(포지션 무관 절제력) 보조.
    const isInteriorZone = preferredZone === 'Rim' || preferredZone === 'Paint';
    const defenderSkill = isInteriorZone
        ? foulSkillOf(defender, true)
        : foulSkillOf(defender, false);
    const defenderSkillCurve = isInteriorZone ? sFoulCfg.INTERIOR_SKILL_CURVE : sFoulCfg.PERIMETER_SKILL_CURVE;
    // [2026-11-11] 자유투 패키지 ③ — 골밑 수비 실력 할인 ×INTERIOR_SKILL_SCALE, 림 접촉 가산, 본인 마무리 골밑 슛은 플레이별 접촉 가산
    //   (SIM_CONFIG.SHOOTING_FOUL 주석 참조, server 미러)
    const skillAdd = (v: number) => sFoulCfg.WEAK_DEFENDER_FOULS_MORE ? v : Math.min(0, v);   // 실력 가산은 줄이는 쪽으로만
    shootingFoulRate += skillAdd(interpolateCurve(defenderSkill, defenderSkillCurve)) * zoneScale * (isInteriorZone ? sFoulCfg.INTERIOR_SKILL_SCALE : 1);
    // [2026-11-13] 수비 실력 배율 — 맡은 수비수 몫(도움 수비·림 프로텍터 몫 제외)에 곱한다. 3점은 전용 공식이 수비수 실력을 따로 반영해 제외.
    //   위 덧셈 할인만으로는 스타의 파울 유도 가산에 묻혀, 같은 포지션 안에서 수비 실력과 파울이 무관했다 (client·server 미러)
    const defSkillMult = preferredZone === '3PT' ? 1 : defenderSkillFoulMult(defenderSkill, isInteriorZone);
    if (preferredZone === 'Rim') shootingFoulRate += sFoulCfg.RIM_CONTACT_ADD;
    if (isInteriorZone && !isKickout) shootingFoulRate += sFoulCfg.PLAYTYPE_CONTACT[selectedPlayType] ?? 0;
    // [2026-11-13] 상황별 접촉 배율 — 기본 접촉(존 기본값 + 림 접촉 + 플레이 접촉)에만 곱한다. 파울 유도 능력·수비수 실력·슬라이더 항은
    //   원래 크기 그대로 더한다(5-17). 3점은 아래 전용 공식이 덮어써 영향 없음.
    {
        const contactMult = sFoulCfg.CONTACT_MULT[selectedPlayType] ?? sFoulCfg.CONTACT_MULT_DEFAULT;
        const zoneBase = preferredZone === 'Rim' ? sFoulCfg.BASE_RATE_RIM : preferredZone === 'Paint' ? sFoulCfg.BASE_RATE_PAINT
            : preferredZone === 'Mid' ? sFoulCfg.BASE_RATE_MID : sFoulCfg.BASE_RATE_3PT;
        const baseContact = zoneBase + (preferredZone === 'Rim' ? sFoulCfg.RIM_CONTACT_ADD : 0)
            + ((isInteriorZone && !isKickout) ? (sFoulCfg.PLAYTYPE_CONTACT[selectedPlayType] ?? 0) : 0);
        shootingFoulRate += (contactMult - 1) * baseContact;
    }

    // defIntensity 보정: 5.5 기준 대칭(1단계 -3.0%p ~ 10단계 +3.0%p)
    shootingFoulRate += (defIntensity - 5.5) * sFoulCfg.DEF_INTENSITY_FACTOR;
    // [2026-10-23] 트랩 탈출 — 늦게 복귀하는 수비수의 무리한 컨테스트
    shootingFoulRate += press?.shootingFoulBonus ?? 0;

    // [헬프디펜스 재설계] 골밑 파울 증가 (헬프 시도+Rim/Paint 한정, 1단계 +0.25%p ~ 10단계 +1.0%p)
    // [2026-07-29] 이 보너스로 발생한 파울은 원 수비수(defender)가 아니라 실제로 헬프한 선수
    // (helpDefender)한테 귀속되어야 함 — helpBonusRate를 따로 추적해 파울 발생 시 기여 비율만큼
    // 확률적으로 helpDefender에게 배정(아래 "if (rnd() < shootingFoulRate)" 참고).
    // [2026-07-30] 트리거를 helpSuccess(IQ×운동능력 게이트 통과)에서 helpAttempted(시도 자체)로
    // 변경 — "성공적으로 잘 컨테스트한 헬프"일수록 파울도 늘어나는 역설이 있었음(체력 페널티는
    // 이미 시도 기준이라 이걸로 통일). 슬라이더 무관 고정값(빈도는 helpDefLevel이 이미 결정).
    let helpBonusRate = 0;
    // [2026-10-25] 림 프로텍터가 개입했으면 일반 헬프 파울 보너스는 생략 — 프로텍터 파울 몫(아래)과 이중 부과 방지
    if (helpAttempted && !helpKicked && !rimProtector && (preferredZone === 'Rim' || preferredZone === 'Paint')) {
        helpBonusRate = helpCfg.FOUL_BONUS;
        shootingFoulRate += helpBonusRate;
    }

    // Manipulator 아키타입: 엘리트 파울 드로어 보너스
    // ★ TEMPORARY: ZONE_SHOOTING.ENABLED 연동 (아키타입 비활성화 시 스킵)
    if (SIM_CONFIG.ZONE_SHOOTING.ENABLED &&
        actor.attr.drFoul >= sFoulCfg.MANIPULATOR_DRFOUL_THRESHOLD &&
        actor.attr.shotIq >= sFoulCfg.MANIPULATOR_SHOTIQ_THRESHOLD) {
        shootingFoulRate += sFoulCfg.MANIPULATOR_BONUS;
    }

    // [SaveTendency] foulProneness: 수비자 파울 성향 — [2026-11-16] 수비 의지 재설계가 켜져 있으면 0
    shootingFoulRate += foulProneOf(defender) * 0.02;

    // Foul Trouble: 파울 트러블 수비자는 조심스럽게 수비 → 파울 확률 감소 + 수비력 약화
    const ft = SIM_CONFIG.FOUL_TROUBLE;
    const defFouls = defender.pf;
    const foulProbMod = defFouls >= 5 ? ft.PROB_MOD[5] : defFouls >= 4 ? ft.PROB_MOD[4] : defFouls >= 3 ? ft.PROB_MOD[3] : 1.0;
    // [2026-10-23] 도움 수비 파울분(helpBonusRate)은 도움 수비수 본인의 파울 수로 회피한다 — 이전엔 원래 수비수의 파울 수를 써서
    // 5파울 도움 수비수도 평소처럼 파울했다(파울 아웃 직결 경로).
    const helpPf = helpDefender?.pf ?? defFouls;
    const helpFoulProbMod = helpPf >= 5 ? ft.PROB_MOD[5] : helpPf >= 4 ? ft.PROB_MOD[4] : helpPf >= 3 ? ft.PROB_MOD[3] : 1.0;

    // [2026-07-29] 매치업 격차 → 파울 배수(0.5~1.5x). 신체/기술 미스매치의 결과는 주로 적중률
    // (calculateHitRate의 isMismatch, ±12%)로 흡수되고, 파울 쪽은 보조적으로만 반영 — "가드가
    // 빅맨을 못 막으면 대부분 그냥 뚫리는 것"이지 파울로 이어지는 게 대부분이 아니기 때문에
    // 배수 상한을 좁게(1.5배) 잡음. MATCHUP_GAP_SCALE=60은 실제 선수 매치업 시뮬레이션으로 확정.
    // [2026-09-14] Rim/Paint(strength 기반)만 비활성화 — 실제 NBA 실측(웸반야마/홈그렌 같은
    // 마른 림프로텍터가 고베어/아담스 같은 벌크 빅맨보다 PF/36이 오히려 낮음, StatMuse 확인)과
    // 정반대 방향이었음. Mid/3PT(speed+agility 기반)는 그대로 유지 — 이건 별개 검증 대상이라
    // 이번 조사 범위 밖(docs/history/dev-log.md 참고).
    const matchupGap = calculateMatchupGap(actor, defender, preferredZone);
    const gapNormalized = Math.max(-1, Math.min(1, matchupGap / MATCHUP_GAP_SCALE));
    const isInteriorZoneForFoul = preferredZone === 'Rim' || preferredZone === 'Paint';
    const matchupFoulMult = isInteriorZoneForFoul ? 1 : (1 + gapNormalized * 0.5); // Mid/3PT만 0.5~1.5배 유지

    // [2026-11-11] 자유투 패키지 ① — 3점 슈팅 파울은 위 존 공통 합산 대신 전용 공식(파울 유도 스타만 높고 대부분 0~1%).
    //   파울 트러블·미스매치 배수는 아래 공통 식 그대로. 근거는 SIM_CONFIG.SHOOTING_FOUL.THREE_PT 주석 (server 미러)
    if (preferredZone === '3PT') {
        const t3 = sFoulCfg.THREE_PT;
        shootingFoulRate = interpolateCurve(actor.attr.drFoul, t3.DRAW_CURVE) + skillAdd(interpolateCurve(defenderSkill, t3.DEF_CURVE))
            + (defIntensity - 5.5) * t3.DEF_INTENSITY_FACTOR + foulProneOf(defender) * t3.FOUL_PRONENESS_FACTOR + (press?.shootingFoulBonus ?? 0);
        shootingFoulRate = Math.max(0, shootingFoulRate);
    }
    // [2026-11-16] 맡은 수비수 몫 × motorFoulMult(놓아주면 0, 붙으면 보정 배율)
    shootingFoulRate = ((shootingFoulRate - helpBonusRate) * foulProbMod * defSkillMult * motorFoulMult + helpBonusRate * helpFoulProbMod) * matchupFoulMult;
    // [2026-10-25] 림 프로텍터 개입 대가 — 수비 정교함(intDef×0.65+defConsist×0.35)이 낮을수록 파울 몫 증가, 본인 파울 트러블 반영
    let protectorFoulRate = 0;
    if (rimProtector) {
        const rpCfg = SIM_CONFIG.RIM_PROTECTION;
        const protSkill = foulSkillOf(rimProtector, true);
        protectorFoulRate = interpolateCurve(protSkill, rpCfg.FOUL_CURVE) * (preferredZone === 'Paint' ? rpCfg.FOUL_PAINT_MULT : 1)
            + foulProneOf(rimProtector) * rpCfg.FOUL_PRONENESS_FACTOR;
        protectorFoulRate = Math.max(0, protectorFoulRate) * foulTroubleProbMod(rimProtector.pf);
        shootingFoulRate += protectorFoulRate;
    }
    // DEF_PENALTY → hitRate 보너스 (×0.10 스케일링: 4파울 +1.5%, 5파울 +4%)
    const foulDefPenalty = defFouls >= 5 ? ft.DEF_PENALTY[5] * 0.10 : defFouls >= 4 ? ft.DEF_PENALTY[4] * 0.10 : 0;

    // 클램프 — [2026-11-11] 3점은 공통 하한(1%) 대신 THREE_PT.MIN_RATE
    shootingFoulRate = Math.max(preferredZone === '3PT' ? sFoulCfg.THREE_PT.MIN_RATE : sFoulCfg.MIN_RATE, Math.min(sFoulCfg.MAX_RATE, shootingFoulRate));
    // [2026-11-16] 놓아준 장면은 하한(MIN_RATE)도 적용하지 않는다 — 남는 것은 도움 수비·림 프로텍터 몫뿐
    if (defenderLapse) shootingFoulRate = Math.min(shootingFoulRate, helpBonusRate * helpFoulProbMod * matchupFoulMult + protectorFoulRate);

    if (rnd() < shootingFoulRate) {
        // 헬프 보너스가 기여한 비율만큼 확률적으로 실제 헬퍼에게 파울 귀속(전체 파울 확률 자체는 불변)
        const helpFoulShare = helpBonusRate > 0
            ? Math.min(1, (helpBonusRate * helpFoulProbMod) / shootingFoulRate)
            : 0;
        // [2026-10-25] 프로텍터 파울 몫도 같은 방식으로 귀속 (프로텍터 개입 시 helpBonusRate는 0이라 둘이 겹치지 않음)
        const protectorFoulShare = protectorFoulRate > 0 ? Math.min(1, protectorFoulRate / shootingFoulRate) : 0;
        const fouler = (rimProtector && rnd() < protectorFoulShare) ? rimProtector
            : (helpDefender && rnd() < helpFoulShare) ? helpDefender : defender;
        const isHelpFoul = fouler !== defender;
        bFoul = {
            type: 'freethrow',
            offTeam, defTeam, actor, defender: fouler, points: 0, isAndOne: false, playType: selectedPlayType, isSwitch, isZone,
            zone: preferredZone,
            shotType,   // [2026-11-04] 슈팅 파울 문구를 슛 종류로 고르기 위해 (server 미러 참조)
            helpDefenderId,
            isHelpPlay: isHelpFoul,
            // [2026-11-21] 선수별 플레이타입 패스 집계(statsMappers.passCreation)용 — 킥아웃·롤 피드 슛에서 파울을 얻은 경우도 패스한 선수를 알 수 있게 (server 미러)
            statPasser: secondaryActor, isKickout,
        };
    }
    return next(Object.assign(c, { bFoul, defenderLapse, motorFoulMult, defIntensity, offFoulConfig, isInteriorZone, foulProbMod, matchupFoulMult, foulDefPenalty }));
}

/** 5-2. 비슈팅 파울 — 보너스 전이면 공격권 유지, 보너스면 자유투 2개 */
export function rollNonShootingFoul(c: StageCtx<typeof rollShootingFoul>) {
    const { offTeam, defTeam, selectedPlayType, actor, isZone, defender, isSwitch, helpDefenderId, bFoul, motorFoulMult, defIntensity, isInteriorZone, foulProbMod, matchupFoulMult } = c;
    // 3.2 Non-Shooting Foul (팀 파울 / 루스볼 — 보너스 상황에서만 FT)
    // [2026-07-29] 플레이타입별 차등(몸싸움/드라이브 多 → 상승, 캐치앤슛 → 하락) + 매치업 배수
    // 재사용(슈팅파울에서 이미 계산한 matchupFoulMult 그대로) 추가. drawFoul은 슛 동작 전용
    // 개념이라 여기엔 안 넣음(슈팅파울 전용 유지, 사용자 확정).
    const nsFoulCfg = SIM_CONFIG.NON_SHOOTING_FOUL;
    let nonShootingFoulRate = nsFoulCfg.BASE_RATE + (defIntensity - 5.5) * nsFoulCfg.DEF_INTENSITY_FACTOR;
    nonShootingFoulRate += nsFoulCfg.PLAYTYPE_MOD[selectedPlayType] ?? 0;
    nonShootingFoulRate *= foulProbMod * matchupFoulMult;
    // [2026-11-13] 공 쪽 비슈팅 파울에도 수비 실력 배율 — 장면 기준(림·페인트·포스트업이면 골밑 실력, 그 밖은 외곽 실력).
    //   자리싸움 몫(OFF_BALL_SHARE)은 배율 없음 → 공 쪽 몫만 바뀌도록 확률과 자리싸움 비중을 함께 조정 (client·server 미러)
    const nsInterior = isInteriorZone || selectedPlayType === 'PostUp';
    const nsSkill = foulSkillOf(defender, nsInterior);
    const nsOnBallMult = defenderSkillFoulMult(nsSkill, nsInterior);
    // [2026-11-16] 공 쪽 몫에도 motorFoulMult — 놓아준 장면은 자리싸움 몫만 남는다
    const nsEff = nsFoulCfg.OFF_BALL_SHARE + (1 - nsFoulCfg.OFF_BALL_SHARE) * nsOnBallMult * motorFoulMult;
    nonShootingFoulRate *= nsEff;
    nonShootingFoulRate = Math.min(nsFoulCfg.MAX_RATE, nonShootingFoulRate);

    if (!bFoul && rnd() < nonShootingFoulRate) {
        // [2026-11-11] 자유투 패키지 ④ — OFF_BALL_SHARE만큼은 공 없는 자리싸움 파울: 당하는 쪽·범하는 쪽을 리바운드 존재감으로 다시 고르고,
        //   플레이 종류 집계에서는 뺀다(statPlayType null). 상수·근거는 SIM_CONFIG.NON_SHOOTING_FOUL 주석 (server 미러)
        let nsActor = actor, nsDefender = defender;
        if (rnd() < nsFoulCfg.OFF_BALL_SHARE / nsEff) {
            const offPool = offTeam.onCourt.filter(p => p.playerId !== actor.playerId);
            if (offPool.length) {
                nsActor = pickByReboundPresence(offPool, true);
                nsDefender = pickByReboundPresence(defTeam.onCourt, false);
            }
        }
        return end({
            type: 'foul',
            offTeam, defTeam, actor: nsActor, defender: nsDefender, points: 0, isAndOne: false, playType: selectedPlayType, isSwitch, isZone,
            helpDefenderId, ...(nsActor !== actor ? { statPlayType: null } : {}),
        });
    }
    return next(c);
}

/** 5-3. 공격자 파울 — 차징, 일리걸 스크린 */
export function rollOffensiveFoul(c: StageCtx<typeof rollNonShootingFoul>) {
    const { state, offTeam, defTeam, selectedPlayType, actor, secondaryActor, isKickout, screener, isZone, defender, isSwitch, helpDefenderId, bFoul, offFoulConfig } = c;
    // 3.5 Offensive Foul Check — [2026-07-29] 차징과 일리걸 스크린을 완전히 분리된 두 체크로 재설계.
    // 예전엔 PnR이면 차징 확률에 스크린 위험을 그냥 더해서 actor 한 명한테 뭉뚱그려 귀속시켰는데,
    // PnR_Handler는 actor가 볼핸들러라 스크린을 서지도 않은 사람이 일리걸 스크린 파울을 뒤집어쓰는
    // 버그가 있었음. 이제 ①차징은 항상 actor(공격수), ②일리걸 스크린은 실제 스크린을 선 선수에게.

    // ① 차징 — PostUp만 고율, 나머지(Iso 포함)는 기본값. defConsist(정지 자세 유지력)로 유도 보너스
    // — helpDefIq(위치 예측 IQ)는 헬프디펜스 개념이라 차징의 "제자리에서 안 움직이기"와는
    // 어색하다고 판단해 defConsist로 교체.
    // [2026-11-11] 포스트업 매치업(postMatchup.ts ④) — 포스트업 고율은 포스트업한 본인에게만(킥아웃으로 받은 선수는 기본값),
    // 본인 포스트업은 힘이 셀수록·기술이 낮을수록 높게(총량은 시대별 중심값으로 그대로). 꺼져 있으면 이전과 동일 (server 미러 참조)
    const ownPostUp = selectedPlayType === 'PostUp' && (!POST_MATCHUP.ENABLED || !isKickout);
    let chargeChance = ownPostUp
        ? offFoulConfig.POST_OFFENSIVE_FOUL_RATE
        : offFoulConfig.OFFENSIVE_FOUL_BASE;
    if (defender) {
        chargeChance += (defender.attr.defConsist - 70) * offFoulConfig.CHARGE_BONUS_PER_DEF_CONSIST;
    }
    chargeChance = Math.max(0.005, Math.min(0.04, chargeChance));
    if (POST_MATCHUP.ENABLED && ownPostUp) {
        chargeChance = Math.min(POST_MATCHUP.FOUL_RATE_CAP, chargeChance * postOffensiveFoulMult(actor, state.simSettings?.playTypeEra));
    }

    if (!bFoul && rnd() < chargeChance) {
        return end({
            type: 'offensiveFoul' as const,
            offTeam, defTeam, actor, defender,
            points: 0 as const, isAndOne: false, playType: selectedPlayType, isSwitch, isZone,
            helpDefenderId,
            foulSubtype: 'charge' as const,
        });
    }

    // ② 일리걸 스크린 — 스크린 관련 플레이타입만, 실제 스크리너에게 귀속
    // PnR_Handler: secondaryActor가 스크리너 / PnR_Roll·Pop: actor 본인이 스크리너 /
    // OffBallScreen: 전용 screener 필드 (몸싸움이 PnR보다 격렬해 OFFBALL_SCREEN_FOUL_RATE로 고율)
    let actualScreener: LivePlayer | undefined;
    let screenChance = 0;
    if (selectedPlayType === 'PnR_Handler') {
        actualScreener = secondaryActor;
        screenChance = offFoulConfig.SCREEN_FOUL_RATE;
    } else if (selectedPlayType === 'PnR_Roll' || selectedPlayType === 'PnR_Pop') {
        actualScreener = actor;
        screenChance = offFoulConfig.SCREEN_FOUL_RATE;
    } else if (selectedPlayType === 'OffBallScreen') {
        actualScreener = screener;
        screenChance = offFoulConfig.OFFBALL_SCREEN_FOUL_RATE;
    }
    if (!bFoul && actualScreener && rnd() < screenChance) {
        return end({
            type: 'offensiveFoul' as const,
            offTeam, defTeam, actor: actualScreener, defender,
            points: 0 as const, isAndOne: false, playType: selectedPlayType, isSwitch, isZone,
            helpDefenderId,
            foulSubtype: 'illegalScreen' as const,
        });
    }
    return next(c);
}

/** 5-4. 테크니컬·플래그런트·싸움 */
export function rollMisconduct(c: StageCtx<typeof rollOffensiveFoul>) {
    const { state, offTeam, defTeam, selectedPlayType, actor, preferredZone, shotType, isZone, isSwitch, helpDefenderId, bFoul, offFoulConfig } = c;
    // 3.6 Technical Foul Check (독립 이벤트)
    // [2026-07-29] 후보군을 수비팀 전용 → 공수 양팀 전원으로 확장(테크니컬은 몸싸움이 아니라
    // 언행 문제라 공격수도 받을 수 있음). temperament 가중은 그대로(단독으로 충분 — 경기 외적
    // 파울이라 다른 스탯 블렌드 불필요, 사용자 확정). 큰 점수차로 지고 있는 팀은 감정적으로
    // 격해져 가중치가 상승(최대 1.5배, ~33점차에서 상한).
    if (!bFoul && rnd() < offFoulConfig.TECHNICAL_FOUL_BASE) {
        const techPower = offFoulConfig.TECH_TEMPERAMENT_POWER;
        const allOnCourt = [...offTeam.onCourt, ...defTeam.onCourt];

        const offDeficit = Math.max(0, defTeam.score - offTeam.score);
        const defDeficit = Math.max(0, offTeam.score - defTeam.score);
        const offMult = 1 + Math.min(offFoulConfig.TECH_DEFICIT_MAX_BOOST, offDeficit * offFoulConfig.TECH_DEFICIT_PER_POINT);
        const defMult = 1 + Math.min(offFoulConfig.TECH_DEFICIT_MAX_BOOST, defDeficit * offFoulConfig.TECH_DEFICIT_PER_POINT);

        const techWeights = allOnCourt.map(p => {
            const t = p.tendencies?.temperament ?? 0;
            // temperament -1~+1 → 0~1 정규화 후 커브 적용
            const normalized = Math.max(0.05, (t + 1) / 2);
            const base = Math.pow(normalized, techPower);
            const isOffPlayer = offTeam.onCourt.some(op => op.playerId === p.playerId);
            return base * (isOffPlayer ? offMult : defMult);
        });
        const techTotalW = techWeights.reduce((a, b) => a + b, 0);
        let techRoll = rnd() * techTotalW;
        let techFouler = allOnCourt[0];
        for (let i = 0; i < allOnCourt.length; i++) {
            techRoll -= techWeights[i];
            if (techRoll <= 0) { techFouler = allOnCourt[i]; break; }
        }
        return end({
            type: 'technicalFoul' as const,
            offTeam, defTeam, actor, defender: techFouler,
            points: 0 as const, isAndOne: false, playType: selectedPlayType, isSwitch, isZone,
            helpDefenderId,
        });
    }

    // 3.6.1 Flagrant Foul Check (독립 이벤트)
    // foulProneness(70%) + temperament(30%) 복합 가중, 커브 적용
    // [2026-11-16] 수비 의지 재설계가 켜져 있으면 foulProneness는 0 → 기질(temperament)만 작용
    // 수비팀 전원 중 가중 랜덤 선택 → 선택된 선수의 합산값으로 최종 확률 결정
    if (!bFoul) {
        const ffCfg = offFoulConfig;
        const ffPower = ffCfg.FLAGRANT_CURVE_POWER;
        const ffWeights = defTeam.onCourt.map(p => {
            const fp = foulProneOf(p);
            const tp = p.tendencies?.temperament ?? 0;
            // 가중 합산 (-1~+1) → 0~1 정규화 → 커브
            const combined = fp * ffCfg.FLAGRANT_FOULPRONE_WEIGHT + tp * ffCfg.FLAGRANT_TEMPER_WEIGHT;
            const normalized = Math.max(0.02, (combined + 1) / 2);
            return Math.pow(normalized, ffPower);
        });
        const ffTotalW = ffWeights.reduce((a, b) => a + b, 0);
        let ffRoll = rnd() * ffTotalW;
        let ffFoulerIdx = 0;
        for (let i = 0; i < defTeam.onCourt.length; i++) {
            ffRoll -= ffWeights[i];
            if (ffRoll <= 0) { ffFoulerIdx = i; break; }
        }

        // 선택된 선수의 합산값으로 최종 발동 확률 결정
        const ffFouler = defTeam.onCourt[ffFoulerIdx];
        const fp = foulProneOf(ffFouler);
        const tp = ffFouler.tendencies?.temperament ?? 0;
        const combined = fp * ffCfg.FLAGRANT_FOULPRONE_WEIGHT + tp * ffCfg.FLAGRANT_TEMPER_WEIGHT;
        const normalized = Math.max(0.02, (combined + 1) / 2);
        // base × 커브 배율 (normalized^power로 0.003~ceiling 범위)
        const ffChance = Math.min(ffCfg.FLAGRANT_MAX_RATE,
            ffCfg.FLAGRANT_BASE * (1 + Math.pow(normalized, ffPower) * 3));

        if (rnd() < ffChance) {
            const isFlagrant2 = rnd() < ffCfg.FLAGRANT_2_CHANCE;
            return end({
                type: 'flagrantFoul' as const,
                offTeam, defTeam, actor, defender: ffFouler, points: 0 as const,
                isAndOne: false, playType: selectedPlayType, isSwitch,
                isFlagrant2, isZone,
                zone: preferredZone, shotType,   // [2026-11-04] 플래그런트 1 문구를 슛 위치·종류로 고르기 위해 (server 미러 참조)
                helpDefenderId,
            });
        }
    }

    // 3.6.2 Fight Check (싸움 → 양측 퇴장 + 출장정지, 극히 희귀)
    // temperament >= THRESHOLD인 수비 선수만 대상, 리그 전체 시즌 ~5-10건
    // suspensionsEnabled 필드가 없는(신규 배포 전 저장된) 리그는 true로 폴백 —
    // 항상 켜져 있던 기존 동작을 그대로 유지하기 위함(끄려면 admin이 명시적으로 꺼야 함).
    if (!bFoul && (state.simSettings.suspensionsEnabled ?? true)) {
        const fightCfg = offFoulConfig;
        const hotDefenders = defTeam.onCourt.filter(
            p => (p.tendencies?.temperament ?? 0) >= fightCfg.FIGHT_TEMPERAMENT_THRESHOLD
        );
        if (hotDefenders.length > 0) {
            // 가장 다혈질인 선수의 temperament로 확률 결정
            const hottest = hotDefenders.reduce((a, b) =>
                (b.tendencies?.temperament ?? 0) > (a.tendencies?.temperament ?? 0) ? b : a
            );
            const t = hottest.tendencies?.temperament ?? 0.5;
            // 확률: base × (1 + (t - threshold) × scale) × suspensionFrequency
            const fightChance = fightCfg.FIGHT_BASE_CHANCE
                * (1 + (t - fightCfg.FIGHT_TEMPERAMENT_THRESHOLD) * fightCfg.FIGHT_TEMPERAMENT_SCALE)
                * (state.simSettings.suspensionFrequency ?? 1.0);

            if (rnd() < fightChance) {
                // 상대: 공격팀 코트 랜덤
                const fightOpponent = offTeam.onCourt[Math.floor(rnd() * offTeam.onCourt.length)];
                // 출장정지: temperament에 비례 (1~5경기)
                const suspBase = fightCfg.FIGHT_SUSPENSION_MIN;
                const suspRange = fightCfg.FIGHT_SUSPENSION_MAX - suspBase;
                const fighterSusp = suspBase + Math.floor((t - 0.5) * 2 * suspRange * rnd() + suspRange * 0.5 * rnd());
                const clampedFighterSusp = Math.min(fightCfg.FIGHT_SUSPENSION_MAX, Math.max(suspBase, fighterSusp));
                // 상대는 보복 정도에 따라 1~2경기 (기본 1, temperament 높으면 2)
                const oppTemp = fightOpponent.tendencies?.temperament ?? 0;
                const oppSusp = oppTemp >= 0.3 ? 2 : 1;

                return end({
                    type: 'fight' as const,
                    offTeam, defTeam, actor, defender: hottest,
                    points: 0 as const, isAndOne: false, playType: selectedPlayType, isSwitch, isZone,
                    fighter: hottest,
                    fightOpponent,
                    fighterSuspension: clampedFighterSusp,
                    opponentSuspension: oppSusp,
                    helpDefenderId,
                });
            }
        }
    }
    return next(c);
}

