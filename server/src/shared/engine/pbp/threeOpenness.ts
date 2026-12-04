// AUTO-GENERATED from services/game/engine/pbp/threeOpenness.ts — do not edit. Change the client file, then run: node engine-check/mirror.mjs --write
// 3점 슛의 오픈 단계 — 슛마다 한 번 정한다(와이드 오픈 / 오픈 / 견제).
// [2026-12-01] R5-2 (docs/plan/three-point-openness-plan.md). SIM_CONFIG.THREE_OPENNESS.ENABLED가 꺼져 있으면 아무 데서도 부르지 않는다.
//
// 원리: 예전에는 "열린 슛"을 사건마다 성공률 가산(+1 ~ +20%p)으로 따로 표현했다. 여기서는 그 가산들을 한데 모아
//   '얼마나 열렸는가'의 확률로 바꾼다 — 가산 합 ÷ RATE_SPAN(와이드 오픈과 견제의 성공률 차이)만큼 분포를 열린 쪽으로 민다.
//   가산 하나하나의 기대 효과 크기는 예전과 같고, 성공률에는 단계의 견제 배율·견제 감점으로만 들어간다.
import { SIM_CONFIG } from '../../game/config/constants.ts';
import { rnd } from '../../utils/engineRng.ts';

export type ThreeOpenness = 'wide' | 'open' | 'contest';

/**
 * @param shotType  'CatchShoot' | 'Pullup' — 기본 분포를 고른다
 * @param shift     이 슛에 붙던 '열림' 가산의 합(성공률 단위, 음수 = 수비가 더 붙음)
 * @param forcedWide 수비가 없는 장면(스위치 혼선·맡은 수비수가 놓아줌·먼저 뛴 트레일러)
 */
export function resolveThreeOpenness(shotType: string | undefined, shift: number, forcedWide: boolean): ThreeOpenness {
    if (forcedWide) return 'wide';
    const C = SIM_CONFIG.THREE_OPENNESS;
    const [wide, open] = C.BASE[shotType ?? 'Pullup'] ?? C.BASE.Pullup;
    const u = rnd() + shift / C.RATE_SPAN;   // 클수록 열린 슛
    return u >= 1 - wide ? 'wide' : u >= 1 - wide - open ? 'open' : 'contest';
}

/** 그 슛 종류의 '평소' 단계 — 슛 판단(나쁜 슛 포기)이 비교 기준으로 쓴다 */
export function usualThreeOpenness(shotType: string | undefined): ThreeOpenness {
    const [wide, open] = SIM_CONFIG.THREE_OPENNESS.BASE[shotType ?? 'Pullup'] ?? SIM_CONFIG.THREE_OPENNESS.BASE.Pullup;
    return wide >= 0.5 ? 'wide' : wide + open >= 0.5 ? 'open' : 'contest';
}
