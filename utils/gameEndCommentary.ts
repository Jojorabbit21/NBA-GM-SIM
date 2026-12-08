// gameEndCommentary.ts — 경기 종료 코멘터리 (2026-12-08)
//
// 중계 로그의 마지막 안내 줄("경기 종료 (Final)")을 화면에 그릴 때 방송 코멘터리 문장으로 바꿔 보여준다.
// 엔진이 저장한 로그는 그대로 두고 표시 단계에서만 바꾸므로 이미 치른 경기에도 적용되고, 엔진 결과·난수와 무관하다.
// 상황 5가지(버저비터 위닝샷 / 연장 / 접전 3점 이내 / 대승 15점 이상 / 그 외) × 문장 5개. 어느 문장인지는 경기 ID로 정해져서
// 누가 언제 봐도 같은 경기에는 같은 문장이 나온다.
import type { PbpLog } from '../types';
import { iGa, eulReul, eunNeun, euroRo } from '../services/game/engine/commentary/josa';

export const CLOSE_GAME_MARGIN = 3;
export const BLOWOUT_MARGIN = 15;

/** 엔진이 경기 끝에 남기는 안내 줄인가 ("경기 종료 (Final)" · "경기 종료 (Final) — N차 연장 승부") */
export function isGameEndLog(log: Pick<PbpLog, 'teamId' | 'text'>): boolean {
    return log.teamId === 'SYSTEM' && log.text.startsWith('경기 종료');
}

/** 엔진이 남긴 "버저비터 위닝샷! 이름, 종료 버저와 함께 승부를 결정짓습니다!" 줄에서 선수 이름을 꺼낸다(없으면 null). */
export function findBuzzerWinner(logs: Pick<PbpLog, 'teamId' | 'text'>[]): string | null {
    for (let i = logs.length - 1; i >= 0 && i >= logs.length - 12; i--) {
        const m = /^버저비터 위닝샷! (.+?), 종료 버저와/.exec(logs[i].text);
        if (m) return m[1];
    }
    return null;
}

interface Ctx {
    p: string;      // 버저비터를 넣은 선수(버저비터 상황에서만 사용)
    w: string;      // 승리 팀 이름
    l: string;      // 패배 팀 이름
    s: string;      // "114:108" (승리 팀 점수 먼저)
    m: number;      // 점수 차
    venue: string;  // "홈에서" | "원정에서"
    ot: string;     // "연장" | "2차 연장" …
}
type Line = (c: Ctx) => string;

