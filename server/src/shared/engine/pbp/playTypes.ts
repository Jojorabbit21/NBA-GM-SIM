// AUTO-GENERATED from services/game/engine/pbp/playTypes.ts — do not edit. Change the client file, then run: node engine-check/mirror.mjs --write

import { rnd } from '../../utils/engineRng.ts';
import { PlayType, TacticalSliders } from '../../types.ts';
import { LivePlayer, TeamState } from './pbpTypes.ts';
import { getContextualMultiplier, getTeamOptionRanks, getTopOptionGap, calculateScoringGravity } from './usageSystem.ts';
import { SIM_CONFIG } from '../../game/config/constants.ts';
import { calculateScreenerPhysique } from './archetypeSystem.ts';
import { POST_MATCHUP } from './postMatchup.ts';
import { catchWeightMult, usageWeightMult, playStyleOf } from './playerInstructions.ts';

// [2026-09-10] 팀 전체 1~5옵션(gravity 기반, getTeamOptionRanks) 배율 — 가드 1옵션 실제 기능 문제
// 대응. 로컬 플레이타입 criteria(usageMultiplier, 최대 7.3배 스프레드)를 압도하지 않도록 완만하게
// (1.56배 스프레드) 설정 — "국소 스킬 경쟁"은 그대로 두고 "그래도 우리 팀 진짜 에이스인가"를 근소한
// 차이의 타이브레이커로만 반영. PBL 1230경기 검증: 1옵션 FGA 역전율 46.4%→35.5%(-10.9%p), 역할선수
// (팀랭크 3~5) 억제 부작용은 -2.4%p로 작음(docs/history/dev-log.md 참고).
const STAR_USAGE_WEIGHTS = [1.25, 1.10, 1.00, 0.90, 0.80];

// ==========================================================================================
//  🏀 PLAY TYPE SYSTEM
//  Specific tactical actions and their execution logic.
//  Updated with Usage Priority System (Option Ranks) & Balanced Hit Rates
// ==========================================================================================

export interface PlayContext {
    playType: PlayType;
    actor: LivePlayer;
    secondaryActor?: LivePlayer; // Screener, Passer, etc.
    screener?: LivePlayer;       // OffBallScreen: 스크리너 (수비 스위치 + bonusHitRate)
    preferredZone: 'Rim' | 'Paint' | 'Mid' | '3PT';
    shotType: 'Dunk' | 'Layup' | 'Floater' | 'Jumper' | 'Pullup' | 'Hook' | 'CatchShoot' | 'Fadeaway';
    bonusHitRate: number; // Tactic success bonus
    // [2026-07-31] PostUp/PnR_Roll 더블팀 유도 후 킥아웃으로 actor가 교체됐는지
    isKickout?: boolean;
    // [2026-11-11] 포스트업 본인 마무리 — 위치·슛 종류 미확정(preferredZone·shotType은 자리표시값).
    // 호출부가 수비수를 정한 뒤 finishPostUp()으로 확정한다 (POST_MATCHUP, server 미러)
    postPending?: boolean;
    // [2026-10-28] 속공 마무리 역할 (어시스트·실책 판정·앨리웁용)
    transitionRole?: 'grabGo' | 'handler' | 'runner' | 'trailer';
    // [2026-10-24] 블리츠 패스아웃 수신자 구분 (resolveBlitzPassOut)
    blitzTarget?: 'screener' | 'weakside';
    // [2026-11-15] DRFD(DrivesFaced) — 이 포세션에서 림·페인트로 드리블 돌파한 선수들. 돌파를 막은 수비수에게 possessionHandler가 집계한다
    // (집계 전용 — 슛 선택·성공률에는 쓰이지 않는다). 돌파한 선수가 actor가 아니면 매치업 표의 그 선수 수비수가 기록 대상.
    drivers?: LivePlayer[];
}

// ==========================================================================================
//  Zone Selection Helpers
// ==========================================================================================

/**
 * 선수의 존 텐던시(zonePref)를 기준으로 야투구역을 확률적으로 선택한다.
 * 전술 슬라이더는 텐던시가 0인 존을 새로 만들어내지 않고, 텐던시가 이미 있는 존들
 * 사이의 비중만 증폭/감쇄한다 (곱셈 구조).
 *
 * score(zone) = pref(zone) × modifier(zone)
 * modifier(zone) = 1 + (slider(zone) - 5) / 5 × SLIDER_SENSITIVITY
 *   → 슬라이더 5(중립) = 1.0배, 10(최대) = 1+SENS배, 0(최소) = 1-SENS배
 *
 * pref(zone)=0이면 슬라이더가 무엇이든 score=0 그대로 유지된다 — 텐던시 없는 존은
 * 절대 선택되지 않는다. (구 버전은 pref*0.7 + slider*0.3 덧셈 구조라 슬라이더 항이
 * 텐던시 0인 존에도 항상 남아있었음 — 이 문제를 해결하기 위한 변경)
 *
 * @param zones  해당 플레이 타입에서 가능한 구역 후보 (플레이 전술 원리에 따라 제한)
 * @param actor  공격 주체 선수
 * @param sliders 공격팀 전술 슬라이더
 */
/** [2026-10-28] 킥아웃 마인드 배율 — playStyle(−1 패스 ~ +1 슛)이 킥아웃 확률에 곱해진다. */
export function kickoutMindset(playStyle: number): number {
    const c = SIM_CONFIG.HELP_KICKOUT;
    return Math.max(c.MINDSET_MIN, Math.min(c.MINDSET_MAX, 1 - playStyle * c.MINDSET_K));
}

/** [2026-10-28] 속공 볼 운반 능력 */
export function transitionCarry(p: LivePlayer): number {
    return (p.attr.handling + p.attr.spdBall) / 2;
}

/** [2026-10-28] 진입 선수(리바운더·스틸러)가 직접 공을 몰고 가는지(그랩 앤 고) */
export function isGrabAndGo(players: LivePlayer[], p: LivePlayer): boolean {
    const c = SIM_CONFIG.TRANSITION_FLOW;
    const carry = transitionCarry(p);
    const best = Math.max(...players.map(transitionCarry));
    return carry >= c.GRAB_GO_CARRY_MIN || best - carry <= c.GRAB_GO_GAP;
}

/** [2026-10-28] 진입 선수에 따른 속공 전환 확률 배율 — 그랩 앤 고 고정 배율, 아웃렛은 진입 선수 패스 능력 */
export function transitionEntryFreqMult(players: LivePlayer[], entryPlayer: LivePlayer): number {
    const c = SIM_CONFIG.TRANSITION_FLOW;
    if (isGrabAndGo(players, entryPlayer)) return c.GRAB_GO_FREQ_MULT;
    const passNorm = Math.max(0, Math.min(1, ((entryPlayer.attr.passVision + entryPlayer.attr.passAcc) / 2 - 40) / 59));
    return c.OUTLET_FREQ_MIN + (c.OUTLET_FREQ_MAX - c.OUTLET_FREQ_MIN) * passNorm;
}

/** [2026-10-28] 속공 마무리 점수 — 림 마무리·점프·스피드 */
function transitionFinishScore(p: LivePlayer): number {
    return Math.max(p.attr.layup, p.attr.dunk) * 0.5 + p.attr.vertical * 0.2 + p.attr.speed * 0.3;
}

/** [2026-10-28] 운반자가 앞서 뛴 러너에게 패스할 확률 — 운반자 패스 능력·playStyle 마인드·러너 대비 본인 마무리 능력 */
function transitionRunnerPassChance(handler: LivePlayer, runner: LivePlayer, playStyle: number = handler.tendencies?.playStyle ?? 0): number {
    const c = SIM_CONFIG.TRANSITION_FLOW;
    const passNorm = Math.max(0, Math.min(1, ((handler.attr.passVision + handler.attr.passAcc) / 2 - 40) / 59));
    const passFactor = c.PASS_FACTOR_MIN + (c.PASS_FACTOR_MAX - c.PASS_FACTOR_MIN) * passNorm;
    const ratio = transitionFinishScore(runner) / Math.max(1, transitionFinishScore(handler));
    const finishFactor = Math.max(c.FINISH_FACTOR_MIN, Math.min(c.FINISH_FACTOR_MAX, Math.pow(ratio, c.FINISH_RATIO_EXP)));
    const chance = c.RUNNER_PASS_BASE * passFactor * kickoutMindset(playStyle) * finishFactor;
    return Math.max(c.RUNNER_PASS_MIN, Math.min(c.RUNNER_PASS_MAX, chance));
}


// [2026-11-13] 슈터 선정 재설계 공용 점수 (docs/plan/shooter-selection-plan.md, client·server 미러)
/** 체력 배율 — 경기 시작 시점 고정. 아키타입(handler)이 initializer에서 1회 계산되므로 그 값 ÷ 원식으로 역산한다. */
export function staticFatigue(p: LivePlayer): number {
    const raw = p.attr.handling * 0.30 + p.attr.passIq * 0.25 + p.attr.passVision * 0.25 + p.attr.passAcc * 0.20;
    return raw > 0 ? p.archetypes.handler / raw : 1;
}
/** 아이솔 점수 — 핸들링 ISO_HANDLING_W + 득점력(안·밖 중 높은 쪽 0.7 + 낮은 쪽 0.3). 아이솔 슈터 선정과 라인업 아이솔 빈도에 같이 쓴다. */
export function isoCreationScore(p: LivePlayer): number {
    const w = SIM_CONFIG.SHOOTER_SELECTION.ISO_HANDLING_W;
    const ins = (p.attr.closeShot + p.attr.layup + p.attr.dunk) / 3, out = p.attr.mid * 0.4 + p.attr.threeVal * 0.6;
    const scoring = Math.max(ins, out) * 0.7 + Math.min(ins, out) * 0.3;
    return staticFatigue(p) * (p.attr.handling * w + scoring * (1 - w));
}
/** PnR 핸들러 점수 — √(볼 핸들링 × isoScorer). 볼 핸들링 = 핸들링 .60·드리블 속도 .25·패스 IQ/시야 .075씩. 선정과 라인업 PnR 빈도에 같이 쓴다. */
export function pnrCreationScore(p: LivePlayer): number {
    const bh = staticFatigue(p) * (p.attr.handling * 0.60 + p.attr.spdBall * 0.25 + p.attr.passIq * 0.075 + p.attr.passVision * 0.075);
    return Math.sqrt(Math.max(1, bh) * Math.max(1, p.archetypes.isoScorer));
}
/** 포스트 득점 점수 — 포스트 기술^W × 체격^(1 − W)(W = SHOOTER_SELECTION.POST_SKILL_W). 포스트업 슈터 선정과 라인업 포스트업 빈도에 같이 쓴다([2026-11-17] 선정 쪽 지역 함수를 밖으로 뺌). */
export function postCreationScore(p: LivePlayer): number {
    const w = SIM_CONFIG.SHOOTER_SELECTION.POST_SKILL_W;
    return Math.pow(Math.max(1, p.archetypes.postScorer), w) * Math.pow(Math.max(1, calculateScreenerPhysique(p.attr)), 1 - w);
}

