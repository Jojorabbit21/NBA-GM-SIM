// AUTO-GENERATED from services/game/engine/pbp/playerInstructions.ts — do not edit. Change the client file, then run: node engine-check/mirror.mjs --write
import type { LivePlayer, TeamState } from './pbpTypes.ts';
import { SIM_CONFIG } from '../../game/config/constants.ts';

/**
 * [2026-12-02] 선수별 전술 지침 중 수치를 읽는 쪽 (docs/plan/player-instructions-plan.md) — server 미러는 생성물.
 * 지침이 없으면 전부 팀 값 그대로라 이전 동작과 같다.
 */

/** 지침 값은 1 / -1만 인정한다(그 밖의 값은 0) — 저장 검증(DB CHECK `player_instructions_valid`)과 별개로, 곱셈에 쓰는 자리에서 범위를 벗어난 값이 효과를 키우지 못하게 한다 */
const step = (v: unknown): -1 | 0 | 1 => v === 1 ? 1 : v === -1 ? -1 : 0;

/**
 * 그 선수가 그 구역의 슛을 직접 맡을 때의 수비 강도 = 팀 슬라이더 + 지침 × 단계 수 (1~10). 단계 수는 SIM_CONFIG.PLAYER_INSTRUCTION.
 *   rimDef: 림·페인트(골밑 수비 지침) / contest: 미드·3점(컨테스트 지침)  — [2026-12-03] 구역별로 나눔, [2026-12-04] 모든 구역용 pressure(12-02 시험)는 삭제
 *   zone 없이 부르면(체력 소모) 두 구역 지침의 평균을 쓴다 — 절반의 장면에서만 강도가 다르기 때문.
 */
export function defIntensityOf(team: TeamState, player?: LivePlayer, zone?: 'Rim' | 'Paint' | 'Mid' | '3PT'): number {
    const base = team.tactics.sliders.defIntensity;
    const inst = player ? team.tactics.playerInstructions?.[player.playerId] : undefined;
    if (!inst) return base;
    const C = SIM_CONFIG.PLAYER_INSTRUCTION;
    const rim = step(inst.rimDef) * C.RIM_STEP, con = step(inst.contest) * C.CONTEST_STEP;
    const d = zone === undefined ? (rim + con) / 2 : (zone === 'Rim' || zone === 'Paint') ? rim : con;
    return d ? Math.max(1, Math.min(10, base + d)) : base;
}

/**
 * [2026-12-04] 픽앤롤 수비 지침 — 그 선수가 스크리너의 수비수일 때의 커버리지 설정(0 드롭 위주 / 1 헤지 위주 / 2 블리츠 위주, SIM_CONFIG.PNR_COVERAGE.DIST).
 * 지침이 있으면 팀 설정에 더하는 것이 아니라 대신 쓴다: -1 "최대한 골밑을 수비하라" = 0, 1 "볼 핸들러를 압박하라" = 2. 없으면 팀 슬라이더 그대로.
 * 지역방어(항상 드롭)와 스위치 판정은 이 값을 읽지 않는다.
 */
export function pnrDefenseOf(team: TeamState, screenerDefender?: LivePlayer): number {
    const inst = screenerDefender ? team.tactics.playerInstructions?.[screenerDefender.playerId]?.pnrDef : undefined;
    if (inst === -1) return 0;
    if (inst === 1) return 2;
    return Math.max(0, Math.min(2, Math.round(team.tactics.sliders.pnrDefense)));
}

/**
 * [2026-12-04] 도움 수비 지침 — 누가 더 자주 도우러 가는가. 도움 수비수 추첨 가중치(helpDefIq)에 곱하는 배율:
 *   "적극 가담"(1) × HELP_WEIGHT_MULT, "자리 지킴"(-1) ÷ HELP_WEIGHT_MULT. 지침이 없으면 1(곱해도 값이 그대로라 이전과 같은 결과).
 *   팀이 도움 수비를 시도하는 빈도(슬라이더)와 성공 판정은 건드리지 않는다 — 몫만 옮긴다.
 */
