/**
 * liveGameView.ts — game_pbp row를 "지금 몇 분 지났는지" 기준으로 잘라서 반환.
 *
 * views/multi/season/MultiGamePbpView.tsx의 클라이언트 필터링 로직(visibleEvents,
 * buildLiveBox 등)을 서버로 이식한 것. game_pbp 테이블 RLS는 game_start_time + 10분이
 * 지나야 직접 조회 가능하도록 잠겨 있으므로, 그 전(live 구간)의 조회는 반드시 이
 * 모듈을 거쳐 서버가 "지금까지 공개돼야 할 부분"만 잘라 내려줘야 한다 — 그래야
 * 최종 스코어가 방송(리플레이) 도중에 미리 새는 걸 물리적으로 막을 수 있다.
 */

import { periodStartSec, periodLengthSec, MAX_OVERTIME_PERIODS, countOvertimePeriods } from './shared/engine/pbp/periodRules.ts';

/** 정규시간 길이 — 재생 속도 기준(경기 초 / 2880 × 리플레이). 연장 경기는 같은 속도로 그만큼 더 재생된다. */
export const TOTAL_GAME_SECONDS = 2880;       // 48분 경기
/** 기본 리플레이 길이 — [2026-09-18 2단계] 실제 값은 리그 설정(leagues.replay_minutes)이며 호출부가
 *  replayConfig.getRoomReplayMs()로 구해 replayMs 인자로 넘긴다. 인자를 생략하면 이 기본값. */
export const REPLAY_DURATION_MS = 10 * 60_000;
/** [2026-12-08] 라이브 선공개 구간 — /live-game(경기 화면)은 "지금 + 이만큼"까지 잘라 내려주고, 클라이언트가 자기 시계로
 *  제시각에 드러낸다. 5초 폴링 사이에 공개되는 이벤트를 미리 갖고 있어야 하나씩 제때 재생되고 마지막 구간도 끝까지 나온다
 *  (예전엔 5초 묶음으로 들어왔고, 마지막 폴링 뒤 최대 5초 분량은 종료 순간에야 도착했다). 폴링 주기(5초) + 통신 여유.
 *  네트워크 응답에는 이 구간만큼 앞선 이벤트가 실린다(사용자 결정). 일정 목록 요약(buildLiveSummary)에는 적용하지 않는다. */
export const LIVE_LOOKAHEAD_MS = 8_000;

interface PbpLog {
    quarter: number;
    timeRemaining: string;
    teamId: string;
    text: string;
    type: string;
    points?: number;
    homeScore?: number;
    awayScore?: number;
    runTeamId?: string;
    runHomePts?: number;
    runAwayPts?: number;
    timeoutsLeft?: number;
    foulTeamId?: string;
}

interface ShotEvent {
    quarter: number;
    gameClock: number;
    [key: string]: unknown;
}

interface BoxTick {
    t: number;
    on: string[];
    mp: number;
    d: Record<string, Record<string, number>>;
    shot?: { p: string; m: boolean };
    m?: [number, number, number, number];   // [2026-11-05] 팀 미스크 득점 델타(공격팀 기준 potv/fbps/pitp/spts) — 그대로 클라이언트에 전달
}

/** [2026-11-05] 팀 미스크 득점 4종(home/away) — shared/types/engine.ts TeamMiscByGame와 같은 모양 */
interface TeamMiscByGame {
    home: { potv: number; fbps: number; pitp: number; spts: number };
    away: { potv: number; fbps: number; pitp: number; spts: number };
}

interface PlayerBoxScore {
    playerId: string;
    playerName: string;
    position?: string;
    [key: string]: unknown;
}

function parseTimeRemaining(t: string): number {
    const [m, s] = t.split(':').map(n => parseInt(n, 10) || 0);
    return m * 60 + s;
}

// [2026-10-26] 연장(5분) 반영 — 엔진 periodRules.elapsedGameSec와 같은 축(정규시간은 기존 값과 동일)
function pbpToGameSeconds(e: PbpLog): number {
    return periodStartSec(e.quarter) + periodLengthSec(e.quarter) - parseTimeRemaining(e.timeRemaining);
}

