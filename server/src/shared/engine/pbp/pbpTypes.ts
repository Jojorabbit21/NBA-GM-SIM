// AUTO-GENERATED from services/game/engine/pbp/pbpTypes.ts — do not edit. Change the client file, then run: node engine-check/mirror.mjs --write

import { Player, PlayerBoxScore, GameTactics, PbpLog, RotationData, DepthChart, PlayType, RosterUpdate, SaveTendencies, BoxTick, BoxDelta, TeamPlayTypeStats, PlayerPlayTypeStats, AssistPairs, TeamMiscByGame } from '../../types.ts';
import { SimSettings } from '../../types/simSettings.ts';
import type { ArchetypeRatings } from './archetypeSystem.ts';
import type { PlayContext } from './playTypes.ts';
import type { TacticSets, TacticSetId } from './tacticSchedule.ts';

// [2026-10-19] 퇴장 사유 — 퇴장 여부는 pf가 아니라 ejectionReason으로 판정한다(isOut).
// 예전엔 테크니컬 2회/플래그런트 2/싸움 퇴장 시 pf=6을 마커로 덮어써 박스스코어 PF가 오염됐음.
// 교체 로그 사유 문구도 여기로 분기한다(substitutionSystem). 미설정이면 'foul_out'으로 간주.
export type EjectionReason = 'foul_out' | 'technical' | 'flagrant' | 'fight';

/** 코트 복귀 불가(6반칙 파울아웃 또는 퇴장) 여부. pf 값은 실제 개인파울 수 그대로 둔다. */
export function isOut(p: { pf: number; ejectionReason?: EjectionReason }): boolean {
    return p.pf >= 6 || p.ejectionReason !== undefined;
}

export interface LivePlayer extends PlayerBoxScore {
    ejectionReason?: EjectionReason;
    // Current runtime attributes
    currentCondition: number;
    startCondition: number; // [New] To calculate fatigue used
    position: string;
    /** [2026-10-22] 선수 고유 포지션(meta). position은 "지금 맡은 코트 슬롯" — 슬롯 배정(slotAssignment.ts)에만 쓴다 */
    nativePosition?: string;
    ovr: number;
    isStarter: boolean; 
    health: 'Healthy' | 'Injured' | 'Day-to-Day'; 
    injuryType?: string; // [Added] For runtime injury tracking
    returnDate?: string; // [Added] For runtime injury tracking
    injuredThisGame?: boolean; // 경기 중 신규 부상 여부 (기존 부상과 구분)
    
    // [New] Rotation Stability & Fatigue Tracking
    lastSubInTime: number; // Game clock seconds when they entered (720 -> 0)
    conditionAtSubIn: number; // Condition when they last entered the court (for Delta calc)
    
    // [New] Fatigue Flags for Substitution System
    isShutdown?: boolean;

    // [New] Temporary Bench Tracking (파울 트러블 / 탈진 임시 벤치)
    benchReason?: 'foul_trouble' | 'shutdown' | null;
    benchedAtMinute?: number;        // 벤치된 시점의 게임 분(0-47)
    benchedAtQuarter?: number;       // 벤치된 시점의 쿼터(1-4)
    scheduledReturnMinute?: number;  // 자동 복귀 예정 분 (undefined = 조건 복귀)
    foulCheckedPf?: number;          // [2026-10-23] 파울 트러블 판정을 마친 파울 수 — 파울이 이보다 늘었을 때만 다시 판정

    // [New] Hot/Cold Streak (슈팅 분산)
    hotColdRating: number;    // -1.0(아이스) ~ +1.0(온 파이어), 초기값 0
    recentShots: boolean[];   // 최근 5개 슛 결과 순환 버퍼
    /** [2026-11-17] 경기 단위 슛 감각 — 이 경기 내내 림 슛을 뺀 슛 성공 확률에 더해지는 값(터지는 날 +, 나머지 날 −). SIM_CONFIG.SHOT_FORM, 경기 시작 때 한 번 추첨 */
    shotForm?: number;

    // Dynamic Role Ratings (0-100+) - Recalculated on substitutions
    archetypes: ArchetypeRatings;

    // [New] Save-seeded hidden tendencies (세이브별 고유 성향)
    tendencies: SaveTendencies;