export function selectZone(
    zones: ('3PT' | 'Mid' | 'Paint' | 'Rim')[],
    actor: LivePlayer,
    sliders: TacticalSliders,
    // [2026-10-28] 플레이 타입별 존 가중치 배율(예: 속공의 3점 억제). 없으면 1.0
    zoneMult?: Partial<Record<'3PT' | 'Mid' | 'Paint' | 'Rim', number>>,
    // [2026-10-30] 3점 성향 몫을 미드로 접는 비율(포스트업 마무리 — SIM_CONFIG.POST_SELECTION.THREE_FOLD_TO_MID). 기본 0
    threeFoldToMid = 0
): 'Rim' | 'Paint' | 'Mid' | '3PT' {
    // 선수 DNA: tendencies.zones → 4존 선호도 (RA/ITP/Mid/3PT, 초기화 시 정규화 완료)
    const prefMap: Record<string, number> = {
        // [2026-11-13] 3점이 후보일 때(풀업)는 접은 몫만큼 3점에서 뺀다 — 3점 후보가 없는 포스트업은 이전과 동일 (client·server 미러)
        '3PT':   actor.zonePref.three * (zones.includes('3PT') && threeFoldToMid > 0 ? 1 - threeFoldToMid : 1),
        'Mid':   actor.zonePref.mid + actor.zonePref.three * threeFoldToMid,
        'Paint': actor.zonePref.itp,
        'Rim':   actor.zonePref.ra,
    };
    const sliderMap: Record<string, number> = {
        '3PT':   sliders.shot_3pt,
        'Mid':   sliders.shot_mid,
        'Paint': sliders.shot_rim,   // 인테리어 공유
        'Rim':   sliders.shot_rim,
    };

    // [Soft Threshold] 임계값 미만 존은 가중치 대폭 감소 (완전 제거 X)
    // 임계값 이상: 정상 가중치 / 미만: ×0.2 페널티 (극소량 시도는 허용)
    // [2026-10-30] 소량 선호 페널티는 3점만(THREE_PREF_THRESHOLD), 나머지 존은 SELECT_THRESHOLD(0 = 페널티 없음)
    const zsCfg = SIM_CONFIG.ZONE_SELECTION;
    const sensitivity = SIM_CONFIG.ZONE_SELECTION.SLIDER_SENSITIVITY;
    const scored = zones.map(z => {
        const threshold = z === '3PT' ? zsCfg.THREE_PREF_THRESHOLD : zsCfg.SELECT_THRESHOLD;
        const pref = prefMap[z] < threshold ? prefMap[z] * 0.2 : prefMap[z];
        const modifier = 1 + (sliderMap[z] - 5) / 5 * sensitivity;
        return { zone: z, score: pref * modifier * (zoneMult?.[z] ?? 1) };
    });

    const total = scored.reduce((s, c) => s + c.score, 0);

    // [Safety] 후보 존의 텐던시가 전부 0인 예외적 케이스 (곱셈 구조라 total<=0 가능)
    // [2026-10-24] 균등 무작위 → 선수 능력치가 가장 높은 존. 무작위였을 땐 3점·미드 텐던시가 둘 다 0인 빅맨이
    // PnR_Pop(후보 3PT/Mid)을 받으면 절반을 3점으로 던졌음(샤킬 오닐 49%, 하네스 실측). 플레이·액터는 이미
    // 결정된 뒤라 여기서 "쏘지 않음"은 불가 — 배제는 액터 선정 단계(PnR_Pop 팝퍼 필터)에서 한다.
    if (total <= 0) {
        const a = actor.attr;
        const zoneRating: Record<string, number> = {
            '3PT':   (a.threeCorner + a.three45 + a.threeTop) / 3,
            'Mid':   a.mid,
            'Paint': a.closeShot,
            'Rim':   Math.max(a.layup, a.dunk),
        };
        return zones.reduce((best, z) => zoneRating[z] > zoneRating[best] ? z : best, zones[0]);
    }

    let r = rnd() * total;
    for (const { zone, score } of scored) {
        r -= score;
        if (r <= 0) return zone;
    }
    return scored[scored.length - 1].zone;
}

/**
 * 선수 능력치 기반으로 마무리 타입을 확률적으로 선택한다.
 *
 * selectZone()이 존을 결정한 뒤, 해당 존 내에서 shotType을 선택.
 * zone 파라미터가 지정되면 해당 존의 옵션만 생성 (RA↔ITP 분리).
 * zone 미지정(Putback 등)이면 Rim+Paint 모두 후보.
 *
 * 존별 shotType:
 *   Rim   → Dunk, Layup (피지컬 피니시)
 *   Paint → Floater, Hook, Jumper (closeShot 기반 스킬 피니시)
 *   Mid   → Pullup, Jumper, Fadeaway (zone 미지정 또는 'Mid' — 'Mid'는 PostUp 미드)
 */
type FinishContext = 'drive' | 'post' | 'roll' | 'putback';

/**
 * [2026-11-04] 림 마무리 상황 — 덩크 비율 배율(SIM_CONFIG.FINISH.DUNK_SHARE.SITUATION_MULT).
 *   open           : 롤·컷·풋백·속공 러너 (오프볼 마무리, 덩크가 나오는 상황)
 *   transitionPush : 속공에서 공을 몰고 간 본인 마무리 (덩크에 레이업이 조금 섞임)
 *   created        : 포스트업·아이솔·핸들러 돌파·핸드오프·오프스크린·드라이브킥·킥아웃 돌파 (하프코트 자기 창출)
 * context 인자는 페인트 슛 자격용이라(킥아웃 돌파도 'post') 상황 구분에 쓰지 않는다.
 */
export type RimFinishSituation = 'open' | 'transitionPush' | 'created';

/** 림 슛 중 덩크 비율 — 키·덩크·레이업 연속 공식 × 림 여유(reach) 배율 × 상황 배율. */
function rimDunkShare(actor: LivePlayer, situation: RimFinishSituation): number {
    const F = SIM_CONFIG.FINISH;
    const ds = F.DUNK_SHARE;
    const a = actor.attr;
    const reach = a.vertical + Math.max(0, a.height - F.DUNK_HEIGHT_BASE) * F.DUNK_HEIGHT_VERT_BONUS;
    const reachMult = Math.max(0, Math.min(1, (reach - ds.REACH_FLOOR) / ds.REACH_SPAN));
    if (reachMult <= 0) return 0;
    const base = ds.BASE
        + ds.HEIGHT * (a.height - ds.HEIGHT_REF)
        + ds.DUNK * (a.dunk - ds.ATTR_REF)
        + ds.LAYUP * (a.layup - ds.ATTR_REF);
    return Math.max(0, Math.min(ds.CAP, base * reachMult * (ds.SITUATION_MULT[situation] ?? 1)));
}

export function resolveFinish(
    actor: LivePlayer,
    context: FinishContext,
    sliders: TacticalSliders,
    zone: 'Rim' | 'Paint' | 'Mid' | undefined,
    situation: RimFinishSituation,
): { zone: PlayContext['preferredZone'], shotType: PlayContext['shotType'] } {
    const F = SIM_CONFIG.FINISH;
    const B = F.BASELINE;
    const options: { zone: PlayContext['preferredZone'], shotType: PlayContext['shotType'], weight: number }[] = [];

    // ── Rim 옵션 (zone 미지정 또는 'Rim') ──
    if (!zone || zone === 'Rim') {
        // [2026-11-04] 덩크/레이업 가중 추첨 → 덩크 비율 직접 판정. 옛 방식은 레이업≤60이면 덩크 100%, 덩크≤65면 0%였다.
        // strength는 덩크 결과 단계(DUNK_STR_RESIST 블락 저항, calculateMatchupGap 몸싸움)에서만 반영(docs/history/dev-log.md).
        const dunkShare = rimDunkShare(actor, situation);
        if (zone === 'Rim') {
            return { zone: 'Rim', shotType: rnd() < dunkShare ? 'Dunk' : 'Layup' };
        }
        // zone 미지정(풋백): 림 몫을 덩크/레이업으로 나눠 다른 존 후보와 함께 추첨
        const rimWeight = Math.max(1, Math.max(actor.attr.layup, actor.attr.dunk) - B);
        options.push({ zone: 'Rim', shotType: 'Dunk', weight: rimWeight * dunkShare });
        options.push({ zone: 'Rim', shotType: 'Layup', weight: rimWeight * (1 - dunkShare) });
    }

    // ── Paint 옵션 (zone 미지정 또는 'Paint') ──
    if (!zone || zone === 'Paint') {
        // Floater (Paint) — closeShot ≥ 80, putback 제외
        if (context !== 'putback' && actor.attr.closeShot >= F.FLOATER_CLOSESHOT_MIN) {
            options.push({ zone: 'Paint', shotType: 'Floater', weight: Math.max(0, actor.attr.closeShot - B) * F.FLOATER_WEIGHT });
        }
        // Hook (Paint) — closeShot ≥ 80, putback 제외, 키 연속 배율
        // [2026-10-18] 키 커트라인(208cm)·포스트/롤 한정 제거 → 풋백 제외 전 상황 + 연속 키 배율(제곱형).
        // 키 = 훅 선호도(배율), 클로즈샷 = 근거리 기본기 자격, 포스트업 = 가중치. 클로즈샷 80 미만은 기존 대체(플로터) 유지 —
        // 이 조건이 없으면 플로터/점퍼 자격 없는 선수가 작은 훅 가중치로 페인트 슛을 독점함(docs/history/dev-log.md).
        const hookHeightMult = Math.pow(Math.max(0, Math.min(F.HOOK_HEIGHT_CAP,
            (actor.attr.height - F.HOOK_HEIGHT_BASE) / F.HOOK_HEIGHT_SPAN)), F.HOOK_HEIGHT_POW);
        if (context !== 'putback' && hookHeightMult > 0 && actor.attr.closeShot >= F.HOOK_CLOSESHOT_MIN) {
            options.push({ zone: 'Paint', shotType: 'Hook', weight: Math.max(0, actor.attr.postPlay - B) * F.HOOK_WEIGHT * hookHeightMult });
        }
        // Short Jumper (Paint) — closeShot 기반 페인트존 점퍼
        if (context !== 'putback' && actor.attr.closeShot >= F.PAINT_JUMPER_CLOSESHOT_MIN) {
            const w = Math.max(0, actor.attr.closeShot - B) * F.PAINT_JUMPER_WEIGHT * (sliders.shot_mid / 5);
            options.push({ zone: 'Paint', shotType: 'Jumper', weight: w });
        }
    }

    // ── Mid 옵션 (zone 미지정 또는 'Mid') ──
    // [2026-11-06] zone 'Mid' 허용 — PostUp 미드가 selectZone으로 존을 정한 뒤(2026-03-07 cdef06a1)
    // 'Jumper'로 고정돼 Fadeaway가 한 번도 안 나왔음. 이제 PostUp 미드도 여기서 Jumper/Fadeaway를 고른다(server 미러).
    if (!zone || zone === 'Mid') {
        // Pullup (Mid) — drive 컨텍스트만
        if (context === 'drive' && actor.attr.mid >= F.MID_MIN) {
            const w = Math.max(0, actor.attr.mid - B) * F.MID_DRIVE_WEIGHT * (sliders.shot_mid / 5);
            options.push({ zone: 'Mid', shotType: 'Pullup', weight: w });
        }
        // Jumper (Mid) — post/roll 컨텍스트
        if ((context === 'post' || context === 'roll') && actor.attr.mid >= F.MID_MIN) {
            const w = Math.max(0, actor.attr.mid - B) * F.MID_POST_WEIGHT * (sliders.shot_mid / 5);
            options.push({ zone: 'Mid', shotType: 'Jumper', weight: w });
        }
        // Fadeaway (Mid) — post 컨텍스트만, 엘리트 포스트 기술
        if (context === 'post' &&
            actor.attr.postPlay >= F.FADEAWAY_POSTPLAY_MIN &&
            actor.attr.mid >= F.FADEAWAY_MID_MIN &&
            actor.attr.closeShot >= F.FADEAWAY_CLOSESHOT_MIN) {
            const w = Math.max(0, actor.attr.mid - B) * F.FADEAWAY_WEIGHT * (sliders.shot_mid / 5);
            options.push({ zone: 'Mid', shotType: 'Fadeaway', weight: w });
        }
    }

    // 가중 랜덤 선택
    const total = options.reduce((s, o) => s + o.weight, 0);
    if (total <= 0) {
        // fallback: 존 제한에 따라 적절한 기본값
        if (zone === 'Mid') return { zone: 'Mid', shotType: 'Jumper' };
        return zone === 'Paint'
            ? { zone: 'Paint', shotType: 'Floater' }
            : { zone: 'Rim', shotType: 'Layup' };
    }
    let r = rnd() * total;
    for (const opt of options) {
        r -= opt.weight;
        if (r <= 0) return { zone: opt.zone, shotType: opt.shotType };
    }
    return options[options.length - 1];
}

