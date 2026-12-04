// AUTO-GENERATED from services/game/engine/pbp/hitRateLedger.ts — do not edit. Change the client file, then run: node engine-check/mirror.mjs --write
// hitRateLedger.ts — 슛 성공률 보정의 등록부와 기록 장치. [2026-12-01, 엔진 리팩토링 R4]
// 성공률에 더하거나 곱하는 모든 항목은 여기에 이름·묶음·설명을 등록하고, 계산하는 자리에서 term()/factor()/rateSet()을 거친다.
// 평소에는 값을 그대로 돌려줄 뿐이라 계산 결과가 바뀌지 않는다. engine-check가 추적을 켜면 슛마다 "무엇이 얼마였는지"가 남고,
// 실험용으로 항목을 끄면 그 항목만 0(곱셈은 1)이 된다. 묶음은 이름표이며 계산에는 쓰이지 않는다.
// 임포트 없음(flowEngine과 단계 파일이 모두 이 파일을 읽는다). 표 문서는 이 파일에서 만든다: node engine-check/modifiers.mjs
// 서버 미러는 생성물이다(engine-check/mirror.mjs).

/** 묶음 — 기준 / 슈터 능력 / 슛의 질 / 수비 / 상황 / 전술 / 보정용(다른 값을 맞추려고 둔 값) / 꺼짐(스위치가 꺼진 장치). */
export type ModifierGroup = '기준' | '슈터 능력' | '슛의 질' | '수비' | '상황' | '전술' | '보정용' | '꺼짐';

interface ModifierDef { group: ModifierGroup; label: string; applies: string; size: string }