    // [New] 선수 기분/사기 (0~100, 50 = 중립 → bonusHitRate 보정)
    morale: number;

    // [New] 선수 DNA — 4존 선호도 (합계 = 1.0)
    zonePref: { ra: number; itp: number; mid: number; three: number };
    // [New] 3점 서브존 선호(코너/45도/탑, 합계 = 1.0) — DB tendencies.zones.cnr/p45/atb 기반
    threeSubPref: { cnr: number; p45: number; atb: number };
    // [New] 좌우 슈팅 편향 (0: 강한 왼쪽 ~ 3: 강한 오른쪽, 기본 2)
    lateralBias: number;

    // Attributes needed for simulation (Expanded for precise archetype calc)
    attr: {
        // General
        ins: number; out: number; mid: number;
        ft: number; threeVal: number; // Derived 3pt average
        threeCorner: number; three45: number; threeTop: number; // 3PT sub-zone attributes
        // Inside sub-attributes (Rim/Paint 세분화)
        layup: number; dunk: number; closeShot: number;
        
        // Physical
        speed: number; spdBall: number; agility: number; strength: number; vertical: number;
        stamina: number; durability: number; hustle: number;
        height: number; weight: number;

        // Skill
        handling: number; hands: number;
        pas: number; passAcc: number; passVision: number; passIq: number;
        offBallMovement: number;
        shotIq: number; offConsist: number;
        postPlay: number;
        
        // Defense
        def: number; intDef: number; perDef: number;
        blk: number; stl: number; 
        helpDefIq: number; defConsist: number; passPerc: number; // Added passPerc
        drFoul: number;

        // Rebound
        reb: number;
        offReb: number;  // 공격 리바운드 전용 능력치
        defReb: number;  // 수비 리바운드 전용 능력치
        boxOut: number;  // 박스아웃 (리바운드 포지셔닝)

        // Intangibles (클러치, 강심장, 해결사 능력)
        intangibles: number;
    }
    
    // [New] Runtime Zone Tracking (Flat structure for easy increment)
    // These need to be initialized in main.ts
    zone_rim_m: number; zone_rim_a: number;
    zone_paint_m: number; zone_paint_a: number;
    zone_mid_l_m: number; zone_mid_l_a: number;
    zone_mid_c_m: number; zone_mid_c_a: number;
    zone_mid_r_m: number; zone_mid_r_a: number;
    zone_c3_l_m: number; zone_c3_l_a: number;
    zone_c3_r_m: number; zone_c3_r_a: number;
    zone_atb3_l_m: number; zone_atb3_l_a: number;
    zone_atb3_c_m: number; zone_atb3_c_a: number;
    zone_atb3_r_m: number; zone_atb3_r_a: number;

    // [New] Ace Stopper Tracking
    matchupEffectSum: number; // Cumulative impact score
    matchupEffectCount: number; // Number of possessions targeted
}

/** [2026-10-26] 가비지 타임 상태 — 발동 시 로테이션 표를 통째로 덮어쓰므로 해제 때 되돌릴 원본을 보관 */
export interface GarbageTimeState {
    mapSnapshot: Record<string, boolean[]>;   // 발동 직전 rotationMap 전체 복사본
    restIds: string[];                        // 쉬게 한 선수(선발 + 발동 시 코트 위) — 대체자·승계·폴백에서 후순위
}

export interface TeamState {
    id: string;
    name: string;
    // [2026-10-08] 연고지명(PBP 공격권 안내용). 싱글은 Team.city, 멀티는 빈 문자열로 들어오므로
    // 소비처(statsMappers teamNameOf, 11-06)는 city가 있으면 name을 팀 이름으로, 비어 있으면 name 첫 어절(연고지)을 뗀 나머지를 쓴다.
    city?: string;
    score: number;
    tactics: GameTactics;
    depthChart?: DepthChart; // [New] Added Depth Chart info
    onCourt: LivePlayer[]; // Always 5 players
    bench: LivePlayer[];
    timeouts: number;
    fouls: number; // Team fouls in quarter
    bonus: boolean; // Penalty situation
    acePlayerId?: string; // [New] Identify the team's Ace (Highest OVR Starter)
    // [2026-10-26] 가비지 타임 진행 중 상태(없으면 정상 로테이션). rotationLogic.updateGarbageTime 참고
    garbage?: GarbageTimeState;
    // [2026-10-23] 시간별 전술 세트(tacticSchedule.ts) — 2번/클러치가 있는 팀만. tactics.sliders = 지금 활성 세트.
    tacticSets?: TacticSets;
    activeTacticSet?: TacticSetId;
}