/**
 * [2026-11-11] 포스트업 본인 마무리의 위치·슛 종류 결정 (POST_MATCHUP, server 미러).
 * 위치는 존 성향 × 슬라이더(3점 몫은 미드로 접음) × zoneMult(포스트 대결 배율, 없으면 1), 슛 종류는 resolveFinish.
 * 맨투맨은 possessionHandler가 수비수를 정한 뒤 대결 배율과 함께, 지역방어는 수비수보다 먼저 배율 없이 부른다.
 * forcedProb(맨투맨, postMatchup.forcedFadeawayProb): 위치가 미드면 이 확률로 '몰린 페이더웨이'(자격 없음, forced = true —
 * 호출부가 수비 방해 계수를 FORCED_FADE_CONTEST로 덮어씀). 위치 분포는 그대로.
 */
export function finishPostUp(
    actor: LivePlayer,
    sliders: TacticalSliders,
    zoneMult?: Partial<Record<'Rim' | 'Paint' | 'Mid', number>>,
    forcedProb = 0,
): { zone: PlayContext['preferredZone'], shotType: PlayContext['shotType'], forced?: boolean } {
    const postZone = selectZone(['Rim', 'Paint', 'Mid'], actor, sliders, zoneMult, SIM_CONFIG.POST_SELECTION.THREE_FOLD_TO_MID);
    if (forcedProb > 0 && postZone !== 'Rim' && postZone !== 'Paint' && rnd() < forcedProb) {
        return { zone: 'Mid', shotType: 'Fadeaway', forced: true };
    }
    // [2026-11-06] 미드도 resolveFinish로 — 자격 선수(postPlay·mid·closeShot)는 Jumper/Fadeaway 추첨, 나머지는 Jumper
    return resolveFinish(actor, 'post', sliders, postZone === '3PT' ? 'Mid' : postZone, 'created');
}

// ==========================================================================================
//  Core
// ==========================================================================================

/**
 * Executes the logic to select the best actor and setup the play context.
 *
 * [Updated] resolvePlayAction now accepts `sliders` to integrate shot_3pt / shot_mid / shot_rim
 * into zone selection for flexible play types (Iso, PnR_Handler, Handoff, Transition).
 * Fixed-zone plays (PnR_Roll, PostUp, CatchShoot, Cut, Putback) are unaffected.
 */
