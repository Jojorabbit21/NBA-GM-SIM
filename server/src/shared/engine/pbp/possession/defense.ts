// AUTO-GENERATED from services/game/engine/pbp/possession/defense.ts — do not edit. Change the client file, then run: node engine-check/mirror.mjs --write
// 포세션 2단계 — 수비 결정.
// [2026-12-01] possessionHandler.ts에서 옮김(R3, docs/plan/engine-refactor-plan.md). 내용은 그대로다.
import type { TeamState, LivePlayer } from '../pbpTypes.ts';
import { buildMatchupTable } from '../matchupAssign.ts';
import type { MatchupTable } from '../matchupAssign.ts';
import type { PlayType } from '../../../types.ts';
import { rnd } from '../../../utils/engineRng.ts';
import { SIM_CONFIG } from '../../../game/config/constants.ts';
import { finishPostUp } from '../playTypes.ts';
import { computePostBattle, postZoneMult, forcedFadeawayProb } from '../postMatchup.ts';
import { pnrDefenseOf } from '../playerInstructions.ts';
import type { PostBattle } from '../postMatchup.ts';
import { end, next } from './stage.ts';
import type { PnrCoverage, StageCtx } from './stage.ts';
import type { selectPlay } from './playSelection.ts';

/**
 * Identify Defender using Sliders
 */
