// AUTO-GENERATED from services/game/engine/pbp/statsMappers.ts — do not edit. Change the client file, then run: node engine-check/mirror.mjs --write

import { rnd } from '../../utils/engineRng.ts';
import { GameState, PossessionResult, LivePlayer, TeamState } from './pbpTypes.ts';
import { PbpLog } from '../../types.ts';
import type { PlayerPlayTypeStatLine } from '../../types.ts';
import { formatTime } from './timeEngine.ts';
import { resolveRebound, rollCloseOffRebound } from './reboundLogic.ts';
import { SIM_CONFIG } from '../../game/config/constants.ts';

// Modularized Imports
import { generateCommentary, getReboundCommentary, getFreeThrowReboundCommentary, getTechnicalFoulCommentary, getFlagrant1Commentary, getFlagrant2Commentary, getShootingFoulCommentary, getPressCommentary, getDribbleOutCommentary, getIntentionalFoulCommentary, getHeaveCommentary, getInboundExpireCommentary, getNoShotExpireCommentary } from '../commentary/textGenerator.ts';
import { updateZoneStats, updatePlusMinus } from './handlers/statUtils.ts';
import { recordShotEvent } from './handlers/visUtils.ts';
import { teamFoulLimit } from './periodRules.ts';
import { iGa } from '../commentary/josa.ts';

function bumpDefendedShot(defender: LivePlayer, broadZone: string, subZone: string | undefined, isMake: boolean): void {
    defender.contestedAttempted = (defender.contestedAttempted ?? 0) + 1;
    if (isMake) defender.contestedMade = (defender.contestedMade ?? 0) + 1;

    const zone6 =
        subZone === 'zone_rim'    ? 'RA' :
        subZone === 'zone_paint'  ? 'ITP' :
        subZone === 'zone_mid_l' || subZone === 'zone_mid_c' || subZone === 'zone_mid_r' ? 'MID' :
        subZone === 'zone_c3_l'  || subZone === 'zone_c3_r'  ? 'CNR' :
        subZone === 'zone_atb3_l'|| subZone === 'zone_atb3_r' ? 'WING' :
        subZone === 'zone_atb3_c' ? 'ATB' :
        broadZone === 'Rim' ? 'RA' :
        broadZone === 'Paint' ? 'ITP' :
        broadZone === 'Mid' ? 'MID' :
        broadZone === '3PT' ? 'ATB' : null;

    if (zone6) {
        const keyA = `def${zone6}Attempted` as keyof LivePlayer;
        const keyM = `def${zone6}Made` as keyof LivePlayer;
        (defender[keyA] as number) = ((defender[keyA] as number) ?? 0) + 1;
        if (isMake) (defender[keyM] as number) = ((defender[keyM] as number) ?? 0) + 1;
    }
}

/**
 * Hot/Cold Streak 업데이트
 * 슛 결과 후 호출하여 선수의 핫/콜드 레이팅 갱신
 */
function updateHotCold(player: LivePlayer, isMake: boolean): void {
    player.recentShots.push(isMake);
    if (player.recentShots.length > 5) player.recentShots.shift();

    const total = player.recentShots.length;
    if (total < 2) { player.hotColdRating = 0; return; }

    const makes = player.recentShots.filter(Boolean).length;
    const recentPct = makes / total;

    // 3연속 성공/실패 시 스트릭 보너스
    let streakBonus = 0;
    if (total >= 3) {
        const last3 = player.recentShots.slice(-3);
        if (last3.every(Boolean)) streakBonus = 0.15;
        else if (last3.every(s => !s)) streakBonus = -0.15;
    }

    player.hotColdRating = Math.max(-1, Math.min(1,
        (recentPct - 0.5) * 1.5 + streakBonus
    ));
}

/**
 * 쿼터 전환 / 타임아웃 시 핫/콜드 반감
 */
export function dampenHotCold(team: { onCourt: LivePlayer[], bench: LivePlayer[] }): void {
    [...team.onCourt, ...team.bench].forEach(p => {
        p.hotColdRating *= 0.5;
        // 앞 2개 제거 (최근 기록만 남김)
        if (p.recentShots.length > 2) {
            p.recentShots = p.recentShots.slice(-3);
        }
    });
}

/**
 * 하프타임 시 핫/콜드 완전 리셋
 */
export function resetHotCold(team: { onCourt: LivePlayer[], bench: LivePlayer[] }): void {
    [...team.onCourt, ...team.bench].forEach(p => {
        p.hotColdRating = 0;
        p.recentShots = [];
    });
}

/**
 * Helper to add a log entry to the GameState
 * possessionOutcome이 주어지면 이 로그를 "포제션이 끝나는 시점"으로 스탬프한다(인사이트 차트
 * 포제션 마커용) — 오펜시브 리바운드/테크니컬·플래그런트 파울(공격권 유지)처럼 포제션이 계속되는
 * 경우는 호출부에서 이 인자를 생략한다. possessionTeamId는 이 포제션의 실제 공격팀 — 블록/수비파울
 * 로그처럼 teamId가 수비팀으로 찍히는 경우를 위해 별도로 받는다(생략 시 teamId를 그대로 씀).
 */

// [2026-11-06] PBP 팀 호칭 — 연고지 대신 팀 이름(닉네임). 연고지는 "LA"처럼 두 팀이 같을 수 있어 바꿈 (이전: regionOf = 연고지) (server 미러 참조).
// 싱글은 TeamState.city("LA")가 따로 있고 name이 닉네임("미라지")이라 name 그대로. 멀티는 city가 비어 있고
// name이 "LA 세이커스"(연고지 + 닉네임, leagueService가 `${city} ${name}`으로 생성, 유저 개명 가능)라 첫 어절을 뗀 나머지.
// 어절이 하나뿐이면 이름 전체를 사용.
export function teamNameOf(team: { name: string; city?: string }): string {
    const name = team.name.trim();
    if (team.city?.trim()) return name || team.name;
    const words = name.split(/\s+/);
    return words.length > 1 ? words.slice(1).join(' ') : (name || team.name);
}

/** [2026-11-05] 방금 남긴 줄에 플레이 표시(PbpLog.event) — 안내 종류로 기록되는 리바운드·싸움 줄을 화면 색 규칙에서 플레이로 분류 */
function markLastLog(state: GameState, event: NonNullable<PbpLog['event']>): void {
    const last = state.logs[state.logs.length - 1];
    if (last) last.event = event;
}

