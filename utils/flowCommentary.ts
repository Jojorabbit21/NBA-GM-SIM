// flowCommentary.ts — 흐름 안내 코멘터리 (2026-12-08)
//
// 엔진이 남긴 안내 줄(teamId 'SYSTEM': 경기 시작 · N쿼터 종료 · 전반 종료 · N쿼터 시작 · 연장 돌입/시작)을
// 라이브코멘터리 박스에 띄울 때 방송 코멘터리 문장으로 바꿔 보여준다. 저장된 로그는 그대로(표시 단계에서만).
// 중계 로그에는 엔진 원문을 그대로 둔다 — 로그는 짧은 표지 역할.
// 종류별 문장 4~5개. 시작 문장은 경기 ID로 정하고 같은 종류가 다시 나오면 다음 문장으로 넘어간다(누가 봐도 같은 문장).
// 여기서 다루지 않는 안내(가비지 타임 안내 등 이미 문장인 줄, 경기 종료 줄 = gameEndCommentary)는 맵에 넣지 않는다.
import type { PbpLog } from '../types';
import { iGa, eulReul, gwaWa, euroRo } from '../services/game/engine/commentary/josa';

interface Ctx {
    home: string;
    away: string;
    q: string;       // "1쿼터" · "3쿼터" · "1차 연장"
    lead: string;    // 앞선 팀 이름(동점이면 '')
    s: string;       // "28:24" (앞선 팀 점수 먼저, 동점이면 그대로)
    m: number;       // 점수 차
    p: string;       // 다음 공격 팀(엔진 문구의 괄호 안)
    n: string;       // 연장 차수 "1" · "2"
}
type Line = (c: Ctx) => string;

const TIPOFF: Line[] = [
    c => `${gwaWa(c.away)} ${c.home}의 경기, 지금 시작합니다!`,
    c => `점프볼! ${c.home}의 홈에서 ${eulReul(c.away)} 맞이하는 경기가 막을 올립니다.`,
    c => `팁오프! ${gwaWa(c.home)} ${c.away}, 48분의 승부가 시작됩니다.`,
    c => `경기 시작합니다. ${c.home} 대 ${c.away}, 오늘의 승자는 누가 될까요?`,
    c => `심판의 손에서 공이 떠오릅니다. ${c.home} 대 ${c.away}, 경기 시작!`,
];
const QUARTER_END: Line[] = [
    c => `${c.q}가 끝났습니다. ${iGa(c.lead)} ${euroRo(c.s)} 앞서 갑니다.`,
    c => `${c.q} 종료! ${c.s}, ${c.lead}의 ${c.m}점 리드입니다.`,
    c => `${c.q}를 마칩니다. ${iGa(c.lead)} ${c.m}점 차로 리드를 잡았습니다.`,
    c => `${c.q} 종료 버저가 울립니다. 스코어는 ${c.s}, ${iGa(c.lead)} 앞서 있습니다.`,
];
const QUARTER_END_TIED: Line[] = [
    c => `${c.q}가 끝났습니다. ${c.s} 동점, 팽팽합니다.`,
    c => `${c.q} 종료! ${c.s}, 어느 쪽도 앞서지 못했습니다.`,
    c => `${c.q}를 마칩니다. 스코어는 ${c.s}, 균형이 깨지지 않습니다.`,
];
const HALF_END: Line[] = [
    c => `전반전이 끝났습니다. ${iGa(c.lead)} ${euroRo(c.s)} 앞선 채 하프타임에 들어갑니다.`,
    c => `전반 종료! ${c.s}, ${iGa(c.lead)} ${c.m}점 앞서며 라커룸으로 향합니다.`,
    c => `하프타임입니다. 전반은 ${c.lead}의 ${c.s} 리드로 마무리됐습니다.`,
    c => `전반 종료 버저가 울립니다. ${iGa(c.lead)} ${c.m}점 리드를 안고 후반을 맞습니다.`,
];
const HALF_END_TIED: Line[] = [
    c => `전반전이 끝났습니다. ${c.s} 동점으로 하프타임에 들어갑니다.`,
    c => `전반 종료! ${c.s}, 승부는 후반에 갈립니다.`,
    c => `하프타임입니다. 전반 스코어 ${c.s}, 팽팽한 균형입니다.`,
];
const QUARTER_START: Line[] = [
    c => `${c.q} 시작합니다. ${c.p}의 공격으로 출발합니다.`,
    c => `${c.q}, ${c.p}의 공으로 다시 경기가 이어집니다.`,
    c => `${iGa(c.p)} 공을 잡고 ${c.q}를 엽니다.`,
    c => `${c.q}가 시작됩니다. 먼저 ${c.p}의 공격입니다.`,
];
const SECOND_HALF_START: Line[] = [
    c => `후반전이 시작됩니다. ${c.p}의 공격으로 3쿼터를 엽니다.`,
    c => `하프타임이 끝났습니다. 3쿼터, ${c.p}의 공으로 출발합니다.`,
    c => `양 팀 코트로 돌아왔습니다. 후반 첫 공격은 ${c.p}입니다.`,
    c => `후반전 시작! ${iGa(c.p)} 먼저 공격에 나섭니다.`,
];
const FINAL_QUARTER_START: Line[] = [
    c => `마지막 4쿼터입니다. ${c.p}의 공격으로 시작합니다.`,
    c => `승부를 가를 4쿼터, ${c.p}의 공으로 출발합니다.`,
    c => `이제 남은 건 12분. 4쿼터는 ${c.p}의 공격부터입니다.`,
    c => `4쿼터가 시작됩니다. ${iGa(c.p)} 먼저 공격에 나섭니다.`,
];
const TO_OVERTIME: Line[] = [
    c => `승부가 나지 않았습니다! ${c.s} 동점, 경기는 ${c.n}차 연장으로 갑니다.`,
    c => `${c.s}, 여전히 동점입니다! ${c.n}차 연장에 돌입합니다.`,
    c => `버저가 울렸지만 승부는 끝나지 않았습니다. ${c.n}차 연장으로 이어집니다!`,
    c => `동점! 5분을 더 뜁니다. ${c.n}차 연장입니다.`,
];
const OVERTIME_START: Line[] = [
    c => `${c.n}차 연장이 시작됩니다. 5분의 승부입니다.`,
    c => `${c.n}차 연장전에 들어갑니다. 누가 먼저 앞서 나갈까요?`,
    c => `이제 ${c.n}차 연장입니다. 5분 안에 승부를 가려야 합니다.`,
    c => `${c.n}차 연장 시작! 양 팀 모두 물러설 곳이 없습니다.`,
];

