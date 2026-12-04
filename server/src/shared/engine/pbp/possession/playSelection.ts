// AUTO-GENERATED from services/game/engine/pbp/possession/playSelection.ts — do not edit. Change the client file, then run: node engine-check/mirror.mjs --write
// 포세션 1단계 — 플레이 결정.
// [2026-12-01] possessionHandler.ts에서 옮김(R3, docs/plan/engine-refactor-plan.md). 내용은 그대로다.
import type { PlayType } from '../../../types.ts';
import type { LivePlayer } from '../pbpTypes.ts';
import { SIM_CONFIG } from '../../../game/config/constants.ts';
import { rnd } from '../../../utils/engineRng.ts';
import { computePlayTypeWeights } from '../../../game/config/playTypeProfiles.ts';
import { getTopPlayerGravity } from '../usageSystem.ts';
import { isoCreationScore, pnrCreationScore, postCreationScore, transitionEntryFreqMult, resolvePlayAction } from '../playTypes.ts';
import { end, next } from './stage.ts';
import type { PossessionInput } from './stage.ts';

/** 1. 플레이 결정 — 풋백·하프코트 가중치·속공 판정 → 슈터·패서·슛 위치·슛 종류 */
export function selectPlay(c: PossessionInput) {
    const { state, options } = c;
    state.preSampledPossessionTime = undefined;
    // [2026-11-16] reAttack = 슛을 포기하고 같은 공격 안에서 다시 시작한 공격(아래 SHOT_DECLINE) — 속공·프레스·풋백 없이 하프코트 플레이를 다시 고른다 (server 미러 동일)
    const reAttack = options?.reAttack === true;
    if (!reAttack) state.pressActiveThisPossession = false;
    const offTeam = state.possession === 'home' ? state.home : state.away;
    const defTeam = state.possession === 'home' ? state.away : state.home;

    // [Debug] onCourt 상태 진단
    if (offTeam.onCourt.length !== 5 || defTeam.onCourt.length !== 5) {
        console.error('[PBP DEBUG] onCourt size mismatch!', {
            offTeamId: offTeam.id, offCount: offTeam.onCourt.length,
            defTeamId: defTeam.id, defCount: defTeam.onCourt.length,
            quarter: state.quarter, gameClock: state.gameClock,
        });
    }
    if (offTeam.onCourt.some(p => !p) || defTeam.onCourt.some(p => !p)) {
        console.error('[PBP DEBUG] onCourt has undefined entry — skipping possession as turnover', {
            offUndefined: offTeam.onCourt.map((p, i) => !p ? i : null).filter(i => i !== null),
            defUndefined: defTeam.onCourt.map((p, i) => !p ? i : null).filter(i => i !== null),
        });
        const safeBallHandler = offTeam.onCourt.find(p => !!p);
        if (!safeBallHandler) return end(null as any);
        return end({
            type: 'turnover' as const,
            offTeam, defTeam,
            actor: safeBallHandler,
            defender: defTeam.onCourt.find(p => !!p) ?? safeBallHandler,
            points: 0, isAndOne: false,
            playType: 'Iso' as const, isSwitch: false, isZone: false,
        });
    }

    const sliders = offTeam.tactics.sliders;

    // 1. Play Selection based on Sliders
    let selectedPlayType: PlayType = 'Iso';
    let isSecondChance = false;

    // [2026-10-07] shotClock===14는 플래그런트 후에도 설정되므로 "직전 진입이 오펜시브 리바운드"인 경우에만 풋백 후보
    // [2026-11-04] 풋백 = 근거리 공격 리바운드를 잡은 리바운더의 즉시 슛 (server 미러 참조, SIM_CONFIG.PUTBACK).
    //   장거리 리바운드는 공격 재세팅(일반 하프코트 플레이). 리바운더가 코트에 없으면(부상·퇴장 교체) 풋백 없음.
    //   이전: 0.15 + offReb×0.02 확률, 슈터는 코트 5명 중 새로 뽑음.
    let putbackActor: LivePlayer | undefined;
    if (!reAttack && state.lastEntryWasOffReb === true && state.shotClock === 14 && state.gameClock < 720 && state.lastOffRebClose) {
        const rebounder = offTeam.onCourt.find(p => p.playerId === state.lastOffRebounderId);
        const pbCfg = SIM_CONFIG.PUTBACK;
        const putbackChance = pbCfg.CHANCE + (sliders.offReb - 5) * pbCfg.CHANCE_PER_SLIDER;
        if (rebounder && rnd() < putbackChance) {
            selectedPlayType = 'Putback';
            isSecondChance = true;
            putbackActor = rebounder;
        }
    }

    // [2026-11-05] 피리어드 막판(endOfPeriodShot) — liveEngine이 고정한 플레이(백코트 5~6초 = Transition, 프런트코트 ≤2초 = CatchShoot) (server 미러 참조)
    if (state.forcedPlayType && !isSecondChance) {
        selectedPlayType = state.forcedPlayType;
        isSecondChance = true;   // 아래 가중치·속공 판정 건너뜀
    }

    if (!isSecondChance) {
        // 3개 추상 슬라이더(insideOut/pnrFreq/ballMovement) → 10개 하프코트 플레이타입 가중치 산출
        // [2026-11-08] 세션 시대 프리셋(simSettings.playTypeEra, 미지정 = 2020s)이 슬라이더 5의 기본 비율을 정함
        const weights = computePlayTypeWeights(sliders, state.simSettings?.playTypeEra);

        // Star Gravity: 1옵션의 공격력이 높을수록 Hero 플레이 비중 증가
        // 현실 NBA에서 에이스가 코트에 있으면 팀 전술 자체가 스타 중심으로 변하는 것을 반영
        // [2026-07-28] usageSystem.ts의 calculateScoringGravity()에서 mentality/fatigueFactor를
        // 제거하면서 gravity 스케일이 소폭 변경됨(condition=100 기준 실측 비율 평균 0.965) → 임계값도
        // 65에서 63으로 재조정. 참고: gravity가 더 이상 체력에 따라 하락하지 않으므로, 지친 에이스도
        // 경기 후반까지 Star Gravity 보정이 유지됨(의도된 동작 — 볼 소유는 유지, 적중률만 하락).
        const topGravity = getTopPlayerGravity(offTeam);
        const gravityBoost = Math.min(0.30, Math.max(0, (topGravity - 63) * 0.015));
        // gravity 90 → min(0.30, 0.405) = 0.30 → Hero 30% 증가
        // gravity 78 → 0.225 → Hero 22.5% 증가
        // gravity 63 이하 → 0 (벤치 유닛은 시스템 플레이 유지)
        // [2026-11-13] 라인업 기반 아이솔 빈도 — 코트 위 최고 아이솔 점수(아이솔 슈터 선정과 같은 점수)로 배율을 정한다.
        //   이전 gravityBoost는 그라비티 83에서 상한(+30%)에 닿아 벤치 라인업도 스타 라인업과 같은 빈도였다.
        //   AVG_MULT·REF = 리그 평균 배율이 이전 상한(1.30)과 같아지도록 맞춘 값 (docs/plan/shooter-selection-plan.md 5-11, client·server 미러)
        const lfCfg = SIM_CONFIG.LINEUP_PLAY_FREQ;
        const lineupMult = (top: number, c: { REF: number; POW: number }) =>
            Math.max(lfCfg.MIN, Math.min(lfCfg.MAX, lfCfg.AVG_MULT * Math.pow(Math.max(0.5, top - lfCfg.BASE) / (c.REF - lfCfg.BASE), c.POW)));
        weights['Iso'] *= lineupMult(Math.max(...offTeam.onCourt.map(isoCreationScore)), lfCfg.ISO);
        // [2026-11-13] 라인업 기반 PnR 핸들러 빈도 — 코트 위 최고 PnR 핸들러 점수(선정과 같은 점수) (5-12)
        weights['PnR_Handler'] *= lineupMult(Math.max(...offTeam.onCourt.map(pnrCreationScore)), lfCfg.PNR);

        // [2026-09-10] 핸들러 그라비티가 높을수록 PnR_Roll/Pop(자동으로 롤러/팝퍼에게 넘어가는 비중)을
        // 부분적으로 줄임 — "에이스가 스스로 마무리하는 비중이 느는 만큼, 자동으로 롤러에게 넘어가는
        // 비중은 준다"는 의도. 완전 제거가 아니라 절반만 감쇄(최대 15%) — 좋은 롤/랍 위협은 에이스가
        // 있어도 그 자체로 유효한 무기라 0으로는 안 만듦. 단독 적용 시 1옵션 FGA 역전율 43.6%→38.3%,
        // 스타 배율(STAR_USAGE_WEIGHTS)과 조합 시 31.6%까지 확인(docs/history/dev-log.md 참고).
        const PNR_ROLL_STAR_DAMPEN = 0.5;
        weights['PnR_Roll'] *= (1 - gravityBoost * PNR_ROLL_STAR_DAMPEN);
        weights['PnR_Pop'] *= (1 - gravityBoost * PNR_ROLL_STAR_DAMPEN);

        // [2026-09-10] PostUp 빈도를 gravityBoost(포지션 무관 팀 최고 그라비티 — 순수 3점 슈터라도
        // 그라비티만 높으면 발동)가 아니라, 로스터 내 실제 postScorer 최댓값(포지션 무관)으로 보정.
        // "포스트업 스킬과 무관한 신호로 포스트업 빈도가 움직인다"는 문제 해결(docs/history/dev-log.md 참고).
        // [2026-11-17] 라인업 기반 포스트업 빈도(사용자 결정) — 아이솔·PnR과 같은 식(lineupMult)을 포스트업에도 쓴다:
        //   코트 위 최고 포스트 득점 점수(포스트업 슈터 선정과 같은 점수, postCreationScore)로 배율을 정한다 → 0.3~2.5배.
        //   이전(아래 선형식)은 최고 포스트 위협이 누구든 0.5~1.5배라, 엘리트 포스트 득점원이 있어도 공격이 아이솔·PnR 창출자 쪽으로 쏠렸다
        //   (샤킬 오닐 15.9점·빈스 카터 24점 같은 팀). LINEUP_PLAY_FREQ.POST.ENABLED false = 이전 동작 그대로 (client·server 미러)
        const postThreatMod = lfCfg.POST.ENABLED
            ? lineupMult(Math.max(...offTeam.onCourt.map(postCreationScore)), lfCfg.POST)
            : Math.max(0.5, Math.min(1.5, 0.5 + (Math.max(...offTeam.onCourt.map(p => p.archetypes.postScorer)) - 40) / 60));
        // (이전 선형식의 눈금: postScorer 40 이하 → ×0.5, 70 → ×1.0, 100 → ×1.5)
        weights['PostUp'] *= postThreatMod;

        // [2026-07-30] Playmaking Gravity: 스코어링 그래비티와 별개로, 팀 최고 플레이메이커
        // (포지션 무관)의 handler 아키타입이 높을수록 어시스트형 플레이 비중 증가. 요키치처럼
        // 스코어러+패서를 겸비한 선수는 Star Gravity(Iso/PnR_Handler)와 이 부스트(PnR_Roll/
        // CatchShoot/Handoff/Cut/OffBallScreen)를 동시에 받아 "본인 득점"과 "동료를 살리는 플레이"
        // 둘 다 늘어남 — 기존엔 스코어링 그래비티만 있어서 최고의 패서이자 스코어러인 선수 본인의
        // 어시스트 기회를 스스로 깎아먹는 역설이 있었음. PnR_Pop은 제외 — 3점 슈팅 자격(popper)과
        // 무관한 부스트라 팀에 스트레치 빅이 없어도 억지로 낮은 확률 3점을 늘리는 부작용이 있음.
        const topPlaymakingGravity = Math.max(...offTeam.onCourt.map(p => p.archetypes.handler));
        const playmakingBoost = Math.min(0.30, Math.max(0, (topPlaymakingGravity - 70) * 0.02));
        weights['PnR_Roll'] *= (1 + playmakingBoost);
        weights['CatchShoot'] *= (1 + playmakingBoost);
        weights['Handoff'] *= (1 + playmakingBoost);
        weights['Cut'] *= (1 + playmakingBoost * 0.7);
        weights['OffBallScreen'] *= (1 + playmakingBoost * 0.7);

        // Clutch Play Selection: 경기 상황에 따른 전술 보정
        const cc = options?.clutchContext;
        if (cc?.isClutch) {
            const isOffTrailing = (state.possession === 'home' && cc.trailingTeamSide === 'home') ||
                                  (state.possession === 'away' && cc.trailingTeamSide === 'away');
            const isOffLeading = cc.trailingTeamSide !== null && !isOffTrailing;

            if (isOffTrailing && cc.scoreDiff >= 3) {
                // 뒤지는 팀: 3점 비중 대폭 증가, 포스트업 감소
                weights['CatchShoot'] *= (1 + cc.desperation * 0.8);
                weights['PnR_Pop'] *= (1 + cc.desperation * 0.5);
                weights['PostUp'] *= (1 - cc.desperation * 0.4);
                weights['Cut'] *= (1 - cc.desperation * 0.3);
            } else if (isOffLeading) {
                // 이기는 팀: Iso/PostUp 비중 증가 (시간 소비 목적)
                weights['Iso'] *= (1 + cc.desperation * 0.5);
                weights['PostUp'] *= (1 + cc.desperation * 0.4);
                weights['CatchShoot'] *= (1 - cc.desperation * 0.3);
                weights['Transition'] = 0; // 속공 자제
            }
        }

        // Add Transition chance based on Pace
        // Pace 10 -> High transition
        // [New 2026-07] defReb 속공 트레이드오프 A — 방금 우리 팀 수비 리바운드로 얻은 공격권일 때만,
        // 우리 defReb가 5 미만이면 그만큼 리바운드에 인원을 덜 투입하고 먼저 뛰쳐나간 것으로 간주
        const drtCfg = SIM_CONFIG.DEF_REB_TRANSITION;
        const defRebFreqBonus = (state.lastEntryWasDefReb && sliders.defReb < drtCfg.FREQ_THRESHOLD)
            ? (drtCfg.FREQ_THRESHOLD - sliders.defReb) * drtCfg.FREQ_BONUS_PER_LEVEL
            : 0;
        // [2026-10-24] 라이브볼 스틸 직후 — 수비가 정돈되기 전이라 속공으로 이어질 확률 가산
        const stealFreqBonus = (SIM_CONFIG.STEAL_TRANSITION.ENABLED && state.lastEntryWasSteal) ? SIM_CONFIG.STEAL_TRANSITION.FREQ_BONUS : 0;
        // [2026-10-25] pace 속공 확률을 공격권 진입 방식에 따라 배율(SIM_CONFIG.TRANSITION_ENTRY) — 이전엔 상대 득점·자유투 직후에도 동일
        const teCfg = SIM_CONFIG.TRANSITION_ENTRY;
        // [2026-11-04] 세트 인바운드(쿼터 시작·타임아웃·비보너스 파울·테크니컬·플래그런트 후)는 수비가 정돈된 상태 — 속공 없음 (server 미러 참조)
        const entryMult = !teCfg.ENABLED ? 1
            : state.inbound ? 0
            : state.lastEntryWasSteal ? teCfg.STEAL_MULT
            : state.lastEntryWasDefReb ? teCfg.DEF_REB_MULT
            : state.lastEntryWasOffReb ? teCfg.OFF_REB_MULT
            : teCfg.DEAD_BALL_MULT;
        // [2026-10-28] 진입 선수(수비 리바운더·스틸러)가 그랩 앤 고면 배율↑, 아웃렛이면 그 선수 패스 능력에 따라 ±(SIM_CONFIG.TRANSITION_FLOW)
        const trEntryForFreq = (SIM_CONFIG.TRANSITION_FLOW.ENABLED && (state.lastEntryWasDefReb || state.lastEntryWasSteal) && state.lastEntryPlayerId)
            ? offTeam.onCourt.find(p => p.playerId === state.lastEntryPlayerId) : undefined;
        const outletFreqMult = trEntryForFreq ? transitionEntryFreqMult(offTeam.onCourt, trEntryForFreq) : 1;
        // [2026-11-05] 4Q·연장 5분 이내 1~10점 리드 팀은 시간을 끄는 중 — 속공 시도 안 함 (server 미러 참조).
        //   위 클러치 가중치의 weights['Transition'] = 0은 이 무작위 판정을 거치지 않아 효과가 없었다(속공 + 시간 끌기 = 20초짜리 속공).
        const milkCfg = SIM_CONFIG.CLOCK_MGMT.MILK;
        const offLead = state.possession === 'home' ? state.home.score - state.away.score : state.away.score - state.home.score;
        const isMilking = state.quarter >= 4 && state.gameClock <= milkCfg.CLOCK && offLead >= 1 && offLead <= milkCfg.MAX_LEAD;
        if (!reAttack && !isMilking && rnd() < (sliders.pace * 0.03 * entryMult + defRebFreqBonus + stealFreqBonus) * outletFreqMult) {
             selectedPlayType = 'Transition';
        } else {
            // Weighted Random Choice
            const totalW = Object.values(weights).reduce((a, b) => a + b, 0);
            let r = rnd() * totalW;
            for (const [pt, w] of Object.entries(weights)) {
                r -= w;
                if (r <= 0) {
                    selectedPlayType = pt as PlayType;
                    break;
                }
            }
        }
    }

    // [2026-10-28] 속공이면 진입 선수(수비 리바운더·스틸러)와 진입 방식을 넘김
    const trEntryPlayer = (selectedPlayType === 'Transition' && (state.lastEntryWasDefReb || state.lastEntryWasSteal) && state.lastEntryPlayerId)
        ? offTeam.onCourt.find(p => p.playerId === state.lastEntryPlayerId) : undefined;
    const playCtx = resolvePlayAction(offTeam, selectedPlayType, sliders, undefined,
        selectedPlayType === 'Transition'
            ? { entryPlayer: trEntryPlayer, entry: state.lastEntryWasDefReb ? 'defReb' : state.lastEntryWasSteal ? 'steal' : 'other' }
            : undefined,
        putbackActor);
    // [2026-10-24] let — 블리츠 패스아웃 시 수신자 컨텍스트로 교체
    let { actor, secondaryActor, preferredZone, bonusHitRate, shotType, isKickout } = playCtx;
    const { screener, transitionRole } = playCtx;
    let drivers: LivePlayer[] | undefined = playCtx.drivers;   // [2026-11-15] DRFD 집계용(블리츠 패스아웃이면 아래에서 비운다)
    const isActorAce = actor.playerId === offTeam.acePlayerId;
    return next(Object.assign(c, { reAttack, offTeam, defTeam, sliders, selectedPlayType, playCtx, actor, secondaryActor, preferredZone, bonusHitRate, shotType, isKickout, screener, transitionRole, drivers, isActorAce }));
}