/** 등록부. 순서는 계산되는 순서와 같다(앞 14개 + 6개 = 7단계 sumShotModifiers, 그 뒤 = flowEngine.calculateHitRate, 마지막 = 8단계 resolveShot). */
export const SHOT_MODIFIERS = {
    // ── 7단계: 포세션 처리에서 먼저 더하는 값(hitBonusSum) ──
    playBase:          { group: '슛의 질', label: '플레이 기본 가산',            applies: '플레이별. 스크린·드라이브 질, 헬프 킥아웃·블리츠 패스아웃 가산 포함', size: '0 ~ +5%p' },
    zoneDefense:       { group: '전술',   label: '지역방어 보정',               applies: '지역방어 포세션(내곽 억제·3점 노출·플레이별), 맨투맨 오프볼 스크린', size: '−2 ~ +1.5%p' },
    momentum:          { group: '상황',   label: '모멘텀',                      applies: '런 팀의 모든 슛', size: '+1.5 / 2.5 / 3.5%p' },
    defenderFoulTrouble: { group: '상황', label: '수비수 파울 트러블',          applies: '수비수 4·5파울', size: '+1.5 / +4%p' },
    passerVision:      { group: '슛의 질', label: '패서 시야',                  applies: '패스 받은 슛(아이솔·포스트업 본인 창출 제외)', size: '±0.1%p/점' },
    openDetection:     { group: '슛의 질', label: '오픈 감지(패서 시야)',       applies: '캐치앤슛·핸드오프·오프볼 스크린·드라이브앤킥', size: '±0.15%p/점' },
    passDelivery:      { group: '슛의 질', label: '패스 정확도',                applies: '패스 받은 슛', size: '±0.08%p/점' },
    lob:               { group: '슛의 질', label: '랍 성공',                    applies: '롤·속공 러너의 림 슛', size: '+8%p' },
    playmakingArchetype: { group: '꺼짐', label: '플레이메이킹 아키타입',       applies: 'SIM_CONFIG.PLAYMAKING.ENABLED', size: '—' },
    morale:            { group: '상황',   label: '사기',                        applies: '모든 슛', size: '±1.8%p' },
    helpContest:       { group: '수비',   label: '헬프 성공',                   applies: '헬프가 성공하고 킥아웃이 아닐 때', size: '−3.3%p' },
    rimContest:        { group: '수비',   label: '림 견제',                     applies: '골밑 슛. 림 프로텍터가 개입하면 내곽 수비 비례 감점(헬프 감점을 대체), 아무도 개입하지 않으면 가산', size: '감점 ~ +9.7%p' },
    defRebTradeoff:    { group: '전술',   label: '수비 리바운드 트레이드오프',  applies: '수비 리바운드 진입 속공', size: '±' },
    stealTransition:   { group: '상황',   label: '스틸 직후 속공',              applies: '스틸 진입 속공의 림·페인트', size: '+7%p' },
    transitionEntry:   { group: '상황',   label: '속공 진입 방식',              applies: '속공. 수비 리바운드 진입 / 데드볼 진입', size: '+3 / −4%p' },
    transitionSpeed:   { group: '슈터 능력', label: '속공 스피드',              applies: '속공 림·페인트', size: '±4%p' },
    pressResult:       { group: '전술',   label: '프레스 결과',                 applies: '프레스가 뚫린 포세션', size: '+4 / +8%p' },
    lateShotClock:     { group: '상황',   label: '막판 샷클락',                 applies: '샷클락 4초 미만', size: '−3 ~ −10%p' },
    screenResult:      { group: '슛의 질', label: '스크린 결과',                applies: '픽앤롤 핸들러 본인 슛, 스크린 플레이', size: '+5 / +2 / −' },
    spacingSag:        { group: '수비',   label: '스페이싱 세깅',               applies: '림·페인트(킥아웃 제외)', size: '±' },
    // ── 성공률 계산(calculateHitRate) ──
    base:              { group: '기준',   label: '구역 기본값',                 applies: '림·페인트 / 미드 / 3점', size: '57 / 40 / 34%' },
    preShotSum:        { group: '기준',   label: '7단계 합계',                  applies: '위 20개 항목의 합(한 번에 더한다)', size: '—' },
    botchedSwitch:     { group: '슛의 질', label: '스위치 혼선',                applies: '혼선 슛. 기본값 + 7단계 합계 + 20%p + 능력 소폭, 상한 82%. 아래 계산을 전부 건너뛴다', size: '+20%p' },
    fatigueOffense:    { group: '상황',   label: '공격 체력',                   applies: '모든 슛', size: '0 ~ +7%p' },
    focusDrift:        { group: '상황',   label: '집중력 저하',                 applies: '체력 75 미만', size: '−' },
    fatigueDefense:    { group: '상황',   label: '수비 체력',                   applies: '모든 슛', size: '0 ~ −3.5%p' },
    shooterCurve:      { group: '슈터 능력', label: '슈터 능력 곡선',           applies: '구역·슛 종류별 능력치', size: '−27 ~ +28%p' },
    defenseContest:    { group: '수비',   label: '수비 등급 × 견제 계수',       applies: '모든 슛. 3점은 외곽 수비, 나머지는 내곽 수비. 놓아주기 배율(×0.3 / ×1.124) 포함', size: '등급 1점당 0.08 ~ 0.2%p' },
    cornerThree:       { group: '슛의 질', label: '코너 3점',                   applies: '코너 3점', size: '+3.5%p' },
    finisherSize:      { group: '슈터 능력', label: '골밑 체격',                applies: '림·페인트. 덩크는 근력 + 키', size: '0 ~ +5%p' },
    shotForm:          { group: '상황',   label: '그날의 슛 감각',              applies: '림 슛을 뺀 모든 슛', size: '−6.5 ~ +26%p' },
    shotNoise:         { group: '꺼짐',   label: '슛별 노이즈(예전 방식)',      applies: 'SIM_CONFIG.SHOT_FORM.ENABLED가 꺼졌을 때만', size: '—' },
    defIntensity:      { group: '전술',   label: '수비 강도',                   applies: '모든 슛(혼선·히브 제외)', size: '림·페인트 ±4.5%p, 미드·3점 ±2.7%p (× 매치업 비율)' },
    zoneShootingArchetype: { group: '꺼짐', label: '구역 슈팅 아키타입',        applies: 'SIM_CONFIG.ZONE_SHOOTING.ENABLED', size: '—' },
    driveBallSpeed:    { group: '슈터 능력', label: '돌파 볼 스피드',           applies: '드리블 플레이의 림·페인트', size: '±0.1%p/점' },
    pnrCoverage:       { group: '전술',   label: '픽앤롤 커버리지',             applies: '픽앤롤 3종. 드롭 / 헤지 / 블리츠', size: '−8 ~ +7%p' },
    matchupGap:        { group: '수비',   label: '속도·근력 격차',              applies: '모든 슛. 외곽은 속도, 골밑은 근력', size: '±12%p' },
    threeContestFlat:  { group: '수비',   label: '견제 고정 감점(3점)',         applies: '3점 오픈 단계가 견제일 때(SIM_CONFIG.THREE_OPENNESS)', size: '−3%p' },
    opennessOffset:    { group: '보정용', label: '오픈 단계 오프셋(3점)',       applies: '오픈 단계가 켜진 3점 전부', size: '설정값' },
    switchNoMismatch:  { group: '수비',   label: '미스매치 없는 스위치',        applies: '스위치된 슛', size: '−3%p' },
    aceStopper:        { group: '전술',   label: '에이스 스토퍼',               applies: '스토퍼가 에이스를 막을 때(곱셈)', size: '× 배율' },
    homeCourt:         { group: '상황',   label: '홈',                          applies: '홈 팀의 모든 슛', size: '+0.5%p' },
    clutch:            { group: '상황',   label: '클러치',                      applies: '클러치 상황. 인탱저블·클러치 성향', size: '±' },
    clutchArchetype:   { group: '꺼짐',   label: '클러치 아키타입',             applies: 'SIM_CONFIG.CLUTCH_ARCHETYPE.ENABLED', size: '—' },
    clamp:             { group: '기준',   label: '범위 제한',                   applies: '모든 슛. 5 ~ 95%, 결승 공격은 하한 적용', size: '5 ~ 95%' },
    // ── 8단계: 슛 판정 직전 ──
    zoneOffset:        { group: '보정용', label: '구역 오프셋',                 applies: '림 / 페인트 / 미드 / 3점. 범위 1 ~ 99%', size: '+2.0 / −2.8 / −0.6 / −0.8%p' },
    and1Make:          { group: '보정용', label: '앤드원 결합',                 applies: '슈팅 파울이 난 슛(곱셈)', size: '× 배율' },
} as const satisfies Record<string, ModifierDef>;

