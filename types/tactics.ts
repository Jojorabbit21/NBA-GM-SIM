
export type FoulTroublePolicy = 'auto' | 'ignore';
export type GarbageTimePolicy = 'auto' | 'play' | 'bench'; // play=출전, bench=미출전
export type ClutchPolicy = 'auto' | 'must-play' | 'must-bench';

export interface PlayerTacticConfig {
    restThreshold?: number;     // 0~80, 0=비활성. 이 값 이하 체력에서 자동 임시 벤치
    returnThreshold?: number;   // 50~95, 기본 70. 이 값 이상 체력 회복 시 복귀
    foulPolicy?: FoulTroublePolicy;   // 'auto'=기본 매트릭스 | 'ignore'=파울 트러블 무시 (6파울 퇴장은 항상 적용)
    garbagePolicy?: GarbageTimePolicy; // 'auto' | 'play'=가비지타임 멤버(빠지지 않음) | 'bench'=가비지타임 무조건 미출전
    clutchPolicy?: ClutchPolicy;      // 'auto' | 'must-play'=Q4 마지막 6분 강제 투입 | 'must-bench'=필수 벤치
}

// [2026-12-02] 선수별 전술 지침 (docs/plan/player-instructions-plan.md)
export interface PlayerInstruction {
    usage?: -2 | -1 | 0 | 1; // ① 공격 비중: 공을 쥐는 장면(아이솔·픽앤롤 핸들러·포스트업 주도자, 패서, 핸드오프 허브, 속공 운반자)에서 뽑힐 가중치 — 1 = 늘림, -1 = 줄임, -2 = 최소
    shotPass?: -1 | 0 | 1;  // ② 슛·패스: 공을 쥔 장면에서의 슛·패스 선호에 더하는 값 — 1 = 슛 우선, -1 = 패스 우선
    catchShot?: -1 | 0 | 1; // ③ 받는 슛: 받아서 쏘는 장면(캐치앤슛·킥아웃 수신·트레일러 3점·오프볼 스크린 슈터·핸드오프 수신)에서 뽑힐 가중치 — 1 = 늘림(두 배), -1 = 줄임(절반)
    screen?: -1 | 0 | 1;   // ④ 스크리너 지정: 1 = 주 스크리너, -1 = 스크린 안 섬
    rimDef?: -1 | 0 | 1;   // 골밑 수비: 그 선수가 림·페인트 슛을 직접 맡을 때 수비 강도 ±4단계 — 1 = 적극적으로 림 보호, -1 = 골밑에서 파울 자제
    contest?: -1 | 0 | 1;  // 컨테스트: 그 선수가 미드·3점 슛을 직접 맡을 때 수비 강도 ±4단계 — 1 = 적극, -1 = 소극
    pnrDef?: -1 | 0 | 1;   // 픽앤롤 수비: 그 선수가 스크리너의 수비수일 때 팀 설정 대신 쓰는 커버리지 — 1 = 볼 핸들러 압박(블리츠 위주), -1 = 최대한 골밑 수비(드롭 위주)
    help?: -1 | 0 | 1;     // 도움 수비: 누가 도우러 갈지 뽑을 때의 가중치 — 1 = 적극 가담(두 배 자주), -1 = 자리 지킴(절반만). 팀의 도움 수비 빈도는 그대로
    steal?: -1 | 0 | 1;    // 스틸(온볼 스틸만): 1 = 적극적으로 노림(스틸·손질 파울 ↑, 못 뺏으면 제쳐질 수 있음), -1 = 자제(손을 뻗지 않음: 스틸 ↓, 손질 파울 없음)
}

export interface TacticalSliders {
    // A. Offense Style
    pace: number;          // 1-10: Game speed & transition frequency
    ballMovement: number;  // 1-10: Pass vs Iso tendency
    offReb: number;        // 1-10: Crash glass vs Get back

    // B. Coaching Philosophy (abstract sliders → 10 play type weights)
    insideOut: number;     // 2=인사이드, 5=밸런스, 9=아웃사이드
    pnrFreq: number;       // 2=P&R 낮음, 5=보통, 9=P&R 높음

    // C. Shot Tendency (Weights 1-10)
    shot_3pt: number;      // Preference for 3PT shots
    shot_mid: number;      // Preference for Mid-range shots
    shot_rim: number;      // Preference for Rim attacks

    // D. Defense
    defIntensity: number;  // 1-10: Pressure on ball & passing lanes
    helpDef: number;       // 1-10: Rotation speed & Paint packing
    switchFreq: number;    // 1-10: Frequency of switching screens
    defReb: number;        // 1-10: Defensive rebound commitment (box-out vs fast break)
    zoneFreq: number;      // 1-10: Frequency of using Zone logic
    pnrDefense: number;    // 0-2: PnR coverage (0=Drop, 1=Hedge, 2=Blitz)

    // Additional
    fullCourtPress: number; // 1-10
    zoneUsage: number;      // 1-10: Zone execution quality (rotation speed & communication)
}

export interface DepthChart {
    PG: (string | null)[];
    SG: (string | null)[];
    SF: (string | null)[];
    PF: (string | null)[];
    C: (string | null)[];
}

export interface GameTactics {
    sliders: TacticalSliders;
    starters: { PG: string; SG: string; SF: string; PF: string; C: string };
    rotationMap: Record<string, boolean[]>;
    stopperId?: string;
    minutesLimits: Record<string, number>;
    depthChart?: DepthChart;
    playerTactics?: Record<string, PlayerTacticConfig>;
    // [2026-12-02] 선수별 전술 지침 — playerTactics(엔진이 비워 둠)와 별개. 없는 값 = 기본(지금 동작)
    playerInstructions?: Record<string, PlayerInstruction>;
    // [2026-10-23] Time-based tactic sets — sliders = set 1, altSliders = set 2, clutchSliders = clutch.
    // sliderSchedule: 48 chars ('0'|'1'|'2', '0' = unassigned → set 1 in engine), index = game minute. Missing → all set 1.
    // clutchSliders present = clutch set enabled (Q4+ ≤5:00 & ≤10 pt margin, engine isClutch).
    altSliders?: TacticalSliders;
    clutchSliders?: TacticalSliders;
    sliderSchedule?: string;
    /** Clutch on/off without discarding clutchSliders. Missing = on (legacy rows with clutchSliders). */
    clutchEnabled?: boolean;
    /** User-defined names for set 1 / set 2 (UI only; engine ignores). */
    tacticSetNames?: { main?: string; alt?: string };
}

export interface TacticalSnapshot {
    offense?: string;  // Kept as string for DB compat (no longer populated)
    defense?: string;  // Kept as string for DB compat (no longer populated)
    stopperId?: string;
    pace?: number;
    sliders?: TacticalSliders;
}

export interface TacticPreset {
    slot: number;
    name: string;
    data: Partial<GameTactics>;
}