function addLog(state: GameState, teamId: string, text: string, type: PbpLog['type'], points?: number, foulTeamId?: string, possessionOutcome?: PbpLog['possessionOutcome'], possessionTeamId?: string) {
    state.logs.push({
        quarter: state.quarter,
        timeRemaining: formatTime(state.gameClock),
        teamId,
        text,
        type,
        points: points as 1 | 2 | 3 | undefined,
        foulTeamId,
        isPossessionEnd: possessionOutcome ? true : undefined,
        possessionOutcome,
        possessionTeamId: possessionOutcome ? (possessionTeamId ?? teamId) : undefined,
        // [2026-10-27] 줄을 만드는 순간의 스코어 — 예전엔 liveEngine이 포세션 처리 후 같은 포세션의 모든 줄에 최종 스코어를
        // 찍어서 "레이업(+2)" 줄에 앤드원 자유투까지, 파울 줄에 자유투 점수까지 미리 반영됐다(server 미러와 동일).
        homeScore: state.home.score,
        awayScore: state.away.score,
    });
}

/**
 * Applies the result of a possession to the player and team stats.
 * Also generates the PBP log entry.
 * Acts as the main orchestrator for Game Rule application (And-1, Bonus, Rebounds).
 */
// ── [2026-10-18] 플레이타입별 실적 집계(멀티 PPP) ─────────────────────────────────
// 플레이 1회 = 그 playType으로 끝난 슛(성공/실패)·턴오버·오펜시브 파울·샷클락 위반·슈팅 파울 자유투·보너스 자유투.
// 비보너스 파울(자유투 없음 → 공격 계속)·테크니컬·플래그런트(플레이와 무관한 자유투)·싸움은 제외.
// 공격 리바운드로 이어진 공격은 다음 applyPossessionResult 호출에서 별도 플레이로 잡힌다.
// pts/fta는 applyPossessionResult 진입~종료 사이 공격팀 점수·슈터 자유투 시도 증가분(앤드원·자유투 포함).
// client(services/game/engine/pbp/statsMappers.ts) ↔ server(server/src/shared/engine/pbp/statsMappers.ts) 미러.
const PLAY_TYPE_COUNTED_RESULTS = new Set<PossessionResult['type']>([
    'score', 'miss', 'turnover', 'offensiveFoul', 'shotClockViolation', 'freethrow', 'foul',
]);
function recordPlayTypeStat(state: GameState, result: PossessionResult, pts: number, fta: number, astPts = 0): void {
    const { type, offTeam } = result;
    // [2026-11-07] 패스 차단 턴오버는 패서의 플레이로 집계(statPlayType), null이면 집계 제외 (server 미러)
    const playType = result.statPlayType !== undefined ? result.statPlayType : result.playType;
    if (!playType || !PLAY_TYPE_COUNTED_RESULTS.has(type)) return;
    if (type === 'foul' && fta <= 0) return; // 비보너스 파울 — 공격이 이어지므로 플레이 미종료
    if (result.pressEvent) return; // [2026-10-23] 풀코트 프레스 단계에서 끝난 포세션 — 하프코트 플레이가 실행되지 않음
    if (!state.playTypeStats) state.playTypeStats = {};
    let byTeam = state.playTypeStats[offTeam.id];
    if (!byTeam) { byTeam = {}; state.playTypeStats[offTeam.id] = byTeam; }
    let line = byTeam[playType];
    if (!line) { line = { poss: 0, pts: 0, fga: 0, fgm: 0, fta: 0, tov: 0 }; byTeam[playType] = line; }
    addPlayTypeLine(line, type, pts, fta);
    // [2026-11-16] 선수별 — 같은 플레이를 플레이의 주인(actor: 슈터·턴오버한 선수·자유투를 얻은 선수, 패스 차단은 패서)에게도 누적 (server 미러).
    //   샷클락 바이얼레이션은 팀 턴오버라(개인 턴오버로 기록하지 않음) 선수에게 넣지 않는다 → 선수 합 = 팀 값 − 바이얼레이션.
    // [2026-11-21] 남이 만든 플레이에서 빼준 공을 받아 끝낸 플레이는 받은 선수의 'Kickout' 줄로(팀 집계는 원래 플레이 그대로),
    //   공을 빼준 선수에게는 자기 플레이 줄에 패스아웃(po)·어시스트(ast)·어시스트 득점(past)을 누적 — passCreation 참조.
    const playerId = result.actor?.playerId;
    if (playerId && type !== 'shotClockViolation') {
        if (!state.playerPlayTypeStats) state.playerPlayTypeStats = {};
        const byPlayer = (state.playerPlayTypeStats[offTeam.id] ??= {});
        const creation = result.statPlayType === undefined ? passCreation(result) : null;
        addPlayTypeLine(playerPlayTypeLine(byPlayer, playerId, creation?.receiverPt ?? playType), type, pts, fta);
        if (creation) {
            const cLine = playerPlayTypeLine(byPlayer, creation.passer.playerId, creation.passerPt);
            cLine.po += 1;
            if (astPts > 0) { cLine.ast += 1; cLine.past += astPts; }
        }
    }
}
// [2026-11-21] 어시스트 네트워크 — 패서→슈터 쌍 집계(AssistPairLine). 어시스트 인정은 score 분기, 패스·성공은 recordPassPairs (server 미러)
function assistPairLine(state: GameState, teamId: string, passerId: string, shooterId: string) {
    const byPasser = ((state.assistPairs ??= {})[teamId] ??= {});
    return ((byPasser[passerId] ??= {})[shooterId] ??= { ast: 0, pts: 0, passes: 0, fgm: 0 });
}
function recordAssistPair(state: GameState, teamId: string, passerId: string, shooterId: string, pts: number): void {
    const line = assistPairLine(state, teamId, passerId, shooterId);
    line.ast += 1;
    line.pts += pts;
}
/** 야투(성공·실패)로 이어진 패스 1건. 핸들러가 직접 끝낸 픽앤롤(킥아웃 아님)은 statPasser가 스크리너(해설용)라 패스가 아님 → 제외. */
function recordPassPairs(state: GameState, result: PossessionResult): void {
    if (result.type !== 'score' && result.type !== 'miss') return;
    const passer = result.statPasser, shooter = result.actor;
    if (!passer || !shooter || passer.playerId === shooter.playerId) return;
    if (result.playType === 'PnR_Handler' && !result.isKickout) return;
    const line = assistPairLine(state, result.offTeam.id, passer.playerId, shooter.playerId);
    line.passes += 1;
    if (result.type === 'score') line.fgm += 1;
}
function playerPlayTypeLine(byPlayer: Record<string, Record<string, PlayerPlayTypeStatLine>>, playerId: string, playType: string): PlayerPlayTypeStatLine {
    const byPt = (byPlayer[playerId] ??= {});
    return (byPt[playType] ??= { poss: 0, pts: 0, fga: 0, fgm: 0, fta: 0, tov: 0, po: 0, ast: 0, past: 0 });
}
/**
 * [2026-11-21] 선수별 플레이타입 패스 집계 — 이 플레이가 "한 선수가 만든 플레이를 패스로 끝낸 것"이면 패서·패서의 플레이·받은 선수의 줄을 반환.
 * 대상(statPasser가 실리는 슛·슈팅 파울만): 킥아웃 전부(포스트업·롤맨·블리츠 패스아웃·헬프 킥아웃 — 패서 줄 = 원래 플레이, 받은 선수 = Kickout),
 * 드라이브킥 킥(패서 = 드라이버의 DriveKick, 받은 선수 = Kickout), 롤·팝 피드(패서 = 핸들러의 PnR_Handler, 받은 선수 = 롤·팝 그대로).
 * 엔트리 패스·캐치앤슛/컷/오프스크린/핸드오프/속공 패스는 패서가 플레이를 만든 게 아니라 제외. (server 미러)
 */