// [New] Structured Shot Event for Visualization
export interface ShotEvent {
    id: string;
    quarter: number;
    gameClock: number;
    teamId: string;
    playerId: string;
    x: number;
    y: number;
    zone: string;
    isMake: boolean;
    playType?: string;
    assistPlayerId?: string;
    // Tooltip data
    playerName?: string;
    assistPlayerName?: string;
    defenderName?: string;
    shotType?: string;
    points?: 0 | 2 | 3;
    isBlock?: boolean;
    subZone?: string;
    isHeave?: boolean;      // [2026-11-05] 피리어드 막판 장거리 슛 (server 미러 참조)
    distanceFt?: number;    // 히브 거리(피트) — 툴팁이 가까운 골대 기준으로 재지 않도록
}

// [New] Structured Injury Event
export interface InjuryEvent {
    playerId: string;
    playerName: string;
    teamId: string;
    injuryType: string;
    durationDesc: string; // e.g., "2주", "당일 복귀"
    severity: 'Grade1' | 'Grade2' | 'Grade3' | 'Grade4' | 'Grade5';
    quarter: number;
    timeRemaining: string;
}

// [New] Suspension Event (싸움 → 출장정지)
export interface SuspensionEvent {
    playerId: string;
    playerName: string;
    teamId: string;
    opponentPlayerId: string;
    opponentPlayerName: string;
    opponentTeamId: string;
    suspensionGames: number;       // 출장정지 경기 수
    opponentSuspensionGames: number;
    quarter: number;
    timeRemaining: string;
}

// [New] Momentum/Run tracking for Live Game Mode
export interface MomentumState {
    homeEpochPts: number;       // 현재 에포크 내 홈팀 누적 득점
    awayEpochPts: number;       // 현재 에포크 내 원정팀 누적 득점
    epochStartTotalSec: number; // 에포크 시작 시점 (경기 총 경과초)
    activeRun: {
        teamId: string;
        startTotalSec: number;  // diff ≥ 8 달성 순간 (타이머 기준)
    } | null;
}

// [New] Clutch Context for late-game situations
export interface ClutchContext {
    isClutch: boolean;        // Q4 && gameClock <= 300 && scoreDiff <= 10
    isSuperClutch: boolean;   // Q4 && gameClock <= 120 && scoreDiff <= 5
    trailingTeamSide: 'home' | 'away' | null;
    scoreDiff: number;        // 절대값 점수차
    desperation: number;      // 0.0~1.0 (시간↓ × 점수차↑ = 절박도)
}

// [New] Rotation Override for temporary bench (foul trouble / shutdown)
export interface RotationOverride {
    outPlayerId: string;          // 임시 벤치된 선수
    fillerPlayerId: string;       // 대체 투입된 선수
    reason: 'foul_trouble' | 'shutdown';
    fromMinute: number;           // 오버라이드 시작 분
    toMinute: number;             // 원래 선수 복귀 예정 분 (48 = 조건 복귀)
    originalSlots: boolean[];     // outPlayer의 원본 맵 스냅샷(48 boolean)
    active: boolean;              // 해결되면 false
}