const NORMAL: Line[] = [
    c => `경기 종료! ${iGa(c.w)} ${eulReul(c.l)} ${c.venue} ${euroRo(c.s)} 무너뜨립니다.`,
    c => `경기 종료! ${iGa(c.w)} ${c.venue} ${eulReul(c.l)} ${euroRo(c.s)} 꺾고 승리를 가져갑니다.`,
    c => `종료 버저가 울립니다! ${iGa(c.w)} ${eulReul(c.l)} 상대로 ${c.s} 승리를 거둡니다.`,
    c => `경기 끝났습니다! ${c.s}, ${iGa(c.w)} ${c.venue} ${eulReul(c.l)} 잡아냅니다.`,
    c => `경기 종료! ${c.w}의 ${c.s} 승리입니다. ${eunNeun(c.l)} 끝내 따라붙지 못했습니다.`,
];
const CLOSE: Line[] = [
    c => `경기 종료! 끝까지 알 수 없었던 승부, ${iGa(c.w)} ${eulReul(c.l)} ${euroRo(c.s)} 따돌립니다.`,
    c => `종료 버저가 울립니다! ${iGa(c.w)} ${c.venue} ${c.l}의 추격을 뿌리치고 ${c.s} 신승을 거둡니다.`,
    c => `경기 끝났습니다! ${c.s}, 단 ${c.m}점 차! ${iGa(c.w)} 진땀승을 챙깁니다.`,
    c => `경기 종료! 손에 땀을 쥐게 한 접전 끝에 ${iGa(c.w)} ${eulReul(c.l)} ${euroRo(c.s)} 제압합니다.`,
    c => `경기 종료! ${iGa(c.w)} 마지막 순간까지 버텨내며 ${eulReul(c.l)} ${euroRo(c.s)} 꺾습니다.`,
];
const BLOWOUT: Line[] = [
    c => `경기 종료! ${iGa(c.w)} ${eulReul(c.l)} ${c.venue} ${euroRo(c.s)} 완파합니다.`,
    c => `경기 끝났습니다! ${c.s}, ${c.m}점 차 대승! ${iGa(c.w)} ${eulReul(c.l)} 압도했습니다.`,
    c => `종료 버저가 울립니다! ${iGa(c.w)} ${c.venue} ${eulReul(c.l)} 상대로 ${c.s} 완승을 거둡니다.`,
    c => `경기 종료! 일방적인 경기였습니다. ${iGa(c.w)} ${eulReul(c.l)} ${euroRo(c.s)} 대파합니다.`,
    c => `경기 종료! ${iGa(c.w)} ${eulReul(c.l)} ${c.m}점 차로 크게 따돌리며 ${c.s} 승리를 챙깁니다.`,
];
const BUZZER: Line[] = [
    c => `경기 종료! ${c.p}의 버저비터가 림을 가릅니다! ${iGa(c.w)} ${eulReul(c.l)} ${euroRo(c.s)} 꺾습니다.`,
    c => `믿을 수 없는 마무리! ${c.p}의 버저비터 한 방으로 ${iGa(c.w)} ${c.venue} ${c.s} 승리를 가져갑니다.`,
    c => `종료 버저와 함께 승부가 갈렸습니다! ${c.p}의 위닝샷, ${iGa(c.w)} ${eulReul(c.l)} ${euroRo(c.s)} 무너뜨립니다.`,
    c => `경기 끝났습니다! 주인공은 ${c.p}! 버저비터로 ${c.w}에 ${c.s} 승리를 안깁니다.`,
    c => `경기 종료! ${c.s}, ${c.p}의 마지막 슛이 ${eulReul(c.l)} 울립니다. ${c.w}의 극적인 승리입니다.`,
];
const OVERTIME: Line[] = [
    c => `경기 종료! ${c.ot} 혈투 끝에 ${iGa(c.w)} ${eulReul(c.l)} ${euroRo(c.s)} 꺾습니다.`,
    c => `종료 버저가 울립니다! ${c.ot}까지 간 승부, ${iGa(c.w)} ${c.venue} ${euroRo(c.s)} 웃습니다.`,
    c => `경기 끝났습니다! ${iGa(c.w)} ${c.ot} 접전 끝에 ${eulReul(c.l)} ${euroRo(c.s)} 따돌립니다.`,
    c => `경기 종료! 길었던 승부의 승자는 ${c.w}! ${c.ot} 끝에 ${eulReul(c.l)} ${euroRo(c.s)} 제압합니다.`,
    c => `경기 종료! ${iGa(c.w)} ${c.ot}에서 ${eulReul(c.l)} 뿌리치고 ${c.s} 승리를 가져갑니다.`,
];

function hash(seed: string): number {
    let h = 2166136261;
    for (let i = 0; i < seed.length; i++) { h ^= seed.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
}

export interface GameEndInput {
    homeName: string;
    awayName: string;
    homeScore: number;
    awayScore: number;
    otPeriods?: number;
    /** 종료 버저와 함께 결승 득점을 넣은 선수(findBuzzerWinner) — 있으면 버저비터 문장 */
    buzzerPlayer?: string | null;
    /** 문장 선택용 — 경기 ID */
    seed: string;
}

/** 경기 종료 코멘터리 한 문장. 동점(있을 수 없는 입력)이면 null. */
export function gameEndCommentary(g: GameEndInput): string | null {
    if (g.homeScore === g.awayScore) return null;
    const homeWon = g.homeScore > g.awayScore;
    const m = Math.abs(g.homeScore - g.awayScore);
    const ot = g.otPeriods ?? 0;
    const ctx: Ctx = {
        p: g.buzzerPlayer ?? '',
        w: homeWon ? g.homeName : g.awayName,
        l: homeWon ? g.awayName : g.homeName,
        s: homeWon ? `${g.homeScore}:${g.awayScore}` : `${g.awayScore}:${g.homeScore}`,
        m,
        venue: homeWon ? '홈에서' : '원정에서',
        ot: ot <= 1 ? '연장' : `${ot}차 연장`,
    };
    const pool = g.buzzerPlayer ? BUZZER : ot > 0 ? OVERTIME : m <= CLOSE_GAME_MARGIN ? CLOSE : m >= BLOWOUT_MARGIN ? BLOWOUT : NORMAL;
    return pool[hash(g.seed) % pool.length](ctx);
}
