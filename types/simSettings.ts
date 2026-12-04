
/** [보관본 엔진 전용] 리그 상대 정규화 컨텍스트 — 드래프트 확정 때 방에 저장된 값. 지금 엔진에는 정규화가 없다(2026-11-17 폐지). */
export interface LeagueContext { muRef: number; muLeague: number; k: number; drFoulOffsets?: number[] }

export interface SimSettings {
    // 게임 환경
    homeAdvantage: number;       // 0.00~0.05, 기본 0.005

    // 부상
    injuriesEnabled: boolean;    // 기본 false
    injuryFrequency: number;     // 0.0~3.0, 기본 1.0
    majorInjuryFrequency: number; // 0.0~3.0, 기본 1.0 — 부상 중 Major/Season-Ending 비중 배율

    // 출장정지 (싸움)
    suspensionsEnabled: boolean;  // 기본 true (기존 동작 유지 — 항상 켜져 있던 기능)
    suspensionFrequency: number;  // 0.0~3.0, 기본 1.0

    // 트레이드
    tradeMinValueRatio: number;      // 0.70~1.20, 기본 0.95
    cpuTradeBaseProbability: number;  // 0.0~0.5, 기본 0.15

    // 선수 성장/노화
    tcr: number;                 // 레거시 (하위호환) — 사용하지 않음
    growthRate: number;          // 0.0~2.0, 기본 1.0 — 성장 속도 배율
    declineRate: number;         // 0.0~2.0, 기본 1.0 — 노화 속도 배율

    // 가비지타임
    garbageTimeEnabled: boolean; // 기본 true (기존 동작 유지)

    // 엔진 피처
    archetypesEnabled: boolean;  // 기본 false

    // League-relative normalization — [2026-11-17] 폐지. 아래 세 필드는 배포 엔진 보관본(엔진 프로필 stable)을 쓰는 방만 읽는다.
    normalizationStrength?: number;   // 0~1, UI slider override for k
    // 세션 설정 화면(리그 상대 정규화 강도 0~5 슬라이더)이 저장하는 실제 필드 —
    // normalizationStrength와 별개로, resolveNormalizationContext()(leagueNormalization.ts)가
    // 읽는 { enabled, k } 오버라이드. enabled=false면 정규화 자체를 끔.
    normalization?: { enabled?: boolean; k?: number; muRef?: number };
    leagueContext?: LeagueContext;    // computed at sim start, injected here

    // 체력 회복/백투백 (멀티플레이어 전용 — docs/plan/multiplayer-fatigue.md)
    // 싱글은 이 키를 쓰지 않는다. 기본값은 DEFAULT_SIM_SETTINGS가 아니라 MULTI_FATIGUE_DEFAULTS에 있다
    // (DEFAULT_SIM_SETTINGS는 싱글도 병합해 쓰므로 여기 넣으면 싱글 백투백 배율이 바뀜).
    fatigueOvernightKeep?: number;   // 경기를 뛴 날 자정에 남는 체력 부족분 비율 (0.3~0.7)
    fatigueRestDayKeep?: number;     // 경기 없는 날 자정에 남는 체력 부족분 비율 (0.1~0.5)
    fatigueB2BMultiplier?: number;   // 백투백 경기 체력 소모 배율 (1.0~1.5, 엔진 폴백 1.5 = 싱글 값)
    fatigueDrainMultiplier?: number; // [2026-10-26] 경기 중 체력 소모 계수 — 모든 소모에 곱함 (0.5~1.5, 기본 1.0, 엔진 폴백 1.0 = 싱글)

    // 서버 배치 시뮬 전용: 홈/원정 모두 AI 자동 타임아웃 허용 (미지정=false, 싱글/라이브는 유저 팀 스킵 유지)
    autoTimeoutAllTeams?: boolean;