export interface GameState {
    // [2026-10-07] 직전 포제션 진입이 오펜시브 리바운드였는지 — 풋백 플레이 선택 조건(possessionHandler)을
    // shotClock===14 대신 이 플래그로 판정(플래그런트 후 샷클락 14초가 풋백을 유발하지 않도록). optional: 미설정=false.
    lastEntryWasOffReb?: boolean;
    lastEntryWasFlagrant?: boolean; // 플래그런트 후 공격권 유지(샷클락 14) — 샷클락 바이올레이션 문구 분기용
    /** [2026-10-26] 4쿼터 이후 마지막 역전·리드 득점(동점이 되면 null) — 경기 종료 시 위닝샷 해설용. buzzer = 0:00 버저비터로 이미 해설함 */
    lastGoAhead?: { side: 'home' | 'away'; playerName: string; quarter: number; gameClock: number; buzzer?: boolean } | null;
    // [2026-10-23] simulatePossession이 슛 판정 전에 미리 뽑은 이번 포세션 소요 시간(초) — 샷클락 막판 페널티 판정용.
    // liveEngine은 이 값이 있으면 calculatePossessionTime을 다시 부르지 않고 그대로 쓴다. 미설정 = 기존처럼 계산.
    preSampledPossessionTime?: number;
    // [2026-10-23] 이번 포세션에 수비팀이 실제로 프레스를 걸었는지(공격 리바운드 이어진 포세션·1단계 제외) — 프레스 체력 소모 판정용
    pressActiveThisPossession?: boolean;
    home: TeamState;
    away: TeamState;

    quarter: number;
    gameClock: number;
    shotClock: number;

    possession: 'home' | 'away';
    isDeadBall: boolean;

    logs: PbpLog[];

    // Config
    isHomeB2B: boolean;
    isAwayB2B: boolean;

    // [New] Rotation Tracking
    rotationHistory: RotationData;

    // [New] Shot Chart Data
    shotEvents: ShotEvent[];

    // [2026-10-18] 팀별 플레이타입 실적(statsMappers.recordPlayTypeStat이 누적) — 멀티 PPP 집계용
    playTypeStats: TeamPlayTypeStats;
    // [2026-11-16] 선수별 플레이타입 실적(statsMappers.recordPlayTypeStat이 팀 집계와 같이 누적) — 선수 프로필 PPP용 (client/server 미러)
    playerPlayTypeStats: PlayerPlayTypeStats;
    // [2026-11-21] 어시스트 네트워크(statsMappers.recordAssistPair가 누적) — 없으면 첫 어시스트 때 만든다 (server 미러)
    assistPairs?: AssistPairs;

    // [2026-11-05] 팀 미스크 득점 4종 누적(teamMisc.trackTeamMisc, server 미러 참조) + 현재 공격권 추적(턴오버 직후/공격 리바운드 여부). 미설정 = 첫 호출 때 생성
    teamMisc?: TeamMiscByGame;
    miscTracker?: { side: 'home' | 'away'; fromTov: boolean; orb: boolean };

    // [New] Injury Tracking
    injuries: InjuryEvent[];

    // [New] Suspension Tracking (싸움 → 출장정지)
    suspensions: SuspensionEvent[];

    // [New] Momentum/Run System (Live Game Mode)
    momentum: MomentumState;

    // Live mode: 유저 팀 ID (유저 팀은 자동 타임아웃 스킵)
    // null/undefined = 배치 모드 (양팀 모두 AI 타임아웃)
    userTeamId?: string | null;

    // [New] Rotation Override System (임시 벤치 + 자동 복귀)
    originalRotationMap: Record<string, boolean[]>; // 경기 시작 시 deep copy, 엔진 수정 불가
    activeOverrides: RotationOverride[];            // 임시 교체 추적 스택

    // [New] Possession Time Tracking (평균 샷클락 소모 시간)
    possessionTimeAccum: {
        home: { total: number; count: number };
        away: { total: number; count: number };
    };

    // [New] Court Position Snapshot (라이브 시각화용)
    courtSnapshot: CourtSnapshot | null;

    // [New] User-adjustable simulation settings
    simSettings: SimSettings;

    // 유저가 코치에게 경기 운영을 위임한 경우 true (AI 타임아웃 활성화)
    isUserDelegated: boolean;

    // [New] 박스스코어 점진 공개용 포세션 단위 델타 타임라인
    boxTimeline: BoxTick[];
    prevBoxSnap: Record<string, BoxDelta>; // 직전 포세션 종료 시점의 누적 스냅샷 (diff 기준점)
    prevCondSnap?: Record<string, number>; // [2026-10-17] 직전 틱에 기록한 체력 정수값 (BoxTick.c diff 기준점, 처음 쓸 때 생성)