function shotToGameSeconds(e: ShotEvent): number {
    return periodStartSec(e.quarter) + periodLengthSec(e.quarter) - e.gameClock;
}

/** [2026-10-26] 경기별 리플레이 길이 — 연장 1회당 정규 속도로 300초분 추가. DB game_reveal_at()·클라 multiGameReveal과 같은 식. */
export function replayLengthMs(replayDurationMs: number, otPeriods: number | null | undefined): number {
    return replayDurationMs * (TOTAL_GAME_SECONDS + 300 * Math.max(0, otPeriods ?? 0)) / TOTAL_GAME_SECONDS;
}

/** 연장 최대 횟수까지 포함한 가장 긴 리플레이 — 진행 중 경기 목록 조회 창(index.ts handleLiveGames). */
export function maxReplayLengthMs(replayDurationMs: number): number {
    return replayLengthMs(replayDurationMs, MAX_OVERTIME_PERIODS);
}

function withinElapsed(gameSeconds: number, elapsedMs: number, replayDurationMs: number): boolean {
    const replayMs = (gameSeconds / TOTAL_GAME_SECONDS) * replayDurationMs;
    return replayMs <= elapsedMs;
}

function identityOnly(box: PlayerBoxScore[]): PlayerBoxScore[] {
    return box.map(p => ({ playerId: p.playerId, playerName: p.playerName, position: p.position }));
}

/**
 * PBP 이벤트 로그(누적 스코어 스냅샷 포함)에서 쿼터별 득점을 파생시킨다. 각 쿼터의
 * "마지막 스코어 이벤트" 누적값을 그 쿼터 종료 시점 점수로 삼고, 이전 쿼터 누적값과의
 * 차이로 쿼터 득점을 구한다. 쿼터 번호(5=OT1, 6=OT2, ...)를 그대로 배열 인덱스로 매핑하므로
 * (기존 싱글플레이어 extractQuarterScores()나 MultiGamePbpView의 QuarterScores 컴포넌트와
 * 달리) 4쿼터 고정 슬롯이 아니라 연장전이 몇 개든 각자 별도 칸으로 정확히 분리된다.
 * `events`가 elapsed 기준으로 이미 잘린 배열이면(라이브 구간) 자연히 "지금까지 끝난
 * 쿼터까지"만 채워지고, 진행 중인 쿼터는 그 시점까지의 부분 점수가 된다(스포일러 없음 —
 * 실제 TV 중계와 동일하게 진행 중 쿼터의 현재까지 점수는 보여줘도 무방하다).
 */
export function computeQuarterScoresFromEvents(events: PbpLog[]): { home: number[]; away: number[] } {
    const lastByQuarter = new Map<number, { home: number; away: number }>();
    for (const e of events) {
        if (e.homeScore == null || e.awayScore == null) continue;
        lastByQuarter.set(e.quarter, { home: e.homeScore, away: e.awayScore });
    }
    const quarters = [...lastByQuarter.keys()].sort((a, b) => a - b);
    const home: number[] = [];
    const away: number[] = [];
    let prevHome = 0, prevAway = 0;
    for (const q of quarters) {
        const cum = lastByQuarter.get(q)!;
        home[q - 1] = cum.home - prevHome;
        away[q - 1] = cum.away - prevAway;
        prevHome = cum.home;
        prevAway = cum.away;
    }
    for (let i = 0; i < home.length; i++) {
        if (home[i] == null) home[i] = 0;
        if (away[i] == null) away[i] = 0;
    }
    // [2026-10-26] 실제 피리어드 수(4 + 연장)를 넘는 칸은 4쿼터(마지막 칸)에 합친다 — 연장전 스위치 off 경기의
    // 경기 종료 로그·동점 버저비터는 5쿼터로 찍히지만 연장이 아니다(예전 저장값은 5칸 — 클라 foldPeriodScores가 접음).
    const periods = 4 + countOvertimePeriods(events);
    for (let i = periods; i < home.length; i++) { home[periods - 1] = (home[periods - 1] ?? 0) + home[i]; away[periods - 1] = (away[periods - 1] ?? 0) + away[i]; }
    if (home.length > periods) { home.length = periods; away.length = periods; }
    return { home, away };
}