export type ShotModifierId = keyof typeof SHOT_MODIFIERS;

/** 기록 한 줄. add = 더한 값(부호 포함), mul = 곱한 값, set = 그 시점의 성공률, part = 7단계 합계의 구성 항목. */
export interface LedgerItem { id: ShotModifierId; kind: 'add' | 'mul' | 'set' | 'part'; value: number }
export interface ShotLedger { items: LedgerItem[]; rate: number; meta: Record<string, unknown> }

let disabled: ReadonlySet<ShotModifierId> | null = null;
let sink: ShotLedger[] | null = null;
let current: LedgerItem[] | null = null;
let paused = false;

/** 더하는 항목. 값을 그대로 돌려준다(꺼 둔 항목이면 0). sign = −1이면 호출한 쪽이 빼는 항목이라는 뜻(기록 부호용). */
export function term(id: ShotModifierId, value: number, sign: 1 | -1 = 1): number {
    if (disabled !== null && disabled.has(id)) value = 0;
    if (current !== null && !paused) current.push({ id, kind: 'add', value: sign * value });
    return value;
}

/** 7단계 합계의 구성 항목 — term과 같지만 성공률 계산 쪽 preShotSum과 겹치지 않게 'part'로 적는다. */
export function part(id: ShotModifierId, value: number, sign: 1 | -1 = 1): number {
    if (disabled !== null && disabled.has(id)) value = 0;
    if (current !== null && !paused) current.push({ id, kind: 'part', value: sign * value });
    return value;
}

/** 곱하는 항목. 값을 그대로 돌려준다(꺼 둔 항목이면 1). */
export function factor(id: ShotModifierId, value: number): number {
    if (disabled !== null && disabled.has(id)) value = 1;
    if (current !== null && !paused) current.push({ id, kind: 'mul', value });
    return value;
}

/** 성공률을 통째로 정하는 자리(기본값·혼선·범위 제한). 값을 그대로 돌려준다. */
export function rateSet(id: ShotModifierId, value: number): number {
    if (current !== null && !paused) current.push({ id, kind: 'set', value });
    return value;
}

/** 슛 하나의 기록을 시작한다(7단계 첫머리). 추적이 꺼져 있으면 아무 일도 하지 않는다. */
export function beginShotLedger(): void {
    if (sink !== null) current = [];
}

/** 예상 성공률 계산(슛 판단용)은 기록하지 않는다. */
export function pauseLedger(on: boolean): void {
    paused = on;
}

/** 슛 판정 직전 — 기록을 닫아 모아 둔다. */
export function commitShotLedger(rate: number, meta: () => Record<string, unknown>): void {
    if (sink !== null && current !== null) sink.push({ items: current, rate, meta: meta() });
    current = null;
}

/** engine-check 전용: 추적 켜기(모을 배열을 넘김)·끄기(null), 실험용으로 끌 항목. 운영 코드는 부르지 않는다. */
export function configureLedger(opts: { sink?: ShotLedger[] | null; disabled?: Iterable<ShotModifierId> | null }): void {
    if (opts.sink !== undefined) { sink = opts.sink; current = null; }
    if (opts.disabled !== undefined) { const s = opts.disabled ? new Set(opts.disabled) : null; disabled = s && s.size ? s : null; }
}