    // [New 2026-07] 직전 포제션이 "우리 팀의 수비 리바운드"로 끝났는지 (defReb 속공 트레이드오프용)
    lastEntryWasDefReb: boolean;

    // [2026-10-24] 직전 포세션이 상대 턴오버 중 라이브볼 스틸로 끝났는지 (스틸 후 속공 연결용)
    lastEntryWasSteal?: boolean;
    // [2026-10-28] 이번 공격권을 만든 선수(수비 리바운더 또는 스틸러) — 속공 그랩 앤 고/아웃렛 분기용
    lastEntryPlayerId?: string;
    // [2026-11-04] 공격 리바운드 정보 — statsMappers가 리바운드 처리 때 pendingOffReb(리바운더·근거리 여부)를 남기고,
    //   liveEngine이 공격권 유지 시 lastOffRebounderId/lastOffRebClose로 옮긴다 → 다음 포세션 풋백 판정·슈터 지정 (server 미러 참조)
    pendingOffReb?: { playerId: string; close: boolean };
    lastOffRebounderId?: string;
    lastOffRebClose?: boolean;
    // [2026-11-04] 경기 첫 점프볼 승자 — 2·3쿼터는 상대, 4쿼터는 이 팀이 공격권 (NBA Rule 6, liveEngine 쿼터 전환, server 미러 참조)
    openingTipWinner?: 'home' | 'away';
    // [2026-11-04] 다음 공격이 세트 인바운드로 시작(쿼터 시작·타임아웃·비보너스 파울·테크니컬·플래그런트 후) — 수비가 정돈돼 속공 없음,
    //   frontcourt면 프레스도 없음, advanced = 4Q·연장 마지막 2분 타임아웃 후 프런트코트 전진(NBA Rule 5 VI.7) (server 미러 참조).
    //   liveEngine이 포세션 종료 때 설정/해제, applyTimeout이 덮어씀. 미설정 = 라이브볼·일반 데드볼(득점 후 등) 진입.
    inbound?: { spot: 'backcourt' | 'frontcourt'; advanced?: boolean };
    // [2026-11-16] 이어서 하는 공격 — 보너스 전 비슈팅 파울로 끊긴 공격의 남은 계획 시간(초). liveEngine이 공격권 유지 때 설정, 공격권이 넘어가면 해제.
    //   timeEngine이 프런트코트 재개 공격의 소요 시간으로 그대로 쓴다(CLOCK_MGMT.RESUME_CONTINUE) (server 미러 참조)
    resumePlanLeft?: number;
    // [2026-11-04] 직전 포세션이 라이브볼(야투 실패·스틸·마지막 자유투 실패 리바운드)로 끝났는지 — 이때 타임아웃은
    //   공을 가진 팀만 가능, 의무 타임아웃은 다음 데드볼로 보류(NBA Rule 5 VI) (timeoutPolicy.canCallTimeout)
    lastPossessionLiveBall?: boolean;
    // [2026-11-05] 이번 포세션 공격 시간에 적용된 상황 규칙(timeEngine.calculatePossessionTime) — liveEngine이 PBP 안내 줄로 남기고 비움 (server 미러 참조)
    clockMode?: 'lastShot' | 'fullClock' | 'twoForOne' | 'hurry' | 'milk' | 'milkMax';
    // [2026-11-05] 같은 공격권에서 같은 안내 반복 방지(비보너스 파울로 이어진 공격) — 공격권이 바뀌거나 피리어드가 시작되면 비움
    clockModeLogged?: string;
    // [2026-11-05] 파울 작전 — 안내 줄 기록 여부(`팀:종류:피리어드`), 고의 파울 자유투 뒤 즉시 타임아웃을 부를 팀(liveEngine → timeoutPolicy) (server 미러 참조)
    foulGameLogged?: string[];
    foulGameTimeoutTeamId?: string;
    // [2026-11-05] 피리어드 막판(endOfPeriodShot) — liveEngine이 이번 포세션 플레이를 고정(밀고 올라가기=Transition, 프런트코트 캐치앤슛)하고 막판 슛 페널티 최대 (server 미러 참조)
    forcedPlayType?: PlayType;
    endShotRush?: boolean;