export function helpWeightMult(team: TeamState, player: LivePlayer): number {
    const inst = team.tactics.playerInstructions?.[player.playerId]?.help ?? 0;
    const k = SIM_CONFIG.PLAYER_INSTRUCTION.HELP_WEIGHT_MULT;
    return inst === 1 ? k : inst === -1 ? 1 / k : 1;
}

/**
 * [2026-12-04] 받는 슛 지침 — 받아서 쏘는 장면의 선정 가중치에 곱하는 배율: "늘림"(1) × CATCH_WEIGHT_MULT, "줄임"(-1) ÷ CATCH_WEIGHT_MULT.
 *   장면: 캐치앤슛 슈터, 드라이브앤킥·포스트업·롤맨 킥아웃·블리츠 탈출 패스를 받는 선수, 속공 트레일러, 오프볼 스크린 슈터, 핸드오프 수신자(playTypes.ts).
 *   컷·속공 러너·롤맨·팝퍼(스크리너 지정의 몫)·도움 수비 킥아웃(상대 수비가 정함)에는 닿지 않는다. 플레이 횟수는 그대로 — 몫만 옮긴다.
 */
export function catchWeightMult(team: TeamState, player: LivePlayer): number {
    const inst = team.tactics.playerInstructions?.[player.playerId]?.catchShot ?? 0;
    const k = SIM_CONFIG.PLAYER_INSTRUCTION.CATCH_WEIGHT_MULT;
    return inst === 1 ? k : inst === -1 ? 1 / k : 1;
}

/**
 * [2026-12-04] ① 공격 비중 — 공을 쥐는 장면의 선정 가중치에 곱하는 배율: 늘림(1) / 줄임(-1) / 최소(-2), SIM_CONFIG.PLAYER_INSTRUCTION.USAGE_MULT.
 *   장면: 아이솔·픽앤롤 핸들러·포스트업의 주도자, 패서로 뽑히는 장면 전부(pickPasser), 핸드오프 허브, 속공 운반자(playTypes.ts).
 *   받는 장면(③)·스크린 장면(④)에는 닿지 않는다. 플레이 횟수는 그대로 — 코트 위 5명 사이의 몫만 옮긴다(전원 같은 단계 = 기본과 같음).
 */
export function usageWeightMult(team: TeamState, player: LivePlayer): number {
    const inst = team.tactics.playerInstructions?.[player.playerId]?.usage ?? 0;
    const U = SIM_CONFIG.PLAYER_INSTRUCTION.USAGE_MULT;
    return inst === 1 ? U.UP : inst === -1 ? U.DOWN : inst === -2 ? U.MIN : 1;
}

/**
 * [2026-12-04] ② 슛·패스 — 공을 쥔 장면에서 쓰는 슛·패스 선호 = 숨은 성향 + 지침 × SHOT_PASS_STEP(-1~+1로 자름). 지침이 없으면 성향 그대로.
 *   쓰는 곳: 직접 마무리하는 주도자·공을 쥐고 넘겨주는 선수의 선정 가중치(playTypes.ts pickWeightedActor의 abs·handler 역할),
 *   넘길지 말지 네 장면(도움 수비 킥아웃·포스트업 킥아웃·롤맨 킥아웃·속공 운반자의 패스). 받는 슛에는 원래 성향만 쓴다.
 */
export function playStyleOf(team: TeamState, player: LivePlayer): number {
    const ps = player.tendencies?.playStyle ?? 0;
    const inst = step(team.tactics.playerInstructions?.[player.playerId]?.shotPass);
    return inst ? Math.max(-1, Math.min(1, ps + inst * SIM_CONFIG.PLAYER_INSTRUCTION.SHOT_PASS_STEP)) : ps;
}