function passCreation(result: PossessionResult): { passer: LivePlayer; passerPt: string; receiverPt: string } | null {
    const passer = result.statPasser;
    const pt = result.playType;
    if (!passer || !pt || passer.playerId === result.actor?.playerId) return null;
    if (result.isKickout) return { passer, passerPt: pt, receiverPt: 'Kickout' };
    if (pt === 'DriveKick') return { passer, passerPt: 'DriveKick', receiverPt: 'Kickout' };
    if (pt === 'PnR_Roll' || pt === 'PnR_Pop') return { passer, passerPt: 'PnR_Handler', receiverPt: pt };
    return null;
}
function addPlayTypeLine(line: { poss: number; pts: number; fga: number; fgm: number; fta: number; tov: number }, type: PossessionResult['type'], pts: number, fta: number): void {
    line.poss += 1;
    line.pts += pts;
    line.fta += fta;
    if (type === 'score') { line.fga += 1; line.fgm += 1; }
    else if (type === 'miss') { line.fga += 1; }
    else if (type === 'turnover' || type === 'offensiveFoul' || type === 'shotClockViolation') { line.tov += 1; }
}

/**
 * 반환값: 마지막 자유투가 빗나가 생긴 리바운드 — 'off'(슈팅 팀) / 'def'(상대 팀), 자유투 리바운드가 없으면 null (server 미러와 동일).
 * [2026-10-27] 'def'도 반환 — liveEngine이 라이브볼(리바운드) 여부로 교체 보류를 판단한다.
 * [2026-10-27] 자유투 리바운드는 여기서 판정되므로 호출부(liveEngine)가 이 값으로 공격권 유지 여부를 정한다 —
 * 이전엔 liveEngine이 result.type === 'miss'만 봐서 자유투 공격 리바운드 후에도 공격권이 상대에게 넘어갔다.
 */