    // [2026-10-22] 타임아웃 NBA 규정화 — 피리어드별 의무 타임아웃 슬롯 진행 + 팀별 마지막 타임아웃 시각(경과초)
    timeoutPeriod: TimeoutPeriodState;
    lastTimeoutSec: { home: number; away: number };
}

// [2026-10-22] 피리어드별 타임아웃 진행 상태 (timeoutPolicy.ts 가 관리)
export interface TimeoutPeriodState {
    slots: number;                  // 소화된 의무 타임아웃 슬롯 수 (0~2) — 이 피리어드 타임아웃 횟수(최대 2)
    firstTeamId: string | null;     // 첫 번째 타임아웃을 쓴 팀(두 번째 의무는 반대 팀 차감)
    lateCapApplied: boolean;        // 4쿼터 3분 이후 2회 상한 적용 완료
}

// ── Court Position Visualization ──
export interface PlayerCourtPosition {
    playerId: string;
    x: number;  // court feet (0-94)
    y: number;  // court feet (0-50)
    role: 'ballHandler' | 'screener' | 'spacer' | 'onBallDef' | 'helpDef' | 'zoneDef' | 'inbounder';
    hasBall: boolean;
    position: string;  // PG/SG/SF/PF/C
    isHome: boolean;
}

export interface CourtSnapshot {
    offTeamId: string;
    playType?: PlayType;
    zone?: 'Rim' | 'Paint' | 'Mid' | '3PT';
    positions: PlayerCourtPosition[];
}

export interface PossessionResult {
    type: 'score' | 'miss' | 'turnover' | 'foul' | 'freethrow' | 'rebound'
        | 'offensiveFoul' | 'technicalFoul' | 'flagrantFoul' | 'shotClockViolation' | 'fight'
        | 'clockExpire';   // [2026-11-05] 드리블 아웃 — 4Q·연장 샷클락 꺼진 구간에서 앞선 팀이 슛 없이 남은 시간을 흘려보냄 (server 미러 참조)
    
    // Actors
    offTeam: TeamState;
    defTeam: TeamState;
    actor: LivePlayer; // The one who shot, turned it over, or got fouled
    defender?: LivePlayer; // The primary defender (or stealer/blocker)
    assister?: LivePlayer; // If scored
    rebounder?: LivePlayer; // If missed
    expireSeconds?: number; // [2026-11-05] clockExpire(드리블 아웃)로 흘려보낸 시간(초) (server 미러 참조)
    isIntentional?: boolean;                 // [2026-11-05] 파울 작전 고의 파울 (server 미러 참조)
    intentionalKind?: 'trailing' | 'upThree';
    intentionalTime?: number;                // 인바운드~파울까지(초)
    isHeave?: boolean;                       // [2026-11-05] 피리어드 막판 장거리 슛 (server 미러 참조)
    isEndRush?: boolean;                     // [2026-11-05] 피리어드 막판 백코트 5~6초 밀고 올라가기(데드볼 인바운드 시작) — 속공 문구 대신 막판 문구 (server 미러 참조)
    heaveFt?: number;
    expireKind?: 'dribbleOut' | 'inbound' | 'noShot';  // clockExpire 사유 — 드리블 아웃 / 인바운드 중 시간 만료 / [2026-11-16] 막판에 몰려 슛을 못 던짐(샷클락 꺼진 상황, possessionHandler NO_SHOT)
    reboundType?: 'off' | 'def'; // resolveRebound에서 결정된 리바운드 타입

    // Details
    playType?: PlayType;
    zone?: 'Rim' | 'Paint' | 'Mid' | '3PT';
    points: 0 | 1 | 2 | 3;
    isAndOne: boolean;
    
    // Stats for logs
    shotType?: PlayContext['shotType']; // 'Dunk' | 'Layup' | 'Floater' | 'Jumper' | 'Pullup' | 'Hook' | 'CatchShoot' | 'Fadeaway'
    isBlock?: boolean;
    isSteal?: boolean;

    // [New] offensiveFoul 세부 유형 — 차징(defender.attr.defConsist가 실제 확률에 기여)만
    // tovForced 귀속 대상. 일리걸 스크린은 defender 능력치와 무관한 flat rate라 귀속 제외.
    foulSubtype?: 'charge' | 'illegalScreen';