export function identifyDefender(
    defTeam: TeamState,
    matchupTable: MatchupTable,  // [2026-11-11] 매치업 배정 표 (matchupAssign.ts, server 미러 동일)
    actor: LivePlayer,
    secondaryActor: LivePlayer | undefined,
    playType: PlayType,
    isActorAce: boolean,
    targetZone: 'Rim' | 'Paint' | 'Mid' | '3PT',
    isZone: boolean,  // Pre-calculated in simulatePossession (probabilistic: zoneFreq*0.08)
    screener?: LivePlayer  // OffBallScreen: 스크리너 (수비 스위치 기준)
): { defender: LivePlayer | undefined, isSwitch: boolean, isBotchedSwitch: boolean, pnrCoverage: PnrCoverage, screenerDefender?: LivePlayer } {

    const sliders = defTeam.tactics.sliders;

    if (isZone) {
        // [New] 존 디펜스에서 PnR은 항상 Drop 커버리지 — 센터/PF 앵커가 골밑에 고정되어 있어
        // 스크린을 따라 나올 수 없음 (hedge/blitz는 맨투맨 전용 개념)
        const isPnrPlay = ['PnR_Handler', 'PnR_Roll', 'PnR_Pop'].includes(playType);
        const screenPlayer = screener || secondaryActor;

        // Funnel inside shots to Bigs
        // [2026-09-10] 빅맨 파울 트러블 조사 후속 조치 — "코트에 C가 있으면 무조건 C, 없으면
        // PF" 고정 배정을 intDef^2 가중 확률로 교체. 기존 방식은 실측(포지션 고정 비교)에서
        // 센터 PF/36이 4.1인데 PF는 2.0으로 2배 이상 벌어졌지만, 그 격차가 수비력 차이가
        // 아니라 순전히 "센터면 무조건 앵커"라는 포지션 규칙 때문임을 확인(같은 intDef 구간
        // 안에서 C/PF 격차가 거의 사라지는 걸로 검증) — 그래서 포지션 대신 실제 intDef로
        // 앵커를 뽑도록 교체. SF도 대상에 포함하되(신장상 SF가 PF보다 큰 경우가 실제로
        // 존재 — height 실측: SF 최고 211cm vs PF 평균 204cm) 골밑 앵커 전담엔 원래 덜
        // 적합하므로 가중치를 절반으로 다운웨이트(SF만 ×0.5). 1230경기 검증: 센터 PF/36
        // 4.08→2.96, PF 2.02→2.90(거의 동률로 수렴), SF 1.32→1.75(과도하지 않은 수준으로만
        // 분담), 엘리트 가드/윙 PPG도 20.55(플레이타입 재조정 후)에서 20.47로 유지.
        if (targetZone === 'Rim' || targetZone === 'Paint') {
            const bigsOnCourt = defTeam.onCourt.filter(p => p.position === 'C' || p.position === 'PF' || p.position === 'SF');
            let anchor: LivePlayer | undefined;
            if (bigsOnCourt.length === 1) {
                anchor = bigsOnCourt[0];
            } else if (bigsOnCourt.length > 1) {
                const weights = bigsOnCourt.map(p => Math.pow(Math.max(1, p.attr.intDef), 2) * (p.position === 'SF' ? 0.5 : 1.0));
                const total = weights.reduce((a, b) => a + b, 0);
                let r = rnd() * total;
                anchor = bigsOnCourt[bigsOnCourt.length - 1];
                for (let i = 0; i < bigsOnCourt.length; i++) {
                    r -= weights[i];
                    if (r <= 0) { anchor = bigsOnCourt[i]; break; }
                }
            }
            if (anchor) {
                if (isPnrPlay) {
                    // 앵커 자신이 곧 스크리너 수비수(드롭 상태) — 롤맨도 이 앵커가 커버
                    return { defender: anchor, isSwitch: false, isBotchedSwitch: false, pnrCoverage: 'drop', screenerDefender: anchor };
                }
                return { defender: anchor, isSwitch: false, isBotchedSwitch: false, pnrCoverage: 'none' };
            }
        }

        if (isPnrPlay) {
            // Mid/3PT PnR 슛: 핸들러/팝퍼는 정상 포지션 매칭, 커버리지만 Drop 고정
            let zoneDefender = defTeam.onCourt.find(p => p.position === actor.position);
            if (!zoneDefender && defTeam.onCourt.length > 0) {
                zoneDefender = defTeam.onCourt[Math.floor(rnd() * defTeam.onCourt.length)];
            }
            const screenerDef = (screenPlayer && defTeam.onCourt.find(p => p.position === screenPlayer.position))
                || defTeam.onCourt.find(p => p.position === 'C')
                || defTeam.onCourt.find(p => p.position === 'PF');
            return { defender: zoneDefender, isSwitch: false, isBotchedSwitch: false, pnrCoverage: 'drop', screenerDefender: screenerDef || undefined };
        }
    }

    // 1. Ace Stopper Logic (If explicitly set in Tactics, still respected)
    if (isActorAce && defTeam.tactics.stopperId && !isZone) {
        const stopper = defTeam.onCourt.find(p => p.playerId === defTeam.tactics.stopperId);
        if (stopper) return { defender: stopper, isSwitch: false, isBotchedSwitch: false, pnrCoverage: 'none' };
    }

    // 2. Default Defender — [2026-11-11] 매치업 배정 표(기본 = 같은 슬롯, 대인방어는 상대 1옵션 배정 반영) (server 미러 동일)
    //    이전: defTeam.onCourt.find(p => p.position === actor.position)
    let defender = matchupTable.get(actor.playerId);
    if (!defender && defTeam.onCourt.length > 0) {
        defender = defTeam.onCourt[Math.floor(rnd() * defTeam.onCourt.length)];
    }
    // [Debug] 수비수를 찾지 못한 경우 진단 로그
    if (!defender) {
        console.error('[PBP DEBUG] identifyDefender: defender undefined!', {
            onCourtLength: defTeam.onCourt.length,
            actorPosition: actor.position,
            teamId: defTeam.id,
        });
        // 최후의 fallback: 코트에 아무나 (비어있으면 undefined 반환)
        defender = defTeam.onCourt.length > 0 ? defTeam.onCourt[0] : undefined;
    }

    // 2.5 PostUp Cross-Match — PostUp은 스크린이 없어 3번 스위치 로직 대상이 아니라서, actor가 C일
    // 때 상대 C가 100% 고정으로 막아왔음(전가 메커니즘 0%). 실제 NBA는 약측 프론트/더블로 PF가
    // 일부 분담 — BASE 하한 + helpDef 슬라이더 가산(HELP_DEFENSE와 동일 패턴, 슬라이더=1이어도
    // 하한은 항상 적용되어 "헬프디펜스 안 쓰는 팀은 전가가 0"인 문제가 재발하지 않도록 설계.
    if (playType === 'PostUp' && !isZone && defender && defender.position === 'C') {
        const crossCfg = SIM_CONFIG.POST_CROSS_MATCH;
        const crossMatchChance = crossCfg.BASE + (sliders.helpDef - 1) * crossCfg.PER_LEVEL;
        if (rnd() < crossMatchChance) {
            const crossDef = defTeam.onCourt.find(p => p.position === 'PF' && p.playerId !== defender!.playerId);
            if (crossDef) {
                return { defender: crossDef, isSwitch: true, isBotchedSwitch: false, pnrCoverage: 'none' };
            }
        }
    }

    // 3. Switch Logic
    // Driven by 'switchFreq' slider (1-10)
    // 1 = 5%, 5 = 25%, 10 = 50% base switch chance on screens
    const isScreenPlay = ['PnR_Handler', 'PnR_Roll', 'PnR_Pop', 'Handoff', 'OffBallScreen'].includes(playType);

    // OffBallScreen: screener의 포지션으로 수비수 탐색, 나머지: secondaryActor 사용
    const screenPlayer = screener || secondaryActor;

    if (isScreenPlay && !isZone && screenPlayer) {
        // [2026-07-30] PnR_Roll 전용 스위치 하한 — tacticGenerator.ts에서 엘리트 림프로텍터
        // 보유팀은 switchFreq가 5로 캡핑됨(전략적으로 합리적, 캡 자체는 유지). 다만 그 결과
        // PnR_Roll에서 롤러(대개 C)를 대신 막아줄 전가 확률도 덩달아 최대 25%로 묶여버려,
        // switchFreq를 그보다도 낮게 잡은 보수적인 팀은 전가가 더 적어짐 — PnR_Roll에 한해서만
        // 하한을 둬서 다른 스크린 플레이(Handoff/OffBallScreen/PnR_Handler/PnR_Pop)에는
        // 영향 없이 파울트러블과 직결된 이 플레이타입만 최소 전가를 보장.
        const switchChance = playType === 'PnR_Roll'
            ? Math.max(sliders.switchFreq * 0.05, SIM_CONFIG.PNR_ROLL_SWITCH_MIN)
            : sliders.switchFreq * 0.05;

        if (rnd() < switchChance) {
            // Find screener's defender
            // [2026-11-11] 스크리너의 수비수 = 매치업 배정 표 (이전: 같은 슬롯 조회)
            let switchDef = matchupTable.get(screenPlayer.playerId);
            if (!switchDef) switchDef = defTeam.onCourt.find(p => p.playerId !== defender!.playerId);

            if (switchDef) {
                // [2026-10-27] Botched Switch — helpDef 연동 제거, 고정 확률 (HELP_DEFENSE.SWITCH_CONFUSION)
                const confusionChance = SIM_CONFIG.HELP_DEFENSE.SWITCH_CONFUSION;
                const isBotched = rnd() < confusionChance;

                return { defender: switchDef, isSwitch: true, isBotchedSwitch: isBotched, pnrCoverage: 'none' };
            }
        }

        // 4. PnR Coverage (스위치 실패 시, PnR 플레이에서만)
        const isPnrPlay = ['PnR_Handler', 'PnR_Roll', 'PnR_Pop'].includes(playType);
        if (isPnrPlay) {
            // 빅맨(스크리너 수비수) 식별
            // [2026-11-11] 스크리너의 수비수 = 매치업 배정 표 (이전: 같은 슬롯 조회), 없으면 C → PF
            const screenerDef = matchupTable.get(screenPlayer.playerId)
                             || defTeam.onCourt.find(p => p.position === 'C')
                             || defTeam.onCourt.find(p => p.position === 'PF');

            // [2026-12-04] 선수 지침 픽앤롤 수비 — 스크리너의 수비수에게 지침이 있으면 팀 설정 대신 그 선수의 설정으로 뽑는다(playerInstructions.ts).
            //   스크리너의 수비수를 먼저 찾도록 순서만 바꿨다(그 사이에 난수 없음 → 지침이 없으면 이전과 같은 결과)
            const pnrDef = pnrDefenseOf(defTeam, screenerDef || undefined);
            const dist = SIM_CONFIG.PNR_COVERAGE.DIST[pnrDef] || SIM_CONFIG.PNR_COVERAGE.DIST[1];
            const [dropPct, hedgePct] = dist;

            const roll = rnd();
            let coverage: PnrCoverage;
            if (roll < dropPct) coverage = 'drop';
            else if (roll < dropPct + hedgePct) coverage = 'hedge';
            else coverage = 'blitz';

            return { defender, isSwitch: false, isBotchedSwitch: false, pnrCoverage: coverage, screenerDefender: screenerDef || undefined };
        }
    }

    return { defender, isSwitch: false, isBotchedSwitch: false, pnrCoverage: 'none' };
}