export function resolvePlayAction(
    team: TeamState, playType: PlayType, sliders: TacticalSliders,
    // [2026-10-24] 블리츠 트랩 탈출 성공 시 possessionHandler가 넘김 → PnR_Handler 패스아웃 컨텍스트 반환
    blitz?: { handler: LivePlayer; screener: LivePlayer },
    // [2026-10-28] 속공 진입 정보 — 진입 선수(수비 리바운더·스틸러)와 진입 방식
    transition?: { entryPlayer?: LivePlayer; entry: 'defReb' | 'steal' | 'other' },
    // [2026-11-04] 풋백 슈터 = 근거리 공격 리바운더 (possessionHandler가 넘김, server 미러 참조)
    putbackActor?: LivePlayer,
): PlayContext {
    const players = team.onCourt;
    // [2026-09-10] 팀 전체 1~5옵션 랭킹(gravity 기반) — resolvePlayAction 호출당 1회만 계산해
    // 클로저로 재사용. STAR_USAGE_WEIGHTS와 함께 사용(아래 pickWeightedActor 참고).
    const teamRankMap = getTeamOptionRanks(team);
    const topOption = getTopOptionGap(team); // [2026-10-28] 에이스 ballDominance 하한 판정

    // [Fix] Weighted Random Selection with Option System Integration
    const pickWeightedActor = (
        criteria: (p: LivePlayer) => number,
        excludeId?: string,
        // [2026-11-13] 슈터 선정 재설계 — receiver = 받는 플레이(팀 옵션 배율 없음, 볼 점유 성향 반대),
        //   spot = 스팟업 계열(받는 플레이 + 플레이 안 순위표 없음), abs = 실력 절대값 가중 창출 슈터(순위표 없음, 팀 옵션 배율 유지)
        // [2026-11-16] 역할 분담(사용자 결정) — 'passer'를 둘로 나눔: handler = 공을 쥔 패서(볼 핸들러·핸드오프 허브), screener = 스크리너.
        //   볼 소유 성향 = 공을 쥐는 비중: 공을 쥐는 역할(shooter·abs·handler)에 그대로, 받는 역할·스크리너에 반대로 곱한다.
        //   슛·패스 선호 = 쥐었을 때 슛이냐 패스냐: 슛하는 역할에 (1 + ps×K), 공을 쥔 패서에 (1 − ps×K), 스크리너 선정에는 쓰지 않는다.
        role: 'shooter' | 'handler' | 'screener' | 'receiver' | 'spot' | 'abs' = 'shooter',
        eligibleFilter?: (p: LivePlayer) => boolean,
        // [2026-12-04] 선수 지침 — 최종 가중치에 곱하는 배율(받는 슛 지침). 순위·옵션 배율 계산에는 들어가지 않는다. 없으면 이전과 같은 계산
        weightMult?: (p: LivePlayer) => number
    ) => {
        const isPasser = role === 'handler' || role === 'screener';
        const roleSplit = SIM_CONFIG.PLAY_SELECTION.ROLE_SPLIT;   // false = 이전 동작(패서·스크리너 구분 없음)
        let pool = players;
        if (excludeId) pool = pool.filter(p => p.playerId !== excludeId);
        // [2026-07-29] 아래 weight 계산은 Math.max(1, rawScore)로 하한선이 있어 criteria가 0을
        // 반환해도(예: 포지션 가중치 0) 완전히 배제되지 않는다 — 진짜 배제가 필요하면(PnR_Roll의
        // SF/SG/PG 등) eligibleFilter로 후보군 자체에서 제거해야 함.
        if (eligibleFilter) pool = pool.filter(eligibleFilter);

        // [2026-09-10] usage multiplier 랭킹을 팀 전체 gravity(getTeamOptionRanks)가 아니라
        // 이 호출에 실제로 쓰인 criteria 기준 로컬 랭킹으로 교체 — 예: Iso/PnR_Handler에서
        // "팀 최고 볼핸들러"가 팀에 postScorer 게비티 높은 빅맨이 있다는 이유만으로 2~3옵션
        // 배율로 밀리는 문제를 막는다. passer role은 원래도 usageMultiplier가 무조건 1.0이라
        // 랭킹 자체가 영향이 없었으므로(아래 B) 그대로 둠.
        const localRank: Map<string, number> | null = !isPasser
            ? new Map([...pool].sort((a, b) => criteria(b) - criteria(a)).map((p, i) => [p.playerId, i + 1]))
            : null;

        const candidates = pool.map(p => {
            // A. Base Skill Score (Existing Logic)
            const rawScore = criteria(p);

            // B. Option Multiplier (New Logic)
            // [2026-07-29] usageMultiplier는 "옵션 순위가 높을수록 슛을 더 쏜다"는 의도로 만든
            // 배율인데, role 구분 없이 passer 선정에도 적용되고 있었음 — 득점 옵션 순위와 무관하게
            // 진짜 패스 능력으로 어시스트맨을 정하도록 passer일 땐 적용하지 않는다.
            const rank = localRank?.get(p.playerId) ?? 3;
            const usageMultiplier = (role === 'spot' || role === 'abs') ? 1.0 : !isPasser ? getContextualMultiplier(rank, playType) : 1.0;

            // C. Final Weight = Skill * OptionMultiplier * Tendencies
            // Linear (pow=1.0): USAGE_WEIGHTS가 계층 구조를 담당, 능력치는 선형 반영
            let weight = Math.max(1, rawScore) * usageMultiplier;

            // [2026-09-10] 팀 전체 1옵션 배율 — 로컬 스킬 순위와 별개 신호. 자격이 되는 플레이타입
            // 전반에서 "진짜 에이스"가 근소한 차이를 뒤집을 수 있게 함(PnR_Roll/Pop처럼 애초에
            // 후보 풀에 없는 플레이타입엔 자연히 영향 없음). passer role은 usageMultiplier와 같은
            // 이유로 제외(순수 스킬로만 패서 선정).
            const teamRank = teamRankMap.get(p.playerId) ?? 3;
            const starMultiplier = (role === 'shooter' || role === 'abs')
                ? STAR_USAGE_WEIGHTS[Math.min(5, Math.max(1, teamRank)) - 1]
                : 1.0;
            weight *= starMultiplier;

            // [SaveTendency] ballDominance: scales actor selection weight (0.5x~1.5x)
            // [2026-07-29] ballDominance(볼을 잡고 싶어하는 성향)를 passer 선정에도 그대로 곱하면
            // "볼을 안 놓으려는 성향"이 오히려 "패스를 잘 준 사람"으로 뽑히는 모순이 생김 — passer일
            // 땐 0.5~1.5 범위를 1.0 기준으로 대칭 반전(2.0-x)해서, ballDominance가 낮을수록(볼에
            // 덜 집착할수록) 패서 가중치가 올라가도록 함.
            let ballDom = p.tendencies?.ballDominance ?? 1.0;
            // [2026-10-28] 에이스(코트 위 1옵션, 2옵션과 그래비티 격차 MIN_GAP 이상)는 ballDominance 하한 적용 — shooter 선정에만
            const aceCfg = SIM_CONFIG.ACE_BALL_DOMINANCE;
            if (aceCfg.ENABLED && (role === 'shooter' || role === 'abs') && topOption && topOption.playerId === p.playerId && topOption.gap >= aceCfg.MIN_GAP) {
                ballDom = Math.max(ballDom, aceCfg.FLOOR);
            }
            // [2026-11-16] 공을 쥔 패서(handler)도 볼 소유 성향을 그대로 곱한다 — 이전: 패서는 전부 반대(2 − 성향)
            weight *= (role === 'shooter' || role === 'abs' || (roleSplit && role === 'handler')) ? ballDom : (2.0 - ballDom);   // [2026-11-13] 받는 플레이는 패서처럼 반대(공을 오래 쥐는 선수는 덜 받는다)

            // [SaveTendency] playStyle: role 기반 통합 배율 (슈터 vs 패서)
            // pass-first(-1)면 패서 픽 가중치↑·슈터 픽 가중치↓, shoot-first(+1)는 반대
            // [2026-12-04] 선수 지침 ② 슛·패스 — 공을 쥔 역할(직접 마무리하는 주도자 abs, 공을 쥔 패서 handler)은 지침을 더한 값, 받는 역할은 원래 성향
            const ps = (role === 'abs' || role === 'handler') ? playStyleOf(team, p) : (p.tendencies?.playStyle ?? 0);
            const psCfg = SIM_CONFIG.PLAY_SELECTION;
            weight *= !isPasser ? (1 + ps * psCfg.PLAYSTYLE_SHOOTER_K) : (roleSplit && role === 'screener') ? 1 : (1 - ps * psCfg.PLAYSTYLE_PASSER_K);
            if (weightMult) weight *= weightMult(p);

            return { p, weight: Math.max(0.01, weight) };
        });

        // [Safety] 빈 후보군 방어 (onCourt < 2명 + excludeId 조합 시 가능)
        if (candidates.length === 0) {
            console.error('[PBP DEBUG] pickWeightedActor: empty candidates!', {
                poolSize: players.length, excludeId, playType,
            });
            return players[0]; // onCourt 첫 번째 선수라도 반환
        }

        // 2. Total Weight
        const totalWeight = candidates.reduce((sum, c) => sum + c.weight, 0);

        // 3. Random Pick (Roulette Wheel)
        let random = rnd() * totalWeight;

        for (const c of candidates) {
            random -= c.weight;
            if (random <= 0) return c.p;
        }

        // Fallback
        return candidates[0].p;
    };

    // Passer Concentration: 어시스터(패서) 선택 시 패싱 능력치를 곱셈으로 적용
    // passVision × passIq → 2500(50×50) 기준 정규화 후 ^1.5 지수로 격차 증폭
    // 엘리트 5.35x, 평균 1.0x, 약체 0.22x → 최고 플레이메이커에게 어시스트 집중
    // [2026-11-13] 슈터 선정 재설계 — 역할 점수와 수비 오픈도 (docs/plan/shooter-selection-plan.md, client·server 미러)
    const SS = SIM_CONFIG.SHOOTER_SELECTION;
    // 볼 핸들러 점수(받는 플레이의 패서를 먼저 고를 때)
    const bhScore = (p: LivePlayer) => staticFatigue(p) * (p.attr.handling * 0.45 + p.attr.spdBall * 0.15 + p.attr.passIq * 0.20 + p.attr.passVision * 0.20);
    const postScore = postCreationScore;   // [2026-11-17] 라인업 포스트업 빈도와 같은 점수(값·식은 이전과 동일)
    const cutScore = (p: LivePlayer) => staticFatigue(p) * (p.attr.offBallMovement * 0.25 + ((p.attr.layup + p.attr.dunk + p.attr.closeShot) / 3) * 0.35
        + p.attr.vertical * 0.10 + calculateScreenerPhysique(p.attr) * 0.30);
    const offScreenScore = (p: LivePlayer) => p.archetypes.spacer * 0.6 + staticFatigue(p) * (p.attr.offBallMovement * 0.3 + p.attr.speed * 0.1);
    // 실력 절대값 가중 (점수 − 기준)^지수 — 코트 위 순위가 아니라 실력 차이만큼 몫이 갈린다
    const absWeight = (score: (p: LivePlayer) => number, base: number, pow: number) => (p: LivePlayer) => Math.pow(Math.max(0.5, score(p) - base), pow);
    // 스팟업 수신자 오픈도: 득점 위협이 낮을수록 수비가 비워 준다 — (코트 최저 위협 / 본인 위협)^지수
    const threat = (p: LivePlayer) => Math.max(1, calculateScoringGravity(p, sliders.insideOut));
    const openW = (c: (p: LivePlayer) => number) => {
        const mn = Math.min(...players.map(threat));
        return (p: LivePlayer) => c(p) * Math.pow(mn / threat(p), SS.SPOT_OPEN_POW);
    };
    // 컷 오픈도: 슈팅 위협이 낮을수록 수비가 헬프로 떠나 컷이 열린다 — (코트 최저 spacer / 본인 spacer)^지수
    const shootOpen = (c: (p: LivePlayer) => number) => {
        const mn = Math.min(...players.map(q => Math.max(1, q.archetypes.spacer)));
        return (p: LivePlayer) => c(p) * Math.pow(mn / Math.max(1, p.archetypes.spacer), SS.CUT_SHOOT_OPEN_POW);
    };
    // [2026-12-04] 선수 지침 ③ 받는 슛 — 코트 위에 지침을 받은 선수가 있을 때만 배율 함수를 넘긴다(없으면 undefined = 이전과 같은 계산).
    //   적용: 캐치앤슛 슈터 · 드라이브앤킥/포스트업/롤맨 킥아웃/블리츠 탈출 패스 수신 · 속공 트레일러 · 오프볼 스크린 슈터 · 핸드오프 수신 (docs/plan/player-instructions-plan.md)
    const catchMult = players.some(p => (team.tactics.playerInstructions?.[p.playerId]?.catchShot ?? 0) !== 0) ? (p: LivePlayer) => catchWeightMult(team, p) : undefined;
    // [2026-12-04] 선수 지침 ① 공격 비중 — 공을 쥐는 장면의 선정 가중치에 배율. 적용: 아이솔·픽앤롤 핸들러·포스트업 주도자, 패서 선정 전부(pickPasser),
    //   핸드오프 허브, 속공 운반자. 코트 위에 지침을 받은 선수가 없으면 undefined(이전과 같은 계산)
    const usageMult = players.some(p => (team.tactics.playerInstructions?.[p.playerId]?.usage ?? 0) !== 0) ? (p: LivePlayer) => usageWeightMult(team, p) : undefined;
    const pickPasser = (criteria: (p: LivePlayer) => number, excludeId?: string) => {
        return pickWeightedActor(
            p => criteria(p) * Math.pow(p.attr.passVision * p.attr.passIq / 2500, 1.5),
            excludeId,
            'handler',
            undefined,
            usageMult
        );
    };

    // [2026-10-24] 스크린 자격 — 슬롯 포지션이 아니라 체격 점수(calculateScreenerPhysique, 피로 미반영)가
    // SIM_CONFIG.SCREEN.ELIGIBLE_PHYSIQUE_MIN 이상인 선수. PnR_Handler 스크리너 / Handoff 빅 공용
    // (PnR_Roll/Pop은 POSITION_WEIGHT.PNR_ROLL 슬롯 가중치 유지 — 2026-10-24 재검토 대기).
    // 코트에 자격자가 없으면(스몰 라인업) undefined → 전원 후보 — 체격이 작으니 스크린 판정
    // (possessionHandler.ts resolveScreen)에서 자연히 불리하다.
    const screenEligible = (excludeId?: string): ((p: LivePlayer) => boolean) | undefined => {
        const ok = (p: LivePlayer) => calculateScreenerPhysique(p.attr) >= SIM_CONFIG.SCREEN.ELIGIBLE_PHYSIQUE_MIN;
        return players.some(p => p.playerId !== excludeId && ok(p)) ? ok : undefined;
    };

    // [2026-12-02] 선수 지침 ④ 스크리너 지정 — 주 스크리너(1)가 후보에 있으면 그 선수들끼리만, 없으면 '스크린 안 섬'(-1)을 뺀 나머지끼리 뽑는다.
    // 자격(체격·포지션)은 그대로 먼저 거른다. 지정이 하나도 없으면 받은 필터를 그대로 돌려준다(이전 동작).
    // 적용: 픽앤롤 스크리너 · 롤맨 · 팝퍼 · 오프볼 스크리너 (docs/plan/player-instructions-plan.md)
    const screenInst = (p: LivePlayer) => team.tactics.playerInstructions?.[p.playerId]?.screen ?? 0;
    const hasScreenInst = players.some(p => screenInst(p) !== 0);
    const screenPick = (excludeId: string | undefined, eligible?: (p: LivePlayer) => boolean): ((p: LivePlayer) => boolean) | undefined => {
        if (!hasScreenInst) return eligible;
        const ok = (p: LivePlayer) => !eligible || eligible(p);
        const cand = players.filter(p => p.playerId !== excludeId && ok(p));
        if (cand.some(p => screenInst(p) === 1)) return p => ok(p) && screenInst(p) === 1;
        if (cand.some(p => screenInst(p) !== -1)) return p => ok(p) && screenInst(p) !== -1;
        return eligible;
    };

    // [2026-10-24] 블리츠 패스아웃 — possessionHandler가 블리츠 트랩 탈출 성공 시 resolvePlayAction(..., 'PnR_Handler', ..., { handler, screener })로
    // 다시 호출해 받는 컨텍스트. 스크리너(SIM_CONFIG.BLITZ.SCREENER_SHARE) = 4대3 롤/팝(스크리너 존 성향), 나머지 = 핸들러·스크리너를 뺀
    // 팀원 중 spacer 가중 선정(노마크). 통계는 PnR_Handler + isKickout(핸들러 어시스트 0.9).
    const resolveBlitzPassOut = (handler: LivePlayer, screenerP: LivePlayer): PlayContext => {
        const bCfg = SIM_CONFIG.BLITZ;
        const pkCfg = SIM_CONFIG.PNR_HANDLER_KICKOUT;
        const passIqBonus = Math.max(0, (handler.attr.passIq - pkCfg.PASSIQ_BONUS_NEUTRAL) / 30 * pkCfg.PASSIQ_BONUS_SCALE);
        const others = players.filter(p => p.playerId !== handler.playerId && p.playerId !== screenerP.playerId);
        if (others.length === 0 || rnd() < bCfg.SCREENER_SHARE) {
            const sZone = selectZone(['Rim', 'Paint', 'Mid', '3PT'], screenerP, sliders);
            if (sZone === 'Rim' || sZone === 'Paint') {
                const { zone, shotType } = resolveFinish(screenerP, 'roll', sliders, sZone, 'open');
                return { playType, actor: screenerP, secondaryActor: handler, preferredZone: zone, shotType,
                    bonusHitRate: SIM_CONFIG.PNR_COVERAGE.BLITZ_ROLL_BONUS + passIqBonus, isKickout: true, blitzTarget: 'screener' };
            }
            return { playType, actor: screenerP, secondaryActor: handler, preferredZone: sZone,
                shotType: sZone === '3PT' ? 'CatchShoot' : 'Jumper',
                bonusHitRate: SIM_CONFIG.PNR_COVERAGE.BLITZ_POP_BONUS + passIqBonus, isKickout: true, blitzTarget: 'screener' };
        }
        const target = pickWeightedActor(openW(p => p.archetypes.spacer), handler.playerId, 'spot', p => p.playerId !== screenerP.playerId, catchMult);
        const tZone = selectZone(['3PT', 'Mid', 'Paint', 'Rim'], target, sliders);
        if (tZone === 'Rim' || tZone === 'Paint') {
            const { zone, shotType } = resolveFinish(target, 'post', sliders, tZone, 'created');
            return { playType, actor: target, secondaryActor: handler, preferredZone: zone, shotType,
                bonusHitRate: bCfg.OPEN_BONUS + passIqBonus, isKickout: true, blitzTarget: 'weakside' };
        }
        return { playType, actor: target, secondaryActor: handler, preferredZone: tZone,
            shotType: tZone === '3PT' ? 'CatchShoot' : 'Jumper',
            bonusHitRate: bCfg.OPEN_BONUS + passIqBonus, isKickout: true, blitzTarget: 'weakside' };
    };

    switch (playType) {
        case 'Iso': {
            // Best Iso Scorer (Handling + Agility + Shot Creation)
            // [2026-11-13] 아이솔 슈터 = 아이솔 점수(핸들링 25%·득점력 75%, 체력 경기 시작 고정)의 절대값 가중 — 이전: isoScorer + handler×0.5 순위 가중
            const actor = pickWeightedActor(absWeight(isoCreationScore, SS.ISO_ABS_BASE, SS.ISO_ABS_POW), undefined, 'abs', undefined, usageMult);

            // [2026-10-28] Iso 선택 시점 킥아웃 폐지(사용자 결정) — Iso는 1대1 플레이로 남기고, 더블팀(헬프 성공)이 왔을 때만
            // possessionHandler 2.55 헬프 킥아웃이 패스 여부를 판정한다(패스 능력 × playStyle 마인드).

            // 아이소 진입 패스를 제공한 선수 (어시스트 후보)
            const passer = pickPasser(p => p.archetypes.connector + p.archetypes.handler * 0.3, actor.playerId);

            // 4존 선택: 3PT · Mid · Paint · Rim. Rim/Paint이면 resolveFinish로 마무리 결정.
            const isoZone = selectZone(['3PT', 'Mid', 'Paint', 'Rim'], actor, sliders, undefined, SS.PULLUP_THREE_FOLD);   // [2026-11-13] 풀업: 3점 성향 일부를 미드로
            if (isoZone === 'Rim' || isoZone === 'Paint') {
                const { zone, shotType } = resolveFinish(actor, 'drive', sliders, isoZone, 'created');
                return { playType, actor, secondaryActor: passer, preferredZone: zone, shotType, bonusHitRate: 0.00, drivers: [actor] };
            }
            return {
                playType,
                actor,
                secondaryActor: passer,
                preferredZone: isoZone,
                shotType: 'Pullup',
                bonusHitRate: 0.00 // Iso: 순수 스킬 기반
            };
        }
        case 'PnR_Handler': {
            // Best Handler
            // [2026-07-29] 기존 handler(핸들링+패싱만, 득점 요소 0)는 픽앤롤에서 직접 득점까지
            // 책임지는 액터 선정 기준으로는 부적합 — 패스는 평범해도 득점력이 뛰어난 스코어러(예:
            // 앤서니 에드워즈)가 순수 패서형에게 밀리는 문제가 있었음(실측: handler_old 71.6로 동급
            // 스코어러 중 최하위). Iso 액터 선정과 동일하게 isoScorer(드리블+종합 스코어링)를 주축으로
            // 하고 handler를 보조 가중치로 섞음 — handler 아키타입 자체는 다른 곳(패서 역할)에서 계속
            // 그대로 쓰이므로 여기서만 조합을 바꿈.
            if (blitz) return resolveBlitzPassOut(blitz.handler, blitz.screener);
            // [2026-11-13] PnR 핸들러 = √(볼 핸들링 × isoScorer)의 절대값 가중 — 이전: isoScorer + handler×0.5 순위 가중
            const actor = pickWeightedActor(absWeight(pnrCreationScore, SS.PNR_ABS_BASE, SS.PNR_ABS_POW), undefined, 'abs', undefined, usageMult);

            // [2026-10-24] 커버리지 무관 "더블팀 유도 후 킥아웃" 폐지 — 더블팀은 블리츠 커버리지에서만 일어난다(사용자 결정).
            // 블리츠 트랩 판정·패스아웃은 possessionHandler(resolveBlitzTrap) → resolveBlitzPassOut.

            const screener = pickWeightedActor(p => p.archetypes.screener + p.archetypes.roller * 0.5, actor.playerId, 'screener', screenPick(actor.playerId, screenEligible(actor.playerId)));

            // 4존 선택: 핸들러 풀업 or 스크린 후 드라이브.
            const zone = selectZone(['3PT', 'Mid', 'Paint', 'Rim'], actor, sliders, undefined, SS.PULLUP_THREE_FOLD);   // [2026-11-13] 풀업: 3점 성향 일부를 미드로
            if (zone === 'Rim' || zone === 'Paint') {
                const { zone: finishZone, shotType } = resolveFinish(actor, 'drive', sliders, zone, 'created');
                // [2026-11-06] 플레이 보너스 0.01 제거 — 원래 의도("스크린 풀업 소폭")를 2026-10-24 스크린 판정(resolveScreen)이
                // 직접 계산하므로 이중 가산이었음 (server 미러). 이전: bonusHitRate: 0.01
                return { playType, actor, secondaryActor: screener, preferredZone: finishZone, shotType, bonusHitRate: 0 /* 0.01 */, drivers: [actor] };
            }
            return {
                playType,
                actor,
                secondaryActor: screener,
                preferredZone: zone,
                shotType: 'Pullup',
                // [2026-11-06] 플레이 보너스 제거(위와 같은 이유) — 이전: bonusHitRate: 0.01
                bonusHitRate: 0 /* 0.01 */
            };
        }
        case 'PnR_Roll': {
            // Handler passes to Roller (Finisher)
            // [2026-07-29] roller 아키타입(speed 30% 반영)만으로는 C가 PF/SF보다 낮게 나와(32 TEST
            // 실측: roller 평균 C 67.7 < PF 73.9 < SF 74.9) 롤맨 역할이 빅맨에게 편중되지 않는 문제가
            // 있었음 — 포지션 가중치를 곱해 롤맨을 프론트코트로 제한.
            // [2026-09-10] C 0.7/PF 0.3/그 외 0 → C 0.5/PF 0.3/SF 0.15/그 외 0 — 빅윙 SF 참여 허용
            const rollWeights = SIM_CONFIG.POSITION_WEIGHT.PNR_ROLL;
            const screener = pickWeightedActor(
                p => (p.archetypes.roller + p.archetypes.screener * 0.5) * (rollWeights[p.position] ?? 0),
                undefined, SIM_CONFIG.PLAY_SELECTION.SCREEN_FINISHER_ROLE,
                screenPick(undefined, p => (rollWeights[p.position] ?? 0) > 0)
            );

            // [2026-07-31] 더블팀 유도 후 킥아웃 — POST_KICKOUT과 동일 구조, PROB_MAX만 절반(0.20).
            // 롤맨은 캐치 즉시 결정해야 해서 포스트업보다 킥아웃 판단 여유가 적음.
            const prkCfg = SIM_CONFIG.PNR_ROLL_KICKOUT;
            const rollPassing = (screener.attr.passVision + screener.attr.passAcc) / 2;
            const rollPassingNorm = Math.max(0, Math.min(1,
                (rollPassing - prkCfg.PASSING_MIN) / (prkCfg.PASSING_MAX - prkCfg.PASSING_MIN)));
            let rollKickChance = prkCfg.PROB_MIN + (prkCfg.PROB_MAX - prkCfg.PROB_MIN) * Math.pow(rollPassingNorm, prkCfg.CURVE_EXPONENT);
            // [2026-07-31] playStyle 보정 소급 적용 (Iso/PnR_Handler와 동일 패턴)
            const rollPs = playStyleOf(team, screener);   // [2026-12-04] 선수 지침 ② 반영
            rollKickChance *= kickoutMindset(rollPs) * SIM_CONFIG.HELP_KICKOUT.PRE_ROLL_SCALE;

            if (rnd() < rollKickChance) {
                const kickTarget = pickWeightedActor(openW(p => p.archetypes.spacer), screener.playerId, 'spot', undefined, catchMult);
                const passIqBonus = Math.max(0,
                    (screener.attr.passIq - prkCfg.PASSIQ_BONUS_NEUTRAL) / 30 * prkCfg.PASSIQ_BONUS_SCALE);

                const koZone = selectZone(['3PT', 'Mid', 'Paint', 'Rim'], kickTarget, sliders);
                if (koZone === 'Rim' || koZone === 'Paint') {
                    // [2026-08-03] 킥아웃 마무리 context를 'drive'로 고정하면 훅슛(Hook)이 gating 조건
                // (context === 'post' || 'roll')을 절대 못 넘어 킥아웃에서만 훅슛이 원천 봉쇄되는
                // 문제가 있었음 — 킥아웃을 받은 선수가 페인트에서 훅슛으로 마무리하는 건 playType과
                // 무관하게 자연스러운 장면이라 4개 playType 전부 'post'로 통일(Rim은 원래 context
                // 무관이라 영향 없음, Paint는 Floater/Hook/Jumper 전부 열림).
                const { zone, shotType } = resolveFinish(kickTarget, 'post', sliders, koZone, 'created');
                    return { playType, actor: kickTarget, secondaryActor: screener, preferredZone: zone, shotType, bonusHitRate: 0.01 + passIqBonus, isKickout: true };
                }
                return {
                    playType,
                    actor: kickTarget,
                    secondaryActor: screener,
                    preferredZone: koZone,
                    shotType: koZone === '3PT' ? 'CatchShoot' : 'Jumper',
                    bonusHitRate: 0.01 + passIqBonus,
                    isKickout: true
                };
            }

            const handler = pickPasser(p => p.archetypes.handler, screener.playerId);
            const rollZone = selectZone(['Rim', 'Paint', 'Mid'], screener, sliders);
            if (rollZone === 'Rim' || rollZone === 'Paint') {
                const { zone, shotType } = resolveFinish(screener, 'roll', sliders, rollZone, 'open');
                return { playType, actor: screener, secondaryActor: handler, preferredZone: zone, shotType, bonusHitRate: 0.03 };
            }
            return {
                playType,
                actor: screener,
                secondaryActor: handler,
                preferredZone: 'Mid',
                shotType: 'Jumper',
                bonusHitRate: 0.03
            };
        }
        case 'PnR_Pop': {
            // Handler passes to Popper
            // [2026-07-29] popper 아키타입 자체가 이제 screener 성분을 포함하도록 개편됐지만(popper
            // 공식 참고), 스크린을 설 수 있는 사람은 결국 PnR_Roll과 동일한 풀(C/PF)이어야 하므로 같은
            // 자격 기준(SIM_CONFIG.POSITION_WEIGHT.PNR_ROLL)을 재사용해 SF 이하는 완전히 배제한다.
            // popper 공식 자체가 이미 C/PF를 거의 동률로 갈라주므로(32 TEST 실측 확인) 여기선 추가
            // 배율 없이 자격 필터만 적용.
            // [2026-07-31] popper는 순수 능력치(strength/height/weight/3점 스킬) 기반이라 zonePref.three
            // (3점을 쏠 "의향")를 전혀 안 보는 문제가 있었음 — 3점 텐던시가 0인 선수도 스크리닝/피지컬
            // 점수만 높으면 뽑혀서 무조건 3점을 쏘게 됨(찰스 바클리 실측 사례). selectZone()과 동일한
            // 소프트 임계값(ZONE_PREF_THRESHOLD)을 재사용해 페널티 적용.
            // [2026-09-10] 기존엔 popEligible을 후보 자격(eligibleFilter)에만 쓰고 실제 가중치
            // 계산엔 안 곱해서, PnR_Roll과 달리 SF가 C/PF와 동등하게(다운웨이트 없이) 경쟁하는
            // 불일치가 있었음 — PNR_ROLL에 SF 0.15를 추가하면서 Roll과 동일하게 가중치도 곱하도록 수정.
            const popEligible = SIM_CONFIG.POSITION_WEIGHT.PNR_ROLL;
            // [2026-09-10] zonePref.three 페널티를 이진(임계값 미만 무조건 ×0.2)에서 비례식으로 교체 —
            // 임계값(0.15) 바로 아래인 선수와 진짜 3점 텐던시가 0인 선수(고베어급)가 똑같이 0.2배만
            // 페널티를 받던 문제. 0에 가까울수록 더 강하게 깎임(최저 ×0.05) — 순수 림러너는 거의
            // 배제되고, 진짜 스트레치 빅(텐던시·스킬 둘 다 있음)은 그대로 기능 유지(docs/history/
            // dev-log.md 실측 확인: 전통 빅맨 3PA -78~-92%, 스트레치 빅 3PA -0.6~-14%).
            // [2026-10-24] 3점·미드 텐던시가 둘 다 0인 선수(팝아웃 후 쏠 존이 없음)는 팝퍼 후보에서 배제.
            // 코트에 남는 후보가 없으면 배제 없이 슬롯 자격만으로 선정 — 팝을 부른 전술·로스터 구성의 결과는
            // 유저 책임(빈도 보정·플레이 전환 없음, 사용자 결정), 슛 존은 selectZone 폴백(능력치 최고 존)이 정한다.
            const canPop = (p: LivePlayer) => (popEligible[p.position] ?? 0) > 0 && (p.zonePref.three > 0 || p.zonePref.mid > 0);
            const popFilter = players.some(canPop) ? canPop : (p: LivePlayer) => (popEligible[p.position] ?? 0) > 0;
            const popper = pickWeightedActor(
                p => {
                    const threePenalty = Math.max(0.05, Math.min(1.0,
                        p.zonePref.three / SIM_CONFIG.ZONE_SELECTION.ZONE_PREF_THRESHOLD));
                    return p.archetypes.popper * (popEligible[p.position] ?? 0) * threePenalty;
                },
                undefined, SIM_CONFIG.PLAY_SELECTION.SCREEN_FINISHER_ROLE,
                screenPick(undefined, popFilter)
            );
            const handler = pickPasser(p => p.archetypes.handler, popper.playerId);
            // [2026-10-18] 팝아웃 구역을 3점 고정 → 팝퍼 본인 구역 성향(3PT vs Mid) + 팀 shot_3pt/shot_mid
            // 슬라이더로 결정. 3점 텐던시가 낮은 빅맨이 팝을 받으면 무조건 3점을 쏘던 문제 — 실제로는
            // 엘보(미드레인지)로 팝. 플레이 빈도(전술)는 그대로, 마무리 슛만 선수 성향을 따름(docs/history/dev-log.md).
            const popZone = selectZone(['3PT', 'Mid'], popper, sliders) as '3PT' | 'Mid';
            return {
                playType,
                actor: popper,
                secondaryActor: handler,
                preferredZone: popZone,
                shotType: popZone === '3PT' ? 'CatchShoot' : 'Jumper',
                bonusHitRate: 0.01 // PnR_Pop: 팝아웃 오픈 슛 소폭
            };
        }
        case 'PostUp': {
            // Best Post Scorer
            // [2026-09-15] 포지션 가중치(SIM_CONFIG.POSITION_WEIGHT.POST_UP) 제거 — 실제 NBA에서도
            // SGA/하든/듀란트처럼 빅맨이 아닌 스코어러가 포스트업을 자주 쓰므로, "누가 이 플레이를
            // 할 자격이 있는가"를 포지션이 아니라 postScorer 순수 실력으로만 경쟁시킨다(Iso/
            // PnR_Handler와 동일 패턴). 10시즌 리그 시뮬레이션 검증: 포지션별 터치 비중이 실력
            // 기준으로 합리적으로 재분배(C 46.5%→31.4%, PG 4.0%→12.3%)되고, 엘리트 빅(요키치/
            // 엠비드)은 -5~7%만 손해보며 최상위권을 유지, 공격력이 약한 전통 빅맨(고베어 등)만
            // 크게 손해(-30~45%, PostUp 극대화 전술 기준) — docs/history/dev-log.md 참고.
            // [2026-10-24] 체격 혼합(SIM_CONFIG.POST_SELECTION.PHYSIQUE_WEIGHT) — postScorer엔 체격이 없어 엘리트 윙·가드가 빅맨과
            // 같은 점수(드렉슬러 89·조던 95 vs 올라주원 93)를 받아 PostUp의 절반을 외곽 선수가 가져갔음. 포지션 제한이 아니라 체격 비중.
            const postPhysW = SIM_CONFIG.POST_SELECTION.PHYSIQUE_WEIGHT;
            // [2026-11-13] 포스트업 슈터 = 포스트 기술^0.7 × 체격^0.3의 절대값 가중 — 이전: postScorer·체격 선형 혼합 순위 가중
            void postPhysW;
            const actor = pickWeightedActor(absWeight(postScore, SS.POST_ABS_BASE, SS.POST_ABS_POW), undefined, 'abs', undefined, usageMult);

            // [2026-07-31] 더블팀 유도 후 킥아웃 — postScorer vs postPassing 비율 방식은 같은
            // 0~99 스케일이라 순수 스코어러(샤킬 등)도 킥아웃률이 40%에 육박하는 문제가 있었음
            // (32 TEST 6 설계 논의). postPassing(시야+정확도) 단독 기준 지수 커브로 교체 —
            // 저~중위권은 거의 0에 눌려있다가 최상위권(요키치급)만 급격히 오르는 형태.
            const pkCfg = SIM_CONFIG.POST_KICKOUT;
            const postPassing = (actor.attr.passVision + actor.attr.passAcc) / 2;
            const passingNorm = Math.max(0, Math.min(1,
                (postPassing - pkCfg.PASSING_MIN) / (pkCfg.PASSING_MAX - pkCfg.PASSING_MIN)));
            let kickChance = pkCfg.PROB_MIN + (pkCfg.PROB_MAX - pkCfg.PROB_MIN) * Math.pow(passingNorm, pkCfg.CURVE_EXPONENT);
            // [2026-07-31] playStyle 보정 소급 적용 (Iso/PnR_Handler와 동일 패턴)
            const postPs = playStyleOf(team, actor);   // [2026-12-04] 선수 지침 ② 반영
            kickChance *= kickoutMindset(postPs) * SIM_CONFIG.HELP_KICKOUT.PRE_ROLL_SCALE;

            if (rnd() < kickChance) {
                // 킥아웃 확정 — 오픈 슈터에게 패스, actor를 교체하고 포스트 선수는 어시스트 후보로
                const kickTarget = pickWeightedActor(openW(p => p.archetypes.spacer), actor.playerId, 'spot', undefined, catchMult);
                // passIq 기반 성공률 보너스 (DriveKick의 driveBonus와 동일 패턴)
                const passIqBonus = Math.max(0,
                    (actor.attr.passIq - pkCfg.PASSIQ_BONUS_NEUTRAL) / 30 * pkCfg.PASSIQ_BONUS_SCALE);

                const koZone = selectZone(['3PT', 'Mid', 'Paint', 'Rim'], kickTarget, sliders);
                if (koZone === 'Rim' || koZone === 'Paint') {
                    // [2026-08-03] 킥아웃 마무리 context를 'drive'로 고정하면 훅슛(Hook)이 gating 조건
                // (context === 'post' || 'roll')을 절대 못 넘어 킥아웃에서만 훅슛이 원천 봉쇄되는
                // 문제가 있었음 — 킥아웃을 받은 선수가 페인트에서 훅슛으로 마무리하는 건 playType과
                // 무관하게 자연스러운 장면이라 4개 playType 전부 'post'로 통일(Rim은 원래 context
                // 무관이라 영향 없음, Paint는 Floater/Hook/Jumper 전부 열림).
                const { zone, shotType } = resolveFinish(kickTarget, 'post', sliders, koZone, 'created');
                    return { playType, actor: kickTarget, secondaryActor: actor, preferredZone: zone, shotType, bonusHitRate: 0.01 + passIqBonus, isKickout: true };
                }
                return {
                    playType,
                    actor: kickTarget,
                    secondaryActor: actor,
                    preferredZone: koZone,
                    shotType: koZone === '3PT' ? 'CatchShoot' : 'Jumper',
                    bonusHitRate: 0.01 + passIqBonus,
                    isKickout: true
                };
            }

            // 기존 로직: 포스트 선수 본인이 마무리 (엔트리 패서는 이 경로에서만 어시스트 후보)
            const entryPasser = pickPasser(p => p.archetypes.handler + p.archetypes.connector * 0.5, actor.playerId);
            // [2026-11-11] 포스트업 매치업 — 위치는 수비수가 정해진 뒤 호출부가 finishPostUp()으로 확정한다
            // (맨투맨 = 포스트 대결 배율, 지역방어 = 배율 없이 수비수보다 먼저). 꺼져 있으면 이전처럼 여기서 바로 정함 (server 미러)
            if (POST_MATCHUP.ENABLED) {
                return { playType, actor, secondaryActor: entryPasser, preferredZone: 'Paint', shotType: 'Hook', bonusHitRate: 0.01, postPending: true };
            }
            const { zone, shotType } = finishPostUp(actor, sliders);
            return { playType, actor, secondaryActor: entryPasser, preferredZone: zone, shotType, bonusHitRate: 0.01 };
        }
        case 'CatchShoot': {
            // Best Spacer
            // [2026-07-31] spacer도 PnR_Pop의 popper와 동일한 문제 — zonePref.three 페널티 적용
            // [2026-10-18] 이진(임계값 미만 ×0.2) → PnR_Pop과 같은 비례식(최저 ×0.05) — 0.15에서 5배 뛰던 계단 제거,
            // 3점 텐던시 0인 선수의 캐치앤슛 3점 정리.
            // [2026-11-13] 패서(볼 핸들러 점수)를 먼저 고르고, 슈터는 나머지 4명 중 스팟업 계열(순위표 없음 + 득점 위협 기준 오픈도)
            const csPasser = pickPasser(bhScore);
            const actor = pickWeightedActor(openW(p => p.archetypes.spacer * Math.max(0.05, Math.min(1.0,
                p.zonePref.three / SIM_CONFIG.ZONE_SELECTION.ZONE_PREF_THRESHOLD))), csPasser.playerId, 'spot', undefined, catchMult);
            const passer = csPasser;

            // [2026-07] 캐치앤슛은 3점 전용으로 고정 — 미드/페인트/림까지 포함하면 실제 현대
            // 농구의 "catch-and-shoot"(캐치 후 즉시 점퍼) 개념과 어긋나고, 드라이브&풀업 계열
            // 플레이타입(Cut/DriveKick/PnR_Roll 등)과 판정 로직이 겹쳐서 3점으로 좁혔다.
            // 아래 원래 로직(존 선호도에 따라 캐치 후 펌프페이크 → 드라이브 전환)은 삭제하지
            // 않고 주석 처리만 해서 남겨둔다.
            //
            // const catchZone = selectZone(['3PT', 'Mid', 'Paint', 'Rim'], actor, sliders);
            // if (catchZone === 'Rim' || catchZone === 'Paint') {
            //     const { zone: finishZone, shotType } = resolveFinish(actor, 'drive', sliders, catchZone);
            //     return { playType, actor, secondaryActor: passer, preferredZone: finishZone, shotType, bonusHitRate: 0.02 };
            // }
            return {
                playType,
                actor,
                secondaryActor: passer,
                preferredZone: '3PT', // 고정: 캐치앤슛은 항상 3점
                shotType: 'CatchShoot',
                bonusHitRate: 0.02
            };
        }
        case 'Cut': {
            // Best Driver/Cutter
            // [2026-11-13] 패서(볼 핸들러 점수) 먼저, 컷 슈터 = 컷 점수(오프볼·림 마무리·수직·체격) × 슈팅 위협 기준 오픈도
            const cutPasser = pickPasser(bhScore);
            const actor = pickWeightedActor(shootOpen(cutScore), cutPasser.playerId, 'spot');
            const passer = cutPasser;
            // [2026-10-30] 컷 = 림으로 최단거리 돌격 — 개인 존 성향 대신 고정 비율(림 CUT.RIM_SHARE, 나머지 페인트), 미드 풀업 없음
            const cutZone: 'Rim' | 'Paint' = rnd() < SIM_CONFIG.CUT.RIM_SHARE ? 'Rim' : 'Paint';
            const { zone, shotType } = resolveFinish(actor, 'drive', sliders, cutZone, 'open');
            return { playType, actor, secondaryActor: passer, preferredZone: zone, shotType, bonusHitRate: 0.03 };
        }
        case 'Handoff': {
            // Shooter getting ball from Big
            const actor = pickWeightedActor(p => p.archetypes.spacer + p.archetypes.driver * 0.5, undefined, SIM_CONFIG.PLAY_SELECTION.HANDOFF_RECEIVER_ROLE, undefined, catchMult);
            // [2026-07-29] 기존 screener(체격만)는 무톰보/드러먼드/고베어 같은 손기술 최악의 림프로텍터가
            // 요키치/사보니스 같은 진짜 플레이메이킹 허브 빅보다 위로 뽑히는 왜곡이 있었다(실측: 요키치
            // hands98/passIq98인데 12위, 고베어 hands48/passIq52인데 11위). Handoff는 순수 스크린이
            // 아니라 빅맨이 직접 볼을 다루다 넘겨주는 역할이라 손기술+패스IQ가 핵심 — screener 대신
            // passIq/hands 기반 허브 스코어로 교체하고, PnR_Roll과 동일한 자격 제한(C/PF만)을 재사용.
            // [2026-10-24] 자격: 슬롯 포지션(POSITION_WEIGHT.PNR_ROLL) → 체격 자격(screenEligible)으로 교체
            const big = pickWeightedActor(
                // [2026-10-24] 패서 집중 증폭(pickPasser와 동일: (passVision×passIq/2500)^1.5) — 기존 선형 가중은 점수 폭(70~95)이
                // 좁아 패스 능력이 사실상 무시됐음(패스 45/38/32 벤 월리스가 허브 상위 10위). 핸드오프는 스크린 파생 액션만이
                // 아니라 패서 주도 액션이기도 해서 큰 볼핸들러(시몬스·매직) 허브 증가를 수용(사용자 결정).
                p => (p.attr.passIq * 0.5 + p.attr.hands * 0.5) * Math.pow(p.attr.passVision * p.attr.passIq / 2500, 1.5),
                actor.playerId, 'handler',
                screenEligible(actor.playerId),
                usageMult
            );

            // 핸드오프 후 캐치 → 4존 선택. 존 선호도에 따라 드라이브 가능.
            const hoZone = selectZone(['3PT', 'Mid', 'Paint', 'Rim'], actor, sliders);
            if (hoZone === 'Rim' || hoZone === 'Paint') {
                const { zone: finishZone, shotType } = resolveFinish(actor, 'drive', sliders, hoZone, 'created');
                return { playType, actor, secondaryActor: big, preferredZone: finishZone, shotType, bonusHitRate: 0.02, drivers: [actor] };
            }
            return {
                playType,
                actor,
                secondaryActor: big,
                preferredZone: hoZone,
                shotType: hoZone === '3PT' ? 'CatchShoot' : 'Jumper',
                bonusHitRate: 0.02
            };
        }
        case 'Transition': {
            // [2026-10-28] 속공 재설계 — 볼 운반자 / 러너 / 트레일러 분리 + 진입 선수(수비 리바운더·스틸러) 분기.
            // 진입 선수가 운반 능력이 있으면 그랩 앤 고(본인이 운반), 아니면 아웃렛(진입 선수 → 볼핸들러). 진입 선수 불명(데드볼 등)이면 볼핸들러.
            const touchdown = (p: LivePlayer) => p.archetypes.connector + ((p.attr.passVision + p.attr.passAcc) / 2) * 0.5;
            const tsCfg = SIM_CONFIG.TRANSITION_SHOT;
            const entryPlayer = transition?.entryPlayer && players.some(p => p.playerId === transition.entryPlayer!.playerId)
                ? transition.entryPlayer : undefined;
            const grabAndGo = !!entryPlayer && SIM_CONFIG.TRANSITION_FLOW.ENABLED && isGrabAndGo(players, entryPlayer);
            let actor: LivePlayer;
            let outletPasser: LivePlayer | undefined;
            if (entryPlayer && grabAndGo) {
                actor = entryPlayer;
                // 그랩 앤 고(수비 리바운드·스틸) = 패스 없음 → 본인 마무리 시 어시스트 없음(사용자 결정)
                outletPasser = undefined;
            } else if (entryPlayer && SIM_CONFIG.TRANSITION_FLOW.ENABLED) {
                actor = pickWeightedActor(p => p.attr.spdBall + p.archetypes.handler, entryPlayer.playerId, 'shooter', undefined, usageMult);
                outletPasser = entryPlayer;
            } else {
                actor = pickWeightedActor(p => p.attr.spdBall + p.archetypes.handler, undefined, 'shooter', undefined, usageMult);
                outletPasser = pickPasser(touchdown, actor.playerId);
            }
            const selfRole: 'grabGo' | 'handler' = grabAndGo ? 'grabGo' : 'handler';

            // 속공은 림·페인트가 대부분 — 3점 가중치 TRANSITION_SHOT.THREE_MULT
            const trZone = selectZone(['3PT', 'Paint', 'Rim'], actor, sliders, { '3PT': tsCfg.THREE_MULT });
            if (trZone === '3PT') {
                // 속공 3점: 운반자 풀업 또는 먼저 뛴 동료(spacer, 리바운더 트레일 빅 포함)의 캐치앤슛
                const trPassing = (actor.attr.passVision + actor.attr.passAcc) / 2;
                const trPassNorm = Math.max(0, Math.min(1, (trPassing - 40) / 59));
                const trailerChance = Math.min(tsCfg.TRAILER_MAX,
                    (tsCfg.TRAILER_BASE + tsCfg.TRAILER_PASS_SCALE * trPassNorm) * kickoutMindset(playStyleOf(team, actor)));   // [2026-12-04] 선수 지침 ② 반영
                if (rnd() < trailerChance) {
                    // [2026-10-30] 진짜 슈터 우선 — spacer 하한 초과분의 거듭제곱 가중(이전 spacer 선형: 트레일러 3점의 22%가 센터)
                    const trailer = pickWeightedActor(p => Math.pow(Math.max(0, p.archetypes.spacer - tsCfg.TRAILER_SPACER_FLOOR), tsCfg.TRAILER_SPACER_POW), actor.playerId, 'receiver', undefined, catchMult);
                    if (trailer.playerId !== actor.playerId) {
                        return { playType, actor: trailer, secondaryActor: actor, preferredZone: '3PT', shotType: 'CatchShoot', bonusHitRate: 0.04, transitionRole: 'trailer' };
                    }
                }
                return { playType, actor, secondaryActor: outletPasser, preferredZone: '3PT', shotType: 'Pullup', bonusHitRate: 0.04, transitionRole: selfRole };
            }

            // 림·페인트: 앞서 뛴 러너(스피드·점프·드라이버, 아웃렛 리바운더는 마지막 출발이라 제외)에게 패스할지 판정
            // [2026-10-28] 러너 = 스피드·점프·드라이버 + 체격(림 런), 수비 리바운드 진입이면 리바운드 경합 정도(리바운드 점수/팀 최고)만큼 감점
            const tfCfg = SIM_CONFIG.TRANSITION_FLOW;
            const rbCfg = SIM_CONFIG.REBOUND;
            const rebScore = (p: LivePlayer) => Math.pow(Math.max(1, p.attr.defReb * rbCfg.DRB_REB_WEIGHT + p.attr.boxOut * rbCfg.DRB_BOXOUT_WEIGHT
                + p.attr.vertical * rbCfg.DRB_VERTICAL_WEIGHT + p.attr.strength * rbCfg.DRB_STRENGTH_WEIGHT), rbCfg.SKILL_EXPONENT);
            const rebMax = Math.max(1, ...players.map(rebScore));
            const rebPenalty = transition?.entry === 'defReb' ? tfCfg.RUNNER_REB_PENALTY * (team.tactics.sliders.defReb / 5) : 0;
            const physW = tfCfg.RUNNER_PHYSIQUE_WEIGHT;
            const runner = pickWeightedActor(
                p => ((p.attr.speed * 0.4 + p.attr.vertical * 0.3 + p.archetypes.driver * 0.3) * (1 - physW) + calculateScreenerPhysique(p.attr) * physW)
                    * Math.max(0.1, 1 - rebPenalty * rebScore(p) / rebMax),
                actor.playerId, 'receiver',
                (entryPlayer && !grabAndGo) ? (p => p.playerId !== entryPlayer.playerId) : undefined,
            );
            if (SIM_CONFIG.TRANSITION_FLOW.ENABLED && runner.playerId !== actor.playerId
                && rnd() < transitionRunnerPassChance(actor, runner, playStyleOf(team, actor))) {
                const rz = selectZone(['Paint', 'Rim'], runner, sliders);
                const { zone, shotType } = resolveFinish(runner, 'drive', sliders, rz, 'open');
                return { playType, actor: runner, secondaryActor: actor, preferredZone: zone, shotType, bonusHitRate: 0.04, transitionRole: 'runner' };
            }
            const { zone, shotType } = resolveFinish(actor, 'drive', sliders, trZone, 'transitionPush');
            return { playType, actor, secondaryActor: outletPasser, preferredZone: zone, shotType, bonusHitRate: 0.04, transitionRole: selfRole };
        }
        case 'Putback': {
            // Second Chance
            // [2026-07-29] 기존 reb(공격+수비+박스아웃 평균)는 Putback(공격리바운드 직후 세컨드찬스)
            // 상황에 수비리바운드 능력까지 섞여서 부정확했다(실측: 알 호포드 offReb 35인데 reb종합
            // 61.3으로 과대평가). 공격 리바운드(offReb)만 쓰고, 점프력(vertical)·허슬을 반영해서
            // 로드먼/벤 월리스/조쉬 하트 같은 허슬형도 정당하게 평가되도록 재정의.
            // [2026-11-04] 리바운더 본인이 슛(putbackActor). 미지정 시(구 호출부) 기존 가중 추첨.
            const actor = putbackActor ?? pickWeightedActor(p =>
                p.attr.offReb * 0.40 +
                p.attr.vertical * 0.30 +
                p.attr.hustle * 0.20 +
                (((p.attr.closeShot + p.attr.layup + p.attr.dunk) / 3) * 0.10)
            );
            const { zone: pbZone, shotType: pbShotType } = resolveFinish(actor, 'putback', sliders, undefined, 'open');
            return {
                playType,
                actor,
                preferredZone: pbZone,
                shotType: pbShotType,
                bonusHitRate: SIM_CONFIG.PUTBACK.HIT_MOD, // [2026-11-04] 이전 0.05 고정
            };
        }
        case 'OffBallScreen': {
            // 오프볼 스크린 후 슈터 캐치앤슛
            // 1. 슈터: 스크린을 활용하는 캐치앤슛 전문가
            // [2026-11-13] 패서(볼 핸들러 점수) 먼저, 슈터 = 받는 플레이(오프스크린 점수)
            const obsPasser = pickPasser(bhScore);
            const actor = pickWeightedActor(offScreenScore, obsPasser.playerId, 'receiver', undefined, catchMult);
            // 2. 스크리너: 오프볼 스크린 퀄리티 (피지컬 기반)
            // [2026-07-29] role 파라미터 누락 버그 수정 — 기본값('shooter')이 적용돼서 옵션랭크
            // 배율/볼도미넌스(반전 없음)/playStyle(슛선호 유리)가 전부 스크리너 역할에 안 맞게
            // 적용되고 있었음. Handoff의 big, PnR_Handler의 screener와 동일하게 패서 계열로 통일. [2026-11-16] 스크리너는 'screener' 역할(볼 소유 성향 반대, 슛·패스 선호 미적용)
            const screener = pickWeightedActor(p => p.archetypes.screener, actor.playerId, 'screener', screenPick(actor.playerId));
            // 3. 패서: 스크린 후 오픈된 슈터를 찾아 패스 (어시스트 담당)
            const passer = obsPasser;

            // 스크린 퀄리티 → bonusHitRate 보정
            // screener 아키타입 50 기준, 0~100 범위 → 0.00~0.02 보너스
            const screenBonus = SIM_CONFIG.SCREEN.OFFBALL_JUDGED ? 0 : 0.02 + Math.max(0, (screener.archetypes.screener - 50) / 50 * 0.02);   // [2026-12-02] 판정을 쓰면 기본 보너스·체격 보너스 모두 없음(스크린 판정이 대신한다)

            // [Play Redirect] 존 선호도에 따라 스크린 후 컬 드라이브 가능
            const obsZone = selectZone(['3PT', 'Mid', 'Paint', 'Rim'], actor, sliders);
            if (obsZone === 'Rim' || obsZone === 'Paint') {
                const { zone: finishZone, shotType } = resolveFinish(actor, 'drive', sliders, obsZone, 'created');
                return { playType, actor, secondaryActor: passer, screener, preferredZone: finishZone, shotType, bonusHitRate: screenBonus, drivers: [actor] };
            }
            return {
                playType, actor, secondaryActor: passer,
                screener,
                preferredZone: obsZone,
                shotType: obsZone === '3PT' ? 'CatchShoot' : 'Jumper',
                bonusHitRate: screenBonus
            };
        }
        case 'DriveKick': {
            // 드라이브 킥아웃: 드라이버가 침투 후 외곽 슈터에게 패스
            // [2026-11-13] 드라이버 먼저, 킥아웃 수신자 = 스팟업 계열(순위표 없음 + 득점 위협 기준 오픈도)
            const driver = pickPasser(p => p.archetypes.driver + p.archetypes.handler * 0.3);
            const actor = pickWeightedActor(openW(p => p.archetypes.spacer + p.attr.out * 0.3), driver.playerId, 'spot', undefined, catchMult);

            // 드라이버 퀄리티 → bonusHitRate 보정
            // 침투력 (speed, agility, handling) + 킥아웃 패스 (passVision, passAcc)
            const penetration = (driver.attr.speed + driver.attr.agility + driver.attr.handling) / 3;
            const kickPass = (driver.attr.passVision + driver.attr.passAcc) / 2;
            const driveQuality = penetration * 0.6 + kickPass * 0.4;
            const driveBonus = Math.max(0, (driveQuality - 70) / 30 * 0.02);

            // [Fix][2026-07-29] 기존엔 "킵 vs 킥아웃"을 스팟업 슈터(actor)의 존 선호도로 결정했는데,
            // 이건 드라이버 본인의 침투/패스 성향과 무관한 엉뚱한 기준이었다. 드라이버의 침투력
            // 대 킥아웃 패스력 비율로 직접 결정하도록 분리.
            const keepChance = penetration / (penetration + kickPass);
            if (rnd() < keepChance) {
                // 드라이버가 직접 마무리 → actor를 driver로 교체, 어시스트 없음 (드라이버 본인 존 선호도 사용)
                const driveZone = selectZone(['Rim', 'Paint'], driver, sliders) as 'Rim' | 'Paint';
                const { zone: finishZone, shotType } = resolveFinish(driver, 'drive', sliders, driveZone, 'created');
                return { playType, actor: driver, preferredZone: finishZone, shotType, bonusHitRate: 0.02 + driveBonus, drivers: [driver] };
            }

            // 킥아웃 확정 → 스팟업 슈터(actor)의 존 선호도로 어디서 쏠지 결정
            const dkZone = selectZone(['3PT', 'Mid', 'Paint', 'Rim'], actor, sliders);
            if (dkZone === 'Rim' || dkZone === 'Paint') {
                const { zone: finishZone, shotType } = resolveFinish(actor, 'drive', sliders, dkZone, 'created');
                return { playType, actor, secondaryActor: driver, preferredZone: finishZone, shotType, bonusHitRate: 0.02 + driveBonus, drivers: [driver, actor] };
            }
            return {
                playType, actor, secondaryActor: driver,
                preferredZone: dkZone,
                shotType: dkZone === '3PT' ? 'CatchShoot' : 'Jumper',
                bonusHitRate: 0.02 + driveBonus,
                drivers: [driver]
            };
        }
        default: {
            const actor = players[Math.floor(rnd() * players.length)];
            return { playType: 'Iso', actor, preferredZone: 'Mid', shotType: 'Jumper', bonusHitRate: 0 };
        }
    }
}
