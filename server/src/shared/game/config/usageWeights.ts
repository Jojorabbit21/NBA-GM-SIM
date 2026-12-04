// AUTO-GENERATED from services/game/config/usageWeights.ts — do not edit. Change the client file, then run: node engine-check/mirror.mjs --write

import { PlayType } from '../../types.ts';

// ==========================================================================================
//  📊 OPTION USAGE WEIGHTS CONFIGURATION
//  각 플레이 상황에서 옵션 순위(Rank 1~5)에 따라 선택 확률을 얼마나 보정할지 정의합니다.
//  Base Value = 1.0
//
//  pickWeightedActor에서 rawScore(선형) × usageMultiplier로 최종 가중치 계산.
//  Hero 1옵:5옵 ≈ 6:1, System 1옵:5옵 ≈ 1.8:1 (현실 NBA USG% 분포 반영)
// ==========================================================================================

// 배열 인덱스 0 = Rank 1 (1옵션), 인덱스 4 = Rank 5 (5옵션)
export const PLAY_TYPE_USAGE_WEIGHTS: Record<PlayType, [number, number, number, number, number]> = {
    // [Hero Ball] 1옵션 강조하되 5옵도 최소 기회 보장
    // 현실 NBA: 역할 선수도 가끔 Iso/PostUp 기회가 옴
    'Iso':          [2.5, 1.8, 1.2, 0.7, 0.4],
    // [2026-10-24] W1 — 팀 최고 포스트 스코어러 집중 강화(이전 [2.2, 1.6, 1.0, 0.6, 0.3]). 1인자가 PostUp의 30~40%만 가져가던 것.
    'PostUp':       [3.0, 1.5, 0.8, 0.4, 0.2],
    'PnR_Handler':  [2.5, 1.8, 1.2, 0.7, 0.4],

    // [Designed Action] 상위 옵션 선호하나 극단적이지 않음
    // 전술적인 움직임이므로 3옵션까지는 기회가 갑니다.
    'Handoff':        [2.0, 1.6, 1.2, 0.8, 0.5],
    'OffBallScreen':  [2.0, 1.6, 1.2, 0.8, 0.5],
    'PnR_Pop':        [1.6, 1.4, 1.2, 0.9, 0.6],

    // [Finisher/System] 받아먹기는 비교적 평등하되 상위 옵션 선호도 소폭 반영
    // 롤맨이나 스팟업 슈터는 4~5옵션이어도 찬스가 나면 쏴야 합니다.
    'PnR_Roll':     [1.3, 1.2, 1.1, 1.0, 0.9],
    'CatchShoot':   [1.5, 1.3, 1.2, 1.0, 0.8],
    'DriveKick':    [1.5, 1.3, 1.2, 1.0, 0.8],
    'Cut':          [1.4, 1.2, 1.1, 1.0, 0.8],

    // [Chaos/Athletic] 옵션 시스템 무시 (모두 1.0)
    // 속공이나 리바운드 후 풋백은 서열보다 피지컬/위치선정이 우선입니다.
    'Transition':   [1.0, 1.0, 1.0, 1.0, 1.0],
    'Putback':      [1.0, 1.0, 1.0, 1.0, 1.0]
};