function hash(seed: string): number {
    let h = 2166136261;
    for (let i = 0; i < seed.length; i++) { h ^= seed.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
}

export interface FlowTeams {
    homeName: string;
    awayName: string;
    /** 문장 선택용 — 경기 ID */
    seed: string;
}

/**
 * 로그 배열을 한 번 훑어 흐름 안내 줄마다 코멘터리 문장을 만든다(키 = 로그 객체).
 * 넘긴 배열의 줄만 근거로 쓰므로 라이브에서는 공개된 로그만 넘기면 된다.
 */
export function buildFlowCommentary(logs: PbpLog[], g: FlowTeams): Map<PbpLog, string> {
    const out = new Map<PbpLog, string>();
    const used = new Map<Line[], number>();
    const base = hash(g.seed);
    let home = 0, away = 0;
    for (const log of logs) {
        if (log.homeScore != null && log.awayScore != null) { home = log.homeScore; away = log.awayScore; }
        if (log.teamId !== 'SYSTEM') continue;
        const t = log.text;
        let pool: Line[] | null = null;
        const ctx: Ctx = {
            home: g.homeName, away: g.awayName, q: '', p: '', n: '',
            lead: home > away ? g.homeName : away > home ? g.awayName : '',
            s: home >= away ? `${home}:${away}` : `${away}:${home}`,
            m: Math.abs(home - away),
        };
        let m: RegExpExecArray | null;
        if (t.startsWith('경기 시작')) {
            pool = TIPOFF;
        } else if ((m = /^(.+?) 종료 — 동점! (\d+)차 연장으로 갑니다\.$/.exec(t))) {
            ctx.n = m[2]; pool = TO_OVERTIME;
        } else if (t === '전반 종료') {
            pool = ctx.lead ? HALF_END : HALF_END_TIED;
        } else if ((m = /^(\d쿼터) 종료$/.exec(t))) {
            ctx.q = m[1]; pool = ctx.lead ? QUARTER_END : QUARTER_END_TIED;
        } else if ((m = /^하프타임 종료 — 3쿼터 시작 \((.+) 공격\)$/.exec(t))) {
            ctx.p = m[1]; pool = SECOND_HALF_START;
        } else if ((m = /^(\d)쿼터 시작 \((.+) 공격\)$/.exec(t))) {
            ctx.q = `${m[1]}쿼터`; ctx.p = m[2]; pool = m[1] === '4' ? FINAL_QUARTER_START : QUARTER_START;
        } else if ((m = /^(\d+)차 연장 시작/.exec(t))) {
            ctx.n = m[1]; pool = OVERTIME_START;
        }
        if (!pool) continue;
        const n = used.get(pool) ?? 0;
        used.set(pool, n + 1);
        out.set(log, pool[(base + n) % pool.length](ctx));
    }
    return out;
}