interface RotationEntry { in: number; out: number }

export interface GamePbpSource {
    game_id:         string;
    home_team_id:    string;
    away_team_id:    string;
    home_score:      number;
    away_score:      number;
    game_start_time: string;
    events:          PbpLog[];
    shot_events:     ShotEvent[];
    home_box:        PlayerBoxScore[];
    away_box:        PlayerBoxScore[];
    box_timeline?:   BoxTick[];
    rotation_data?:  Record<string, RotationEntry[]>;
    ot_periods?:     number | null;   // [2026-10-26] 연장 수 — 종료(final) 판정이 그만큼 늦어진다
    team_misc?:      TeamMiscByGame | null;   // [2026-11-05] 팀 미스크 득점 4종 — final일 때만 내려준다(라이브 중엔 박스 틱 m으로 점진 공개)
}

export type LiveGameState = 'not_started' | 'live' | 'final';

export interface WindowedGameView {
    ok:              true;
    state:           LiveGameState;
    gameId:          string;
    homeTeamId:      string;
    awayTeamId:      string;
    gameStartTime:   string;
    events:          PbpLog[];
    shotEvents:      ShotEvent[];
    boxTimeline:     BoxTick[];
    homeBox:         PlayerBoxScore[];
    awayBox:         PlayerBoxScore[];
    homeScore?:      number; // final일 때만 포함 (스포일러 방지)
    awayScore?:      number;
    rotationData?:   Record<string, RotationEntry[]>; // final일 때만 포함
    teamMisc?:       TeamMiscByGame | null;   // [2026-11-05] final일 때만 포함 — 틱에 m이 없는 구버전 경기의 최종값(스포일러 방지)
}

export function computeGameState(gameStartTime: string, nowMs: number, replayDurationMs: number = REPLAY_DURATION_MS, otPeriods: number | null = 0): { state: LiveGameState; elapsedMs: number } {
    const startMs   = new Date(gameStartTime).getTime();
    const elapsedMs = nowMs - startMs;
    if (elapsedMs < 0)                    return { state: 'not_started', elapsedMs };
    if (elapsedMs >= replayLengthMs(replayDurationMs, otPeriods)) return { state: 'final', elapsedMs };
    return { state: 'live', elapsedMs };
}

/** row 전체를 elapsed 기준으로 잘라 클라이언트에 안전하게 내려줄 형태로 변환. */
export function buildWindowedView(row: GamePbpSource, nowMs: number, replayDurationMs: number = REPLAY_DURATION_MS): WindowedGameView {
    const { state, elapsedMs } = computeGameState(row.game_start_time, nowMs, replayDurationMs, row.ot_periods ?? 0);

    if (state === 'final') {
        return {
            ok: true, state,
            gameId: row.game_id, homeTeamId: row.home_team_id, awayTeamId: row.away_team_id,
            gameStartTime: row.game_start_time,
            events: row.events ?? [], shotEvents: row.shot_events ?? [],
            boxTimeline: row.box_timeline ?? [],
            homeBox: row.home_box ?? [], awayBox: row.away_box ?? [],
            homeScore: row.home_score, awayScore: row.away_score,
            rotationData: row.rotation_data ?? {},
            teamMisc: row.team_misc ?? null,
        };
    }

    if (state === 'not_started') {
        return {
            ok: true, state,
            gameId: row.game_id, homeTeamId: row.home_team_id, awayTeamId: row.away_team_id,
            gameStartTime: row.game_start_time,
            events: [], shotEvents: [], boxTimeline: [],
            homeBox: identityOnly(row.home_box ?? []), awayBox: identityOnly(row.away_box ?? []),
        };
    }

    // live: elapsedMs + 선공개 구간까지만 자른다. 최종 스코어 컬럼은 절대 포함하지 않는다.
    const cutMs = elapsedMs + LIVE_LOOKAHEAD_MS;
    const events      = (row.events ?? []).filter(e => withinElapsed(pbpToGameSeconds(e), cutMs, replayDurationMs));
    const shotEvents   = (row.shot_events ?? []).filter(e => withinElapsed(shotToGameSeconds(e), cutMs, replayDurationMs));
    const boxTimeline  = (row.box_timeline ?? []).filter(t => {
        const replayMs = (t.t / TOTAL_GAME_SECONDS) * replayDurationMs;
        return replayMs <= cutMs;
    });

    return {
        ok: true, state,
        gameId: row.game_id, homeTeamId: row.home_team_id, awayTeamId: row.away_team_id,
        gameStartTime: row.game_start_time,
        events, shotEvents, boxTimeline,
        homeBox: identityOnly(row.home_box ?? []), awayBox: identityOnly(row.away_box ?? []),
    };
}