    // [2026-10-26] 연장전 — 4쿼터 동점이면 5분 연장(최대 2회, 그래도 동점이면 결승 공격). 미지정 = false = 기존
    // 버저비터 방식. 멀티는 leagues.overtime_enabled를 simRunner/postAllStarGame이 주입 — 칼럼 기본값은 P3(경기별
    // 공개 시각) 완료와 함께 2026-10-26 true로 변경(새 리그부터, 이전 리그는 false 유지). 싱글은 미지정(off) — P4 표시 작업 후 검토.
    // docs/plan/overtime-system.md
    overtimeEnabled?: boolean;

    // [2026-12-01] 엔진 난수 시드(선택) — 주면 같은 경기가 그대로 재현된다(engine-check 대조용). 운영 경로는 주지 않는다 = Math.random.
    //   utils/engineRng.ts, docs/plan/engine-refactor-plan.md (R1). 배포 엔진 보관본은 이 값을 읽지 않는다.
    rngSeed?: number;

    // [2026-11-08] 시대별 플레이타입 기본 비율(슬라이더 5일 때의 하프코트 플레이 호출 비율) — 세션(리그) 규칙.
    // 멀티는 rooms.sim_settings에 저장(세션 설정 엔진 탭·리그 생성), 미지정이면 엔진 폴백 '2020s'.
    // 싱글은 미지정 → '2020s'(시작 시즌 2025-26 기준). 값 표는 services/game/config/playTypeProfiles.ts.
    playTypeEra?: PlayTypeEra;

    // [2026-11-17] 방 단위 엔진 프로필(세션 설정 엔진 탭, 전역 어드민만 변경). 서버가 경기 직전에 읽는다(server/src/engineProfile.ts).
    // [2026-12-05] 기본 엔진을 지금 엔진(server/src/shared/engine)으로 전환 — 저장 값의 뜻은 이제 세션 종류다:
    //   'next' = 테스트 세션(포인트·도전 과제·통산 기록 제외, isTestSession), 그 밖(미지정·'stable') = 일반 세션. 둘 다 지금 엔진으로 돈다.
    //   배포 엔진 보관본(server/src/engineSnapshots/v253)은 DEFAULT_ENGINE_PROFILE을 'stable'로 되돌릴 때만 쓰인다(비상 복귀용으로 남겨 둠).
    engineProfile?: EngineProfile;
}

/** 시대별 플레이타입 프리셋 키 — '1990s' = 클래식(1990년대 이전 포함). */
export type PlayTypeEra = '2020s' | '2010s' | '2000s' | '1990s';

/** 엔진 프로필 키 — 엔진으로서는 'stable' = 배포 엔진 보관본(v253), 'next' = 지금 엔진. 저장 값으로서는 'next' = 테스트 세션, 그 밖 = 일반 세션. */
export type EngineProfile = 'stable' | 'next';
export const ENGINE_PROFILES: EngineProfile[] = ['stable', 'next'];
/** 값을 명시하지 않은 방(= 일반 세션)이 도는 엔진. [2026-12-05] 'stable' → 'next' — 추후 과제 3번(새 엔진을 정규 엔진으로), S3 첫 경기 전.
 *  'stable'로 되돌리면 테스트 세션이 아닌 방 전부가 보관본 엔진으로 돌아간다(비상 복귀). 클라이언트·서버 두 파일을 같이 바꿀 것. */
export const DEFAULT_ENGINE_PROFILE: EngineProfile = 'next';
export const ENGINE_PROFILE_LABELS: Record<EngineProfile, string> = { stable: '기본', next: '테스트' };
/** 이 방이 실제로 도는 엔진 — 'next'를 명시한 방은 지금 엔진, 그 밖(미지정·'stable')은 기본 엔진(DEFAULT_ENGINE_PROFILE). */
export function resolveEngineProfile(v: unknown): EngineProfile {
    return v === 'next' ? 'next' : DEFAULT_ENGINE_PROFILE;
}
/** 방에 저장된 세션 종류 — 'next'를 명시한 방만 테스트, 그 밖은 기본(일반 세션). 세션 설정 화면은 이 값을 보여 주고 저장한다.
 *  resolveEngineProfile(도는 엔진)을 화면 값으로 쓰면 기본 엔진이 next일 때 일반 세션이 '테스트'로 보이고, 저장하는 순간 테스트 세션이 된다. */
