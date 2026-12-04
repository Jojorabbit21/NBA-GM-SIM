// AUTO-GENERATED from services/game/engine/pbp/possession/shot.ts — do not edit. Change the client file, then run: node engine-check/mirror.mjs --write
// 포세션 8단계 — 슛.
// [2026-12-01] possessionHandler.ts에서 옮김(R3, docs/plan/engine-refactor-plan.md). 내용은 그대로다.
import type { LivePlayer } from '../pbpTypes.ts';
import { SIM_CONFIG } from '../../../game/config/constants.ts';
import { calculateHitRate, interpolateCurve } from '../flowEngine.ts';
import { POST_MATCHUP } from '../postMatchup.ts';
import { rnd } from '../../../utils/engineRng.ts';
import { resolveRebound } from '../reboundLogic.ts';
import { end } from './stage.ts';
import { term, factor, pauseLedger, commitShotLedger } from '../hitRateLedger.ts';
import type { StageCtx } from './stage.ts';
import { usualThreeOpenness } from '../threeOpenness.ts';
import type { sumShotModifiers } from './shotModifiers.ts';

/** [2026-10-25] 슈터 쪽 블락 회피 — 1차 블락·림 프로텍터 개입 블락 공용(기존 1차 블락 D~E-0 단계를 순서 그대로 옮김) */
export function applyShooterBlockResistance(prob: number, actor: LivePlayer, preferredZone: string, shotType?: string): number {
    // High ShotIQ and High Release point (Height) reduces block chance
    const offResist = ((actor.attr.shotIq - 70) * 0.001) + ((actor.attr.height - 190) * 0.0005);
    prob -= Math.max(0, offResist);

    // --- ZONE SHOOTING ARCHETYPES: Block Reduction ---
    const zCfg = SIM_CONFIG.ZONE_SHOOTING;
    if (zCfg.ENABLED) {
        // B-3. Tyrant: Rim/Paint에서 블락 확률 감소
        if ((preferredZone === 'Rim' || preferredZone === 'Paint') &&
            actor.attr.ins >= zCfg.TYRANT_INS_THRESHOLD &&
            (actor.attr.strength >= zCfg.TYRANT_STRENGTH_THRESHOLD ||
             actor.attr.vertical >= zCfg.TYRANT_VERTICAL_THRESHOLD)) {
            prob -= zCfg.TYRANT_BLOCK_REDUCTION;
        }

        // B-4. Levitator: Paint에서 블락 확률 50% 감소
        if (preferredZone === 'Paint' &&
            actor.attr.closeShot >= zCfg.FLOATER_CLOSESHOT_THRESHOLD &&
            actor.attr.agility >= zCfg.FLOATER_AGILITY_THRESHOLD &&
            actor.attr.height <= zCfg.FLOATER_MAX_HEIGHT) {
            prob *= zCfg.FLOATER_BLOCK_MULTIPLIER;
        }

        // B-6. Ascendant: 가드의 수직 도약으로 Rim 블락 회피
        if (preferredZone === 'Rim' &&
            (actor.position === 'PG' || actor.position === 'SG') &&
            actor.attr.vertical >= zCfg.ASCENDANT_VERTICAL_THRESHOLD &&
            actor.attr.closeShot >= zCfg.ASCENDANT_CLOSESHOT_THRESHOLD) {
            prob *= zCfg.ASCENDANT_BLOCK_MULTIPLIER;
        }
    }

    // shotType별 블록 배율
    prob *= SIM_CONFIG.SHOT_DEFENSE.BLOCK_MULT[shotType ?? 'Layup'] ?? 1.0;
    // Dunk 전용: 공격자 strength/vertical 블록 저항
    if (shotType === 'Dunk') {
        prob -= Math.max(0, (actor.attr.strength - 70)) * SIM_CONFIG.SHOT_DEFENSE.DUNK_STR_RESIST;
        prob -= Math.max(0, (actor.attr.vertical - 70)) * SIM_CONFIG.SHOT_DEFENSE.DUNK_VERT_RESIST;
    }
    return prob;
}