export interface WindowedGameViewDelta extends Omit<WindowedGameView, 'events' | 'shotEvents' | 'boxTimeline'> {
    events:      PbpLog[];   // since 파라미터 이후 새로 공개된 것만 (없으면 전체)
    shotEvents:  ShotEvent[];
    boxTimeline: BoxTick[];
    eventCount:  number;     // 지금까지 공개된 누적 총 개수 — 다음 요청의 since로 그대로 사용
    shotCount:   number;
    boxCount:    number;
}

/**
 * buildWindowedView()의 결과를 since 커서 이후분만 잘라서 반환한다.
 * live 구간 폴링(5초 간격)마다 지금까지 공개된 이벤트 전체를 매번 재전송하던 것을
 * 이미 받은 만큼(since)은 건너뛰고 새로 공개된 구간만 보내도록 줄이기 위함 — 쿼터가
 * 진행될수록 매 폴링 payload가 계속 커지는 문제를 없앤다. 필터링 로직 자체는 전혀
 * 건드리지 않고(원본과 동일한 결과 위에 slice만 적용) 그대로 재사용한다.
 */
export function buildWindowedViewSince(
    row: GamePbpSource,
    nowMs: number,
    since: { events?: number; shots?: number; box?: number } = {},
    replayDurationMs: number = REPLAY_DURATION_MS,
): WindowedGameViewDelta {
    const full = buildWindowedView(row, nowMs, replayDurationMs);
    return {
        ...full,
        events:      full.events.slice(since.events ?? 0),
        shotEvents:  full.shotEvents.slice(since.shots ?? 0),
        boxTimeline: full.boxTimeline.slice(since.box ?? 0),
        eventCount:  full.events.length,
        shotCount:   full.shotEvents.length,
        boxCount:    full.boxTimeline.length,
    };
}

/** 일정 리스트용 요약치 — events에서 마지막으로 공개된 누적 스코어 + 쿼터/게임클락만 뽑는다. */
export interface LiveGameSummary {
    gameId:    string;
    state:     LiveGameState;
    homeScore?: number;
    awayScore?: number;
    quarter?:   number;
    clock?:     string; // "MM:SS" 잔여 시간
    quarterScores?: { home: number[]; away: number[] };
}

export function buildLiveSummary(row: GamePbpSource, nowMs: number, replayDurationMs: number = REPLAY_DURATION_MS): LiveGameSummary {
    const { state, elapsedMs } = computeGameState(row.game_start_time, nowMs, replayDurationMs, row.ot_periods ?? 0);

    if (state === 'final') {
        return {
            gameId: row.game_id, state, homeScore: row.home_score, awayScore: row.away_score,
            quarterScores: computeQuarterScoresFromEvents(row.events ?? []),
        };
    }
    if (state === 'not_started') {
        return { gameId: row.game_id, state };
    }

    const visible = (row.events ?? []).filter(e => withinElapsed(pbpToGameSeconds(e), elapsedMs, replayDurationMs));
    const last = [...visible].reverse().find(e => e.homeScore != null);
    if (!last) return { gameId: row.game_id, state, homeScore: 0, awayScore: 0, quarter: 1, clock: '12:00' };

    return {
        gameId:    row.game_id,
        state,
        homeScore: last.homeScore ?? 0,
        awayScore: last.awayScore ?? 0,
        quarter:   last.quarter,
        clock:     last.timeRemaining,
        quarterScores: computeQuarterScoresFromEvents(visible),
    };
}