export function storedEngineProfile(v: unknown): EngineProfile {
    return v === 'next' ? 'next' : 'stable';
}
/** 테스트 세션 여부 — 엔진 프로필을 '테스트'(next)로 명시한 방. 포인트(BP)·도전 과제·통산 기록을 전부 남기지 않는다(사용자 결정 2026-11-17).
 *  해석값이 아니라 저장된 값을 본다 — 나중에 기본 프로필이 next 로 바뀌어도, 값을 명시하지 않은 일반 방은 테스트 세션이 아니다. */
export function isTestSession(simSettings: { engineProfile?: unknown } | null | undefined): boolean {
    return simSettings?.engineProfile === 'next';
}

// ── 멀티플레이어 체력 설정 기본값/범위 (server/src/shared/types/simSettings.ts 미러) ──
// 근거: 정규시즌 1,230경기 시뮬(docs/plan/multiplayer-fatigue.md 3-8).
export const MULTI_FATIGUE_DEFAULTS = {
    fatigueOvernightKeep: 0.5,
    fatigueRestDayKeep: 0.25,
    fatigueB2BMultiplier: 1.3,
    fatigueDrainMultiplier: 1.0,
} as const;

export const MULTI_FATIGUE_RANGES = {
    fatigueOvernightKeep: { min: 0.3, max: 0.7, step: 0.05 },
    fatigueRestDayKeep:   { min: 0.1, max: 0.5, step: 0.05 },
    fatigueB2BMultiplier: { min: 1.0, max: 1.5, step: 0.05 },
    fatigueDrainMultiplier: { min: 0.5, max: 1.5, step: 0.05 },
} as const;

export type MultiFatigueSettings = { -readonly [K in keyof typeof MULTI_FATIGUE_DEFAULTS]: number };

/** 멀티 리그 sim_settings에서 체력 설정을 해석 — 키가 없거나 범위 밖이면 기본값/경계값. */
export function resolveMultiFatigueSettings(s: Partial<SimSettings> | null | undefined): MultiFatigueSettings {
    const pick = (key: keyof typeof MULTI_FATIGUE_DEFAULTS): number => {
        const v = s?.[key];
        const { min, max } = MULTI_FATIGUE_RANGES[key];
        return typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : MULTI_FATIGUE_DEFAULTS[key];
    };
    return {
        fatigueOvernightKeep: pick('fatigueOvernightKeep'),
        fatigueRestDayKeep: pick('fatigueRestDayKeep'),
        fatigueB2BMultiplier: pick('fatigueB2BMultiplier'),
        fatigueDrainMultiplier: pick('fatigueDrainMultiplier'),
    };
}

export const DEFAULT_SIM_SETTINGS: SimSettings = {
    homeAdvantage: 0.005,   // [2026-10-27] 0.02 → 0.005 (사용자 결정) — 홈 득실 +4.9 → 약 +0.9(경기 시작 점프볼과 함께)
    injuriesEnabled: false,
    injuryFrequency: 1.0,
    majorInjuryFrequency: 1.0,
    suspensionsEnabled: true,
    suspensionFrequency: 1.0,
    tradeMinValueRatio: 0.95,
    cpuTradeBaseProbability: 0.15,
    tcr: 1.0,
    growthRate: 1.0,
    declineRate: 1.0,
    garbageTimeEnabled: true,
    archetypesEnabled: false,
    normalizationStrength: 0.7,
};

// ── UI 렌더링용 메타데이터 ──

export type SettingType = 'number' | 'toggle';

export interface SimSettingMeta {
    key: keyof SimSettings;
    type: SettingType;
    label: string;
    description: string;
    category: string;
    // number 타입 전용
    min?: number;
    max?: number;
    step?: number;
}

