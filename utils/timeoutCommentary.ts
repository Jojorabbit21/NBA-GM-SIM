// timeoutCommentary.ts — 타임아웃 코멘터리 (2026-12-08)
//
// 엔진이 남긴 타임아웃 줄("○○ 타임아웃 (잔여: N회)")을 화면에 그릴 때 방송 코멘터리 문장으로 바꿔 보여준다.
// 저장된 로그는 그대로 두고 표시 단계에서만 바꾸므로 이미 치른 경기에도 적용되고, 엔진 결과·난수와 무관하다.
// 엔진은 타임아웃을 부른 이유를 로그에 남기지 않아서, 그 시점까지의 로그(점수·연속 득점 상태·남은 시간)로 상황을 추정한다.
// 상황 6가지 × 문장 5개. 시작 문장은 경기 ID로 정하고 같은 상황이 다시 나오면 다음 문장으로 넘어가서(5개를 다 쓴 뒤에야 반복),
// 한 경기 안에서 같은 문장이 연달아 나오지 않고 누가 언제 봐도 같다.
// 우선순위: 의무 → 막판 접전 → 막판 전진(프런트코트 인바운드) → 상대 연속 득점 끊기 → 크게 뒤진 팀 → 그 외.
import type { PbpLog } from '../types';
import { iGa } from '../services/game/engine/commentary/josa';

/** 막판 접전 — 4쿼터·연장의 남은 시간(초) 이하이면서 점수 차 이하 */
export const LATE_CLOSE_CLOCK_SEC = 120;
export const LATE_CLOSE_MARGIN = 5;
/** 크게 뒤진 팀 — 타임아웃을 부른 팀이 이 점수 이상 뒤짐. 상한을 넘으면(승부가 기운 경기) 평범한 문장 */
export const TRAILING_MARGIN = 15;
export const TRAILING_MARGIN_MAX = 29;

interface Ctx {
    t: string;      // 타임아웃을 부른 팀
    o: string;      // 상대 팀
    run: string;    // "10-0" (상대 득점 먼저)
    time: string;   // "38초" | "1분 12초"
    gap: string;    // "2점 차" | "동점"
    m: number;      // 뒤진 점수
}
type Line = (c: Ctx) => string;

const MANDATORY: Line[] = [
    () => `의무 타임아웃입니다. 양 팀 숨을 고르고 갑니다.`,
    c => `의무 타임아웃. ${c.t}의 타임아웃으로 기록됩니다.`,
    () => `여기서 의무 타임아웃이 들어갑니다. 양 팀 벤치가 선수들을 불러들입니다.`,
    () => `의무 타임아웃으로 경기가 잠시 멈춥니다.`,
    c => `의무 타임아웃입니다. ${c.t} 쪽 타임아웃이 하나 줄어듭니다.`,
];
const ADVANCE: Line[] = [
    c => `${c.t}, 타임아웃. 공을 프런트코트로 옮겨 공격을 이어갑니다.`,
    c => `${iGa(c.t)} 타임아웃을 불러 공을 프런트코트로 전진시킵니다.`,
    c => `${c.t} 타임아웃! 하프라인을 넘어선 자리에서 인바운드로 공격을 시작합니다.`,
    c => `시간을 아끼려는 ${c.t}, 타임아웃으로 프런트코트 인바운드를 얻어냅니다.`,
    c => `${iGa(c.t)} 타임아웃을 씁니다. 프런트코트에서 세트 플레이를 준비합니다.`,
];
const RUN: Line[] = [
    c => `${c.o}의 ${c.run} 런! ${c.t} 벤치가 급하게 타임아웃을 부릅니다.`,
    c => `${iGa(c.t)} 타임아웃으로 흐름을 끊습니다. ${c.o}의 ${c.run} 런이 이어지고 있었습니다.`,
    c => `더는 두고 볼 수 없습니다. ${c.o}에 ${c.run} 런을 허용한 ${c.t}, 타임아웃을 요청합니다.`,
    c => `${c.t} 타임아웃! ${c.o}의 기세를 일단 멈춰 세웁니다. 최근 흐름은 ${c.run}.`,
    c => `분위기가 ${c.o} 쪽으로 넘어갔습니다. ${iGa(c.t)} 타임아웃으로 전열을 가다듬습니다.`,
];
const LATE_CLOSE: Line[] = [
    c => `남은 시간 ${c.time}, ${c.gap}. ${iGa(c.t)} 타임아웃으로 다음 공격을 준비합니다.`,
    c => `승부처입니다. ${c.time}를 남기고 ${iGa(c.t)} 타임아웃을 부릅니다.`,
    c => `${c.t} 타임아웃! ${c.gap}, 남은 시간은 ${c.time}. 벤치의 작전이 중요한 순간입니다.`,
    c => `${c.gap}의 팽팽한 승부, ${iGa(c.t)} ${c.time}를 남기고 작전 타임을 가져갑니다.`,
    c => `${iGa(c.t)} 여기서 타임아웃을 씁니다. ${c.time} 남았고 ${c.gap}입니다.`,
];
const TRAILING: Line[] = [
    c => `점수 차가 ${c.m}점까지 벌어졌습니다. ${iGa(c.t)} 타임아웃으로 분위기를 추스릅니다.`,
    c => `${c.m}점 차로 끌려가는 ${c.t}, 타임아웃을 요청합니다. 반전의 계기가 필요합니다.`,
    c => `${c.t} 타임아웃. ${c.m}점 뒤진 상황에서 벤치가 선수들을 불러 모읍니다.`,
    c => `좀처럼 풀리지 않는 ${c.t}, ${c.m}점 차에서 타임아웃으로 숨을 고릅니다.`,
    c => `${iGa(c.t)} 타임아웃을 부릅니다. ${c.m}점의 격차를 좁힐 해법을 찾아야 합니다.`,
];
const DEFAULT: Line[] = [
    c => `${iGa(c.t)} 타임아웃을 요청합니다. 벤치에서 작전을 정비합니다.`,
    c => `${c.t} 타임아웃! 선수들이 벤치로 모입니다.`,
    c => `여기서 ${iGa(c.t)} 타임아웃을 가져갑니다.`,
    c => `${c.t} 벤치에서 타임아웃 사인이 나옵니다. 잠시 쉬어갑니다.`,
    c => `${iGa(c.t)} 타임아웃으로 호흡을 고릅니다.`,
];