    // [New] Matchup Context
    isAceTarget?: boolean;
    matchupEffect?: number;
    
    // [New] Switch & Mismatch Info (For Log flavor)
    isSwitch?: boolean;
    isMismatch?: boolean;
    isBotchedSwitch?: boolean; // 수비 실수 (오픈 찬스)

    // [New] Flagrant Foul
    isFlagrant2?: boolean;

    // [New] Fight (싸움 → 양측 퇴장 + 출장정지)
    fighter?: LivePlayer;          // 싸움 건 선수 (수비팀)
    fightOpponent?: LivePlayer;    // 상대 (공격팀 코트 랜덤)
    fighterSuspension?: number;    // 출장정지 경기 수
    opponentSuspension?: number;

    // [New] PnR Defense Coverage
    pnrCoverage?: 'drop' | 'hedge' | 'blitz';
    // [2026-10-24] 스크린 판정 결과 (PnR 3종 + Handoff, 판정 생략 시 undefined)
    screenResult?: 'clean' | 'partial' | 'fail';

    // [New] 3PT sub-zone key (hitRate ↔ 스탯 기록 일관성)
    subZone?: string;

    // [New] Zone Defense flag (for court visualization)
    isZone?: boolean;

    // [New] Entry sequence (§6 — inbound/rebound 진입 케이스). 없으면 "정상 포제션"부터 시작.
    entry?: 'case1' | 'case2' | 'case3a' | 'case3b' | 'defReb' | 'offReb';
    inbounderId?: string; // §6-5 인바운더 수동 지정(override). 없으면 spacer 풀에서 자동 배정.

    // [New 2026-07] Help Defense: 이번 포제션에 헬프를 "시도"한 선수 (성공 여부 무관, 체력 추가 소모 대상)
    helpDefenderId?: string;
    // [2026-07-30] 이번 스틸/블락/파울이 헬프 디펜더에게 귀속된 것인지 (커멘터리 전용 문구용)
    isHelpPlay?: boolean;
    // [2026-07-31] PostUp/PnR_Roll 더블팀 유도 후 킥아웃으로 액터가 교체된 포제션인지
    // (어시스트 확률 고정치·전용 커멘터리 트리거용)
    isKickout?: boolean;
    // [2026-10-28] 속공 마무리 역할 — grabGo(리바운더·스틸러 본인 운반·마무리, 어시스트 없음) / handler / runner(패스 받은 러너) / trailer(속공 3점 캐치앤슛)
    transitionRole?: 'grabGo' | 'handler' | 'runner' | 'trailer';
    // [2026-10-28] 헬프 성공(더블팀) 후 킥아웃으로 액터가 교체된 포제션 (측정·커멘터리용)
    isHelpKickout?: boolean;
    // [2026-10-24] 블리츠 트랩 탈출 실패 턴오버
    isBlitzTrap?: boolean;
    // [2026-11-07] 패싱레인 스틸 턴오버 — actor = 패서(턴오버 기록), passTarget = 받으려던 선수(해설용) (server 미러)
    isLaneSteal?: boolean;
    passTarget?: LivePlayer;
    // [2026-11-07] 플레이타입 집계(recordPlayTypeStat)용 플레이 — undefined면 playType, null이면 집계 제외(패스 차단 중 패서의 플레이가 없는 경우) (server 미러)
    statPlayType?: PlayType | null;
    // [2026-11-21] 이 슛(성공·실패·슈팅 파울)으로 이어진 패스를 한 선수(= secondaryActor) — 선수별 플레이타입 패스 집계 전용
    //   (statsMappers.passCreation). assister와 달리 실패·슈팅 파울에도 실린다. 해설·샷 이벤트·코트 위치에는 쓰지 않는다 (server 미러)
    statPasser?: LivePlayer;
    // [2026-10-23] 풀코트 프레스 단계에서 끝난 포세션(트랩 스틸/트랩 파울/1대1 압박 턴오버/1대1 리치인) — 커멘터리 분기 + 플레이타입 PPP 집계 제외용
    pressEvent?: 'trapSteal' | 'trapFoul' | 'pressTurnover' | 'pressFoul';
}