// ── 리그 상대 정규화 강도(0~5) — { enabled, k } 매핑 ──
// 0은 정규화 자체를 끄고(resolveNormalizationContext가 leagueContext를 undefined로
// 만들어 shift 계산을 건너뜀), 1~5는 k(0~1) 압축 강도. 기본값(레벨3=0.7)은
// SIM_CONFIG.NORMALIZATION.DEFAULT_K와 동일. 멀티플레이어 리그 생성 모달과
// 세션 설정 화면 양쪽에서 공유한다.
export const NORMALIZATION_LEVELS: { enabled: boolean; k: number; label: string }[] = [
    { enabled: false, k: 0,    label: '끔' },       // 0
    { enabled: true,  k: 0.3,  label: '약하게' },    // 1
    { enabled: true,  k: 0.5,  label: '약간 약하게' }, // 2
    { enabled: true,  k: 0.7,  label: '기본' },      // 3
    { enabled: true,  k: 0.85, label: '강하게' },    // 4
    { enabled: true,  k: 1.0,  label: '최대' },      // 5
];

export const DEFAULT_NORMALIZATION_LEVEL = 3;

export const SIM_SETTINGS_META: SimSettingMeta[] = [
    // 게임 환경
    {
        key: 'homeAdvantage',
        type: 'number',
        label: '홈코트 어드밴티지',
        description: '홈팀에 부여되는 FG% 보너스',
        category: '게임 환경',
        min: 0, max: 0.05, step: 0.005,
    },
    // 부상
    {
        key: 'injuriesEnabled',
        type: 'toggle',
        label: '부상 시스템',
        description: '경기 중 부상 발생 활성화',
        category: '부상',
    },
    {
        key: 'injuryFrequency',
        type: 'number',
        label: '부상 빈도 배율',
        description: '부상 발생 빈도 조절 (1.0 = 기본)',
        category: '부상',
        min: 0, max: 2.0, step: 0.1,
    },
    {
        key: 'majorInjuryFrequency',
        type: 'number',
        label: '중대 부상 비율',
        description: '부상 중 Major/Season-Ending 비중 배율 (1.0 = 기본, 0 = 전부 경미한 부상)',
        category: '부상',
        min: 0, max: 2.0, step: 0.1,
    },
    // 출장정지 (싸움)
    {
        key: 'suspensionsEnabled',
        type: 'toggle',
        label: '출장정지 시스템',
        description: '경기 중 다혈질 선수의 싸움/출장정지 이벤트 활성화',
        category: '출장정지',
    },
    {
        key: 'suspensionFrequency',
        type: 'number',
        label: '출장정지 빈도 배율',
        description: '싸움/출장정지 발생 빈도 조절 (1.0 = 기본)',
        category: '출장정지',
        min: 0, max: 3.0, step: 0.1,
    },
    // 트레이드
    {
        key: 'tradeMinValueRatio',
        type: 'number',
        label: '트레이드 수락 기준',
        description: '상대 팀의 최소 가치 비율 (낮을수록 트레이드 쉬움)',
        category: '트레이드',
        min: 0.70, max: 1.20, step: 0.05,
    },
    {
        key: 'cpuTradeBaseProbability',
        type: 'number',
        label: 'CPU 트레이드 확률',
        description: 'CPU 팀 간 일일 트레이드 발생 기본 확률',
        category: '트레이드',
        min: 0, max: 0.5, step: 0.05,
    },
    // 선수 성장/노화
    {
        key: 'growthRate',
        type: 'number',
        label: '성장 속도',
        description: '선수 능력치 성장 속도 배율 (1.0 = 기본)',
        category: '선수 성장',
        min: 0, max: 2.0, step: 0.1,
    },
    {
        key: 'declineRate',
        type: 'number',
        label: '노화 속도',
        description: '선수 능력치 노화/퇴화 속도 배율 (1.0 = 기본)',
        category: '선수 성장',
        min: 0, max: 2.0, step: 0.1,
    },
    // 가비지타임
    {
        key: 'garbageTimeEnabled',
        type: 'toggle',
        label: '가비지타임 자동 벤치',
        description: 'Q4 대량 점수차 시 주전 자동 벤치 및 후보 투입 활성화',
        category: '가비지타임',
    },
    // 엔진 피처
    {
        key: 'archetypesEnabled',
        type: 'toggle',
        label: '아키타입 시스템',
        description: '12종 선수 아키타입 활성화 (실험적)',
        category: '엔진 피처',
    },
];