// [2026-11-05] onDisqualified: 실격(6반칙·퇴장) 선수를 파울 줄 직후·자유투 전에 바로 교체하는 liveEngine 콜백(NBA Rule 3 I.1·V.9 —
//   실격 교체는 자유투 교체 시점 제한의 예외). 교체 선수가 자유투 리바운드 후보가 되고, 로그도 "파울 → 교체 → 자유투" 순서 (server 미러 참조)
export function applyPossessionResult(state: GameState, result: PossessionResult, onDisqualified?: (team: TeamState, player: LivePlayer) => void): 'off' | 'def' | null {
    const { type, actor, defender, assister, rebounder, points, zone, isBlock, isSteal, offTeam, defTeam, isAndOne, playType } = result;
    const { isSwitch, isMismatch, isBotchedSwitch, pnrCoverage } = result;
    // [2026-10-18] 플레이타입 실적 — 이 플레이로 난 득점/자유투를 진입·종료 차이로 계산(recordPlayTypeStat)
    const ptScoreBefore = offTeam.score;
    state.pendingOffReb = undefined;   // [2026-11-04] 이번 결과에서 공격 리바운드가 나면 아래에서 채움 (server 미러 참조)
    const ptFtaBefore = actor.fta;
    let ptAssistPts = 0;   // [2026-11-21] 이 플레이에서 어시스트가 인정된 야투 득점(score 분기에서 채움) → recordPlayTypeStat의 past

    // 1. Update Matchup Tracking (Ace Stopper Logic)
    if (result.isAceTarget && typeof result.matchupEffect === 'number') {
        actor.matchupEffectSum += result.matchupEffect;
        actor.matchupEffectCount += 1;
    }

    // Helper: Commit Foul — 이번 파울이 6번째(퇴장)면 true 반환.
    // [2026-10-07] 예전엔 여기서 `🚨 X 6반칙 퇴장 (Foul Out)` info 로그를 별도로 찍었는데(파울 로그보다
    // 먼저 찍히는 순서 문제 + 오펜시브 파울은 접미사와 중복), 이제 호출부가 파울 커멘터리 끝에
    // 퇴장 문장(" 6반칙으로 파울 아웃됩니다.")을 이어붙인다. 전용 로그/사이렌 이모지 제거.
    const commitFoul = (defP: LivePlayer): boolean => {
        defP.pf += 1;
        defTeam.fouls += 1;
        if (defP.pf === 6) defP.ejectionReason = 'foul_out';
        return defP.pf === 6;
    };

    // Helper: Resolve rebound on missed free throw (로그는 직접 안 찍고 결과만 반환)
    // [2026-10-07] 아래 2026-08-05 설명의 "한 줄로 합치는 방식"은 폐기 — 지금은 별도 줄(아래 FtRebound 참조).
    // [Fix 2026-08-05] "자유투 실패 → 리바운드" 순서로 보여야 하는데, 이 헬퍼가 자유투 결과
    // 로그보다 먼저 자기 리바운드 로그를 addLog로 즉시 찍어버려서 "리바운드 → 자유투 실패"로
    // 순서가 뒤집혀 있었음. 호출부가 리바운드 텍스트를 돌려받아 자유투 로그 문장 뒤에 이어붙여
    // 한 줄로 합치는 방식으로 변경 — 순서 문제 자체가 구조적으로 발생할 수 없게 됨.
    // 반환값(rebType)으로 호출부가 "오펜시브 리바운드라 포제션이 계속되는지"를 판단해
    // isPossessionEnd 스탬프 여부를 결정한다 — FG 미스 경로(missEndsPossession)와 동일 기준.
    // [2026-10-07] 리바운드를 자유투 로그와 "별도 줄"로 분리 — 호출부가 자유투 로그를 먼저 찍은 뒤
    // 반환된 player/text로 리바운드 info 로그를 이어서 찍는다(순서는 그대로 보장, 줄만 분리).
    type FtRebound = { type: 'off' | 'def'; text: string; player: LivePlayer };
    // 리바운드 로그의 teamId는 리바운더의 팀 ID — 예전 FG 미스 리바운드는 playerId를 넣어 뷰에서
    // 항상 원정 쪽(isHome=false)에 표시되던 버그가 있었음. resolveRebound의 슈터 팀 판별과 동일 방식.
    const teamIdOf = (pl: LivePlayer): string =>
        state.home.onCourt.some(x => x.playerId === pl.playerId) ? state.home.id : state.away.id;
    let ftRebType: 'off' | 'def' | null = null;
    const handleFreeThrowRebound = (shooter: LivePlayer): FtRebound => {
        // [2026-07-31] TEAM_REB_RATE_FT 제거 — FG 미스와 동일한 증발 버그(possessionHandler.ts
        // 참고), 마지막 자유투 미스 시 항상 개인에게 배정하도록 단순화.
        const { player: rebPlayer, type: rebType } = resolveRebound(state.home, state.away, shooter.playerId);
        ftRebType = rebType;

        rebPlayer.reb += 1;
        if (rebType === 'off') rebPlayer.offReb += 1;
        else rebPlayer.defReb += 1;

        // [2026-11-04] 공격 리바운드면 근거리/장거리 판정 — 다음 포세션 풋백 판정·슈터(리바운더) 지정에 사용 (server 미러 참조)
        const ftClose = rebType === 'off' ? rollCloseOffRebound(rebPlayer, 'FT', rebPlayer.playerId === shooter.playerId) : undefined;
        if (rebType === 'off') state.pendingOffReb = { playerId: rebPlayer.playerId, close: !!ftClose };
        const rebText = getFreeThrowReboundCommentary(rebPlayer, rebType, shooter, ftClose);
        return { type: rebType, text: rebText, player: rebPlayer };
    };

    // 2. Record Shot Event (Visualization)
    recordShotEvent(state, result);

    // [2026-08-03] Mismatch Announcement — score/miss 커멘터리(textGenerator.ts)는 이미
    // isMismatch를 반영한 전용 문구(예: "느린 수비를 제치고 골밑 득점 성공")를 갖고 있어서
    // 이 안내를 같이 띄우면 같은 사실을 두 줄로 중복 안내하게 됨. turnover/foul 커멘터리는
    // 아직 isMismatch 분기 문구가 없어(항상 isMismatch: false로 호출) 그 경우에만 이 안내로 대체.
    if (isMismatch && type !== 'score' && type !== 'miss') {
        addLog(state, offTeam.id, `⚡ 미스매치! ${iGa(actor.playerName)} 이점을 활용합니다.`, 'info');
    }

    // 3. Apply Logic based on Result Type
    if (type === 'score') {
        // Update Actor Stats
        actor.pts += points;
        actor.fgm += 1;
        actor.fga += 1;
        if (points === 3) {
            actor.p3m += 1;
            actor.p3a += 1;
        }
        if (zone) updateZoneStats(actor, zone, true, result.subZone);
        if (defender && zone) bumpDefendedShot(defender, zone, result.subZone, true);
        if (!result.isHeave) updateHotCold(actor, true);   // [2026-11-05] 버저 히브는 연속 슛 감각과 무관

        // Update Assist (Play-type-based probability — not all secondary actors earn credit)
        if (assister) {
            const assistOdds: Record<string, number> = {
                'CatchShoot':    0.97, // Kick-out to open shooter → 거의 항상 어시스트
                'DriveKick':     0.97, // 드라이브 킥아웃 = 의도적 패스
                'Cut':           0.95, // Passer to cutting slasher
                'OffBallScreen': 0.95, // 스크린 후 캐치앤슛, 의도적 패스
                'PnR_Pop':       0.95, // Handler kicks to popping big
                'PnR_Roll':      0.90, // Handler feeds rolling big
                'Handoff':       0.78, // Ball-handler hands off
                'Transition':    0.78, // 속공 아웃렛/푸시 패스 — 대부분 어시스트
                'PostUp':        0.55, // 엔트리 패스 크레딧 반영
                'PnR_Handler':   0.50, // PnR 진입 전 패스 + 스크린 어시스트 반영
                'Iso':           0.38, // 엔트리 패스 + 짧은 드리블 후 슛
                'Putback':       0.10, // Tip-in rarely credited
            };
            // [2026-07-31] PostUp/PnR_Roll 킥아웃은 더블팀을 뚫고 던지는 명백한 의도적 패스라
            // DriveKick(0.97)급으로 취급 — 원래 playType의 assistOdds(PostUp 0.55/PnR_Roll 0.90)는
            // 엔트리패스/앨리웁 기준으로 잡힌 값이라 킥아웃엔 안 맞음. 고정 0.9로 오버라이드.
            // [2026-10-24] PnR_Handler 비킥아웃 = 핸들러 본인 득점 — assister는 스크리너(중계 문구용)라 어시스트 아님
            // [2026-10-28] 속공 역할: 그랩 앤 고(리바운더·스틸러) 본인 마무리 = 어시스트 없음, 러너 0.95, 트레일러 캐치앤슛 0.97
            const prob = result.isKickout ? 0.9
                : playType === 'PnR_Handler' ? 0
                : result.transitionRole === 'grabGo' ? 0
                : result.transitionRole === 'runner' ? 0.95
                : result.transitionRole === 'trailer' ? 0.97
                : (playType ? (assistOdds[playType] ?? 0.60) : 0.60);
            if (rnd() < prob) { assister.ast += 1; ptAssistPts = points; recordAssistPair(state, offTeam.id, assister.playerId, actor.playerId, points); }   // [2026-11-21] ptAssistPts — 선수별 플레이타입 어시스트 득점(past) (server 미러)
        }

        // Update Team Score
        offTeam.score += points;
        updatePlusMinus(offTeam, defTeam, points);

        // Generate Commentary
        let logText = generateCommentary('score', actor, defender, assister, playType, zone, {
            isSwitch: !!isSwitch, isMismatch: !!isMismatch, isBotchedSwitch: !!isBotchedSwitch,
            isBlock: false, isSteal: false, points, pnrCoverage: pnrCoverage || undefined,
            isKickout: !!result.isKickout, isEndRush: !!result.isEndRush
        }, result.shotType);
        if (result.isHeave) logText = getHeaveCommentary(actor, (result.heaveFt ?? 60) >= 47 ? 'far' : 'half', true, result.heaveFt ?? 60);   // [2026-11-05] (server 미러 참조)
        
        // [2026-10-07] 앤드원을 득점 → 파울 → 자유투 3개 로그로 분리(비슈팅 파울과 동일 구조로 파울자 노출).
        // 득점 로그 points는 야투 점수만(예전엔 FT 포함 합산), 포제션 종료 마커는 마지막 로그(자유투)가 찍는다.
        // 팀스탯 PTS/쿼터 점수는 score+freethrow points 합산이라 총점 불변. 파울 로그에 foulTeamId를
        // 넣어 팀파울 집계(뷰)에도 포함 — 예전엔 득점 로그에 마커가 없어 앤드원 파울이 집계에서 빠졌음.
        addLog(state, offTeam.id, logText, 'score', points, undefined, (isAndOne && defender) ? undefined : 'scoring');

        if (isAndOne && defender) {
            const fouledOut = commitFoul(defender);
            let foulLog = getShootingFoulCommentary(defender, actor, result.isEndRush ? undefined : playType, false, true);
            if (fouledOut) foulLog += ' 6반칙으로 파울 아웃됩니다.';
            foulLog += ` (${defender.pf}반칙, 팀 ${defTeam.fouls}반칙)`;
            addLog(state, defTeam.id, foulLog, 'foul', undefined, defTeam.id);
            if (defender) onDisqualified?.(defTeam, defender);   // [2026-11-05] 실격이면 자유투 전 교체

            // 앤드원 자유투 1개 — 실패 시 리바운드 텍스트를 같은 줄에 이어붙임(순서 보장)
            let ftMade = 0;
            let ftEndsPossession = true;
            let ftReb: FtRebound | null = null;
            let ftLogText = `${actor.playerName}, 앤드원 자유투 `;
            actor.fta += 1;
            if (rnd() < (actor.attr.ft / 100)) {
                actor.pts += 1; actor.ftm += 1; offTeam.score += 1; ftMade = 1;
                updatePlusMinus(offTeam, defTeam, 1);
                ftLogText += '1/1 성공';
            } else {
                ftLogText += '0/1 성공';
                ftReb = handleFreeThrowRebound(actor);
                ftEndsPossession = ftReb.type !== 'off';
            }
            // 야투가 이미 들어간 포제션이므로 자유투 결과와 무관하게 scoring
            addLog(state, offTeam.id, ftLogText, 'freethrow', ftMade, undefined, ftEndsPossession ? 'scoring' : undefined);
            if (ftReb) { addLog(state, teamIdOf(ftReb.player), ftReb.text, 'info'); markLastLog(state, 'rebound'); }
        }

    } else if (type === 'miss') {
        // Update Stats
        actor.fga += 1;
        if (zone === '3PT') actor.p3a += 1;
        if (zone) updateZoneStats(actor, zone, false, result.subZone);
        if (defender && zone) bumpDefendedShot(defender, zone, result.subZone, false);
        if (!result.isHeave) updateHotCold(actor, false);   // [2026-11-05] 버저 히브는 연속 슛 감각과 무관

        // Generate Commentary
        // [2026-11-21] 실패 결과엔 assister가 없어(성공만 실림) 킥아웃 실패 문구(textGenerator 'miss'의 isKickout && assister 분기)가 한 번도 안 나왔다 —
        //   패스한 선수(statPasser)를 넘긴다. 'miss' 문구 중 assister를 쓰는 건 그 분기뿐이라 다른 실패 문구는 그대로 (server 미러)
        let logText = generateCommentary('miss', actor, defender, assister ?? result.statPasser, playType, zone, {
             isSwitch: !!isSwitch, isMismatch: !!isMismatch, isBotchedSwitch: !!isBotchedSwitch,
             isBlock: !!isBlock, isSteal: false, points: 0, pnrCoverage: pnrCoverage || undefined,
             isHelpPlay: !!result.isHelpPlay, isKickout: !!result.isKickout, isEndRush: !!result.isEndRush
        }, result.shotType);
        if (result.isHeave) logText = getHeaveCommentary(actor, (result.heaveFt ?? 60) >= 47 ? 'far' : 'half', false, result.heaveFt ?? 60);   // [2026-11-05] (server 미러 참조)

        // 오펜시브 리바운드면 포제션이 계속되므로(같은 팀이 다시 공격) 이 미스 로그를
        // "포제션 종료"로 스탬프하지 않는다 — stepPossession()의 retainPossession(isOffReb) 판정과
        // 동일 기준(rebounder + reboundType==='off').
        const missEndsPossession = !(rebounder && result.reboundType === 'off');
        const missOutcome = missEndsPossession ? 'nonScoring' : undefined;

        // Handle Block Stat
        if (isBlock && defender) {
            defender.blk += 1;
            addLog(state, defTeam.id, logText, 'block', undefined, undefined, missOutcome, offTeam.id);
        } else {
            addLog(state, offTeam.id, logText, 'miss', undefined, undefined, missOutcome);
        }

        // Handle Rebound (Field Goal)
        if (rebounder) {
            rebounder.reb += 1;
            const rebType = result.reboundType || 'def';
            if (rebType === 'off') rebounder.offReb += 1;
            else rebounder.defReb += 1;

            // Rebound Log
            // [2026-11-04] 공격 리바운드 근거리/장거리 — 미드·3점 슈터 본인 리바운드는 바깥에서 잡으므로 장거리 (server 미러 참조)
            const offClose = rebType === 'off'
                ? rollCloseOffRebound(rebounder, zone, rebounder.playerId === actor.playerId && (zone === 'Mid' || zone === '3PT'))
                : undefined;
            if (rebType === 'off') state.pendingOffReb = { playerId: rebounder.playerId, close: !!offClose };
            const rebText = getReboundCommentary(rebounder, rebType, actor, zone, offClose);
            addLog(state, teamIdOf(rebounder), rebText, 'info');
            markLastLog(state, 'rebound');
        }

    } else if (type === 'turnover') {
        actor.tov += 1;
        
        // [2026-10-23] 풀코트 프레스 턴오버는 전용 문구 (server 미러)
        let logText = result.pressEvent
            ? getPressCommentary(result.pressEvent, actor, defender, !!isSteal)
            : generateCommentary('turnover', actor, defender, undefined, playType, undefined, {
                 isSwitch: !!isSwitch, isMismatch: false, isBotchedSwitch: false,
                 isBlock: false, isSteal: !!isSteal, points: 0, pnrCoverage: pnrCoverage || undefined,
                 isHelpPlay: !!result.isHelpPlay,
                 isTrap: !!result.isBlitzTrap,   // [2026-11-06] 트랩 턴오버(블리츠·헤지 실패) 구분 — 헤지 트랩 전용 해설 (server 미러)
                 isLaneSteal: !!result.isLaneSteal, passTargetName: result.passTarget?.playerName   // [2026-11-07] 패스 차단 — 패서 주어 해설 (server 미러)
            });
        
        if (isSteal && defender) {
            defender.stl += 1;
            defender.tovForced += 1;
        }
        addLog(state, offTeam.id, logText, 'turnover', undefined, undefined, 'turnover');

    } else if (type === 'foul') {
        const fouledOut = defender ? commitFoul(defender) : false;

        let logText = generateCommentary('foul', actor, defender, undefined, playType, undefined, {
             isSwitch: !!isSwitch, isMismatch: false, isBotchedSwitch: false,
             isBlock: false, isSteal: false, points: 0,
             isHelpPlay: !!result.isHelpPlay
        });
        // [2026-10-23] 풀코트 프레스 리치인/트랩 파울은 전용 문구 (client/server 미러)
        if (result.pressEvent) logText = getPressCommentary(result.pressEvent, actor, defender, false);
        if (result.isIntentional && defender) logText = getIntentionalFoulCommentary(defender, actor, result.intentionalKind ?? 'trailing');   // [2026-11-05] 파울 작전 (server 미러 참조)

        // [2026-10-07] 구조: "이름, 파울 내용. [6반칙으로 파울 아웃됩니다.] (N반칙, 팀 N반칙)"
        if (fouledOut) logText += ' 6반칙으로 파울 아웃됩니다.';
        logText += defender ? ` (${defender.pf}반칙, 팀 ${defTeam.fouls}반칙)` : ` (팀 ${defTeam.fouls}반칙)`;
        // 이 파울 로그는 포제션 종료로 스탬프하지 않는다 — 보너스면 아래 자유투 로그가 진짜 종료 지점이고,
        // [2026-10-23] 보너스 전이면 공격권이 유지되어 포제션이 이어진다(liveEngine isNonBonusFoul).
        // 이전엔 보너스 전 파울에서 공격권이 넘어가 이 로그를 nonScoring 종료로 찍었다.
        addLog(state, defTeam.id, logText, 'foul', undefined, defTeam.id);
        if (defender) onDisqualified?.(defTeam, defender);   // [2026-11-05] 실격이면 자유투 전 교체

        // Bonus Situation (Team Fouls > 4) -> 2 Free Throws
        if (defTeam.fouls > teamFoulLimit(state.quarter)) {   // [2026-10-26] 정규 5번째·연장 4번째부터 자유투
            let ftMade = 0;
            const ftPct = actor.attr.ft / 100;
            const numShots = 2;

            actor.fta += numShots;

            // Shot 1
            if (rnd() < ftPct) { actor.ftm++; actor.pts++; offTeam.score++; ftMade++; }

            // Shot 2
            let lastShotMade = false;
            if (rnd() < ftPct) {
                actor.ftm++; actor.pts++; offTeam.score++; ftMade++;
                lastShotMade = true;
            }

            updatePlusMinus(offTeam, defTeam, ftMade);

            // 마지막 자유투가 빗나가면 리바운드 결과부터 확인 — 오펜시브 리바운드면 포제션이
            // 계속되므로 이 자유투 로그를 포제션 종료로 스탬프하지 않는다(FG 미스 경로와 동일 기준).
            let ftEndsPossession = true;
            let ftReb: FtRebound | null = null;
            const ftLogText = `${actor.playerName}, 팀 파울로 얻은 자유투 ${ftMade}/${numShots} 성공`;
            if (!lastShotMade) {
                ftReb = handleFreeThrowRebound(actor);
                ftEndsPossession = ftReb.type !== 'off';
            }
            addLog(state, offTeam.id, ftLogText, 'freethrow', ftMade, undefined, ftEndsPossession ? (ftMade > 0 ? 'scoring' : 'nonScoring') : undefined);
            if (ftReb) { addLog(state, teamIdOf(ftReb.player), ftReb.text, 'info'); markLastLog(state, 'rebound'); }
        }

    } else if (type === 'freethrow') {
        // Shooting Foul (2 shots normally, 3 shots if fouled on a 3PT attempt)
        // [2026-10-07] 파울 로그를 자유투 로그와 분리 — 비슈팅 파울과 동일 구조
        // "이름, 파울 내용. [6반칙으로 파울 아웃됩니다.] (N반칙, 팀 N반칙)".
        // foulTeamId(팀파울 집계 마커)는 자유투 로그 → 파울 로그로 이동(이중 집계 방지),
        // 포제션 종료 마커는 자유투 로그가 유지.
        if (defender) {
            const fouledOut = commitFoul(defender);
            let foulLog = getShootingFoulCommentary(defender, actor, result.isEndRush ? undefined : playType, !!result.isHelpPlay, false, zone, result.shotType);
            if (fouledOut) foulLog += ' 6반칙으로 파울 아웃됩니다.';
            foulLog += ` (${defender.pf}반칙, 팀 ${defTeam.fouls}반칙)`;
            addLog(state, defTeam.id, foulLog, 'foul', undefined, defTeam.id);
            if (defender) onDisqualified?.(defTeam, defender);   // [2026-11-05] 실격이면 자유투 전 교체
        }

        const numShots = zone === '3PT' ? 3 : 2;
        let ftMade = 0;
        actor.fta += numShots;
        const ftPct = actor.attr.ft / 100;

        let lastShotMade = false;
        for (let i = 0; i < numShots; i++) {
            const made = rnd() < ftPct;
            if (made) { actor.ftm++; actor.pts++; offTeam.score++; ftMade++; }
            if (i === numShots - 1) lastShotMade = made;
        }

        updatePlusMinus(offTeam, defTeam, ftMade);

        // 마지막 자유투가 빗나가면 리바운드 결과부터 확인 — 오펜시브 리바운드면 포제션이
        // 계속되므로 이 자유투 로그를 포제션 종료로 스탬프하지 않는다(FG 미스 경로와 동일 기준).
        let ftEndsPossession = true;
        let ftReb: FtRebound | null = null;
        const ftLogText = `${actor.playerName}, 자유투 ${ftMade}/${numShots} 성공`;
        if (!lastShotMade) {
            ftReb = handleFreeThrowRebound(actor);
            ftEndsPossession = ftReb.type !== 'off';
        }
        addLog(state, offTeam.id, ftLogText, 'freethrow', ftMade, undefined, ftEndsPossession ? (ftMade > 0 ? 'scoring' : 'nonScoring') : undefined);
        if (ftReb) { addLog(state, teamIdOf(ftReb.player), ftReb.text, 'info'); markLastLog(state, 'rebound'); }

    } else if (type === 'offensiveFoul') {
        // 오펜시브 파울: 공격자에게 PF + TOV, 수비팀 공 넘김
        actor.pf += 1;
        actor.tov += 1;

        const isCharge = result.foulSubtype === 'charge';
        // [2026-10-07] 구조: "이름, 차징/일리걸 스크린 오펜시브 파울. [6반칙으로 파울 아웃됩니다.] (N반칙)"
        // [2026-10-20] 오펜시브 파울은 팀 파울(보너스)에 합산되지 않으므로 팀 반칙 수 표기 제거
        // ("팀 N반칙"이 붙으면 이 파울이 팀파울로 쌓인 것처럼 읽혀 혼동됨).
        const foulDesc = isCharge ? '차징' : '일리걸 스크린';
        const ejectionText = actor.pf >= 6 ? ' 6반칙으로 파울 아웃됩니다.' : '';
        if (actor.pf >= 6) actor.ejectionReason = 'foul_out';

        // 차징만 tovForced 귀속 — defConsist가 실제 확률에 기여해 인과관계 있음(일리걸 스크린은
        // flat rate라 defender 능력치와 무관, 귀속 제외)
        if (isCharge && defender) {
            defender.tovForced += 1;
        }

        addLog(state, offTeam.id, `${actor.playerName}, ${foulDesc} 오펜시브 파울.${ejectionText} (${actor.pf}반칙)`, 'foul', undefined, undefined, 'turnover');

    } else if (type === 'technicalFoul') {
        // 테크니컬 파울: PF 미합산, 별도 techFouls 카운트, FT 1개(베스트 슈터), 공격권 유지
        if (defender) {
            defender.techFouls = (defender.techFouls || 0) + 1;
        }

        // [2026-07-29] 테크니컬 파울범이 공격팀 선수일 수도 있음(공수 양팀 후보로 확장됨) —
        // 자유투는 항상 "파울을 범하지 않은 쪽" 팀에게 귀속되어야 함(예전엔 defender가 항상
        // 수비수라는 전제로 offTeam에 고정돼 있었음).
        const foulerIsOffense = !!defender && offTeam.onCourt.some(p => p.playerId === defender.playerId);
        const ftTeam = foulerIsOffense ? defTeam : offTeam;
        const foulerTeam = foulerIsOffense ? offTeam : defTeam;

        // 2 테크니컬 = 자동 퇴장
        const isEjected = defender && (defender.techFouls || 0) >= 2;
        if (isEjected && defender) {
            defender.ejectionReason = 'technical'; // pf는 건드리지 않음 — 퇴장은 isOut()이 ejectionReason으로 판정
        }

        // 해설 텍스트
        const commentaryBase = defender
            ? getTechnicalFoulCommentary(defender, foulerIsOffense)
            : `테크니컬 파울이 선언됩니다!`;
        const ejectionSuffix = isEjected ? ' 2번째 테크니컬 파울로 퇴장당합니다.' : '';
        // [2026-10-07] 파울 로그 → 자유투 로그 분리. 테크니컬은 PF/팀파울 미합산이라 반칙 수 괄호 없음.
        // 자유투는 freethrow 타입으로 찍어야 뷰의 팀 PTS(score+freethrow points 합산)에 포함된다 —
        // 예전엔 foul 타입 한 줄에 points를 실어 팀스탯/쿼터 점수 집계에서 빠져 있었음.
        addLog(state, foulerTeam.id, `${commentaryBase}${ejectionSuffix}`, 'foul');
        if (defender && isEjected) onDisqualified?.(foulerTeam, defender);   // [2026-11-05] 테크니컬 2회 퇴장 즉시 교체

        // 베스트 FT 슈터가 자유투 1개
        // [2026-10-27] 자유투는 파울 로그 뒤에 — 파울 줄 스코어에 자유투 점수가 미리 들어가지 않도록(server 미러와 동일)
        const ftShooter = [...ftTeam.onCourt].sort((a, b) => b.attr.ft - a.attr.ft)[0];
        const ftPct = ftShooter.attr.ft / 100;
        ftShooter.fta += 1;
        let ftMade = 0;
        if (rnd() < ftPct) {
            ftShooter.ftm += 1; ftShooter.pts += 1; ftTeam.score += 1; ftMade = 1;
            updatePlusMinus(ftTeam, foulerTeam, 1);
        }
        // [2026-10-08] 테크니컬은 공격권에 영향 없음(중단 시점 팀 = offTeam이 재개).
        // [2026-11-04] 공격 팀 선수가 받은 경우 "offTeam에게 공격권이 넘어갑니다"가 찍혀 이미 공을 가진 팀에게
        //   넘어가는 것처럼 보였다(~41%) — 한 문구로 통일 (server 미러 참조)
        const possessionNote = `${teamNameOf(offTeam)}의 공격으로 재개됩니다.`;
        addLog(state, ftTeam.id, `${ftShooter.playerName}, 테크니컬 자유투 ${ftMade}/1 성공. ${possessionNote}`, 'freethrow', ftMade);

    } else if (type === 'flagrantFoul') {
        // 플래그런트 파울: PF 합산, FT 2개(파울 당한 선수), 공격권 유지
        const fouledOut = defender ? commitFoul(defender) : false;

        const isFlagrant2 = result.isFlagrant2;

        // flagrantFouls 카운트
        if (defender) {
            defender.flagrantFouls = (defender.flagrantFouls || 0) + 1;
        }

        // 해설 텍스트
        const commentary = defender
            ? (isFlagrant2 ? getFlagrant2Commentary(defender, actor, playType, zone, result.shotType) : getFlagrant1Commentary(defender, actor, playType, zone, result.shotType))
            : `플래그런트 ${isFlagrant2 ? '2' : '1'}!`;
        // [2026-10-07] 파울 로그 → 자유투 로그 분리. 구조는 다른 파울과 동일
        // "내용. [6반칙으로 파울 아웃됩니다.] (N반칙, 팀 N반칙)". F2는 커멘터리 자체가 "즉시 퇴장"이라
        // 6반칙 문장은 F1에서 6번째 파울이 된 경우에만 붙임. 자유투는 freethrow 타입(팀 PTS 집계 포함).
        let foulLog = commentary;
        if (fouledOut && defender && !isFlagrant2) foulLog += ' 6반칙으로 파울 아웃됩니다.';
        // [2026-10-19] NBA 규정: 한 경기에서 플래그런트 1을 두 번째로 받으면 자동 퇴장(PF는 그대로 +1만)
        if (defender && !isFlagrant2 && (defender.flagrantFouls || 0) >= 2 && !defender.ejectionReason) {
            defender.ejectionReason = 'flagrant';
            foulLog += ' 플래그런트 1을 두 번째로 받아 퇴장당합니다.';
        }
        foulLog += defender ? ` (${defender.pf}반칙, 팀 ${defTeam.fouls}반칙)` : ` (팀 ${defTeam.fouls}반칙)`;
        addLog(state, defTeam.id, foulLog, 'foul', undefined, defTeam.id);
        if (isFlagrant2 && defender) defender.ejectionReason = 'flagrant';   // [2026-11-05] 플래그런트 2 퇴장을 자유투 전에 확정(즉시 교체)
        if (defender) onDisqualified?.(defTeam, defender);   // [2026-11-05] 실격이면 자유투 전 교체

        // 자유투 2개 (파울 당한 공격자 = actor)
        // [2026-10-27] 자유투는 파울 로그 뒤에 (server 미러와 동일)
        const ftPct = actor.attr.ft / 100;
        actor.fta += 2;
        let ftMade = 0;
        if (rnd() < ftPct) { actor.ftm++; actor.pts++; offTeam.score++; ftMade++; }
        if (rnd() < ftPct) { actor.ftm++; actor.pts++; offTeam.score++; ftMade++; }
        updatePlusMinus(offTeam, defTeam, ftMade);
        // [2026-10-08] 플래그런트는 파울당한 팀(offTeam)이 자유투 후 공격권 유지 — 로그에 명시
        addLog(state, offTeam.id, `${actor.playerName}, 플래그런트 자유투 ${ftMade}/2 성공. ${teamNameOf(offTeam)}의 공격권이 유지됩니다.`, 'freethrow', ftMade);

        // F2 = 즉시 퇴장. [2026-10-07] getFlagrant2Commentary 문장 풀이 전부 퇴장을 언급하므로 🚨 전용 로그 삭제
        if (isFlagrant2 && defender) {
            defender.ejectionReason = 'flagrant';
        }

    } else if (type === 'shotClockViolation') {
        // 샷클락 바이올레이션: 수비팀 공 넘김
        // [2026-11-16] 개인 턴오버로 기록하지 않는다(사용자 결정) — 실제 NBA도 샷클락 바이얼레이션은 선수가 아니라 팀 턴오버.
        //   이전: actor.tov += 1. 팀 차원 집계(플레이타입 실적의 tov·턴오버 후 득점·포제션 종료 표시)는 그대로 턴오버로 취급.
        //   팀 턴오버 합계는 선수 기록의 합이라 이만큼 줄어든다(팀 턴오버 항목 없음) (server 미러 참조)

        const teamName = offTeam.id === state.home.id
            ? state.home.name
            : state.away.name;
        // [2026-10-19] 공격 리바운드 후엔 샷클락이 14초로 리셋됨 — 시작 시점 샷클락(state.shotClock)에 맞춰 문구 분기
        const clockStart = Math.round(state.shotClock);
        const vioLabel = clockStart >= 24 ? '24초 샷클락 바이올레이션'
            : state.lastEntryWasOffReb ? `공격 리바운드 후 리셋된 ${clockStart}초 샷클락 바이올레이션`
            : state.lastEntryWasFlagrant ? `플래그런트 파울 후 리셋된 ${clockStart}초 샷클락 바이올레이션`
            : `남은 ${clockStart}초 샷클락 바이올레이션`;
        addLog(state, offTeam.id, `⏱ ${vioLabel} — ${teamName} 턴오버`, 'turnover', undefined, undefined, 'turnover');

    } else if (type === 'clockExpire') {
        // [2026-11-05] 드리블 아웃 (server 미러 참조) — 슛·기록 없이 남은 시간 소멸(줄 시각은 0:00, 문구에 흘려보낸 시간). 공격 종료는 득점 없음.
        addLog(state, offTeam.id, result.expireKind === 'inbound'   // [2026-11-05] 백코트 1초 인바운드 중 시간 만료
            ? getInboundExpireCommentary(teamNameOf(offTeam))
            : result.expireKind === 'noShot'   // [2026-11-16] 막판에 몰려 슛을 못 던지고 시간 종료 (server 미러 참조)
            ? getNoShotExpireCommentary(actor.playerName)
            : getDribbleOutCommentary(teamNameOf(offTeam), actor.playerName, result.expireSeconds ?? 0), 'info', undefined, undefined, 'nonScoring');

    } else if (type === 'fight') {
        // 싸움: 양측 퇴장 + 출장정지
        const fighter = result.fighter;
        const opponent = result.fightOpponent;
        const fighterSusp = result.fighterSuspension ?? 1;
        const oppSusp = result.opponentSuspension ?? 1;

        if (fighter) {
            fighter.ejectionReason = 'fight';
            fighter.techFouls = (fighter.techFouls || 0) + 1; // [2026-11-05] 참가자마다 1개(NBA Rule 12A VI.1) — 이전 2개 (server 미러 참조)
        }
        if (opponent) {
            opponent.ejectionReason = 'fight';
            opponent.techFouls = (opponent.techFouls || 0) + 1;
        }

        // 출장정지 기록
        const timeStr = formatTime(state.gameClock);
        // [2026-10-07] 출장정지 경기 수는 경기 후 사무국 결정 사항이라 PBP에서 제거 — 경기 후 인박스
        // (userGameService/batchSeasonService SUSPENSION) / 멀티 뉴스피드(simRunner detectSuspensionEvent)가
        // state.suspensions를 읽어 따로 전달한다. PBP엔 퇴장 사실만 남김.
        if (fighter && opponent) {
            addLog(state, defTeam.id,
                // [2026-11-05] 공을 가진 팀이 공격권 유지(NBA Rule 12A VI.3, liveEngine retainPossession) — 재개 안내 (server 미러 참조)
                `${iGa(fighter.playerName)} ${opponent.playerName}에게 주먹을 휘두릅니다! 양 선수 경기장에서 퇴장당합니다. ${teamNameOf(offTeam)}의 공격으로 재개됩니다.`,
                'info');
            markLastLog(state, 'fight');
        }

        // SuspensionEvent 기록 (liveEngine에서 수거)
        if (fighter && opponent) {
            state.suspensions.push({
                playerId: fighter.playerId,
                playerName: fighter.playerName,
                teamId: defTeam.id,
                opponentPlayerId: opponent.playerId,
                opponentPlayerName: opponent.playerName,
                opponentTeamId: offTeam.id,
                suspensionGames: fighterSusp,
                opponentSuspensionGames: oppSusp,
                quarter: state.quarter,
                timeRemaining: timeStr,
            });
        }

        // 싸움 후에도 출장정지된 선수를 부상 처리하여 이후 경기 결장
        if (fighter) {
            fighter.health = 'Injured';
            fighter.injuryType = '출장정지 (싸움)';
            fighter.returnDate = `${fighterSusp}경기`;
            fighter.injuredThisGame = true;
        }
        if (opponent) {
            opponent.health = 'Injured';
            opponent.injuryType = '출장정지 (싸움)';
            opponent.returnDate = `${oppSusp}경기`;
            opponent.injuredThisGame = true;
        }
    }

    recordPlayTypeStat(state, result, offTeam.score - ptScoreBefore, actor.fta - ptFtaBefore, ptAssistPts);
    recordPassPairs(state, result);   // [2026-11-21] 어시스트 네트워크 패스·성공
    return ftRebType;
}