function hash(seed: string): number {
    let h = 2166136261;
    for (let i = 0; i < seed.length; i++) { h ^= seed.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
}

/** "0:38" → { sec: 38, label: "38초" }, "1:12" → { sec: 72, label: "1분 12초" } */
function clockOf(timeRemaining: string): { sec: number; label: string } {
    const [mm, ss] = timeRemaining.split(':').map(n => parseInt(n, 10) || 0);
    return { sec: mm * 60 + ss, label: mm > 0 ? `${mm}분 ${ss}초` : `${ss}초` };
}

export interface TimeoutTeams {
    homeTeamId: string;
    homeName: string;
    awayName: string;
    /** 문장 선택용 — 경기 ID */
    seed: string;
}

/**
 * 로그 배열을 한 번 훑어 타임아웃 줄마다 코멘터리 문장을 만든다(키 = 로그 객체).
 * 넘긴 배열에 들어 있는 줄만 근거로 쓰므로, 라이브에서는 공개된 로그만 넘기면 된다.
 * 잔여 타임아웃 수는 문장에 넣지 않는다 — 필요한 화면이 log.timeoutsLeft로 뒤에 붙인다.
 */
export function buildTimeoutCommentary(logs: PbpLog[], g: TimeoutTeams): Map<PbpLog, string> {
    const out = new Map<PbpLog, string>();
    let home = 0, away = 0;
    let lastScore: PbpLog | null = null;
    const used = new Map<Line[], number>();   // 상황별로 지금까지 쓴 문장 수
    const base = hash(g.seed);
    for (let i = 0; i < logs.length; i++) {
        const log = logs[i];
        if (log.homeScore != null && log.awayScore != null) { home = log.homeScore; away = log.awayScore; }
        if (log.type === 'score' || log.type === 'freethrow') lastScore = log;
        if (log.type !== 'timeout' || log.teamId === 'SYSTEM') continue;
        const isHome = log.teamId === g.homeTeamId;
        const teamPts = isHome ? home : away;
        const oppPts = isHome ? away : home;
        const clock = clockOf(log.timeRemaining);
        const margin = Math.abs(teamPts - oppPts);
        // 직전 득점에 찍힌 연속 득점 상태 — 상대가 달리고 있었는가
        const oppRunning = !!lastScore?.runTeamId && lastScore.runTeamId !== log.teamId;
        const runOpp = (isHome ? lastScore?.runAwayPts : lastScore?.runHomePts) ?? 0;
        const runOwn = (isHome ? lastScore?.runHomePts : lastScore?.runAwayPts) ?? 0;
        const ctx: Ctx = {
            t: isHome ? g.homeName : g.awayName,
            o: isHome ? g.awayName : g.homeName,
            run: `${runOpp}-${runOwn}`,
            time: clock.label,
            gap: margin === 0 ? '동점' : `${margin}점 차`,
            m: oppPts - teamPts,
        };
        const pool = log.timeoutKind === 'mandatory' ? MANDATORY
            : log.quarter >= 4 && clock.sec <= LATE_CLOSE_CLOCK_SEC && margin <= LATE_CLOSE_MARGIN ? LATE_CLOSE
            : log.text.includes('프런트코트에서 인바운드') ? ADVANCE
            : oppRunning && runOpp > runOwn ? RUN
            : ctx.m >= TRAILING_MARGIN && ctx.m <= TRAILING_MARGIN_MAX ? TRAILING
            : DEFAULT;
        const n = used.get(pool) ?? 0;
        used.set(pool, n + 1);
        out.set(log, pool[(base + n) % pool.length](ctx));
        lastScore = null;   // 타임아웃 뒤에는 엔진이 연속 득점 집계를 새로 시작한다
    }
    return out;
}