/** 2. 수비 결정 — 지역방어 판정, 매치업 배정 표, 수비수(스위치·커버리지), 포스트 대결 */
export function decideDefense(c: StageCtx<typeof selectPlay>) {
    const { state, offTeam, defTeam, sliders, selectedPlayType, playCtx, actor, secondaryActor, screener, isActorAce } = c;
    let { preferredZone, shotType } = c;
    // 2. Identify Defender
    // zoneFreq=1: 8% 발동, zoneFreq=5: 40%, zoneFreq=10: 80%
    const zoneRoll = rnd() < defTeam.tactics.sliders.zoneFreq * 0.08;
    // [2026-12-02] 속공은 수비가 자리 잡기 전이라 지역방어가 서지 않는다 (SIM_CONFIG.ZONE_DEFENSE.SKIP_TRANSITION)
    const isZone = zoneRoll && !(SIM_CONFIG.ZONE_DEFENSE.SKIP_TRANSITION && selectedPlayType === 'Transition');
    // [2026-11-11] 포스트업 매치업 (postMatchup.ts) — 본인 마무리 포스트업은 위치가 미정(postPending)으로 온다.
    // 지역방어는 위치가 수비수(골밑 앵커/포지션)를 정하므로 이전처럼 위치를 먼저 정한다(대결 없음). (server 미러 참조)
    if (playCtx.postPending && isZone) {
        ({ zone: preferredZone, shotType } = finishPostUp(actor, sliders));
    }
    // [2026-11-11] 매치업 배정 — 이 공격권의 "누가 누구를 막나" 표. 1차·스크리너·스위치·스크린·블리츠 패스아웃·프레스·헬프 킥아웃이
    //   모두 이 표를 읽는다. 지역방어 공격은 같은 슬롯만(위치 수비), 대인방어는 상대 1옵션 배정 반영 (matchupAssign.ts, server 미러 동일)
    const matchupTable = buildMatchupTable(offTeam, defTeam, isZone);
    let { defender, isSwitch, isBotchedSwitch, pnrCoverage, screenerDefender } = identifyDefender(
        defTeam, matchupTable, actor, secondaryActor, selectedPlayType, isActorAce, preferredZone, isZone, screener
    );

    // [Safety] defender가 undefined면 턴오버로 처리 (크래시 방지)
    if (!defender) {
        console.error('[PBP CRITICAL] defender is undefined after identifyDefender!', {
            defTeamId: defTeam.id, defOnCourt: defTeam.onCourt.length,
            actorId: actor.playerId, playType: selectedPlayType,
        });
        return end({
            type: 'turnover', offTeam, defTeam, actor, defender: actor,
            points: 0, isAndOne: false, playType: selectedPlayType,
            isSwitch: false, isZone: false,
        });
    }

    // [2026-11-11] 맨투맨 포스트업: 수비수가 정해진 뒤 포스트 대결(postPlay·근력 vs intDef·근력, 평소 수비수 대비)로 위치를 확정한다.
    // 맨투맨 경로의 identifyDefender는 위치를 쓰지 않는다(위 자리표시값 무관). 대결 결과는 아래 헬프 시도(더블팀)에도 쓰인다.
    // 미드로 정해지면 대결에 진 만큼 '몰린 페이더웨이'(활로가 막혀 던지는 슛, 자격 없음) — 아래 성공률에서 수비 방해 계수를 덮어씀
    let postBattle: PostBattle | undefined;
    let forcedFade = false;
    if (playCtx.postPending && !isZone) {
        postBattle = computePostBattle(actor, defender, state.simSettings?.playTypeEra);
        const postFinish = finishPostUp(actor, sliders, postZoneMult(postBattle), forcedFadeawayProb(postBattle));
        preferredZone = postFinish.zone;
        shotType = postFinish.shotType;
        forcedFade = !!postFinish.forced;
    }
    return next(Object.assign(c, { isZone, matchupTable, defender, isSwitch, isBotchedSwitch, pnrCoverage, screenerDefender, postBattle, forcedFade, preferredZone, shotType }));
}