/** 8. 슛 — 슛 판단(나쁜 슛 포기), 성공률 계산, 블락, 성공 판정, 리바운드, 결과 */
export function resolveShot(c: StageCtx<typeof sumShotModifiers>) {
    const { state, options, reAttack, offTeam, defTeam, sliders, selectedPlayType, actor, secondaryActor, preferredZone, shotType, isKickout, transitionRole, isZone, defender, isSwitch, isBotchedSwitch, pnrCoverage, screenerDefender, forcedFade, handlerScreen, calcCoverage, helpDefenderId, helpKicked, rimProtector, bFoul, defenderLapse, subZone, screen, hitBonusSum, openness } = c;
    // [2026-11-16] 슛 판단 — 나쁜 슛 포기(슛 IQ의 역할, 사용자 결정). 조건·확률은 SIM_CONFIG.SHOT_DECLINE 참조 (server 미러 동일)
    const sdCfg = SIM_CONFIG.SHOT_DECLINE;
    if (sdCfg.ENABLED && !reAttack && !bFoul && options?.minHitRate === undefined
        && state.gameClock > state.shotClock && !state.endShotRush && !state.forcedPlayType
        && state.clockMode !== 'hurry' && state.clockMode !== 'twoForOne' && selectedPlayType !== 'Putback') {
        const firstTime = state.preSampledPossessionTime ?? 0;
        const iqFactor = Math.max(0, Math.min(1, (actor.attr.shotIq - sdCfg.IQ_START) / sdCfg.IQ_SPAN));
        if (iqFactor > 0 && state.shotClock - firstTime >= sdCfg.MIN_CLOCK_LEFT) {
            // 예상 성공률 — 실제 계산과 같은 식을 숨은 주사위 없이(estimate). neutral = 상황 가감·스위치·스크린·견제 보정을 모두 뺀 '평소'
            const estimateRate = (def: LivePlayer, neutral: boolean) => { pauseLedger(true); const est = calculateHitRate(
                actor, def, defTeam, selectedPlayType, preferredZone, sliders,
                neutral ? 0 : hitBonusSum, offTeam.acePlayerId,
                neutral ? false : isBotchedSwitch, neutral ? false : isSwitch,
                options?.minHitRate, state.possession === 'home', state.simSettings.homeAdvantage, options?.clutchContext,
                neutral ? 'none' : calcCoverage, neutral ? undefined : screenerDefender, shotType, subZone,
                neutral ? undefined : ((transitionRole === 'trailer' && !helpKicked && preferredZone === '3PT') ? SIM_CONFIG.TRANSITION_SHOT.TRAILER_CONTEST
                    : (forcedFade && !helpKicked) ? POST_MATCHUP.FORCED_FADE_CONTEST : undefined),
                neutral ? undefined : ((selectedPlayType === 'PnR_Handler' && !isKickout) ? handlerScreen : undefined),
                // [2026-11-16] 이번 슛은 수비수가 놓아줬는지까지 읽는다. '평소'는 평균 견제(미지정)
                true, neutral ? undefined : defenderLapse,
                // 오픈 단계가 켜진 3점: '평소' = 그 슛 종류의 평소 단계
                openness ? (neutral ? usualThreeOpenness(shotType) : openness) : undefined).rate; pauseLedger(false); return est; };   // 예상 성공률은 등록부에 기록하지 않는다
            const zoneOffset = SIM_CONFIG.ZONE_HIT_OFFSET[preferredZone] ?? 0;
            const thisRate = estimateRate(defender, false) + zoneOffset;
            if (thisRate * (preferredZone === '3PT' ? 3 : 2) < sdCfg.EV_THRESHOLD) {
                // '평소' = 같은 슛을 상대 코트 위 자기 포지션 ±1 수비수들에게 쏠 때의 평균
                const SLOT: Record<string, number> = { PG: 1, SG: 2, SF: 3, PF: 4, C: 5 };
                const mySlot = SLOT[actor.position] ?? 3;
                let refs = defTeam.onCourt.filter(d => Math.abs((SLOT[d.position] ?? 3) - mySlot) <= 1);
                if (refs.length === 0) refs = defTeam.onCourt;
                const usualRate = refs.reduce((sum, d) => sum + estimateRate(d, true), 0) / refs.length + zoneOffset;
                const deficit = usualRate - thisRate;
                if (deficit > sdCfg.DEFICIT_START) {
                    const declineChance = sdCfg.MAX_CHANCE * iqFactor * Math.min(1, (deficit - sdCfg.DEFICIT_START) / sdCfg.DEFICIT_SPAN);
                    if (declineChance > 0 && rnd() < declineChance) {
                        // 슛을 포기하고 공을 돌린다 — 첫 시도에 쓴 시간만큼 줄어든 시계로 같은 공격 안에서 다시 공격. 전체 소요 시간 = 첫 시도 + 재공격
                        const sc0 = state.shotClock, gc0 = state.gameClock, pressFlag = state.pressActiveThisPossession;
                        state.shotClock = sc0 - firstTime; state.gameClock = gc0 - firstTime;
                        const second = c.rerun(state, { ...options, reAttack: true });
                        const secondTime = state.preSampledPossessionTime ?? 0;
                        state.shotClock = sc0; state.gameClock = gc0; state.pressActiveThisPossession = pressFlag;
                        state.preSampledPossessionTime = Math.min(gc0, firstTime + secondTime);
                        return end(second);
                    }
                }
            }
        }
    }

    const shotContext = calculateHitRate(
        actor, defender, defTeam,
        selectedPlayType, preferredZone,
        sliders, // Pass full sliders
        hitBonusSum,
        offTeam.acePlayerId,
        isBotchedSwitch, isSwitch,
        options?.minHitRate,
        state.possession === 'home',
        state.simSettings.homeAdvantage,
        options?.clutchContext,
        calcCoverage,
        screenerDefender,
        shotType,
        subZone,
        // [2026-10-30] 먼저 뛴 오픈 트레일러의 속공 3점은 풀업 수준 견제(이전 CatchShoot 1.0 — 트레일러가 풀업보다 낮았음)
        // [2026-11-11] 몰린 페이더웨이는 자리를 잡은 수비수 정면 — FORCED_FADE_CONTEST (헬프 킥아웃으로 슈터가 바뀌면 해당 없음)
        (transitionRole === 'trailer' && !helpKicked && preferredZone === '3PT') ? SIM_CONFIG.TRANSITION_SHOT.TRAILER_CONTEST
            : (forcedFade && !helpKicked) ? POST_MATCHUP.FORCED_FADE_CONTEST : undefined,
        // [2026-11-06] PnR 핸들러 본인 슛의 스크린 결과 — 드롭 풀업 보너스·헤지 감점 연동 (server 미러)
        (selectedPlayType === 'PnR_Handler' && !isKickout) ? handlerScreen : undefined,
        false,
        // [2026-11-16] 수비 의지 — 맡은 수비수가 놓아준 장면이면 견제 약화, 아니면 보정 배율 (client·server 미러)
        defenderLapse,
        openness
    );

    // --- BLOCK CALCULATION (모든 슛 대상, hitRate 판정 전) ---
    // [2026-11-13] 존별 성공률 보정 — 파울당하고 놓친 슛이 야투 시도에서 빠지는 기록 방식(B)에 맞춘 재보정 (5-16)
    {
        const zoneHitOffset = SIM_CONFIG.ZONE_HIT_OFFSET[preferredZone] ?? 0;
        if (zoneHitOffset) shotContext.rate = Math.max(0.01, Math.min(0.99, shotContext.rate + term('zoneOffset', zoneHitOffset)));
    }
    let isBlock = false;
    let finalDefender = defender;
    let isHelpBlock = false;

    if (!bFoul && defender && preferredZone) {
        const blkCfg = SIM_CONFIG.BLOCK;

        // A. Determine Base Probability by Zone
        let blockProb = 0;
        if (preferredZone === 'Rim') blockProb = blkCfg.BASE_RIM;
        else if (preferredZone === 'Paint') blockProb = blkCfg.BASE_PAINT;
        else if (preferredZone === 'Mid') blockProb = blkCfg.BASE_MID;
        else if (preferredZone === '3PT') blockProb = blkCfg.BASE_3PT;

        // B. Defender Attribute Modifiers (커브 기반)
        const defBlk = defender.attr.blk;
        const defVert = defender.attr.vertical;
        const defHeight = defender.attr.height;

        const blkBonus = interpolateCurve(defBlk, blkCfg.BLK_CURVE);
        const heightBonus = Math.max(0, (defHeight - 200) * blkCfg.HEIGHT_FACTOR);
        const vertBonus = Math.max(0, (defVert - 70) * blkCfg.VERT_FACTOR);

        blockProb += blkBonus + heightBonus + vertBonus;

        // C. ELITE THRESHOLD BONUSES (Blocker Archetypes — 조건부 발동)
        let archetypeBonus = 0;

        if (blkCfg.ENABLED) {
            // D-2. The Alien: Rim + Paint 존에서만 발동 (긴 팔로 영역 커버)
            if (defHeight >= 216 && defBlk >= 80 &&
                (preferredZone === 'Rim' || preferredZone === 'Paint')) {
                archetypeBonus = blkCfg.ARCHETYPE_ALIEN;
            }
            // D-3. Skywalker: Transition + Cut에서만 발동 (체이스다운/헬프사이드)
            else if (defVert >= 95 && defBlk >= 75 &&
                (selectedPlayType === 'Transition' || selectedPlayType === 'Cut')) {
                archetypeBonus = blkCfg.ARCHETYPE_SKYWALKER;
            }
            // [2026-10-25] D-4 Defensive Anchor(헬프 블락 ×2) 삭제 — 헬프 블락이 림 프로텍터 개입(F)으로 대체됨
        }

        blockProb += archetypeBonus;

        // D. 슈터 회피 (shotIq/키, Tyrant/Levitator/Ascendant, shotType 배율, 덩크 저항) — 개입 블락과 공용
        // [2026-10-25] PnR 커버리지 보정(드랍 +0.03 / 블리츠 −0.02)은 1차 수비수(PnR_Handler면 가드)에게 붙던 것을
        // RIM_PROTECTION 개입 확률(DROP_ENGAGE_BONUS / BLITZ_ENGAGE_PENALTY)로 이전 — 내려앉은/튀어나간 빅맨에게 귀속
        blockProb = applyShooterBlockResistance(blockProb, actor, preferredZone, shotType);
        // [2026-12-01] 3점 오픈 단계 — 수비수가 멀리 있는 슛은 막히지 않는다(단계의 견제 배율을 그대로 곱한다)
        if (openness) blockProb *= SIM_CONFIG.THREE_OPENNESS.CONTEST[openness];
        // [2026-12-03] 놓아준(제쳐진) 수비수 본인의 2점 슛 블락 확률 × LAPSE_BLOCK_MULT(0.3, 사용자 결정) — 견제에 남는 몫과 같은 배율이라 늦게 따라가서 쳐내는
        //   블락은 남는다. 3점은 위 오픈 단계가 이미 줄인다(와이드 오픈 × 0.15). 림 프로텍터의 개입 블락(F)은 그대로. 배율 1 = 이전 동작
        if (defenderLapse === true && !openness) blockProb *= SIM_CONFIG.DEFENSIVE_MOTOR.LAPSE_BLOCK_MULT;

        // E. Roll Primary Block
        if (rnd() < Math.max(0, blockProb)) {
            isBlock = true;
        }
        // F. [2026-10-25] 림 프로텍터 개입 블락 (기존 헬프 블락 대체) — 개입 판정은 2.6에서 끝남, 여기선 블락 여부만
        else if (rimProtector) {
            const rpCfg = SIM_CONFIG.RIM_PROTECTION;
            let protectProb = interpolateCurve(rimProtector.attr.blk, rpCfg.BLK_CURVE)
                + Math.max(0, (rimProtector.attr.height - 200) * blkCfg.HEIGHT_FACTOR)
                + Math.max(0, (rimProtector.attr.vertical - 70) * blkCfg.VERT_FACTOR);
            if (preferredZone === 'Paint') protectProb *= rpCfg.PAINT_MULT;
            protectProb = applyShooterBlockResistance(protectProb, actor, preferredZone, shotType);
            if (rnd() < Math.max(0, protectProb)) {
                isBlock = true;
                finalDefender = rimProtector;
                isHelpBlock = true;
            }
        }
    }
    // --- BLOCK CALCULATION END ---

    // Hit/Miss 판정 (블락 성공 시 강제 미스)
    const isScore = isBlock ? false : rnd() < shotContext.rate * (bFoul ? factor('and1Make', SIM_CONFIG.SHOOTING_FOUL.AND1_MAKE_FACTOR) : 1);
    commitShotLedger(shotContext.rate, () => ({ player: actor.playerName, team: offTeam.id, defender: defender?.playerName, zone: preferredZone, subZone, shotType, playType: selectedPlayType,
        quarter: state.quarter, gameClock: state.gameClock, blocked: isBlock, made: isScore, foul: !!bFoul, openness,
        fouler: bFoul?.defender?.playerName, foulRole: !bFoul ? undefined : bFoul.defender === rimProtector ? 'protector' : bFoul.isHelpPlay ? 'help' : 'primary', isZone, isSwitch, isBotchedSwitch, pnrCoverage, lapse: defenderLapse === true, reachBeaten: c.reachBeaten === true, helpBlock: isHelpBlock, protector: rimProtector?.playerName, screenerDef: c.screenerDefender?.playerName,
        helper: c.helpAttempted ? c.helpDefender?.playerName : undefined, helpOk: c.helpSuccess === true, helpKick: helpKicked === true }));
    if (bFoul && !isScore) return end(bFoul);   // 파울당하고 놓친 슛 = 자유투(야투 시도 아님)
    if (bFoul) finalDefender = bFoul.defender ?? finalDefender;

    // And-1: 득점 성공 + 슈팅 파울 동시 발생 (전 존, shotType별 배율)
    // [2026-11-13] 앤드원 = 보류된 슈팅 파울 + 슛 성공. 성공 후 따로 굴리던 확률(AND1_BASE_*·AND1_CURVE_SCALE)은 폐지 —
    //   앤드원 비중이 성공률에서 자연히 나온다(실제 파울의 19~26%, 5-15)
    const isAndOne = isScore && !!bFoul;

    // Miss path (블락 or 일반 미스)
    if (!isScore) {
        // [2026-07-31] TEAM_REB_RATE_FG(팀 리바운드 확률) 제거 — 실제 NBA의 팀 리바운드는
        // 아웃오브바운즈/루스볼파울/쿼터종료/FT바이올레이션 등 구체적 상황에 결부되는데, 이 엔진엔
        // 그 상황들이 하나도 시뮬레이션 안 돼 있어 그냥 모든 미스에 무조건 걸리는 확률 주사위였고,
        // 개인은 물론 팀 합계에도 전혀 반영되지 않아 리바운드가 통째로 증발하는 버그였음(실측
        // 팀 REB 부족분의 대부분을 이걸로 설명). 미스가 나면 항상 개인에게 배정하도록 단순화.
        const reb = resolveRebound(state.home, state.away, actor.playerId,
            isZone ? (defTeam.tactics.sliders.zoneUsage - 5) * SIM_CONFIG.ZONE_DEFENSE.ORB_PER_LEVEL : 0);

        return end({
            type: 'miss',
            offTeam, defTeam,
            actor,
            defender: finalDefender,
            rebounder: reb.player,
            reboundType: reb.type,
            points: 0,
            zone: preferredZone,
            playType: selectedPlayType,
            shotType,
            isBlock,
            isAndOne: false,
            matchupEffect: shotContext.matchupEffect,
            isAceTarget: shotContext.isAceTarget,
            isSwitch,
            isMismatch: shotContext.isMismatch,
            pnrCoverage: pnrCoverage !== 'none' ? pnrCoverage : undefined,
            subZone, isZone,
            helpDefenderId,
            isHelpPlay: isHelpBlock,
            statPasser: secondaryActor, isKickout, isHelpKickout: helpKicked, transitionRole: helpKicked ? undefined : transitionRole,
            screenResult: screen.result,
        });
    }

    const points = preferredZone === '3PT' ? 3 : 2;
    return end({
        type: 'score', offTeam, defTeam, actor, assister: secondaryActor, defender: finalDefender, points, zone: preferredZone, playType: selectedPlayType, shotType, isAndOne, matchupEffect: shotContext.matchupEffect, isAceTarget: shotContext.isAceTarget, isSwitch, isMismatch: shotContext.isMismatch, isBotchedSwitch,
        pnrCoverage: pnrCoverage !== 'none' ? pnrCoverage : undefined,
        subZone, isZone,
        helpDefenderId,
        statPasser: secondaryActor, isKickout, isHelpKickout: helpKicked, transitionRole: helpKicked ? undefined : transitionRole,
        screenResult: screen.result,
    });
}
