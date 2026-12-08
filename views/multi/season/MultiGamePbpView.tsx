
import React, { useState, useEffect, useLayoutEffect, useRef, useMemo } from 'react';
import { Spinner } from '../../../components/common/Spinner';
import { TeamHover } from '../../../components/common/TeamHover';
import { InlineNotice } from '../../../components/common/InlineNotice';
import { Button } from '../../../components/common/Button';
import { useParams, useSearchParams, useNavigate, Link } from 'react-router-dom';
import { Clock } from 'lucide-react';
import { useLeagueContext } from '../league/LeagueLayout';
import { useSeasonContext } from './seasonContext';
import { computeWL } from './multiSeasonUtils';
import { useGame } from '../../../hooks/useGameContext';
import { supabase } from '../../../services/supabaseClient';
import { usePlayerSeasonStatsBatch } from '../../../hooks/usePlayerSeasonStatsBatch';
import { usePlayerInjuryRowsBatch } from '../../../hooks/usePlayerInjuryRowsBatch';
import { useCurrentVirtualDate } from '../../../hooks/useCurrentVirtualDate';
import { buildActiveInjurySeverityMap } from '../../../services/multi/activeInjuryStatus';
import { fetchMetaPlayersByRosterIds } from '../../../services/multi/instancePlayers';
import { calculateWinProbability } from '../../../utils/simulationMath';
import type { PbpLog, PlayerBoxScore, BoxTick, BoxDelta, RotationData } from '../../../types/engine';
import type { Game, ShotEvent, Team, Player } from '../../../types';
import { useServerClock, getServerNow } from '../../../utils/serverClock';
import { useUnrevealedGamesKey } from '../../../hooks/useUnrevealedGamesKey';
import { isGameEndLog, gameEndCommentary, findBuzzerWinner } from '../../../utils/gameEndCommentary';
import { buildTimeoutCommentary } from '../../../utils/timeoutCommentary';
import { buildFlowCommentary } from '../../../utils/flowCommentary';
import { getReplayDurationMs, getGameDisplayState, resolveRealAt, isFinal, replayLengthMsFor } from './multiGameReveal';
import { fetchLiveGameView } from '../../../services/multi/liveGameService';
import { loadGame } from '../../../services/multi/gameQueries';
import { fetchTrainingResult, type TrainingResultRow } from '../../../services/multi/trainingService';
import { useAllStarTeamDisplay } from '../../../hooks/useAllStarTeamDisplay';
import { MultiFullCourtChart } from './MultiFullCourtChart';
import { TimeoutBars, TEAM_TIMEOUTS_TOTAL } from '../../../components/game/TimeoutBars';
import { GameBoxScoreTab } from '../../../components/game/tabs/GameBoxScoreTab';
import { PlayTypeStats } from '../../../components/game/PlayTypeStats';
import { GameShotChartTab } from '../../../components/game/tabs/GameShotChartTab';
import { GamePbpTab } from '../../../components/game/tabs/GamePbpTab';
import { GameRotationTab } from '../../../components/game/tabs/GameRotationTab';
import { GameOnOffTab } from '../../../components/game/tabs/GameOnOffTab';
import type { GameStatLeaders } from '../../../components/game/BoxScoreTable';
import { getTeamLogoUrl } from '../../../utils/constants';
import { TeamLogo } from '../../../components/common/TeamLogo';
import { kstDateKey, fmtFullDate } from './multiScheduleUtils';
import { TabBar } from '../../../components/common/TabBar';
import { shouldUseCustomOverrides } from '../../../utils/leagueOverrides';
import { Skeleton } from '../../../components/common/Skeleton';
import { PlayerHoverCard } from '../../../components/common/PlayerHoverCard';
import { ConditionBar } from '../../../components/common/ConditionBar';
import { useMultiPlayerConditions } from './useMultiPlayerConditions';
import { usePlayerShortCodes } from '../../../hooks/usePlayerShortCodes';
import { SegmentedControl } from '../../../components/common/SegmentedControl';
import { mapRawPlayerToRuntimePlayer } from '../../../services/dataMapper';
import { getReadableTextColor } from '../../../utils/colorContrast';
import { formatTime } from '../../../services/game/engine/pbp/timeEngine';
import { toGameSeconds, shotGameSeconds } from '../../../utils/gameClock';
import { countOvertimePeriods, normalizePeriod, periodShortLabel, periodKoreanLabel } from '../../../utils/periodLabel';
import { periodStartSec, periodLengthSec } from '../../../services/game/engine/pbp/periodRules';
import { useIsPhone } from '../../../hooks/useViewportClass';
import { FooterSlot, useHasFooterSlot } from '../../../components/common/footerSlot';
import { MobilePushHeader } from '../../../components/mobile/MobilePushHeader';
import { MOBILE_TAB_BAR_HEIGHT } from '../../../components/mobile/MobileTabBar';
import { pbpLogCategory, PBP_TEXT_COLOR, PBP_SUB_COLOR, PBP_SCORE_HIGHLIGHT, pbpScored, pbpDisplayText } from '../../../utils/pbpLogStyle';

const TOTAL_GAME_SECONDS  = 2880;
const LIVE_POLL_MS        = 5000;
const FLOW_COMMENTARY_HOLD_MS = 2000;   // 라이브코멘터리가 흐름 안내 줄(쿼터 시작·종료 등)을 붙잡아 두는 최소 시간
const DEV_END_LEAD_MS     = 30000;   // ?devLive=end — 종료 몇 ms 전부터 재생할지
// [2026-09-01] ?section= 딥링크 검증용 — 6섹션 탭 배열(아래 렌더 안, ~2100줄 근방)의 id와
// 동일한 값 목록. 그 배열은 JSX 안에서 렌더 시점에 만들어져 재사용이 번거로워 별도로 둠.
const VALID_PBP_SECTIONS = ['box', 'insights', 'pbp', 'team', 'shotchart', 'rotation', 'onoff'] as const;

// [Simplify 2026-08-05] 점보트론 원정/홈 슬롯에서 각각 그대로 복붙돼 있던 타임아웃 도트 렌더링을
// 공용 컴포넌트로 추출 (좌우 차이는 몇 개가 켜져 있는지뿐).
export function TimeoutDots({ left, size = 'md' }: { left: number; size?: 'md' | 'sm' }) {
    return (
        <span className={`shrink-0 flex gap-0.5 leading-none ${size === 'sm' ? 'text-[8px]' : 'text-base'}`}>
            {Array.from({ length: TEAM_TIMEOUTS_TOTAL }).map((_, i) => (
                <span key={i} className={i < left ? 'text-amber-400' : 'text-slate-700'}>●</span>
            ))}
        </span>
    );
}

// [Simplify 2026-08-05] 파울/보너스 뱃지도 원정/홈 슬롯에서 정렬(text-right)만 다르고 나머지는
// 동일하게 복붙돼 있던 걸 공용 컴포넌트로 추출.
export function FoulBonusBadge({ fouls, align, size = 'md' }: { fouls: number; align: 'left' | 'right'; size?: 'md' | 'sm' }) {
    // size sm = [2026-10-28] 폰 스코어버그 2행(§9-7) — 같은 배지·문구, 글자만 12/11px
    if (size === 'sm') {
        return (
            <span className={`shrink-0 ${align === 'right' ? 'text-right' : ''}`}>
                {fouls >= 5 ? (
                    <span className="px-1 py-0 rounded text-[11px] font-black bg-amber-500 text-slate-900 leading-[18px]">BONUS</span>
                ) : (
                    <span className="text-xs text-slate-400">파울 <span className="text-white font-bold tabular-nums">{fouls}</span></span>
                )}
            </span>
        );
    }
    return (
        <span className={`w-24 shrink-0 ${align === 'right' ? 'text-right' : ''}`}>
            {fouls >= 5 ? (
                <span className="px-1 py-0 rounded text-base font-black bg-amber-500 text-slate-900 leading-relaxed">BONUS</span>
            ) : (
                <span className="text-xl">파울 <span className="text-white font-bold tabular-nums">{fouls}</span></span>
            )}
        </span>
    );
}

// [Simplify 2026-08-05] 헤더 원정/홈 팀 컬럼(약어/이름·성적/점수)도 DOM 순서만 반대(원정: 약어→
// 이름→점수, 홈: 점수→이름→약어)일 뿐 구조가 완전히 같아서 공용 컴포넌트로 추출. side가 어느
// 쪽이 바깥(고정 폭)/안쪽(중앙 쪽 고정)인지를 결정 — 3구획 grid 자체는 동일.
export function TeamHeaderColumn({
    side, teamSlug, abbr, score, textColor, infoLoading,
}: {
    side: 'away' | 'home';
    teamSlug: string;
    abbr: string;
    score: number;
    textColor: string;
    infoLoading: boolean;
}) {
    // [2026-09-07] 팀 약칭 텍스트 영역을 로고 이미지로 대체(사용자 요청) — 다른 화면들과
    // 동일한 public/logos/teams/ 로고 + 폴백(TeamLogo 공용, 리그 로고 1회 폴백).
    const abbrEl = infoLoading
        ? <Skeleton className="h-11 w-16" />
        : (
            <TeamLogo teamId={teamSlug} teamName={abbr} size="custom" className="h-24 w-24 shrink-0" shadow={false} />
        );
    const scoreEl = (
        <span
            className={`text-6xl font-black tabular-nums leading-none tracking-tighter shrink-0 ${side === 'away' ? 'justify-self-end' : 'justify-self-start'}`}
            style={{ color: textColor }}
        >
            {score}
        </span>
    );
    // [2026-11-18] 긴 팀 이름이 점수와 겹치는 문제(사용자 요청) — 이름·전적 대신 팀 약어를
    // 점수와 같은 크기로 표시.
    const nameEl = (
        <div className={`flex min-w-0 ${side === 'away' ? 'justify-start' : 'justify-end'}`}>
            {infoLoading
                ? <Skeleton className="h-14 w-28" />
                : <span className="text-6xl font-black leading-none tracking-tighter whitespace-nowrap">{abbr}</span>}
        </div>
    );

    return (
        <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-5 py-6 px-8 shrink-0" style={{ color: textColor, width: '30%' }}>
            {side === 'away' ? abbrEl : scoreEl}
            {nameEl}
            {side === 'away' ? scoreEl : abbrEl}
        </div>
    );
}

// 종료 화면 헤더 가운데 "스테이지 라인"용 — 시리즈 → "플레이오프 동부 1라운드" / "플레이오프 동부 컨퍼런스
// 세미파이널" / "플레이오프 동부 컨퍼런스 파이널" / "플레이오프 파이널"(사용자 확정 표기, 2026-10-06).
// 컨퍼런스가 없는 시리즈(conference 'BPL' — 토너먼트/결승)는 컨퍼런스 접두 없이 "파이널"/"세미파이널"/"n라운드".
// round===0은 플레이인. totalRounds는 bracket_data 전체 시리즈 중 최댓값(다른 화면의 computeRoundLabelMap과 동일 기준).
function computePlayoffStageLabel(series: any, bracketData: unknown): string {
    const all: any[] = (bracketData as any)?.series ?? [];
    const totalRounds = all.reduce((max: number, s: any) => Math.max(max, s.round ?? 1), 1);
    const r: number = series.round ?? 1;
    const conf: string | undefined = series.conference === 'East' ? '동부' : series.conference === 'West' ? '서부' : undefined;
    if (r === totalRounds) return '플레이오프 파이널';
    if (r === 0) return conf ? `플레이오프 ${conf} 플레이인` : '플레이오프 플레이인';
    if (conf) {
        if (r === totalRounds - 1) return `플레이오프 ${conf} 컨퍼런스 파이널`;
        if (r === totalRounds - 2) return `플레이오프 ${conf} 컨퍼런스 세미파이널`;
        return `플레이오프 ${conf} ${r}라운드`;
    }
    if (r === totalRounds - 1) return '플레이오프 세미파이널';
    return `플레이오프 ${r}라운드`;
}

// 종료 화면 헤더 양끝 로고 — 다른 화면들과 동일한 폴백(TeamLogo 공용, 리그 로고 1회 폴백).
export function FinalHeaderLogo({ teamSlug, abbr }: { teamSlug: string; abbr: string }) {
    return (
        <TeamLogo teamId={teamSlug} teamName={abbr} size="custom" className="h-24 w-24 shrink-0" shadow={false} />
    );
}

// [Simplify 2026-08-05] 점보트론 마일스톤 카드의 combo/stat 분기가 접근색·라벨 텍스트만 다르고
// 나머지(팀약어+선수명 줄, 라벨 줄) 구조는 완전히 동일해서 공용 컴포넌트로 추출.
function MilestoneJumbotronBody({ teamAbbr, playerName, accentClass, label, compact = false }: {
    teamAbbr: string;
    playerName: string;
    accentClass: string;
    label: string;
    /** [2026-10-28] 폰 스코어버그 2행 — 이름 줄 14 · 라벨 16(데스크톱 18/18) */
    compact?: boolean;
}) {
    return (
        <div className="flex flex-col items-center gap-0.5 animate-in fade-in duration-300">
            <div className={`flex items-center gap-1.5 ${compact ? 'text-sm' : 'text-lg'}`}>
                <span className="font-black text-white">{teamAbbr}</span>
                <span className="font-bold text-white whitespace-nowrap">{playerName}</span>
            </div>
            <span className={`${compact ? 'text-base' : 'text-lg'} font-black ${accentClass}`} style={{ textShadow: '0 0 8px currentColor' }}>
                {label}
            </span>
        </div>
    );
}

// ─────────────────────────────────────────────────────────────
// 전광판(Jumbotron) — 모든 스탯 변화가 아니라 "의미있는 마일스톤"만 표시.
// [Fix 2026-08-03] "전광판에 모든 PBP를 표시할 필요 없다, 중요한 이벤트만" 요청에 따라
// 매 스탯 증가마다 띄우던 방식 → 임계치 기반으로 전면 재설계.
// - 득점/리바운드/어시스트/스틸/블록: 시작 임계치 이후 5단위로 계속 발화(예: 득점 20,25,30...).
// - 턴오버/파울: 값이 낮고 "많을수록 나쁜" 이벤트라 동일한 반복 패턴이 안 맞음 → 고정 임계치만
//     (턴오버 5개, 파울 3개/5개)에서 딱 한 번씩만 발화.
// liveHomeBox/liveAwayBox 스냅샷을 이전 렌더와 비교해 "임계치를 새로 넘었는지"를 감지 — 라이브 PBP
// 로그엔 선수 식별 필드가 없어서(teamId만 있음) 텍스트 파싱 대신 이미 실시간으로 갱신되는 박스스코어를
// diff한다(싱글플레이어 LiveGameView.tsx의 OnCourtPanel 셀 하이라이트와 동일한 방식).
// ─────────────────────────────────────────────────────────────
type JumbotronStat = 'pts' | 'reb' | 'ast' | 'stl' | 'blk' | 'tov' | 'pf';
const JUMBOTRON_STATS: JumbotronStat[] = ['pts', 'reb', 'ast', 'stl', 'blk', 'tov', 'pf'];
const JUMBOTRON_LABEL: Record<JumbotronStat, string> = {
    pts: '득점', reb: '리바운드', ast: '어시스트', stl: '스틸', blk: '블록', tov: '턴오버', pf: '파울',
};
const JUMBOTRON_ACCENT: Record<JumbotronStat, string> = {
    pts: 'text-emerald-400', reb: 'text-sky-400', ast: 'text-fuchsia-400', stl: 'text-amber-400',
    blk: 'text-indigo-400', tov: 'text-red-400', pf: 'text-orange-400',
};

// 득점/리바운드/어시스트/스틸/블록: 시작 임계치 도달 후 step 단위로 계속 마일스톤 발화.
const STEP_MILESTONE: Partial<Record<JumbotronStat, { threshold: number; step: number }>> = {
    pts: { threshold: 20, step: 5 },
    reb: { threshold: 10, step: 5 },
    ast: { threshold: 10, step: 5 },
    stl: { threshold: 5, step: 5 },
    blk: { threshold: 5, step: 5 },
};
// 턴오버/파울: "많을수록 나쁜" 이벤트라 반복 발화 대신 정해진 임계치에서 딱 한 번만.
const FIXED_MILESTONES: Partial<Record<JumbotronStat, number[]>> = {
    tov: [5],
    pf: [3, 5],
};

// old→cur 사이에 새로 넘은 마일스톤 값을 반환(없으면 null). step형은 threshold부터 step 간격으로
// "몇 번째 구간인지"를 비교해 구간이 올라갔을 때만 발화, 고정형은 목록에 새로 도달한 값을 반환.
function crossedMilestone(stat: JumbotronStat, old: number, cur: number): number | null {
    const stepRule = STEP_MILESTONE[stat];
    if (stepRule) {
        if (cur < stepRule.threshold) return null;
        const oldTier = old < stepRule.threshold ? -1 : Math.floor((old - stepRule.threshold) / stepRule.step);
        const curTier = Math.floor((cur - stepRule.threshold) / stepRule.step);
        return curTier > oldTier ? stepRule.threshold + curTier * stepRule.step : null;
    }
    const fixed = FIXED_MILESTONES[stat];
    if (fixed) {
        let hit: number | null = null;
        for (const m of fixed) { if (cur >= m && old < m) hit = m; }
        return hit;
    }
    return null;
}

// [Fix 2026-08-04] 더블더블/트리플더블/쿼드러플더블/5x5 같은 "복합" 마일스톤 추가.
// dd/td/qd는 PTS/REB/AST/STL/BLK 중 두자릿수(10+) 도달 카테고리 수의 사다리(2→3→4개)로,
// 한 단계씩만 올라가도 최고 단계만 발화(기존 crossedMilestone과 동일한 "새로 넘은 구간만" 원칙).
// 5x5는 별도 트랙 — 다섯 카테고리 전부 5 이상(쿼드러플더블처럼 10+ 넷이 아니라 5+ 다섯 개).
type ComboMilestone = 'dd' | 'td' | 'qd' | '5x5';
const COMBO_LABEL: Record<ComboMilestone, string> = {
    dd: '더블더블', td: '트리플더블', qd: '쿼드러플더블', '5x5': '5X5',
};
const COMBO_ACCENT: Record<ComboMilestone, string> = {
    dd: 'text-sky-400', td: 'text-fuchsia-400', qd: 'text-amber-400', '5x5': 'text-emerald-400',
};
const COMBO_STATS: JumbotronStat[] = ['pts', 'reb', 'ast', 'stl', 'blk'];

function crossedCombo(old: Record<JumbotronStat, number>, cur: Record<JumbotronStat, number>): ComboMilestone | null {
    const countAtLeast = (snap: Record<JumbotronStat, number>, threshold: number) =>
        COMBO_STATS.filter(s => snap[s] >= threshold).length;
    const oldTenCount = countAtLeast(old, 10);
    const curTenCount = countAtLeast(cur, 10);
    if (curTenCount >= 4 && oldTenCount < 4) return 'qd';
    if (curTenCount >= 3 && oldTenCount < 3) return 'td';
    if (curTenCount >= 2 && oldTenCount < 2) return 'dd';
    const cur5x5 = COMBO_STATS.every(s => cur[s] >= 5);
    const old5x5 = COMBO_STATS.every(s => old[s] >= 5);
    if (cur5x5 && !old5x5) return '5x5';
    return null;
}

// [Fix 2026-08-03] 선수 스탯 이벤트(stat) 외에 경기 시작/쿼터 종료/하프타임/경기 종료 같은
// 흐름 이벤트(flow, teamId === 'SYSTEM'인 PbpLog)도 큰 텍스트로 전광판에 띄우기 위해 유니온으로 확장.
// stat 이벤트엔 어떤 마일스톤 값에 도달했는지(value)도 함께 저장해 라벨에 "20득점"처럼 표시.
// [Fix 2026-08-04] combo 이벤트(더블더블 등) kind 추가.
type JumbotronEvent =
    | { kind: 'stat'; key: string; player: PlayerBoxScore; stat: JumbotronStat; value: number; isHome: boolean }
    | { kind: 'combo'; key: string; player: PlayerBoxScore; combo: ComboMilestone; isHome: boolean };
// [2026-12-08] 흐름 이벤트(flow)는 전광판에서 제거 — 라이브코멘터리가 맡는다.

// ─── Types ────────────────────────────────────────────────────────────────────

interface GamePbpRow {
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
    rotation_data?:  RotationData;
    /** [2026-11-05] 팀 미스크 득점 4종 — final일 때만 채워짐(서버가 스포일러 방지로 final에서만 내려줌) */
    team_misc?:      { home: { potv: number; fbps: number; pitp: number; spts: number }; away: { potv: number; fbps: number; pitp: number; spts: number } } | null;
}

export interface TeamStats {
    pts: number; fgm: number; fga: number; p3m: number; p3a: number;
    ftm: number; fta: number; tov: number; blk: number; pf: number;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function fmtCountdown(ms: number): string {
    const totalSec = Math.floor(ms / 1000);
    const h = Math.floor(totalSec / 3600);
    const m = Math.floor((totalSec % 3600) / 60);
    const s = totalSec % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

// 싱글플레이어 GameResultView의 탭 컴포넌트(GameBoxScoreTab/GameShotChartTab/GamePbpTab/
// GameRotationTab)를 재사용하기 위한 Team 어댑터.
// - logo: getTeamLogoUrl()로 실제 로고 SVG 조회 (TeamLogo 컴포넌트와 동일한 경로 — 멀티 team_slug가
// 실제 TEAM_DATA id와 같아서 그대로 resolve됨). 빈 문자열로 두면 <img src={team.logo}>를 직접
// 쓰는 탭(샷차트/PBP)에서 깨진 이미지로 보임.
// - roster: rosterCache(meta_players에서 조회해 mapRawPlayerToRuntimePlayer로 매핑한 실제 Player)가
// 있으면 그걸 쓰고, 아직 로딩 전이면 box에서 파생한 최소 스텁으로 폴백한다. BoxScoreTable이
// team.roster.find(id)로 능력치를 찾아 OVR을 계산하므로(calculatePlayerOvr), 스텁({id,name}만)만
// 있으면 능력치가 없어 70으로 깨진다 — 실제 Player가 채워져야 정확한 OVR/포지션이 나온다.
function buildTeamAdapter(
    teamId: string,
    teamName: string,
    box: PlayerBoxScore[],
    rosterCache: Record<string, Player>,
): Team {
    return {
        id: teamId,
        name: teamName,
        logo: getTeamLogoUrl(teamId),
        roster: box.map(b => rosterCache[b.playerId] ?? ({ id: b.playerId, name: b.playerName, position: b.position } as unknown as Player)),
    } as unknown as Team;
}

export function computeTeamStats(logs: PbpLog[], shotEvents: ShotEvent[], teamId: string): TeamStats {
    const pts = logs
        .filter(l => (l.type === 'score' || l.type === 'freethrow') && l.teamId === teamId)
        .reduce((s, l) => s + (l.points ?? 0), 0);

    const teamShots = shotEvents.filter(s => s.teamId === teamId);
    const fgm  = teamShots.filter(s => s.isMake).length;
    const fga  = teamShots.length;
    const p3m  = teamShots.filter(s => s.zone === '3PT' && s.isMake).length;
    const p3a  = teamShots.filter(s => s.zone === '3PT').length;

    let ftm = 0, fta = 0;
    for (const l of logs) {
        if (l.type === 'freethrow' && l.teamId === teamId) {
            const m = l.text.match(/(\d+)\/(\d+)/);
            if (m) { ftm += parseInt(m[1]); fta += parseInt(m[2]); }
        }
    }

    const tov = logs.filter(l => l.type === 'turnover' && l.teamId === teamId).length;
    const blk = logs.filter(l => l.type === 'block'    && l.teamId === teamId).length;
    const pf  = logs.filter(l => l.type === 'foul'     && l.teamId === teamId).length;

    return { pts, fgm, fga, p3m, p3a, ftm, fta, tov, blk, pf };
}

// ─── Live Box Reconstruction (박스스코어 점진 공개) ────────────────────────────

function emptyBoxRow(playerId: string, playerName: string, position?: string): PlayerBoxScore {
    return {
        playerId, playerName, position,
        pts: 0, reb: 0, offReb: 0, defReb: 0, ast: 0, stl: 0, blk: 0, tov: 0, tovForced: 0,
        fgm: 0, fga: 0, p3m: 0, p3a: 0, ftm: 0, fta: 0,
        rimM: 0, rimA: 0, midM: 0, midA: 0,
        mp: 0, g: 0, gs: 0, pf: 0,
        techFouls: 0, flagrantFouls: 0, plusMinus: 0,
        contestedAttempted: 0, contestedMade: 0,
        defRimAttempted: 0, defRimMade: 0, defMidAttempted: 0, defMidMade: 0,
        defThreeAttempted: 0, defThreeMade: 0, defRAAttempted: 0, defRAMade: 0,
        defITPAttempted: 0, defITPMade: 0, defMIDAttempted: 0, defMIDMade: 0,
        defCNRAttempted: 0, defCNRMade: 0, defWINGAttempted: 0, defWINGMade: 0,
        defATBAttempted: 0, defATBMade: 0,
        condition: 100,
        recentShots: [],
    };
}

// box_timeline의 포세션별 델타를 elapsed 시점까지 누적해 PlayerBoxScore[]로 재구성.
// 식별자(playerName/position)는 referenceBox(home_box/away_box)에서 가져오되 스탯 필드는 사용하지 않음(스포일러 아님).
function buildLiveBox(timeline: BoxTick[], elapsed: number, referenceBox: PlayerBoxScore[]): PlayerBoxScore[] {
    const rows = new Map<string, PlayerBoxScore>();
    const recentShots = new Map<string, boolean[]>();
    for (const ref of referenceBox) {
        rows.set(ref.playerId, emptyBoxRow(ref.playerId, ref.playerName, ref.position));
        recentShots.set(ref.playerId, []);
    }

    // 핫/콜드 스트릭(recentShots) 쿼터 전환 보정 — 엔진의 dampenHotCold(Q2/Q4 진입)·resetHotCold(Q3=하프타임) 경계 재현
    // [2026-10-26] 연장 진입(2880초, 3180초 …)도 엔진은 dampenHotCold — 같은 처리
    let dampenedQ2 = false, resetQ3 = false, dampenedQ4 = false, otDampened = 0;

    for (const tick of timeline) {
        const replayMs = (tick.t / TOTAL_GAME_SECONDS) * getReplayDurationMs();
        if (replayMs > elapsed) break;

        if (!dampenedQ2 && tick.t >= 720) {
            for (const [pid, arr] of recentShots) recentShots.set(pid, arr.slice(-3));
            dampenedQ2 = true;
        }
        if (!resetQ3 && tick.t >= 1440) {
            for (const pid of recentShots.keys()) recentShots.set(pid, []);
            resetQ3 = true;
        }
        if (!dampenedQ4 && tick.t >= 2160) {
            for (const [pid, arr] of recentShots) recentShots.set(pid, arr.slice(-3));
            dampenedQ4 = true;
        }
        while (tick.t > 2880 + otDampened * 300) {   // 정확히 피리어드 끝(0:00) 틱은 직전 피리어드 소속
            for (const [pid, arr] of recentShots) recentShots.set(pid, arr.slice(-3));
            otDampened++;
        }

        for (const pid of tick.on) {
            const row = rows.get(pid);
            if (row) row.mp += tick.mp;
        }
        for (const [pid, delta] of Object.entries(tick.d)) {
            const row = rows.get(pid);
            if (!row) continue;
            for (const [key, v] of Object.entries(delta) as [keyof BoxDelta, number][]) {
                row[key] = (row[key] ?? 0) + v;
            }
        }
        if (tick.shot && recentShots.has(tick.shot.p)) {
            const arr = recentShots.get(tick.shot.p)!;
            arr.push(tick.shot.m);
            if (arr.length > 5) arr.shift();
        }
    }

    // box_timeline 델타는 용량 절약을 위해 defReb 없이 reb/offReb만 싣는다(엔진 BOX_DELTA_KEYS) — 여기서 파생.
    for (const [pid, row] of rows) {
        row.defReb = Math.max(0, (row.reb ?? 0) - (row.offReb ?? 0));
        row.recentShots = recentShots.get(pid);
    }

    return Array.from(rows.values());
}

// [2026-10-23] 라이브 박스 스탯 셀 틴트 — 선수별 "가장 최근에 반영된 포제션"의 변화분. elapsed 시점까지 재생된 틱 중 선수별 마지막
// 틱 하나를 남긴다. 틴트는 그 선수의 다음 변동이 올 때까지 유지되고, 도착 순간(리플레이 시각이 STAT_FLASH_FRESH_MS 안)에만
// 밝게 켜지는 애니메이션을 붙인다(fresh) — 탭을 오가며 재마운트돼도 오래된 틴트는 번쩍이지 않고 유지 밝기로만 보인다.
// 셀은 `${col}-${t}`를 key로 써서 새 틱마다 CSS 애니메이션이 처음부터 재생된다.
const STAT_FLASH_FRESH_MS = 3000;
export interface StatFlash { t: number; d: BoxDelta; fresh: boolean }
function liveStatFlashesAt(timeline: BoxTick[], elapsed: number): Map<string, StatFlash> {
    const last = new Map<string, StatFlash>();
    for (const tick of timeline) {
        const replayMs = (tick.t / TOTAL_GAME_SECONDS) * getReplayDurationMs();
        if (replayMs > elapsed) break;
        const fresh = elapsed - replayMs <= STAT_FLASH_FRESH_MS;
        for (const [pid, d] of Object.entries(tick.d)) last.set(pid, { t: tick.t, d, fresh });
    }
    return last;
}

// [2026-10-17] 라이브 체력 배지 — box_timeline의 tick.c(체력 5단위, 첫 틱 전원 + 이후 변경분)를 elapsed 시점까지 누적.
// tick.c가 하나도 없는 경기(엔진에 기록이 추가되기 전 시뮬된 경기)는 null → 호출부가 경기 전 체력으로 폴백.
function liveConditionsAt(timeline: BoxTick[], elapsed: number): Map<string, number> | null {
    if (!timeline.some(t => t.c)) return null;
    const cond = new Map<string, number>();
    for (const tick of timeline) {
        const replayMs = (tick.t / TOTAL_GAME_SECONDS) * getReplayDurationMs();
        if (replayMs > elapsed) break;
        if (tick.c) for (const [pid, v] of Object.entries(tick.c)) cond.set(pid, v);
    }
    return cond;
}

// elapsed 시점 이하 마지막 tick의 tick.on(양 팀 합산 코트 위 playerId)을 반환한다.
// "지금 코트에 누가 있는지"는 이미 공개된 시점까지의 정보라 스포일러가 아니다.
function getOnCourtIds(timeline: BoxTick[], elapsed: number): Set<string> {
    let ids: string[] = [];
    for (const tick of timeline) {
        const replayMs = (tick.t / TOTAL_GAME_SECONDS) * getReplayDurationMs();
        if (replayMs > elapsed) break;
        ids = tick.on;
    }
    return new Set(ids);
}

// ─── QuarterScores ────────────────────────────────────────────────────────────

export const QuarterScores: React.FC<{
    allLogs:        PbpLog[];
    homeTeamId:     string;
    currentQuarter: number;
    homeAbbr:       string;
    awayAbbr:       string;
    /** true면 컨테이너 폭에 꽉 채워 늘림(라이브 사이드바용). 기본(false)은 <table>의 기본
     *  shrink-to-fit 성질 그대로 내용 크기만큼만 차지(헤더에서 쓰는 방식 — 부모가 이미
     *  가운데 정렬해주므로 폭을 강제로 늘릴 필요가 없음). */
    fullWidth?:     boolean;
    /** 종료 화면 헤더용 미니멀 표(1 2 3 4 T 헤더, 배경/음영 없음, 총합만 굵게). */
    compact?:       boolean;
    /** [2026-10-28] 폰 종료 헤더 가운데 칸(§9-7) — 총점 열 없음(양옆 큰 점수가 총점), 12px, 행 사이 선, 연장 열 머리 11px, 6열이면 열 폭 23. */
    phoneFinal?:    boolean;
}> = ({ allLogs, homeTeamId, currentQuarter, homeAbbr, awayAbbr, fullWidth, compact, phoneFinal }) => {
    // [Fix 2026-08-03] type==='score'|'freethrow' + teamId 매칭으로 직접 합산하던 방식은
    // 테크니컬 파울 자유투에서 깨짐 — 그 이벤트는 type:'foul'이라 필터에서 완전히 빠지고
    // (득점 자체가 누락), teamId도 파울한 팀(=득점 팀과 다름)이라 필터를 없애도 오귀속됨
    // (GamePbpTab.tsx와 동일 원인). 각 이벤트에 이미 저장된 정확한 누적 스코어 스냅샷에서
    // 쿼터 종료 시점 값의 차분(delta)을 구하는 방식으로 교체 — type/teamId에 의존하지 않음.
    const scores = useMemo(() => {
        // [2026-10-26] 연장 열은 연장에 들어간 뒤("N차 연장 시작" 로그 공개 후)에만 — allLogs는 지금까지 공개된 로그
        const periods = 4 + countOvertimePeriods(allLogs);
        const qEndHome: (number | null)[] = new Array(periods).fill(null);
        const qEndAway: (number | null)[] = new Array(periods).fill(null);
        let lastHome = 0, lastAway = 0;
        for (const log of allLogs) {
            if (log.homeScore != null && log.awayScore != null) {
                lastHome = log.homeScore;
                lastAway = log.awayScore;
            }
            const qi = Math.min(periods - 1, log.quarter - 1);   // 옛 방식 5쿼터 종료·버저비터 로그는 4쿼터
            qEndHome[qi] = lastHome;
            qEndAway[qi] = lastAway;
        }

        const home = new Array<number>(periods).fill(0);
        const away = new Array<number>(periods).fill(0);
        let prevHome = 0, prevAway = 0;
        for (let i = 0; i < periods; i++) {
            if (qEndHome[i] == null) break; // 아직 도달하지 않은 쿼터부터는 중단 (0 유지, isPlayed가 '—'로 표시)
            home[i] = qEndHome[i]! - prevHome;
            away[i] = qEndAway[i]! - prevAway;
            prevHome = qEndHome[i]!;
            prevAway = qEndAway[i]!;
        }
        return { home, away };
    }, [allLogs]);

    const hTotal = scores.home.reduce((a, b) => a + b, 0);
    const aTotal = scores.away.reduce((a, b) => a + b, 0);

    if (phoneFinal) {
        const wide = scores.home.length > 5;
        const row = (abbr: string, vals: number[], won: boolean) => (
            <tr className="border-b border-slate-800">
                <td className={`text-left pr-2 py-[5px] font-bold ${won ? 'text-white' : 'text-slate-300'}`}>{abbr}</td>
                {vals.map((v, i) => (
                    <td key={i} className="text-center tabular-nums text-slate-200">{i + 1 <= currentQuarter ? v : 0}</td>
                ))}
            </tr>
        );
        return (
            <table className="text-xs leading-4 border-collapse">
                <thead>
                    <tr className="text-slate-400 border-b border-slate-800">
                        <th />
                        {scores.home.map((_, i) => (
                            <th key={i} className={`py-1 text-center font-semibold whitespace-nowrap ${wide ? 'w-[23px]' : 'w-6'} ${i >= 4 ? 'text-[11px] tracking-tight' : ''}`}>
                                {i < 4 ? i + 1 : `OT${i - 3}`}
                            </th>
                        ))}
                    </tr>
                </thead>
                <tbody>
                    {row(awayAbbr, scores.away, aTotal > hTotal)}
                    {row(homeAbbr, scores.home, hTotal > aTotal)}
                </tbody>
            </table>
        );
    }

    if (compact) {
        // [2026-10-23] 점보트론용으로 더 촘촘하게 — 셀 세로 패딩 1px, 줄높이 snug(≈16.5px@text-xs), 열폭 w-7/w-8, 약어 칸 pr-2. 3행 ≈ 56px.
        const row = (abbr: string, vals: number[], total: number) => (
            <tr>
                <td className="text-left pr-2 py-px leading-snug font-bold text-white">{abbr}</td>
                {vals.map((v, i) => (
                    <td key={i} className="text-center w-7 py-px leading-snug tabular-nums text-slate-200">
                        {i + 1 <= currentQuarter ? v : 0}
                    </td>
                ))}
                <td className="text-center w-8 py-px leading-snug tabular-nums font-bold text-white">{total}</td>
            </tr>
        );
        return (
            <table className="text-xs border-collapse">
                <thead>
                    <tr className="text-slate-400 border-b border-slate-800">
                        <th className="pr-2 py-px leading-snug"></th>
                        {scores.home.map((_, i) => <th key={i} className="text-center w-7 py-px leading-snug font-semibold">{i < 4 ? i + 1 : `OT${i - 3}`}</th>)}
                        <th className="text-center w-8 py-px leading-snug font-semibold">T</th>
                    </tr>
                </thead>
                <tbody>
                    {row(awayAbbr, scores.away, aTotal)}
                    {row(homeAbbr, scores.home, hTotal)}
                </tbody>
            </table>
        );
    }

    // [2026-08-02] 참고 예시(리그 공식 스코어보드) 구조 적용 — 카드형 외곽 테두리 없이,
    // 헤더 밑줄 + 원정행 밑줄만 있는 미니멀한 표. 좌상단 코너 칸은 빈 칸(라벨 텍스트 없음).
    // [2026-08-02] 구분이 잘 안 된다는 피드백으로 헤더행/이름열에 배경 음영 추가,
    // 쿼터 사이 전부(Q1|Q2|Q3|Q4|T) 구분선 추가, 이름열 우측 구분선 색상을 헤더/바디 전부
    // slate-700으로 통일, 헤더 텍스트 수직 중앙 정렬(align-middle + py-1.5 대칭 패딩),
    // 이름열(팀 약어) 텍스트 중앙 정렬.
    // [Fix 2026-08-04] 쿼터별 승/패 초록/빨강 셀 배경(quarterBg) 삭제.
    // [Fix 2026-08-04] 카드형 wrapper(bg-slate-800 rounded-md) 제거 — 헤더에서 탭 버튼처럼 꽉 차게
    // 개편하면서 별도 박스색 대신 슬레이트-950(가운데 섹션 배경과 동일)을 테이블 자체에 직접 적용.
    // [Fix 2026-08-04] 박스스코어 테이블(components/common/Table.tsx) 디자인 이식 — 헤더 행
    // uppercase/tracking-widest/text-slate-500, thead bg-slate-950 + border-b, tbody bg-slate-900,
    // 셀 구분선 border-slate-800/50로 통일(기존엔 행마다 border-b-slate-600/700/800이 제각각이었음).
    return (
        <table className={`text-sm border-collapse ${fullWidth ? 'w-full' : 'mx-auto'}`}>
            <thead className="bg-slate-950 border-b border-slate-800">
                <tr className="text-slate-400 font-bold">
                    <th className="w-12 py-1.5 px-3"></th>
                    {scores.home.map((_, i) => (
                        <th key={i} className="text-center py-1.5 px-3 w-9 whitespace-nowrap">{periodKoreanLabel(i + 1, scores.home.length - 4)}</th>
                    ))}
                    <th className="text-center py-1.5 px-3 w-9">총합</th>
                </tr>
            </thead>
            <tbody className="bg-slate-900">
                {/* 원정/홈 행 — 같은 마크업을 한 헬퍼로(미러 블록 정리, 2026-10-13) */}
                {([[awayAbbr, scores.away, aTotal], [homeAbbr, scores.home, hTotal]] as [string, number[], number][]).map(([abbr, qs, total]) => (
                    <tr key={abbr}>
                        <td className="text-center py-1.5 px-3 font-bold text-slate-200 border-b border-slate-800">{abbr}</td>
                        {qs.map((v, i) => (
                            <td key={i} className="text-center py-1.5 px-3 tabular-nums text-slate-200 border-b border-slate-800">
                                {i + 1 <= currentQuarter ? v : 0}
                            </td>
                        ))}
                        <td className="text-center py-1.5 px-3 tabular-nums font-bold text-white border-b border-slate-800">{total}</td>
                    </tr>
                ))}
            </tbody>
        </table>
    );
};

// ─── 라이브/예정 화면 탭 정의 (2026-10-23 개편) ──────────────────────────────────
// 게임 센터 = 기존 3열 라이브 뷰. 나머지 탭은 종료 화면 컴포넌트/게임 센터 조각을 재사용.
type LiveTab = 'center' | 'box' | 'pbp' | 'team' | 'shot';
const LIVE_TABS: { id: LiveTab; label: string }[] = [
    { id: 'center', label: '게임 센터' },
    { id: 'box',    label: '박스스코어' },
    { id: 'pbp',    label: '플레이-바이-플레이' },
    { id: 'team',   label: '팀 스탯' },
    { id: 'shot',   label: '샷 차트' },
];

// 게임 센터 3열 카드 컨테이너 — 공용 Table card 변형(components/common/Table.tsx)과 같은 토큰
const LIVE_CARD = 'bg-slate-900 border border-slate-800 rounded-xl shadow-lg overflow-hidden';

// [2026-12-08] 라이브코멘터리 문장 — 박스 높이는 고정이라, 기본 크기(데스크톱 18 · 폰 14)로 두 줄을 넘칠 때만
// 한 단계 작은 글자(16 · 12)로 바꿔 세 줄까지 담는다. 그래도 넘치면 세 번째 줄 끝에서 말줄임.
// 넘침은 그린 뒤 실제 높이로 판정(글자 수 어림이 아니라) — 문장이 바뀌면 다시 기본 크기부터 잰다.
const LiveCommentaryText: React.FC<{ text: string; phone: boolean }> = ({ text, phone }) => {
    const ref = useRef<HTMLSpanElement>(null);
    const [smallFor, setSmallFor] = useState<string | null>(null);
    const small = smallFor === text;
    useLayoutEffect(() => {
        const el = ref.current;
        if (!el || small) return;
        if (el.scrollHeight > el.clientHeight + 1) setSmallFor(text);
    }, [text, small]);
    const size = small ? (phone ? 'text-xs line-clamp-3' : 'text-base line-clamp-3') : (phone ? 'text-sm line-clamp-2' : 'text-lg line-clamp-2');
    return <span ref={ref} className={`${size} font-bold leading-snug ko-normal`}>{text}</span>;
};

// ─── PlayerBoxPanel ───────────────────────────────────────────────────────────
// [Fix 2026-08-05] 박스스코어 테이블(components/common/Table.tsx / BoxScoreTable.tsx) 디자인
// 이식 — div 기반 그리드를 실제 <table>로 교체, thead bg-slate-950 + uppercase/tracking-widest/
// text-slate-500, tbody bg-slate-900, 셀 구분선 border-slate-800/50, 스탯 숫자 text-white
// font-semibold tabular-nums, 팀합계 행 bg-slate-800/50 + border-t border-slate-700로 통일
// (바로 위 QuarterScores와 동일 패턴). 라이브 전용 기능(온코트 강조/핫콜드 스트릭)은 유지.

// [2026-10-23] 게임 센터 간소 컬럼(P, MP, PTS, REB, AST, PF, FG, 3P, FT) — STL/BLK/TOV는 박스스코어 탭(전체 컬럼)에서만.
// 공용 Table 규칙에 맞춤 — 헤더 h-10 / text-sm font-bold text-slate-400, 본문 셀 py-2 text-sm, 선 slate-800.
// (table-fixed + colgroup 퍼센트 폭이 필요해 공용 <Table> 컴포넌트 대신 raw <table>을 유지하되 토큰만 동일하게 맞춘다.)
// 선수 이름은 프로필 링크 + 호버카드(능력치만, 시즌 스탯 숨김 — 경기 중 스탯이 계속 바뀌어 조회 부하가 생기므로).

export const PlayerBoxPanel: React.FC<{
    players: PlayerBoxScore[];
    label:   string;
    onCourtIds?: Set<string>;
    /** [2026-10-17] 이름 오른쪽 체력 배지(막대만, 수치는 호버). 없거나 맵에 없는 선수는 배지 미표시 */
    conditions?: Map<string, number | null>;
    /** 선수 id → 능력치가 로드된 실제 Player(rosterCache). 없거나 스텁이면 호버카드 비활성 */
    playerById?: Record<string, Player>;
    /** 선수 id → 프로필 경로. 주어지면 이름이 링크가 된다 */
    getPlayerHref?: (playerId: string) => string | undefined;
    /** [2026-10-23] 방금 반영된 포제션의 선수별 변화분(liveStatFlashesAt) — 해당 스탯 셀 배경을 켰다가 페이드 */
    statFlashes?: Map<string, StatFlash>;
    /** [2026-11-23] 라이브 경기(LiveGameView·Quick Game) 전용 드래그 교체 — 코트 선수 행과 벤치 선수 행을 서로 끌어다 놓으면
     *  onSubstitute(코트 선수 id, 벤치 선수 id). onCourtIds가 있어야 동작. 멀티 화면은 넘기지 않으므로 동작 변화 없음 */
    onSubstitute?: (outId: string, inId: string) => void;
    /** [2026-11-23] true면 표를 "코트"(포지션순 PG→C) / "벤치"(출전시간순) 두 구역으로 나눈다(onCourtIds 필요). 라이브 경기 전용 */
    splitBench?: boolean;
}> = ({ players, label, onCourtIds, conditions, playerById, getPlayerHref, statFlashes, onSubstitute, splitBench = false }) => {
    const [dragId, setDragId] = useState<string | null>(null);
    const [dropId, setDropId] = useState<string | null>(null);
    const canDrag = !!onSubstitute && !!onCourtIds;
    // 코트 ↔ 벤치 사이에서만 교체(같은 쪽끼리는 놓을 수 없음)
    const isOpposite = (a: string | null, b: string) => !!a && a !== b && !!onCourtIds && onCourtIds.has(a) !== onCourtIds.has(b);
    const dropOn = (targetId: string) => {
        if (!onSubstitute || !onCourtIds || !isOpposite(dragId, targetId)) return;
        const [outId, inId] = onCourtIds.has(targetId) ? [targetId, dragId!] : [dragId!, targetId];
        onSubstitute(outId, inId);
    };
    // [2026-10-28] 폰(§9-7, 목업 G3): 이름 열 160 sticky(불투명 배경 — 코트 위 = white/8 합성색 #1f2737) + 스탯 열 px 고정 폭, 패널 가로 스크롤
    const isPhone = useIsPhone();
    const sorted = useMemo(
        () => [...players].sort((a, b) => (b.mp ?? 0) - (a.mp ?? 0)),
        [players],
    );

    const groups = useMemo(() => {
        if (!splitBench || !onCourtIds) return [{ key: 'all', label: '', rows: sorted }];
        const POS: Record<string, number> = { PG: 0, SG: 1, SF: 2, PF: 3, C: 4 };
        const court = sorted.filter(p => onCourtIds.has(p.playerId)).sort((a, b) => (POS[a.position ?? ''] ?? 5) - (POS[b.position ?? ''] ?? 5));
        return [
            { key: 'court', label: '', rows: court },
            { key: 'bench', label: '벤치', rows: sorted.filter(p => !onCourtIds.has(p.playerId)) },
        ];
    }, [sorted, splitBench, onCourtIds]);

    const total = useMemo(() => {
        const s = (fn: (p: PlayerBoxScore) => number) => sorted.reduce((acc, p) => acc + fn(p), 0);
        return {
            pts: s(p => p.pts), reb: s(p => p.reb), ast: s(p => p.ast),
            pf:  s(p => p.pf),  fgm: s(p => p.fgm), fga: s(p => p.fga),
            p3m: s(p => p.p3m), p3a: s(p => p.p3a),
            ftm: s(p => p.ftm), fta: s(p => p.fta),
        };
    }, [sorted]);

    const statCell = 'text-right py-2 px-1.5 border-b border-slate-800 text-white font-semibold tabular-nums';
    // 스탯 셀 틴트 — 컬럼별 규칙: 득점/성공은 초록, 시도만 있고 성공 없음은 빨강, 파울은 주황. 다음 변동까지 유지(정적 bg), 도착 순간만
    // 애니메이션(fresh). 틴트가 없으면 key가 고정이라 재마운트 없음.
    type FlashCol = 'pts' | 'reb' | 'ast' | 'pf' | 'fg' | 'p3' | 'ft';
    const flashOf = (pid: string, col: FlashCol): { key: string; cls: string } => {
        const f = statFlashes?.get(pid);
        if (!f) return { key: col, cls: '' };
        const d = f.d;
        const g = (v?: number) => (v ?? 0) > 0;
        let tone: 'green' | 'red' | 'amber' | null = null;
        switch (col) {
            case 'pts': tone = g(d.pts) ? 'green' : null; break;
            case 'reb': tone = g(d.reb) ? 'green' : null; break;
            case 'ast': tone = g(d.ast) ? 'green' : null; break;
            case 'pf':  tone = g(d.pf) ? 'amber' : null; break;
            case 'fg':  tone = g(d.fgm) ? 'green' : g(d.fga) ? 'red' : null; break;
            case 'p3':  tone = g(d.p3m) ? 'green' : g(d.p3a) ? 'red' : null; break;
            case 'ft':  tone = g(d.ftm) ? 'green' : g(d.fta) ? 'red' : null; break;
        }
        if (!tone) return { key: col, cls: '' };
        const stay = tone === 'green' ? ' bg-emerald-400/[0.18]' : tone === 'red' ? ' bg-red-400/[0.18]' : ' bg-amber-400/[0.18]';
        return { key: `${col}-${f.t}`, cls: stay + (f.fresh ? ` animate-stat-flash-${tone}` : '') };
    };
    // 컴포넌트가 아니라 요소를 돌려주는 헬퍼 — 렌더 안에서 컴포넌트를 정의하면 매 렌더(매초)마다 타입이 바뀌어 셀이 전부
    // 재마운트되고 애니메이션이 매초 다시 재생된다. 요소의 key만 바꾸면 플래시가 있는 셀만, 새 틱일 때만 재마운트된다.
    const statTd = (pid: string, col: FlashCol, children: React.ReactNode) => {
        const { key, cls } = flashOf(pid, col);
        return <td key={key} className={`${statCell}${cls}`}>{children}</td>;
    };
    // [Fix 2026-08-05] "TEAM 행의 FG%/3P%/FT% 표기를 00.0%에서 .000으로" 요청 — 야구 타율식
    // 표기(선행 0 생략 + 소수 3자리). 100%(=1.000)는 애초에 "0"으로 시작 안 해서 그대로 안 잘림.
    const fmtPct3 = (made: number, att: number) => att > 0 ? (made / att).toFixed(3).replace(/^0/, '') : '-';

    return (
        <div className="flex flex-col min-h-0 shrink-0 overflow-x-auto">
            {/* [Fix 2026-08-05] "박스스코어 총 너비에 따라 스탯 컬럼 너비를 균일하게" 요청 —
                기존엔 각 <th>에 고정 px 너비(w-6/w-7/w-8/w-14/w-12)를 줬는데, table-collapse는
                콘텐츠 기준 auto 레이아웃이라 패널 폭이 바뀌어도 스탯 컬럼은 그대로고 남는/모자란
                폭이 전부 PLAYER 열로만 쏠렸다. table-fixed + colgroup 퍼센트 지정으로 바꿔서
                패널 폭이 얼마든 각 컬럼이 항상 같은 비율을 유지하게 함. FG/3P/FT는 "12-34"처럼
                두 자리-두 자리 조합이 들어가 다른 단일 숫자 컬럼보다 넓게(8%), 나머지 단일 숫자
                컬럼(P/MP/PTS/REB/AST/STL/BLK/TOV/PF)은 좁게 잡았다(P/MP 5%, 나머지 6%).
                [Fix 2026-08-05] "야투/3점이 두 자리씩(예: 10-18)이면 좁은 화면에서 줄바꿈된다" —
                화면 크기에 무관한 해결책 3종 세트: ① whitespace-nowrap(테이블 전체에 상속시켜
                모든 셀 텍스트가 줄바꿈 대신 한 줄 유지) ② min-w-[600px](table-fixed 퍼센트가
                과도하게 좁아지는 것 자체를 방지하는 바닥값) ③ 부모 div에 overflow-x-auto(그래도
                컨테이너가 600px보다 좁으면 컬럼을 찌그러뜨리는 대신 테이블 전체를 가로 스크롤). */}
            <table className={`${isPhone ? 'w-max' : 'w-full min-w-[520px]'} text-sm border-collapse table-fixed whitespace-nowrap`}>
                {isPhone ? (
                <colgroup>
                    {[160, 32, 36, 44, 44, 44, 36, 58, 58, 58].map((w, i) => <col key={i} style={{ width: w }} />)}
                </colgroup>
                ) : (
                <colgroup>
                    <col className="w-[22%]" />
                    <col className="w-[6%]" />
                    <col className="w-[6%]" />
                    <col className="w-[8%]" />
                    <col className="w-[8%]" />
                    <col className="w-[8%]" />
                    <col className="w-[6%]" />
                    <col className="w-[12%]" />
                    <col className="w-[12%]" />
                    <col className="w-[12%]" />
                </colgroup>
                )}
                <thead className="bg-slate-950 sticky top-0 z-10 border-b border-slate-800 shadow-sm">
                    <tr className="h-10 text-slate-400 text-sm font-bold">
                        <th className={`text-left font-sans ${isPhone ? 'pl-4 pr-2 sticky left-0 z-20 bg-slate-950 border-r border-slate-800' : 'px-2'}`}>{label}</th>
                        <th className="text-center px-1">P</th>
                        <th className="text-right px-1">MP</th>
                        <th className="text-right px-1.5">PTS</th>
                        <th className="text-right px-1.5">REB</th>
                        <th className="text-right px-1.5">AST</th>
                        <th className="text-right px-1.5">PF</th>
                        <th className="text-right px-1.5">FG</th>
                        <th className="text-right px-1.5">3P</th>
                        <th className="text-right px-1.5">FT</th>
                    </tr>
                </thead>
                <tbody className="bg-slate-900">
                    {groups.map(g => (
                        <React.Fragment key={g.key}>
                            {g.label && (
                                // 벤치 구역 머리줄 — 표 머리줄(thead)과 같은 높이·글자·열 라벨, 첫 칸만 팀 약어 대신 "벤치"
                                <tr className="h-10 text-slate-400 text-sm font-bold bg-slate-950 border-y border-slate-800">
                                    <th className={`text-left font-sans ${isPhone ? 'pl-4 pr-2 sticky left-0 z-20 bg-slate-950 border-r border-slate-800' : 'px-2'}`}>{g.label}</th>
                                    <th className="text-center px-1">P</th>
                                    <th className="text-right px-1">MP</th>
                                    <th className="text-right px-1.5">PTS</th>
                                    <th className="text-right px-1.5">REB</th>
                                    <th className="text-right px-1.5">AST</th>
                                    <th className="text-right px-1.5">PF</th>
                                    <th className="text-right px-1.5">FG</th>
                                    <th className="text-right px-1.5">3P</th>
                                    <th className="text-right px-1.5">FT</th>
                                </tr>
                            )}
                            {g.rows.map(p => (
                            <tr
                                key={p.playerId}
                                className={`transition-colors ${
                                    canDrag && dropId === p.playerId ? 'bg-indigo-500/20' : 'hover:bg-white/5'
                                }${canDrag ? ' cursor-grab active:cursor-grabbing' : ''}${canDrag && dragId === p.playerId ? ' opacity-50' : ''}`}
                                draggable={canDrag || undefined}
                                onDragStart={canDrag ? () => setDragId(p.playerId) : undefined}
                                onDragEnd={canDrag ? () => { setDragId(null); setDropId(null); } : undefined}
                                onDragOver={canDrag ? (e) => { if (isOpposite(dragId, p.playerId)) { e.preventDefault(); setDropId(p.playerId); } } : undefined}
                                onDragLeave={canDrag ? () => setDropId(prev => (prev === p.playerId ? null : prev)) : undefined}
                                onDrop={canDrag ? (e) => { e.preventDefault(); dropOn(p.playerId); setDragId(null); setDropId(null); } : undefined}
                            >
                                {/* [2026-10-23] 온코트 표시는 행 전체 초록 틴트 대신 이름 셀만 밝게 — 스탯 셀 플래시 색과 섞이지 않게 */}
                                <td className={`py-2 border-b border-slate-800 font-sans text-slate-200 ${isPhone
                                    ? `pl-4 pr-2 sticky left-0 z-10 border-r ${onCourtIds?.has(p.playerId) ? 'bg-[#1f2737]' : 'bg-slate-900'}`
                                    : `px-2 ${onCourtIds?.has(p.playerId) ? 'bg-white/[0.08]' : ''}`}`}>
                                    <span className="flex items-center gap-1 min-w-0">
                                        {(() => {
                                            if (!p.playerName) return <Skeleton className="h-3.5 w-24" />;
                                            const href = getPlayerHref?.(p.playerId);
                                            const info = playerById?.[p.playerId];
                                            // 스텁({id,name,position}만)엔 age가 없다 — PlayerIdentityCells와 같은 판별
                                            const card = info && (info as { age?: number }).age !== undefined ? info : null;
                                            const nameEl = href
                                                ? <Link to={href} className="truncate font-semibold hover:text-indigo-400 hover:underline">{p.playerName}</Link>
                                                : <span className="truncate font-semibold">{p.playerName}</span>;
                                            return <PlayerHoverCard player={card} teamAbbr={label} hideStats>{nameEl}</PlayerHoverCard>;
                                        })()}
                                        {conditions?.get(p.playerId) != null && (
                                            <ConditionBar value={conditions.get(p.playerId)!} showValue={false} size="xs" />
                                        )}
                                        {(() => {
                                            const s = p.recentShots;
                                            if (s && s.length >= 3 && s.slice(-3).every(Boolean)) return <span className="shrink-0">🔥</span>;
                                            if (s && s.length >= 4 && s.slice(-4).every(v => !v)) return <span className="shrink-0">❄️</span>;
                                            return null;
                                        })()}
                                    </span>
                                </td>
                                <td className="text-center py-2 px-1 border-b border-slate-800 text-slate-200 font-semibold">{p.position ?? '-'}</td>
                                <td className="text-right py-2 px-1 border-b border-slate-800 text-slate-200 font-semibold tabular-nums">{Math.round(p.mp ?? 0)}</td>
                                {statTd(p.playerId, 'pts', p.pts)}
                                {statTd(p.playerId, 'reb', p.reb)}
                                {statTd(p.playerId, 'ast', p.ast)}
                                {statTd(p.playerId, 'pf', p.pf)}
                                {statTd(p.playerId, 'fg', `${p.fgm}-${p.fga}`)}
                                {statTd(p.playerId, 'p3', `${p.p3m}-${p.p3a}`)}
                                {statTd(p.playerId, 'ft', `${p.ftm}-${p.fta}`)}
                            </tr>
                            ))}
                        </React.Fragment>
                    ))}
                </tbody>
                <tfoot>
                    <tr className="bg-slate-800/50 border-t border-slate-700 text-white font-semibold">
                        <td className={`py-2 font-sans text-sm ${isPhone ? 'pl-4 pr-2 sticky left-0 z-10 bg-[#172033] border-r border-slate-800' : 'px-2'}`}>TEAM</td>
                        <td />
                        <td />
                        <td className="text-right py-2 px-1.5 tabular-nums">{total.pts}</td>
                        <td className="text-right py-2 px-1.5 tabular-nums">{total.reb}</td>
                        <td className="text-right py-2 px-1.5 tabular-nums">{total.ast}</td>
                        <td className="text-right py-2 px-1.5 tabular-nums">{total.pf}</td>
                        <td className="text-right py-2 px-1.5 tabular-nums">{fmtPct3(total.fgm, total.fga)}</td>
                        <td className="text-right py-2 px-1.5 tabular-nums">{fmtPct3(total.p3m, total.p3a)}</td>
                        <td className="text-right py-2 px-1.5 tabular-nums">{fmtPct3(total.ftm, total.fta)}</td>
                    </tr>
                </tfoot>
            </table>
        </div>
    );
};

// ─── BoxScorePlaceholder (live 구간 — 박스스코어 비공개) ────────────────────────

const BoxScorePlaceholder: React.FC<{ label: string }> = ({ label }) => (
    <div className="flex flex-col shrink-0">
        <div className="flex items-center px-2 h-9 text-xs font-black border-b border-slate-800 bg-slate-950 text-slate-500 shadow-sm">
            {label}
        </div>
        <div className="py-10 text-center text-slate-600 text-xs ko-normal">
            박스스코어는 중계 종료 후 공개됩니다
        </div>
    </div>
);

// ─── 원정/홈 미러 블록 헬퍼 (2026-10-13, ui-audit/02-game.md 후보 1) ───────────
// 같은 마크업을 좌우 대칭으로 두 번 쓰던 곳 — side만 바꿔 정렬·순서가 뒤집힌다.

/** 종료 헤더의 팀 블록: 이름·전적 / 점수 / 승리 마커(◂▸). 원정은 우측 정렬(마커가 중앙 쪽), 홈은 좌측 정렬. */
export const FinalTeamBlock: React.FC<{
    side: 'away' | 'home';
    name: string;
    wl?: { wins: number; losses: number };
    score: number;
    won: boolean;
    onClick: () => void;
    /** 팀 호버 카드를 붙일 팀 slug — 올스타처럼 리그 팀이 아니면 생략 */
    teamId?: string;
    /** 경기 종료 시점 잔여 타임아웃 — 점수 영역 하단에 납작한 바 7개로 표시 */
    timeoutsLeft: number;
}> = ({ side, name, wl, score, won, onClick, teamId, timeoutsLeft }) => {
    const isAway = side === 'away';
    const nameBlock = (
        <div className={`flex flex-col min-w-0 gap-0.5 ${isAway ? 'items-end' : 'items-start'}`}>
            <TeamHover teamId={teamId}><span className="text-xl font-bold text-white truncate cursor-pointer hover:text-indigo-400 hover:underline" onClick={onClick}>{name}</span></TeamHover>
            {wl && <span className="text-sm text-slate-400 tabular-nums">{`${wl.wins}W ${wl.losses}L`}</span>}
            {/* 팀이름·전적 블록 아래 타임아웃 바 — 바 한 개 8px, 블록 정렬 방향(원정=우, 홈=좌)에 붙음 */}
            <TimeoutBars left={timeoutsLeft} barWidth="w-2" className="mt-1.5" />
        </div>
    );
    const scoreEl = <span className={`text-5xl font-black tracking-tight leading-none shrink-0 ${won ? 'text-white' : 'text-slate-500'}`}>{score}</span>;
    const marker = (
        <span className={`w-0 h-0 border-y-[6px] border-y-transparent shrink-0 ${isAway ? 'border-r-[7px] border-r-white' : 'border-l-[7px] border-l-white'} ${won ? '' : 'invisible'}`} />
    );
    return (
        <div className={`flex-1 min-w-0 flex items-center gap-5 ${isAway ? 'justify-end' : 'justify-start'}`}>
            {isAway ? <>{nameBlock}{scoreEl}{marker}</> : <>{marker}{scoreEl}{nameBlock}</>}
        </div>
    );
};

/** PBP 교체 행 — "약어 선수교체" 머리 + IN/OUT 두 줄. 원정은 이름→라벨(우측 정렬), 홈은 라벨→이름.
 *  [2026-11-05] 색·굵기는 utils/pbpLogStyle(IN 초록·OUT 빨강·보통 굵기), 글자 크기는 부모 줄을 따른다 */
export const SubChangeBlock: React.FC<{ side: 'away' | 'home'; abbr?: string; inPlayers: string[]; outPlayers: string[] }> = ({ side, abbr, inPlayers, outPlayers }) => {
    const isAway = side === 'away';
    const line = (players: string[], label: 'IN' | 'OUT') => {
        const names = <span>{players.join(', ')}</span>;
        const tag = <span className="shrink-0">{label}</span>;
        return (
            <div className={`flex items-baseline gap-1.5 leading-relaxed ${label === 'IN' ? PBP_SUB_COLOR.in : PBP_SUB_COLOR.out}`}>
                {isAway ? <>{names}{tag}</> : <>{tag}{names}</>}
            </div>
        );
    };
    return (
        <div className={`flex flex-col gap-0.5 ${isAway ? 'items-end' : ''}`}>
            {abbr && <div className={`leading-relaxed ${PBP_SUB_COLOR.header}`}>{abbr} 선수교체</div>}
            {line(inPlayers, 'IN')}
            {line(outPlayers, 'OUT')}
        </div>
    );
};

/** [2026-10-28] 폰 종료 헤더(§9-7, 목업 G6·G10)의 팀 칸 96 — 약어 → 로고 44 → 점수 40(패자 slate-500) → 타임아웃 바 7 → 전적.
 *  데스크톱 FinalTeamBlock과 같은 재료(TimeoutBars w-2, 승패 점수색, 팀 이름 → 로스터 이동)를 세로로 쌓은 것.
 *  연장 타임아웃 바 2칸 줄은 엔진에 연장 타임아웃이 생기면(docs/plan/timeout-system.md OT_PER_PERIOD) 이 칸 TimeoutBars 아래에 추가. */
const PhoneFinalTeamColumn: React.FC<{
    teamSlug: string;
    abbr: string;
    wl?: { wins: number; losses: number };
    score: number;
    won: boolean;
    timeoutsLeft: number;
    onClick: () => void;
}> = ({ teamSlug, abbr, wl, score, won, timeoutsLeft, onClick }) => (
    <div className="w-24 shrink-0 flex flex-col items-center gap-1">
        <button type="button" onClick={onClick} className="flex flex-col items-center gap-1 active:opacity-70">
            <span className="text-[15px] leading-[18px] font-black text-slate-300 tracking-wide">{abbr}</span>
            <TeamLogo teamId={teamSlug} teamName={abbr} size="custom" className="h-11 w-11" shadow={false} />
        </button>
        <span className={`mt-0.5 text-[40px] leading-10 font-black tracking-tighter tabular-nums ${won ? 'text-white' : 'text-slate-500'}`}>{score}</span>
        <TimeoutBars left={timeoutsLeft} barWidth="w-2" className="mt-0.5" />
        {wl && <span className="text-[11px] leading-[14px] text-slate-400 tabular-nums">{`${wl.wins}W ${wl.losses}L`}</span>}
    </div>
);

/** 종료 결과 페이지 섹션 탭(데스크톱 헤더 아래 · 폰 sticky 공용) */
export const RESULT_TABS = [
    { id: 'box', label: '박스스코어' },
    { id: 'insights', label: '인사이트' },
    { id: 'pbp', label: '경기 기록' },
    { id: 'team', label: '팀 기록' },
    { id: 'shotchart', label: '샷차트' },
    { id: 'rotation', label: '로테이션' },
    { id: 'onoff', label: '온오프' },
];

/**
 * [2026-11-17] 경기 화면의 본문 스크롤 영역(스코어 헤더·탭 아래).
 * 푸터 자리가 있는 셸(멀티세션 데스크톱, components/common/footerSlot.tsx): 본문 내용 맨 끝에 글로벌 푸터를 이어 붙인다
 *   — 본문을 다 내리면 바로 아래에 푸터가 나온다(사용자 지시). 스크롤 상자는 여백 없는 flex-col, 내용은 여백(className)을 가진
 *   안쪽 상자(grow shrink-0 = 자기 높이 유지 + 남는 높이 채움), 푸터는 mt-auto라 내용이 짧으면 바닥에 붙는다.
 *   이 화면이 푸터를 직접 그리는 동안 셸(MultiSeasonLayout)은 자기 푸터를 숨긴다.
 * 그 밖(폰·태블릿): 예전과 같은 한 겹 구조(className이 스크롤 상자에 그대로 붙는다) — 동작 변화 없음.
 */
const BodyScroll = React.forwardRef<HTMLDivElement, { className?: string; children: React.ReactNode }>(
    ({ className = '', children }, ref) => {
        const hasFooter = useHasFooterSlot();
        return hasFooter ? (
            <div ref={ref} className="flex-1 min-h-0 overflow-y-auto custom-scrollbar-hide flex flex-col">
                <div className={`grow shrink-0 ${className}`}>{children}</div>
                <FooterSlot />
            </div>
        ) : (
            <div ref={ref} className={`flex-1 min-h-0 overflow-y-auto custom-scrollbar-hide ${className}`}>{children}</div>
        );
    },
);
BodyScroll.displayName = 'BodyScroll';

/** 종료 결과 페이지의 섹션(박스스코어/인사이트/…) — 스크롤스파이 ref + 제목 바. 6개 섹션이 같은 래퍼 3줄을 복붙하던 것. */
export const ResultSection: React.FC<{
    sectionKey: string;
    title: string;
    sectionRefs: React.MutableRefObject<Record<string, HTMLElement | null>>;
    className?: string;
    /** [2026-10-28] 폰 = 탭별 독립 화면 — activeKey와 같은 섹션만 렌더하고 제목 바(탭 라벨과 중복)는 생략 */
    tabMode?: boolean;
    activeKey?: string;
    children: React.ReactNode;
}> = ({ sectionKey, title, sectionRefs, className = '', tabMode = false, activeKey, children }) => {
    if (tabMode && activeKey !== sectionKey) return null;
    return (
        <section ref={el => { sectionRefs.current[sectionKey] = el; }} data-section={sectionKey} className={`${tabMode ? 'pb-6' : `border-t border-slate-800 ${className}`}`}>
            {!tabMode && (
                <div className="bg-slate-800 border-t border-slate-600 px-6 py-3">
                    <h3 className="text-sm font-bold text-white">{title}</h3>
                </div>
            )}
            {children}
        </section>
    );
};

// ─── TeamStatsCompare ─────────────────────────────────────────────────────────

const TEAM_STAT_ROWS = [
    { key: 'pts',   label: 'PTS', fmt: (v: number) => String(v)      },
    { key: 'fgm',   label: 'FGM', fmt: (v: number) => String(v)      },
    { key: 'fga',   label: 'FGA', fmt: (v: number) => String(v)      },
    { key: 'fgPct', label: 'FG%', fmt: (v: number) => v.toFixed(1)   },
    { key: 'p3m',   label: '3PM', fmt: (v: number) => String(v)      },
    { key: 'p3a',   label: '3PA', fmt: (v: number) => String(v)      },
    { key: 'p3Pct', label: '3P%', fmt: (v: number) => v.toFixed(1)   },
    { key: 'ftm',   label: 'FTM', fmt: (v: number) => String(v)      },
    { key: 'fta',   label: 'FTA', fmt: (v: number) => String(v)      },
    { key: 'ftPct', label: 'FT%', fmt: (v: number) => v.toFixed(1)   },
    { key: 'oreb',  label: 'OREB', fmt: (v: number) => String(v)     },
    { key: 'reb',   label: 'REB', fmt: (v: number) => String(v)      },
    { key: 'ast',   label: 'AST', fmt: (v: number) => String(v)      },
    { key: 'stl',   label: 'STL', fmt: (v: number) => String(v)      },
    { key: 'tov',   label: 'TOV', fmt: (v: number) => String(v)      },
    { key: 'blk',   label: 'BLK', fmt: (v: number) => String(v)      },
    { key: 'pf',    label: 'PF',  fmt: (v: number) => String(v)      },
] as const;

// [2026-11-05] 팀 미스크 득점 4종 — PF 아래에 이어붙임. 값이 없는 경기(구버전·team_misc 없음)는 misc=null로 행 자체를 숨긴다.
const TEAM_MISC_ROWS = [
    { key: 'potv', label: 'POTV', fmt: (v: number) => String(v) },
    { key: 'fbps', label: 'FBPS', fmt: (v: number) => String(v) },
    { key: 'pitp', label: 'PITP', fmt: (v: number) => String(v) },
    { key: 'spts', label: 'SPTS', fmt: (v: number) => String(v) },
] as const;

/** 박스 틱 m(공격팀 기준 [potv, fbps, pitp, spts])을 elapsed(리플레이 ms)까지 팀별로 누적 — buildLiveBox와 같은 공개 기준. m이 하나도 없는 구버전 경기는 null. */
export function buildLiveMisc(timeline: BoxTick[], elapsed: number): { home: number[]; away: number[] } | null {
    if (!timeline.some(t => t.m)) return null;
    const out = { home: [0, 0, 0, 0], away: [0, 0, 0, 0] };
    for (const tick of timeline) {
        const replayMs = (tick.t / TOTAL_GAME_SECONDS) * getReplayDurationMs();
        if (replayMs > elapsed) break;
        if (!tick.m || !tick.off) continue;
        const side = out[tick.off];
        for (let i = 0; i < 4; i++) side[i] += tick.m[i];
    }
    return out;
}

export const TeamStatsCompare: React.FC<{
    home:      TeamStats;
    away:      TeamStats;
    homeBox:   PlayerBoxScore[];
    awayBox:   PlayerBoxScore[];
    homeColor: string;
    awayColor: string;
    /** [2026-10-23] panel(기본) = 사이드 카드용 작은 글자(text-[10px])·자체 "팀 스탯" 캡션·border-t. card = 팀 스탯 탭 카드 본문용 — 캡션/상단선 없이 text-sm·굵은 막대 */
    variant?:  'panel' | 'card';
    /** [2026-11-05] 팀 미스크 득점(POTV/FBPS/PITP/SPTS) — 없으면 4행을 그리지 않는다 */
    misc?:     { home: number[]; away: number[] } | null;
}> = ({ home, away, homeBox, awayBox, homeColor, awayColor, variant = 'panel', misc = null }) => {
    const card = variant === 'card';
    const derived = useMemo(() => {
        const sum = (box: PlayerBoxScore[], fn: (p: PlayerBoxScore) => number) => box.reduce((s, p) => s + fn(p), 0);
        const mk = (s: TeamStats, box: PlayerBoxScore[], m: number[] | null): Record<string, number> => ({
            pts:   s.pts,
            fgm:   s.fgm,
            fga:   s.fga,
            fgPct: s.fga > 0 ? (s.fgm / s.fga) * 100 : 0,
            p3m:   s.p3m,
            p3a:   s.p3a,
            p3Pct: s.p3a > 0 ? (s.p3m / s.p3a) * 100 : 0,
            ftm:   s.ftm,
            fta:   s.fta,
            ftPct: s.fta > 0 ? (s.ftm / s.fta) * 100 : 0,
            oreb:  sum(box, p => p.offReb),
            reb:   sum(box, p => p.reb),
            ast:   sum(box, p => p.ast),
            stl:   sum(box, p => p.stl),
            tov:   s.tov,
            blk:   s.blk,
            pf:    s.pf,
            ...(m ? { potv: m[0], fbps: m[1], pitp: m[2], spts: m[3] } : {}),
        });
        return { home: mk(home, homeBox, misc?.home ?? null), away: mk(away, awayBox, misc?.away ?? null) };
    }, [home, away, homeBox, awayBox, misc]);
    const rows: ReadonlyArray<{ key: string; label: string; fmt: (v: number) => string }> = misc ? [...TEAM_STAT_ROWS, ...TEAM_MISC_ROWS] : TEAM_STAT_ROWS;

    return (
        <div className={card ? 'px-4 py-3' : 'shrink-0 px-3 py-2 border-t border-slate-800'}>
            {!card && <p className="text-[10px] text-slate-500 font-semibold mb-1.5">팀 스탯</p>}
            <div className={`flex flex-col ${card ? 'gap-2' : 'gap-1'}`}>
                {rows.map(({ key, label, fmt }) => {
                    const h = derived.home[key];
                    const a = derived.away[key];
                    const total = h + a;
                    const hPct  = total > 0 ? (h / total) * 100 : 50;
                    const aPct  = total > 0 ? (a / total) * 100 : 50;
                    const bothZero = h === 0 && a === 0;
                    return (
                        <div key={key} className={`grid items-center ${card ? 'grid-cols-[1fr_44px_48px_44px_1fr] gap-2' : 'grid-cols-[1fr_30px_36px_30px_1fr] gap-1'}`}>
                            {/* [2026-10-23 perf] width 트랜지션 → transform scaleX. width는 레이아웃 속성이라 포제션마다 막대 7~8개가
                                300ms 동안 매 프레임 레이아웃(객체 4,300개)+전체 뷰포트 페인트를 유발했다(트레이스: Paint 134회 710ms).
                                scaleX는 컴포지터에서만 돌아 레이아웃·페인트 없음. 원정은 오른쪽 기준(origin-right), 홈은 왼쪽 기준. */}
                            <div className={`${card ? 'h-3' : 'h-2.5'} rounded-sm overflow-hidden ${card ? 'bg-slate-800' : 'bg-slate-900'}`}>
                                {!bothZero && <div className="w-full h-full rounded-sm origin-right transition-transform duration-300" style={{ transform: `scaleX(${aPct / 100})`, backgroundColor: awayColor }} />}
                            </div>
                            <span className={`${card ? 'text-sm' : 'text-[10px]'} tabular-nums text-right text-white ${a > h ? 'font-bold' : ''}`}>{fmt(a)}</span>
                            <span className={`${card ? 'text-sm' : 'text-xs'} font-bold text-slate-500 text-center`}>{label}</span>
                            <span className={`${card ? 'text-sm' : 'text-[10px]'} tabular-nums text-left text-white ${h > a ? 'font-bold' : ''}`}>{fmt(h)}</span>
                            <div className={`${card ? 'h-3' : 'h-2.5'} rounded-sm overflow-hidden ${card ? 'bg-slate-800' : 'bg-slate-900'}`}>
                                {!bothZero && <div className="w-full h-full rounded-sm origin-left transition-transform duration-300" style={{ transform: `scaleX(${hPct / 100})`, backgroundColor: homeColor }} />}
                            </div>
                        </div>
                    );
                })}
            </div>
        </div>
    );
};

// ─── GameInsightsPanel ────────────────────────────────────────────────────────
// ORTG/DRTG/NRTG/Pace/AVG POSS. + 마진·승률 통합 차트("인사이트" 탭, 종료된 경기 전용).
// 포제션 추정은 표준 근사식(POSS ≈ FGA − OREB + TOV + 0.4×FTA)을 그대로 쓰고, 시간 계산은
// 이 파일 전역에서 이미 쓰는 toGameSeconds()와 동일하게 "쿼터(연장 포함) = 12분"으로 단순화한다
// (연장을 5분으로 정확히 계산하면 toGameSeconds 기반 이벤트 타임스탬프와 스케일이 어긋남).

interface InsightsStat {
    ortg: number;
    drtg: number;
    nrtg: number;
    avgPossSec: number;
}

// 포제션 툴팁에 쓰는 구조화된 플레이 상세 한 건 — PBP 문장이 아니라 boxTimeline(BoxTick.d)의
// 실제 카운팅 스탯 변화분에서 뽑아낸 값(득점/자유투/어시스트/리바운드/스틸/블락/턴오버).
// teamAbbr은 어느 팀 선수의 플레이인지 구분하기 위한 팀 약어(선수명 옆 괄호 표시용).
// attempts는 'ft'(자유투) 전용 — value=성공 수, attempts=시도 수로 "M/A" 형태로 보여준다.
type PlayDetail = { kind: 'pts' | 'ast' | 'reb' | 'stl' | 'blk' | 'tov' | 'ft'; playerName: string; teamAbbr: string; value?: number; attempts?: number };

// 팀별 포제션 연속 막대의 세그먼트 한 조각. filler=상대팀 차례(투명), 그 외는 이 팀 자신의
// 포제션/타임아웃 결과. durationSec/endSec은 호버 툴팁에서 "몇 초짜리 포제션이 몇 쿼터
// 몇 분에 끝났는지" 보여주기 위한 값. plays는 그 포제션 동안 있었던 구조화된 플레이 상세
// (미스→오펜스 리바운드→풋백 성공처럼 한 포제션에 여러 플레이가 있을 수 있어 배열).
type SegmentPiece = {
    widthPct: number;
    kind: 'scoring' | 'nonScoring' | 'turnover' | 'timeout' | 'filler';
    durationSec: number;
    endSec: number;
    plays: PlayDetail[];
};

function estimatePossessions(s: TeamStats, oreb: number): number {
    return Math.max(1, s.fga - oreb + s.tov + 0.4 * s.fta);
}

// toGameSeconds()의 역변환 — 마우스 x 위치(경과초)를 "Q{n} {mm:ss}" 형태로 되돌린다.
// [2026-10-26] toGameSeconds와 같이 연장 = 5분(정규 2880초 이후 300초씩). maxQuarter = 4 + 실제 연장 수.
function secondsToClock(elapsedSec: number, maxQuarter: number): { quarter: number; clock: string } {
    let q = elapsedSec < 2880 ? Math.floor(elapsedSec / 720) + 1 : 5 + Math.floor((elapsedSec - 2880) / 300);
    q = Math.min(maxQuarter, Math.max(1, q));
    const remaining = Math.max(0, Math.min(periodLengthSec(q), periodStartSec(q) + periodLengthSec(q) - elapsedSec));
    return { quarter: q, clock: formatTime(remaining) };
}

// 포제션 막대의 팀명 라벨 칸 폭 — 마진/승률 차트, 쿼터 라벨 행에도 동일하게 적용해
// 세 요소의 시간축(0~100%) 시작점을 픽셀 단위로 맞춘다(TeamPossessionRow 주석 참조).
const GUTTER_W = 'w-9';

// 무득점 포제션이 전체 포제션의 대다수를 차지해 폭 비례 막대에서 회색이 사실상 배경처럼
// 깔려 보이는 문제가 있어, 무득점 포제션/상대팀 차례(filler)는 색을 채우지 않고(투명)
// 득점/턴오버/타임아웃만 도드라지게 한다.
const SEGMENT_COLOR: Record<SegmentPiece['kind'], string> = {
    scoring: 'bg-emerald-400',
    nonScoring: '',
    turnover: 'bg-red-400',
    timeout: 'bg-white',
    filler: '',
};
const OUTCOME_LABEL: Record<'scoring' | 'nonScoring' | 'turnover' | 'timeout', string> = {
    scoring: '득점 포제션',
    nonScoring: '무득점 포제션',
    turnover: '턴오버',
    timeout: '타임아웃',
};
// 툴팁의 플레이 상세 뱃지(득점/자유투/어시스트/리바운드/스틸/블락/턴오버) 아이콘·라벨·색상.
const PLAY_DETAIL_META: Record<PlayDetail['kind'], { icon: string; label: string; color: string }> = {
    pts: { icon: '🏀', label: '득점', color: 'text-emerald-400' },
    ft: { icon: '🎯', label: '자유투', color: 'text-teal-400' },
    ast: { icon: '🤝', label: '어시스트', color: 'text-sky-400' },
    reb: { icon: '⬆️', label: '리바운드', color: 'text-slate-300' },
    stl: { icon: '🖐️', label: '스틸', color: 'text-amber-400' },
    blk: { icon: '🚫', label: '블락', color: 'text-purple-400' },
    tov: { icon: '❌', label: '턴오버', color: 'text-red-400' },
};
// 한 포제션 안의 여러 플레이가 boxTimeline의 Object 키 순서(실제 사건 순서와 무관)로 뒤섞여
// "블락/리바운드/어시스트/득점"이 의미 없이 나열되는 문제 — "수비(블락/스틸) → 리바운드 →
// 어시스트 → 자유투 → 결과(득점/턴오버)" 순서로 항상 재정렬해 그 포제션의 서사를 읽을 수 있게 한다.
const PLAY_KIND_ORDER: Record<PlayDetail['kind'], number> = { blk: 0, stl: 1, reb: 2, ast: 3, ft: 4, tov: 5, pts: 6 };

// 팀별 연속 막대 — 팀명을 막대 위에 겹쳐 표시했더니 게임 초반 세그먼트(0% 지점 근처)와 색이
// 겹쳐 지저분해 보였다. 팀명을 막대 바깥 고정폭 칸으로 분리해 절대 겹치지 않게 한다(막대
// 자체의 시간축은 이 칸만큼 살짝 안쪽에서 시작 — 위 차트와의 완전한 픽셀 정렬보다 가독성을
// 우선). 각 틱(상대팀 차례/무득점 포제션 제외)에 호버하면 쿼터/시계 + 결과 + 길이 + 플레이
// 상세를 보여주는 툴팁을 띄운다.
// [2026-08-03] 이 컴포넌트를 GameInsightsPanel 렌더 함수 "안"에 정의했더니, 부모가 재렌더될
// 때마다 매번 새 컴포넌트 타입이 되어 React가 이전 인스턴스를 unmount→새로 mount — 호버
// 중이던 useState(hoverIdx)가 초기화되며 "마우스가 안 나갔는데 툴팁이 사라지는" 버그의
// 원인이었다. 모듈 최상위로 끌어올려 컴포넌트 아이덴티티를 고정해서 해결.
const TeamPossessionRow: React.FC<{
    label: string;
    segments: SegmentPiece[];
    maxQuarter: number;
    /** 툴팁을 막대 위/아래 중 어디에 띄울지 — 원정 행(헤더 바로 아래)은 아래쪽으로 띄워야
     *  상단 고정 헤더에 잘리지 않고, 홈 행(패널 하단 근처)은 위쪽으로 띄운다. */
    tooltipDirection: 'up' | 'down';
}> = ({ label, segments, maxQuarter, tooltipDirection }) => {
    const [hoverIdx, setHoverIdx] = useState<number | null>(null);
    let cum = 0;
    const positioned = segments.map(s => {
        const startPct = cum;
        cum += s.widthPct;
        return { ...s, startPct };
    });
    const hovered = hoverIdx != null ? positioned[hoverIdx] : null;

    return (
        // [2026-08-03] 팀명 라벨을 막대 위 오버레이로 얹었더니, 막대는 컨테이너 전체 폭(0~100%)을
        // 쓰는데 위/아래의 마진·승률 차트와 쿼터 라벨 행은 그 라벨 폭만큼의 여백이 없어 시간축
        // 시작점이 서로 어긋나 보였다("차트에는 변동이 있는데 막대엔 안 보인다"는 지적의 원인) —
        // 라벨을 다시 막대 바깥 고정폭 칸(GUTTER_W)으로 분리하고, 차트/쿼터 라벨 행에도 동일한
        // 폭의 여백을 줘서 세 요소의 시간축 시작점을 픽셀 단위로 맞춘다.
        <div className="flex items-center gap-2 w-full">
            <span className={`${GUTTER_W} shrink-0 text-[13px] font-black text-slate-300 truncate`}>{label}</span>
            <div className="relative flex-1 h-3 flex">
                {positioned.map((s, i) => (s.kind === 'filler' || s.kind === 'nonScoring') ? (
                    <div key={i} className="h-full" style={{ width: `${s.widthPct}%` }} />
                ) : (
                    <div
                        key={i}
                        className={`h-full cursor-default ${SEGMENT_COLOR[s.kind]}`}
                        style={{ width: `${s.widthPct}%` }}
                        onMouseEnter={() => setHoverIdx(i)}
                        onMouseLeave={() => setHoverIdx(prev => (prev === i ? null : prev))}
                    />
                ))}
                {hovered && (() => {
                    const { quarter, clock } = secondsToClock(hovered.endSec, maxQuarter);
                    return (
                        <div
                            className={`absolute -translate-x-1/2 bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 pointer-events-none shadow-lg z-20 max-w-[240px] ${
                                tooltipDirection === 'up' ? 'bottom-full mb-1.5' : 'top-full mt-1.5'
                            }`}
                            style={{ left: `${Math.min(96, Math.max(4, hovered.startPct + hovered.widthPct / 2))}%` }}
                        >
                            <p className="text-[10px] font-bold text-slate-400 whitespace-nowrap">{periodShortLabel(quarter)} {clock}</p>
                            <p className="text-[11px] font-black text-white whitespace-nowrap">
                                {OUTCOME_LABEL[hovered.kind as 'scoring' | 'nonScoring' | 'turnover' | 'timeout']} · {hovered.durationSec.toFixed(0)}초
                            </p>
                            {hovered.plays.length > 0 && (
                                <div className="mt-1 pt-1 border-t border-slate-700 flex flex-col gap-1">
                                    {hovered.plays.map((p, i) => {
                                        const meta = PLAY_DETAIL_META[p.kind];
                                        return (
                                            <div key={i} className="flex items-center gap-1.5 text-[10px] font-bold whitespace-nowrap">
                                                <span>{meta.icon}</span>
                                                <span className={meta.color}>{meta.label}</span>
                                                <span className="text-white">{p.playerName}</span>
                                                <span className="text-slate-500">({p.teamAbbr})</span>
                                                {p.kind === 'ft'
                                                    ? <span className="text-slate-400">{p.value ?? 0}/{p.attempts ?? 0}</span>
                                                    : (p.value != null && <span className="text-slate-400">+{p.value}</span>)}
                                            </div>
                                        );
                                    })}
                                </div>
                            )}
                        </div>
                    );
                })()}
            </div>
        </div>
    );
};

export const GameInsightsPanel: React.FC<{
    allLogs:     PbpLog[];
    homeTeamId:  string;
    homeStats:   TeamStats;
    awayStats:   TeamStats;
    homeOreb:    number;
    awayOreb:    number;
    maxQuarter:  number;
    homeColor:   string;
    awayColor:   string;
    homeAbbr:    string;
    awayAbbr:    string;
    /** 포제션 툴팁의 득점/어시스트/리바운드/스틸/블락/턴오버 상세용 — 없으면(구버전 저장 데이터) 상세 없이 표시 */
    boxTimeline?: BoxTick[];
    homeBox:     PlayerBoxScore[];
    awayBox:     PlayerBoxScore[];
}> = ({ allLogs, homeTeamId, homeStats, awayStats, homeOreb, awayOreb, maxQuarter, homeColor, awayColor, homeAbbr, awayAbbr, boxTimeline, homeBox, awayBox }) => {
    // [2026-10-26] 정규 48분 + 연장 5분씩 (maxQuarter = 4 + 연장 수). 피리어드 경계·라벨 위치도 실제 길이로.
    const totalMinutes = 48 + 5 * Math.max(0, maxQuarter - 4);
    const periodStartMin = (q: number) => periodStartSec(q) / 60;
    const periodMidMin   = (q: number) => (periodStartSec(q) + periodLengthSec(q) / 2) / 60;
    /** 그 시점에 경기가 끝나는 분 — 정규시간 48, 연장 k 중이면 48 + 5k (승률 계산의 남은 시간 기준) */
    const gameEndMinAt = (elapsedMin: number) => (elapsedMin < 48 ? 48 : Math.min(totalMinutes, 48 + 5 * Math.max(1, Math.ceil((elapsedMin - 48) / 5))));

    // playerId → 이름+소속 팀 약어 (플레이 상세에서 "선수명 (팀약어)"로 표시해 어느 팀 플레이인지 구분)
    const playerInfoMap = useMemo(() => {
        const map = new Map<string, { name: string; teamAbbr: string }>();
        for (const p of homeBox) map.set(p.playerId, { name: p.playerName, teamAbbr: homeAbbr });
        for (const p of awayBox) map.set(p.playerId, { name: p.playerName, teamAbbr: awayAbbr });
        return map;
    }, [homeBox, awayBox, homeAbbr, awayAbbr]);

    const { home, away }: { home: InsightsStat; away: InsightsStat } = useMemo(() => {
        const homePoss = estimatePossessions(homeStats, homeOreb);
        const awayPoss = estimatePossessions(awayStats, awayOreb);
        const avgPoss  = (homePoss + awayPoss) / 2;
        const homeORTG = avgPoss > 0 ? (homeStats.pts / avgPoss) * 100 : 0;
        const awayORTG = avgPoss > 0 ? (awayStats.pts / avgPoss) * 100 : 0;

        // 포제션 평균 길이(초) — isPossessionEnd 이벤트 타임스탬프 간격을 실측해 팀별로
        // 정확히 구한다. 턴오버가 잦은 팀은 짧아지고 오펜스 리바운드로 길게 끄는 팀은 길어지는
        // 실제 차이가 그대로 반영되므로 홈/원정 값이 서로 달라야 정상이다(똑같이 나오면 그건
        // 근사식 폴백 중이라는 뜻). isPossessionEnd가 없는 구버전 저장 데이터만 팀별 구분 없이
        // 양팀 합산 포제션 수 기준 근사식(24초 샷클락을 넘지 않는 합리적 단일값)으로 폴백한다.
        let lastEnd = 0;
        const homeDurations: number[] = [];
        const awayDurations: number[] = [];
        for (const log of allLogs) {
            if (!log.isPossessionEnd || !log.possessionOutcome) continue;
            const t = toGameSeconds(log);
            const duration = t - lastEnd;
            if (duration > 0) {
                const possTeamId = log.possessionTeamId ?? log.teamId;
                (possTeamId === homeTeamId ? homeDurations : awayDurations).push(duration);
            }
            lastEnd = t;
        }
        const avg = (arr: number[]) => arr.reduce((a, b) => a + b, 0) / arr.length;
        const hasRealDurations = homeDurations.length > 0 && awayDurations.length > 0;
        const fallbackAvgPossSec = (homePoss + awayPoss) > 0 ? (totalMinutes * 60) / (homePoss + awayPoss) : 0;
        const homeAvgPossSec = hasRealDurations ? avg(homeDurations) : fallbackAvgPossSec;
        const awayAvgPossSec = hasRealDurations ? avg(awayDurations) : fallbackAvgPossSec;

        return {
            home: { ortg: homeORTG, drtg: awayORTG, nrtg: homeORTG - awayORTG, avgPossSec: homeAvgPossSec },
            away: { ortg: awayORTG, drtg: homeORTG, nrtg: awayORTG - homeORTG, avgPossSec: awayAvgPossSec },
        };
    }, [homeStats, awayStats, homeOreb, awayOreb, totalMinutes, allLogs, homeTeamId]);

    // 득점/자유투가 실제로 발생한 시점(경과초)마다의 누적 스코어 — 분 단위로 스냅샷을 뜨면
    // 한 분 안에서 일어나는 여러 득점이 한 점으로 뭉개져 참고 예시보다 변동이 훨씬 완만해 보이는
    // 문제가 있었다. 실제 득점 이벤트 하나하나를 데이터 포인트로 써서 그래프 해상도를 실제
    // 포제션 단위까지 끌어올린다(호버 툴팁도 동일 배열을 조회용으로 재사용).
    const scoreEvents = useMemo(() => {
        const evs: { elapsedSec: number; hScore: number; aScore: number }[] = [{ elapsedSec: 0, hScore: 0, aScore: 0 }];
        let hScore = 0, aScore = 0;
        for (const log of allLogs) {
            if (log.type === 'score' || log.type === 'freethrow') {
                const p = log.points ?? 0;
                if (log.teamId === homeTeamId) hScore += p; else aScore += p;
                const elapsedSec = toGameSeconds(log);
                const lastEv = evs[evs.length - 1];
                // 자유투 연속 시도처럼 같은 순간(게임 시계가 안 흐르는 구간)에 점수가 여러 번
                // 바뀌는 경우, 각각을 별도 스텝으로 찍으면 실제로는 한 포제션의 결과인데
                // 계단이 여러 번 겹쳐 필요 이상으로 뾰족해 보인다 — 같은 경과초는 한 포인트로 합친다.
                if (lastEv.elapsedSec === elapsedSec) {
                    lastEv.hScore = hScore;
                    lastEv.aScore = aScore;
                } else {
                    evs.push({ elapsedSec, hScore, aScore });
                }
            }
        }
        return evs;
    }, [allLogs, homeTeamId]);

    // scoreEvents를 그대로 차트 포인트로 사용 — 마지막 득점 이후 경기 종료 시점까지는
    // 라인을 오른쪽 끝(totalMinutes)까지 그대로 이어주는 마무리 포인트를 하나 추가한다.
    const chartPoints = useMemo(() => {
        const pts = scoreEvents.map(ev => {
            const elapsedMin = ev.elapsedSec / 60;
            return { elapsedMin, margin: ev.hScore - ev.aScore, wp: calculateWinProbability(ev.hScore, ev.aScore, elapsedMin, gameEndMinAt(elapsedMin)) };
        });
        const last = scoreEvents[scoreEvents.length - 1];
        if (last && last.elapsedSec / 60 < totalMinutes) {
            pts.push({ elapsedMin: totalMinutes, margin: last.hScore - last.aScore, wp: calculateWinProbability(last.hScore, last.aScore, totalMinutes, totalMinutes) });
        }
        return pts;
    }, [scoreEvents, totalMinutes]);

    // 포제션 단위 연속 막대(득점/무득점/턴오버/타임아웃) — isPossessionEnd/possessionOutcome이
    // 있는 구간(2026-08-02 이후 시뮬레이션된 경기)에서만 채워진다. 구버전 저장 데이터는 이
    // 필드가 아예 없어서 자연스럽게 빈 배열이 되고, 아래 렌더링에서 행 자체를 안 그린다
    // (소급 적용 없음). 각 세그먼트 폭은 실제 포제션 길이(초) 비율 — 이전엔 각 이벤트를 한
    // 시점(frac)의 점으로만 찍어서 포제션 사이 여백이 그대로 드러나 듬성듬성해 보였다.
    // 팀별로 독립된 막대를 만들되(원정/홈 구분), 시간축은 위 차트와 계속 일치해야 하므로
    // "상대팀 차례"인 구간도 필러(투명) 세그먼트로 채워 넣어 막대 전체 폭 = 전체 게임 시간이
    // 되도록 한다. 타임아웃은 실제 지속시간이 거의 0이라 최소 폭을 강제로 부여해 막대 흐름
    // 안의 일부 구간처럼(슬라이더 핸들처럼 튀어나오지 않게) 자연스럽게 끼워 넣는다.
    // homeTeamId만 prop으로 있고 awayTeamId는 없어서, "이 로그가 isHome 행 소유인가"는
    // teamId === homeTeamId 여부의 참/역으로 판단한다(경기엔 두 팀뿐이므로 충분).
    // [Simplify 2026-08-05] 기존엔 buildTeamSegments(true)/buildTeamSegments(false)를 각각
    // useMemo로 따로 호출해서 allLogs·boxTimeline을 통째로 두 번 순회했음(팀별 ownTeam 여부만
    // 다를 뿐, boxTimeline tick에서 뽑는 details는 팀 필터링이 없어 두 번 다 동일한 값을
    // 계산해서 버림). 한 번의 순회에서 home/away 세그먼트를 동시에 쌓도록 병합.
    const teamSegments = useMemo(() => {
        const totalSec = totalMinutes * 60;
        if (totalSec <= 0) return { home: [] as SegmentPiece[], away: [] as SegmentPiece[] };
        const home: SegmentPiece[] = [];
        const away: SegmentPiece[] = [];
        const ticks = boxTimeline ?? [];
        let lastEnd = 0;
        let tickCursor = 0; // boxTimeline은 시간순으로 쌓이므로 포인터로 같이 순회

        for (const log of allLogs) {
            let kind: 'scoring' | 'nonScoring' | 'turnover' | 'timeout' | null = null;
            let homeOwnTeam = false;
            if (log.type === 'timeout') {
                kind = 'timeout';
                homeOwnTeam = log.teamId === homeTeamId;
            } else if (log.isPossessionEnd && log.possessionOutcome) {
                kind = log.possessionOutcome;
                homeOwnTeam = (log.possessionTeamId ?? log.teamId) === homeTeamId;
            }
            if (!kind) continue;
            const awayOwnTeam = !homeOwnTeam;

            const t = toGameSeconds(log);
            const duration = t - lastEnd;

            // boxTimeline(BoxTick.d)에서 이 구간(lastEnd, t] 안에 든 포제션들의 실제 카운팅
            // 스탯 변화분을 구조화된 플레이 상세로 뽑는다 — PBP 문장 대신 득점/자유투/어시스트/
            // 리바운드/스틸/블락/턴오버만. boxTimeline이 없는(구버전 저장 데이터) 경기는
            // ticks가 빈 배열이라 details도 자연스럽게 비게 된다. 팀 구분 없이 한 번만 계산해서
            // home/away 양쪽에서 재사용(어차피 소유팀 쪽에만 저장되므로 계산 자체는 공용).
            const details: PlayDetail[] = [];
            while (tickCursor < ticks.length && ticks[tickCursor].t <= t) {
                const tick = ticks[tickCursor];
                if (tick.t > lastEnd) {
                    for (const [playerId, delta] of Object.entries(tick.d)) {
                        const info = playerInfoMap.get(playerId) ?? { name: '?', teamAbbr: '' };
                        const { name, teamAbbr } = info;
                        if (delta.pts) details.push({ kind: 'pts', playerName: name, teamAbbr, value: delta.pts });
                        // 자유투는 성공(pts)/실패 여부와 무관하게 시도(fta)가 있으면 별도로 표시 —
                        // 필드골 득점과 구분해서 "자유투를 몇 개 중 몇 개 넣었는지" 볼 수 있게 한다.
                        if (delta.fta) details.push({ kind: 'ft', playerName: name, teamAbbr, value: delta.ftm ?? 0, attempts: delta.fta });
                        if (delta.ast) details.push({ kind: 'ast', playerName: name, teamAbbr });
                        if ((delta.reb ?? 0) + (delta.offReb ?? 0) > 0) details.push({ kind: 'reb', playerName: name, teamAbbr });
                        if (delta.stl) details.push({ kind: 'stl', playerName: name, teamAbbr });
                        if (delta.blk) details.push({ kind: 'blk', playerName: name, teamAbbr });
                        if (delta.tov) details.push({ kind: 'tov', playerName: name, teamAbbr });
                    }
                }
                tickCursor++;
            }
            // boxTimeline의 원본 순서는 Object 키 순서일 뿐 실제 사건 순서가 아니라, 항상
            // "수비(블락/스틸) → 리바운드 → 어시스트 → 결과(득점/턴오버)" 순으로 재정렬한다.
            details.sort((a, b) => PLAY_KIND_ORDER[a.kind] - PLAY_KIND_ORDER[b.kind]);

            if (duration > 0) {
                // 짧은 득점/턴오버/타임아웃 포제션은 실제 길이 그대로 폭을 주면 몇 픽셀짜리
                // 슬리버가 돼서 호버 히트박스가 거의 안 잡힌다(툴팁 띄우기 힘들다는 피드백).
                // 시각적 폭(hover 대상)에만 최소값을 보장하고, 실제 길이(durationSec)는 안 건드림.
                let homeVisualDuration = duration;
                if (homeOwnTeam && (kind === 'timeout' || kind === 'scoring' || kind === 'turnover')) {
                    homeVisualDuration = Math.max(duration, totalSec * 0.006);
                }
                home.push({
                    widthPct: (homeVisualDuration / totalSec) * 100,
                    kind: homeOwnTeam ? kind : 'filler',
                    durationSec: duration,
                    endSec: t,
                    plays: homeOwnTeam ? details : [],
                });

                let awayVisualDuration = duration;
                if (awayOwnTeam && (kind === 'timeout' || kind === 'scoring' || kind === 'turnover')) {
                    awayVisualDuration = Math.max(duration, totalSec * 0.006);
                }
                away.push({
                    widthPct: (awayVisualDuration / totalSec) * 100,
                    kind: awayOwnTeam ? kind : 'filler',
                    durationSec: duration,
                    endSec: t,
                    plays: awayOwnTeam ? details : [],
                });
            }
            lastEnd = t;
        }
        return { home, away };
    }, [allLogs, homeTeamId, totalMinutes, boxTimeline, playerInfoMap]);

    const homeSegments = teamSegments.home;
    const awaySegments = teamSegments.away;

    const [hoverFrac, setHoverFrac] = useState<number | null>(null);
    const chartRef = useRef<HTMLDivElement>(null);
    const handleChartMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
        const rect = chartRef.current?.getBoundingClientRect();
        if (!rect || rect.width === 0) return;
        setHoverFrac(Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)));
    };
    const handleChartMouseLeave = () => setHoverFrac(null);

    const W = 800, H = 220, PAD = 16, MID = H / 2;
    const marginScale = Math.max(10, Math.ceil(Math.max(...chartPoints.map(p => Math.abs(p.margin)), 10) / 5) * 5);
    // [Fix 2026-08-05] "그래프가 반대로 움직인다" — 패널 배치는 위=원정/아래=홈인데, margin/wp는
    // 둘 다 홈 기준값(양수=홈이 앞섬)이라 MID - v 그대로 쓰면 홈이 앞설 때 선이 위(원정 쪽)로
    // 올라가는 게 거꾸로였다. 홈이 앞서면 아래(홈 라벨 쪽)로, 원정이 앞서면 위(원정 라벨 쪽)로
    // 움직이도록 부호를 뒤집는다(MID - v → MID + v).
    const yMargin = (v: number) => MID + (v / marginScale) * (MID - PAD);
    const yWp     = (v: number) => MID + ((v - 50) / 50) * (MID - PAD);

    const marginPts = chartPoints.map(p => ({ x: (p.elapsedMin / totalMinutes) * W, y: yMargin(p.margin) }));
    const wpPts     = chartPoints.map(p => ({ x: (p.elapsedMin / totalMinutes) * W, y: yWp(p.wp) }));

    // 데이터 포인트가 "득점이 바뀐 순간"에만 찍히므로, 점끼리 바로 대각선으로 이으면 사실 플랫해야
    // 할 무득점 구간까지 서서히 기울어지는 것처럼 보인다. 각 포인트 직전에 "이전 값 유지 → 지금
    // x에서 수직으로 점프" 지점을 하나씩 끼워 넣어 진짜 계단형(step-before)으로 만든다.
    const toStepPts = (pts: { x: number; y: number }[]) => {
        const out: { x: number; y: number }[] = [];
        pts.forEach((p, i) => {
            if (i > 0) out.push({ x: p.x, y: pts[i - 1].y });
            out.push(p);
        });
        return out;
    };
    const steppedMarginPts = toStepPts(marginPts);
    const steppedWpPts     = toStepPts(wpPts);

    const toLinearPath = (pts: { x: number; y: number }[]) =>
        pts.length === 0 ? '' : `M ${pts[0].x},${pts[0].y} ` + pts.slice(1).map(p => `L ${p.x},${p.y}`).join(' ');
    // 라인 아래(기준선까지)를 채운 area — margin/win probability 둘 다 같은 방식으로 만든다.
    const toAreaPath = (pts: { x: number; y: number }[], baseY: number) =>
        pts.length === 0 ? '' : `M ${pts[0].x},${baseY} L ${pts[0].x},${pts[0].y} ${pts.slice(1).map(p => `L ${p.x},${p.y}`).join(' ')} L ${pts[pts.length - 1].x},${baseY} Z`;
    const marginPath = toLinearPath(steppedMarginPts);
    const wpPath     = toLinearPath(steppedWpPts);
    const marginArea = toAreaPath(steppedMarginPts, MID);
    const wpArea     = toAreaPath(steppedWpPts, MID);

    // 마우스 x 위치(경과분) → 그 시점까지의 누적 스코어/마진/승률. scoreEvents(득점 순간마다의
    // 스코어)에서 hover 시점 이전 마지막 값을 찾고, 쿼터/시계 표시는 hover 위치 자체로 계산한다
    // (득점 이벤트 타임스탬프가 아니라 마우스가 가리키는 정확한 지점의 시계를 보여줘야 함).
    const hoverInfo = useMemo(() => {
        if (hoverFrac == null) return null;
        const elapsedMin = hoverFrac * totalMinutes;
        const elapsedSec = elapsedMin * 60;
        let cum = scoreEvents[0];
        for (const ev of scoreEvents) {
            if (ev.elapsedSec > elapsedSec) break;
            cum = ev;
        }
        const { quarter, clock } = secondsToClock(elapsedSec, maxQuarter);
        const wp = calculateWinProbability(cum.hScore, cum.aScore, elapsedMin, gameEndMinAt(elapsedMin));
        return { quarter, clock, hScore: cum.hScore, aScore: cum.aScore, margin: cum.hScore - cum.aScore, wp, x: hoverFrac * W };
    }, [hoverFrac, scoreEvents, totalMinutes, maxQuarter]);

    const hasPossessionMarkers = homeSegments.length > 0 || awaySegments.length > 0;

    return (
        // [Fix 2026-08-03] ORTG/DRTG 등 팀 통계 헤더 삭제 — 마진/승률 차트(바디)만 남김.
        // 헤더가 없어져 생긴 하단 여백을 없애기 위해 h-full로 부모(라이브 화면의 flex-1 컬럼)가
        // 준 높이를 꽉 채우고, 차트 영역은 고정 aspect-ratio 대신 flex-1로 남는 세로 공간을 전부 차지.
        <div className="w-full h-full flex flex-col">
            {/* 바디 — 범례 + 마진/승률 통합 차트 */}
            <div className="flex-1 min-h-0 flex flex-col gap-2 px-4 py-5 md:px-6 md:py-6 bg-slate-900">
                {/* 폰 폭에선 범례 5개가 한 줄에 안 들어가 줄바꿈 허용(§9-7) */}
                <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 md:gap-x-6 text-[10px] font-bold text-slate-500">
                    <span className="flex items-center gap-1.5"><span className="w-2.5 h-0.5 rounded-full bg-emerald-400" />마진</span>
                    <span className="flex items-center gap-1.5"><span className="w-2.5 h-0.5 rounded-full bg-sky-400" />승리확률</span>
                    {hasPossessionMarkers && (
                        <>
                            <span className="flex items-center gap-1.5"><span className="w-1.5 h-1.5 rounded-sm bg-emerald-400" />득점 포제션</span>
                            <span className="flex items-center gap-1.5"><span className="w-1.5 h-1.5 rounded-sm bg-red-400" />턴오버</span>
                            <span className="flex items-center gap-1.5"><span className="w-1.5 h-1.5 rounded-sm bg-white" />타임아웃</span>
                        </>
                    )}
                </div>
                {/* 포제션 연속 막대(원정) — isPossessionEnd/possessionOutcome이 없는 구버전 저장
                    데이터는 세그먼트가 빈 배열이라 이 행이 자연스럽게 안 보인다(소급 적용 없음). */}
                {hasPossessionMarkers && <TeamPossessionRow label={awayAbbr} segments={awaySegments} maxQuarter={maxQuarter} tooltipDirection="down" />}
                {/* 포제션 막대의 팀명 칸(GUTTER_W)과 동일한 폭을 여기도 비워둬서, 차트의 시간축
                    시작점이 막대의 시간축 시작점과 픽셀 단위로 맞도록 한다. */}
                <div className="flex-1 min-h-0 flex items-stretch gap-2 w-full">
                    <div className={`${GUTTER_W} shrink-0`} />
                    <div
                        ref={chartRef}
                        className="relative flex-1 h-full cursor-crosshair touch-pan-y"
                        // [2026-10-28] 포인터 이벤트 — 마우스는 기존 호버 그대로, 터치(폰)는 탭/가로 드래그로 같은 툴팁(§9-7). 터치는 손을 떼도 유지.
                        onPointerMove={handleChartMouseMove}
                        onPointerDown={handleChartMouseMove}
                        onPointerLeave={e => { if (e.pointerType === 'mouse') handleChartMouseLeave(); }}
                    >
                    <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-full" preserveAspectRatio="none">
                        {/* 좌/우측 끝 실선 — 경기 시작(0분)/종료 지점을 명확히 표시 */}
                        <line x1="0" y1="0" x2="0" y2={H} stroke="#475569" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
                        <line x1={W} y1="0" x2={W} y2={H} stroke="#475569" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
                        <line x1="0" y1={MID} x2={W} y2={MID} stroke="#334155" strokeWidth="1" strokeDasharray="3 3" />
                        {Array.from({ length: maxQuarter - 1 }).map((_, i) => (
                            <line key={i} x1={(periodStartMin(i + 2) / totalMinutes) * W} y1="0" x2={(periodStartMin(i + 2) / totalMinutes) * W} y2={H}
                                stroke="#1e293b" strokeWidth="1" strokeDasharray="2 4" />
                        ))}
                        <path d={wpArea} fill="#38bdf8" fillOpacity="0.12" stroke="none" />
                        <path d={marginArea} fill="#34d399" fillOpacity="0.15" stroke="none" />
                        <path d={marginPath} fill="none" stroke="#34d399" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="miter" vectorEffect="non-scaling-stroke" />
                        <path d={wpPath} fill="none" stroke="#38bdf8" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="miter" vectorEffect="non-scaling-stroke" />
                        {hoverInfo && (
                            <line x1={hoverInfo.x} y1="0" x2={hoverInfo.x} y2={H} stroke="#94a3b8" strokeWidth="1" vectorEffect="non-scaling-stroke" />
                        )}
                    </svg>
                    <div className="absolute left-1 top-1 text-[10px] text-slate-600">-{marginScale}</div>
                    <div className="absolute left-1 text-[10px] text-slate-600" style={{ top: '50%', transform: 'translateY(-50%)' }}>0</div>
                    <div className="absolute left-1 bottom-1 text-[10px] text-slate-600">+{marginScale}</div>

                    {/* 호버 툴팁 — 마우스 위치까지의 쿼터/시계 + 누적 스코어/마진/승률 */}
                    {hoverInfo && (
                        <div
                            className="absolute top-2 -translate-x-1/2 bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 pointer-events-none shadow-lg whitespace-nowrap z-10"
                            style={{ left: `${Math.min(85, Math.max(15, (hoverInfo.x / W) * 100))}%` }}
                        >
                            <p className="text-[10px] font-bold text-slate-400 mb-1">{periodShortLabel(hoverInfo.quarter)} {hoverInfo.clock}</p>
                            <p className="text-xs font-black text-white tabular-nums">
                                {awayAbbr} {hoverInfo.aScore} <span className="text-slate-500">–</span> {homeAbbr} {hoverInfo.hScore}
                            </p>
                            <p className="text-[11px] font-bold text-emerald-400 tabular-nums">
                                {hoverInfo.margin === 0 ? '동점' : `${hoverInfo.margin > 0 ? homeAbbr : awayAbbr} ${hoverInfo.margin > 0 ? '+' : ''}${hoverInfo.margin}`}
                            </p>
                            <p className="text-[11px] font-bold text-sky-400 tabular-nums">
                                승리확률 {awayAbbr} {(100 - hoverInfo.wp).toFixed(1)}%
                            </p>
                        </div>
                    )}
                    </div>
                </div>
                {/* 포제션 연속 막대(홈) */}
                {hasPossessionMarkers && <TeamPossessionRow label={homeAbbr} segments={homeSegments} maxQuarter={maxQuarter} tooltipDirection="up" />}
                <div className="flex items-center gap-2 w-full">
                    <div className={`${GUTTER_W} shrink-0`} />
                    <div className="flex-1 text-[10px] font-bold text-slate-600 relative h-4">
                        {Array.from({ length: maxQuarter }).map((_, i) => (
                            <span key={i} className="absolute -translate-x-1/2" style={{ left: `${(periodMidMin(i + 1) / totalMinutes) * 100}%` }}>
                                {i < 4 ? `${i + 1}Q` : `OT${i - 3}`}
                            </span>
                        ))}
                    </div>
                </div>
            </div>
        </div>
    );
};

// ─── Main ─────────────────────────────────────────────────────────────────────

// [2026-10-29] practice=true — 트레이닝 세션 결과(practice_games)를 일반 경기 종료 화면 그대로 보여 준다(route season/practice/:gameId, gameId = practice_games.id).
const MultiGamePbpView: React.FC<{ practice?: boolean }> = ({ practice = false }) => {
    const { leagueId, gameId } = useParams<{ leagueId: string; gameId: string }>();
    const navigate = useNavigate();
    // [2026-10-28] 폰(<768) — 종료 화면 폰판(docs/ui/mobile-design-system.md §9-7). 태블릿·데스크톱은 기존 UX 그대로.
    const isPhone = useIsPhone();
    // [2026-11-17] 푸터 자리가 있는 셸(멀티세션 데스크톱)에서는 본문 스크롤 끝에 글로벌 푸터가 붙는다(BodyScroll).
    const hasFooterSlot = useHasFooterSlot();
    // 종료 헤더 팀 이름 클릭 → 로스터 화면(일정/순위 화면의 팀 이름 링크와 동일 경로).
    // 박스스코어 선수 이름 → 선수 프로필 라우트(로스터 화면과 동일 경로)
    const { getPlayerUrlId } = usePlayerShortCodes();
    const getPlayerHref = (playerId: string) => leagueId ? `/multi/leagues/${leagueId}/season/player/${getPlayerUrlId(playerId)}` : undefined;
    const goTeamRoster = (teamSlug: string | undefined) => {
        if (teamSlug) navigate(`/multi/leagues/${leagueId}/season/roster?rteam=${teamSlug}`);
    };
    // 뉴스피드의 "박스스코어" 버튼 등이 ?section=box로 넘어오면 진입 시 바로 그 섹션으로
    // 스크롤(아래 딥링크 useEffect). 다른 화면들처럼 파라미터 없이 들어오면 기본값(insights)
    // 그대로 — 기존 "게임으로 이동" 링크는 전혀 영향받지 않는다.
    const [searchParams, setSearchParams] = useSearchParams();
    // [2026-10-23] 라이브/예정 화면 탭(게임 센터 | 박스스코어 | 플레이-바이-플레이 | 팀 스탯 | 샷 차트) — URL ?tab=에 보관해
    // 새로고침·링크 공유 시 유지. 잘못된 값이면 게임 센터. (종료 화면의 ?section= 딥링크와는 별개 키)
    const liveTabParam = searchParams.get('tab');
    const liveTab: LiveTab = (LIVE_TABS as readonly { id: string }[]).some(t => t.id === liveTabParam) ? (liveTabParam as LiveTab) : 'center';
    const setLiveTab = (id: LiveTab) => setSearchParams(prev => {
        const next = new URLSearchParams(prev);
        if (id === 'center') next.delete('tab'); else next.set('tab', id);
        return next;
    }, { replace: true });
    const { room, leagueTeams, league, timeline } = useLeagueContext();
    const { schedule, currentSimDate } = useSeasonContext();
    const { session }           = useGame();
    const simStart = league?.sim_real_start_at ?? null;
    const gprd     = league?.games_per_real_day ?? 5;
    const useCustomOverrides = shouldUseCustomOverrides(league);

    // [2026-08-01] URL의 gameId는 짧은 코드(신규 리그) 또는 원래 game_id(T_R1_M0_G1 등, 구
    // 리그/매핑 없음)일 수 있음 — game_short_codes에서 역조회, 매핑이 없으면 그대로 폴백.
    // 저장 키(game_pbp.game_id 등)는 항상 이 resolvedGameId(=진짜 game_id)로만 사용한다.
    const [resolvedGameId, setResolvedGameId] = useState<string | undefined>(gameId);
    useEffect(() => {
        setResolvedGameId(gameId);
        if (practice || !room?.id || !gameId) return;
        let cancelled = false;
        supabase
            .from('game_short_codes')
            .select('game_id')
            .eq('room_id', room.id)
            .eq('short_code', gameId)
            .maybeSingle()
            .then(({ data }) => {
                if (!cancelled && data?.game_id) setResolvedGameId(data.game_id);
            });
        return () => { cancelled = true; };
    }, [room?.id, gameId]);

    const [gameData,      setGameData]      = useState<GamePbpRow | null>(null);
    const [practiceRow,   setPracticeRow]   = useState<TrainingResultRow | null>(null);
    const [isLoading,     setIsLoading]     = useState(true);
    // [2026-10-13] 원인별 5상태(에러 표시 정책 0-7): preparing(404)=자동 재시도 info / failed=다시 시도 / forbidden(403)=뒤로가기.
    //   라이브 폴링 중 일시 실패는 error가 아니라 liveWarning(데이터 유지, 연속 2회부터 표시).
    const [error,         setError]         = useState<{ kind: 'preparing' | 'failed' | 'forbidden'; text: string } | null>(null);
    const [retryTick,     setRetryTick]     = useState(0);
    const [liveWarning,   setLiveWarning]   = useState<string | null>(null);
    const failStreakRef = useRef(0);
    const lastOkAtRef   = useRef<string | null>(null);
    // undefined: 미조회, null: 레거시(scheduledAt 없음), string: 정시
    const [scheduledAt,   setScheduledAt]   = useState<string | null | undefined>(undefined);
    const [gamePlayed,    setGamePlayed]    = useState(false);
    const [gameOtPeriods, setGameOtPeriods] = useState(0);   // [2026-10-26] 공개(final) 시각 — 연장 경기는 늦게 끝남
    // [2026-09-09] 올스타 본경기/라이징스타 챌린지 여부 — games.is_allstar, loadGame() effect에서
    // 함께 세팅. 가상 팀(EAST-ALLSTAR 등) 이름/테마색 폴백 및 "전적 텍스트 숨김"에 사용.
    const [isAllstarGame, setIsAllstarGame] = useState(false);
    const allstarDisplay = useAllStarTeamDisplay(room?.id, room?.season_number);
    const [quarterFilter, setQuarterFilter] = useState<number>(0);   // 0 = 전체, 5·6 = 연장
    // [2026-08-03] 6개 탭(박스스코어/샷차트/경기기록/로테이션/인사이트/온오프)을 스위칭하는 대신
    // 한 페이지에 세로로 이어붙임 — finalTab 전환 상태 대신 "현재 스크롤 위치가 어느 섹션인지"만
    // 추적(스크롤스파이)해서 상단 네비게이션 바의 활성 라벨 하이라이트에 쓴다.
    const [activeSection, setActiveSection] = useState<string>('box');
    const sectionRefs = useRef<Record<string, HTMLElement | null>>({});
    const resultScrollRef = useRef<HTMLDivElement>(null);
    const phoneFinalHeaderRef = useRef<HTMLDivElement>(null);
    // live 폴링 델타 커서 — 서버가 이미 보낸 만큼(count)을 기억해뒀다가 다음 폴링에 같이 보내면
    // 그 이후 새로 공개된 이벤트만 받아 gameData에 append한다(매번 전체 재전송 방지).
    const eventCountRef = useRef(0);
    const shotCountRef  = useRef(0);
    const boxCountRef   = useRef(0);

    // [Fix 2026-08-05] "진행중인 경기를 보다가 시작 전 경기로 넘어가면 이전 경기 데이터가 그대로
    // 남아있다" 버그 — 이 뷰는 라우트가 바뀌어도(:gameId만 바뀜) 컴포넌트가 리마운트되지 않으므로
    // gameData state가 그대로 유지된다. scheduled로 넘어가면 경기 상세 조회 effect가 fetch 없이
    // 그냥 return해서(scheduled는 game_pbp를 조회하지 않음) gameData를 비울 기회가 아예 없었다 —
    // 그 결과 샷차트/PBP/인사이트그래프 등 gameData 파생 값이 전부 직전 경기 데이터를 계속 참조.
    // resolvedGameId가 바뀌는 즉시(=다른 경기로 이동) gameData/error를 명시적으로 비운다.
    // [Fix 2026-08-05] "예정 경기 → 종료 경기 이동 시 라이브 화면이 잠깐 스쳐간다" 버그 —
    // scheduledAt/gamePlayed를 여기서 같이 리셋하지 않아서, 이전(예정) 경기의 미래 scheduledAt이
    // 그대로 남아있었다. 그 값이 우연히 "지금 막 지났거나 곧 지날 시점"이면 getGameDisplayState가
    // 이를 live 구간(start~start+리플레이)으로 오판해 라이브 화면이 잠깐 렌더되고,
    // 뒤이어 새 경기의 진짜 scheduledAt/gamePlayed가 비동기로 갱신되며 화면이 다시 바뀌었다.
    // undefined로 되돌리면 getGameDisplayState가 "미확정"으로 처리해 fetch effect도 스킵되므로
    // (scheduledAt===undefined 가드) 새 값이 확정되기 전까지 헛다리 짚는 fetch 자체가 안 일어난다.
    // [Fix 2026-08-05] "그래도 '경기 데이터를 준비하는 중입니다' 문구가 잠깐 스쳐간다" 버그 —
    // isLoading이 리셋 안 돼 있으면(직전 화면이 scheduled라 이미 false로 내려가 있었음), 새
    // scheduledAt/gamePlayed가 확정되는 순간 로딩 게이트(`isLoading || scheduledAt===undefined`)가
    // gameData fetch가 시작되기도 전에 먼저 풀려버려서, 그 사이 한 렌더 동안 "gameData 없음" 상태가
    // 에러 폴백 문구로 노출됐다. isLoading을 같이 true로 리셋해 fetch effect가 다시 false로
    // 내릴 때까지 로딩 게이트가 계속 닫혀있게 한다.
    useEffect(() => {
        setGameData(null);
        setError(null);
        setScheduledAt(undefined);
        setGamePlayed(false);
        setGameOtPeriods(0);
        setIsLoading(true);
        eventCountRef.current = 0;
        shotCountRef.current  = 0;
        boxCountRef.current   = 0;
    }, [resolvedGameId]);
    const [rosterCache, setRosterCache] = useState<Record<string, Player>>({});
    // [Fix 2026-08-05] "경기 전환 시 OVR이 70으로 잠깐 보였다가 정정된다" 버그 — rosterCache는
    // 위 gameData와 달리 리셋되지 않아서, 새 경기의 선수 ID를 아직 못 채운 이전 경기의 캐시가
    // 그대로 남아있었다. resolvedGameId가 바뀌면 즉시 비워서 "구버전 데이터"가 아니라
    // "로딩 중"으로 정확히 인식되게 한다(PlayerIdentityCells가 스텁 감지 시 스켈레톤 렌더).
    useEffect(() => {
        setRosterCache({});
    }, [resolvedGameId]);
    const serverNow = useServerClock();
    // "리플레이 공개 완료 여부"(전적 집계 등)는 초 단위 정확도가 필요 없어 15초 버킷으로 낮춰
    // 관련 useMemo들의 매초 재계산을 방지 — GameDateStrip 내부에도 동일 목적의 버킷이 별도로 있음.
    const revealBucket = Math.floor(serverNow / 15000);

    // scheduled/live/final 표시 상태. scheduledAt + serverNow만으로 결정되므로
    // 누가 언제 접속해도 동일한 시점에 동일한 상태가 나온다.
    // [2026-10-23] 개발용 라이브 리플레이 — 종료된 경기를 라이브 화면 그대로 다시 재생한다(라이브 화면 편집 확인용).
    // URL ?devLive=1 → 리플레이 길이(리그 설정, 기본 10분) 주기로 무한 반복, ?devLive=<경기초> → 그 시점에 정지
    // (예: devLive=1500 = 3쿼터 1분 경과). 리그 관리자 또는 개발 빌드에서만 켜진다. 서버 폴링은 끄고(종료 경기라
    // 전체 데이터가 한 번에 오므로) 아래 gameStartMs가 가짜 시작 시각을 공급 → 기존 live 필터(이벤트/샷/박스
    // 타임라인/온코트/체력)가 전부 그 시계로 동작한다. 실제 라이브 판정(getGameDisplayState)엔 영향 없음.
    const isLeagueAdmin = !!session?.user?.id && league?.admin_user_id === session.user.id;
    const devLiveParam = searchParams.get('devLive');
    const devLive = devLiveParam != null && (isLeagueAdmin || import.meta.env.DEV);
    const devLiveFreezeSec = devLive && devLiveParam !== '1' && Number.isFinite(Number(devLiveParam)) ? Number(devLiveParam) : null;
    const devAnchorRef = useRef(Date.now());
    // [2026-12-08] ?devLive=end → 종료 DEV_END_LEAD_MS 전부터 한 번만 재생하고 실제처럼 종료를 맞는다(종료 뒤 머무르기 확인용).
    const devEnd = devLive && devLiveParam === 'end';
    const devEndAnchorRef = useRef<number | null>(null);
    if (devEnd && gameData && devEndAnchorRef.current == null) devEndAnchorRef.current = serverNow;
    // 공개 상태(시각만으로 결정) — 데이터 조회·폴링은 이 값을 따른다.
    const revealState: ReturnType<typeof getGameDisplayState> = devEnd
        ? (devEndAnchorRef.current != null && serverNow >= devEndAnchorRef.current + DEV_END_LEAD_MS ? 'final' : 'live')
        : devLive
        ? 'live'
        : getGameDisplayState({ scheduledAt: scheduledAt ?? undefined, played: gamePlayed, otPeriods: gameOtPeriods }, serverNow);
    // [2026-12-08] 종료 뒤 머무르기 — 라이브로 보던 중에 경기가 끝나면 결과 화면으로 바로 바꾸지 않고 라이브 화면에 남긴다
    // (마지막 폴링 뒤 최대 5초 분량은 종료 순간에야 도착해서, 화면까지 바뀌면 점수만 달라져 보였다).
    // "경기 결과 보기"를 누르면 결과 화면. 다시 들어오거나 끝난 경기를 열면 지금처럼 바로 결과 화면이다.
    const liveSeenRef = useRef<string | null>(null);
    const [resultOpenedFor, setResultOpenedFor] = useState<string | null>(null);
    if (revealState === 'live' && gameData && gameData.game_id === resolvedGameId) liveSeenRef.current = resolvedGameId;
    const holdLive = revealState === 'final' && !!resolvedGameId && liveSeenRef.current === resolvedGameId && resultOpenedFor !== resolvedGameId;
    const displayState: ReturnType<typeof getGameDisplayState> = holdLive ? 'live' : revealState;

    // [migration 2026-08-06] rooms.schedule 배열 fetch 대신 games 테이블 단일 row 조회.
    // game_pbp는 RLS로 정시 전 row가 숨겨지므로 scheduled 상태 판정에는 이 정보가 필요하다.
    // 토너먼트 경기는 scheduledAt이 저장되지 않고 game_seq만 있으므로 resolveRealAt으로
    // 반드시 역산해야 한다 — 그냥 game.scheduledAt만 읽으면 항상 undefined가 되어
    // displayState가 영원히 'scheduled'로 고정되고, 이어지는 PBP 조회 effect가
    // 매번 스킵되어 isLoading이 false로 내려가지 않는(무한 로딩) 버그가 생긴다.
    useEffect(() => {
        if (!room?.id || !resolvedGameId) return;
        let cancelled = false;
        if (practice) {
            // 트레이닝 결과 — 이미 끝난 경기로 취급(공개 시각을 과거로 두면 displayState = final)
            fetchTrainingResult(resolvedGameId).then(row => {
                if (cancelled) return;
                if (!row) {
                    setError({ kind: 'failed', text: '트레이닝 결과를 불러오지 못했습니다.' });
                    setIsLoading(false);
                    return;
                }
                setPracticeRow(row);
                setGamePlayed(true);
                setGameOtPeriods(0);
                setIsAllstarGame(false);
                setScheduledAt('2000-01-01T00:00:00.000Z');
            }).catch(() => {
                if (cancelled) return;
                setError({ kind: 'failed', text: '트레이닝 결과를 불러오지 못했습니다.' });
                setIsLoading(false);
            });
            return () => { cancelled = true; };
        }
        (async () => {
            const game = await loadGame(room.id, resolvedGameId);
            if (cancelled) return;
            // [Fix 2026-08-04] "종료된 경기인데도 시작 전 화면이 스쳐간다" 버그의 진짜 원인 —
            // resolvedGameId는 마운트 시 일단 URL의 gameId(짧은 코드일 수 있음)로 먼저 세팅되고,
            // 실제 game_id로의 변환은 별도 effect가 비동기로 처리한다(game_short_codes 조회).
            // 그 변환이 끝나기 전 이 effect가 먼저 돌면 resolvedGameId가 아직 짧은 코드라
            // games에서 못 찾는 게 정상인데, 예전엔 이걸 "찾아봤는데 없다"로 확정 처리해
            // scheduledAt=null/gamePlayed=false를 세팅했음 — 그 결과 displayState가 일시적으로
            // 'scheduled'로 오판되어 화면이 스쳐갔다. 못 찾으면 아무 것도 확정하지 않고
            // resolvedGameId가 실제 game_id로 갱신되면서 이 effect가 재실행되길 기다린다.
            if (!game) return;
            setGamePlayed(!!game.played);
            setGameOtPeriods(game.otPeriods ?? 0);
            setIsAllstarGame(!!game.isAllstar);
            setScheduledAt(resolveRealAt(game, simStart, gprd) ?? game.scheduledAt ?? null);
        })();
        return () => { cancelled = true; };
    }, [room?.id, resolvedGameId, simStart, gprd]);

    // 경기 상세 조회 — Bun 서버 /live-game 경유. displayState==='scheduled'이면 서버도
    // '시작 전'으로 응답하므로 시도하지 않는다. game_pbp 테이블은 이제 RLS가 종료(+10분) 후에만
    // 직접 조회를 허용하므로, live 구간에는 반드시 이 엔드포인트가 elapsed까지 잘라 내려주는
    // 값을 써야 한다 — 그래서 final로 넘어가기 전까지는 주기적으로 재조회해 새로 공개된
    // 이벤트를 받아온다(예전처럼 최초 1회만 받아 클라이언트가 갖고 있던 미래 이벤트를
    // 스스로 감추는 방식은 더 이상 불가능/불필요).
    useEffect(() => {
        if (!room?.id || !resolvedGameId) return;
        // [Fix 2026-08-04] "종료된 경기에 들어가면 시작 전 화면이 한번 나타났다가 결과 화면으로
        // 이동" 버그 — scheduledAt이 아직 undefined(별도 effect에서 rooms.schedule을 비동기로
        // 조회 중)인 첫 렌더에서는 displayState가 "실제로 시작 전"이라서가 아니라 getGameDisplayState의
        // 폴백(scheduledAt 없음 → played 기준)으로 임시로 'scheduled'가 찍힌다. 이때 아래 분기가
        // 이걸 "진짜 scheduled"로 오인해 isLoading을 성급하게 false로 내리면, 직후 scheduledAt이
        // 실제 값으로 확정돼 displayState가 'final'/'live'로 바뀌기 전까지 한 렌더 동안 잘못된
        // 화면(카운트다운 또는 "데이터 준비 중" 메시지)이 노출된다. scheduledAt이 아직 확정되지
        // 않았으면(=신뢰 불가) 이 effect 자체를 완전히 건너뛰어 isLoading을 true로 유지시킨다.
        if (scheduledAt === undefined) return;
        // [Fix 2026-08-04] "시작 전 경기 보기 버튼을 누르면 무한 로딩" 버그 — scheduled일 때 이
        // effect가 아무것도 안 하고 return해서 isLoading(초기값 true)이 영원히 false로 안 내려갔음.
        // scheduled 화면(카운트다운)은 gameData가 필요 없으므로 여기서 명시적으로 로딩을 끝낸다.
        if (revealState === 'scheduled') { setIsLoading(false); return; }
        if (practice) {
            if (!practiceRow) return;
            const r = practiceRow.result;
            setGameData({
                game_id:         practiceRow.id,
                home_team_id:    r.homeTeamId,
                away_team_id:    r.awayTeamId,
                home_score:      r.homeScore,
                away_score:      r.awayScore,
                game_start_time: '2000-01-01T00:00:00.000Z',
                events:          r.events ?? [],
                shot_events:     r.shotEvents ?? [],
                home_box:        r.homeBox ?? [],
                away_box:        r.awayBox ?? [],
                box_timeline:    r.boxTimeline,
                rotation_data:   r.rotationData,
            });
            setError(null);
            setIsLoading(false);
            return;
        }
        let cancelled = false;
        let retryTimer: ReturnType<typeof setTimeout> | null = null;

        // isFirst=false(interval 폴링)면 지금까지 받은 개수(커서)를 같이 보내 그 이후 새로
        // 공개된 구간만 받는다 — 매번 지금까지 전체를 재전송하던 것을 delta로 줄인 것.
        // 언더라잉 데이터(row.events 등)는 시뮬레이션이 이미 끝난 뒤 한 번에 저장된 고정
        // 배열이고 elapsed 임계값만 시간이 갈수록 커지므로, 이전 poll 결과는 항상 다음 poll
        // 결과의 접두사(prefix)다 — append만으로 안전하게 재구성 가능.
        const load = async (isFirst: boolean) => {
            const result = await fetchLiveGameView(
                room.id, resolvedGameId, session?.access_token,
                isFirst ? undefined : { events: eventCountRef.current, shots: shotCountRef.current, box: boxCountRef.current },
            );
            if (cancelled) return;
            if (!('state' in result)) {
                const msg = result.error ?? '';
                if (!isFirst) {
                    // 라이브 폴링 중 일시 실패 — 받아둔 경기 데이터는 유지, 연속 2회부터 상단 warning. 다음 성공 시 소거.
                    failStreakRef.current += 1;
                    if (failStreakRef.current >= 2) setLiveWarning(`연결이 불안정합니다. 마지막 수신 ${lastOkAtRef.current ?? '—'} — 자동으로 다시 시도합니다.`);
                    return;
                }
                if (/not found/i.test(msg)) {
                    setError({ kind: 'preparing', text: '경기 데이터를 준비하는 중입니다. 잠시 후 자동으로 다시 불러옵니다.' });
                    retryTimer = setTimeout(() => { if (!cancelled) setRetryTick(t => t + 1); }, LIVE_POLL_MS);
                } else if (/forbidden/i.test(msg)) {
                    setError({ kind: 'forbidden', text: '이 리그의 참가자만 경기 기록을 볼 수 있습니다.' });
                } else {
                    setError({ kind: 'failed', text: '경기 기록을 불러오지 못했습니다. 잠시 후 다시 시도하세요.' });
                }
                setIsLoading(false);
                return;
            }
            failStreakRef.current = 0;
            lastOkAtRef.current = new Date().toLocaleTimeString('ko-KR', { hour12: false });
            setLiveWarning(null);
            eventCountRef.current = result.eventCount;
            shotCountRef.current  = result.shotCount;
            boxCountRef.current   = result.boxCount;

            setGameData(prev => {
                if (isFirst || !prev) {
                    return {
                        game_id:         result.gameId,
                        home_team_id:    result.homeTeamId,
                        away_team_id:    result.awayTeamId,
                        home_score:      result.homeScore ?? 0,
                        away_score:      result.awayScore ?? 0,
                        game_start_time: result.gameStartTime,
                        events:          result.events,
                        shot_events:     result.shotEvents,
                        home_box:        result.homeBox as PlayerBoxScore[],
                        away_box:        result.awayBox as PlayerBoxScore[],
                        box_timeline:    result.boxTimeline,
                        rotation_data:   result.rotationData,
                        team_misc:       result.teamMisc ?? null,
                    };
                }
                return {
                    ...prev,
                    home_score:    result.homeScore ?? prev.home_score,
                    away_score:    result.awayScore ?? prev.away_score,
                    events:        [...prev.events, ...result.events],
                    shot_events:   [...prev.shot_events, ...result.shotEvents],
                    box_timeline:  [...(prev.box_timeline ?? []), ...result.boxTimeline],
                    home_box:      result.homeBox as PlayerBoxScore[],
                    away_box:      result.awayBox as PlayerBoxScore[],
                    rotation_data: result.rotationData ?? prev.rotation_data,
                    team_misc:     result.teamMisc ?? prev.team_misc,
                };
            });
            setError(null);
            setIsLoading(false);
        };

        setIsLoading(true);
        load(true);
        // devLive(개발용 리플레이)는 종료 경기 전체 데이터를 한 번에 받으므로 폴링하지 않는다(폴링하면 이벤트가 중복 누적됨)
        const timer = revealState === 'live' && !devLive ? setInterval(() => load(false), LIVE_POLL_MS) : null;
        return () => { cancelled = true; if (timer) clearInterval(timer); if (retryTimer) clearTimeout(retryTimer); };
    }, [room?.id, resolvedGameId, revealState, session?.access_token, scheduledAt, retryTick, practice, practiceRow]);

    // ── live/final: 박스스코어(OVR/포지션/호버카드)에 쓸 실제 선수 능력치 조회 ──────
    // PlayerBoxScore엔 이름/포지션/스탯만 있고 OVR이 없어서, BoxScoreTable이 team.roster에서
    // 능력치를 찾아 OVR을 계산한다(calculatePlayerOvr) — 그래서 실제 Player를 채워야 한다.
    // [2026-10-23] 라이브 박스스코어 호버카드(능력치만)도 같은 캐시를 쓰므로 live에서도 조회한다.
    // 라이브 폴링은 매번 home_box/away_box 배열을 새로 만들어 내려주므로(identityOnly) 배열 참조가 아니라
    // 선수 id 목록 문자열을 의존성으로 써서 "같은 선수 집합이면 재조회하지 않는다".
    const boxPlayerIds = useMemo(
        () => [...(gameData?.home_box ?? []), ...(gameData?.away_box ?? [])].map(b => b.playerId),
        [gameData?.home_box, gameData?.away_box],
    );
    const boxIdsKey = boxPlayerIds.join(',');
    useEffect(() => {
        if ((displayState !== 'final' && displayState !== 'live') || !gameData) return;
        const ids = boxIdsKey ? boxIdsKey.split(',') : [];
        if (ids.length === 0) return;
        let cancelled = false;
        (async () => {
            // [2026-09-18] 개인 팩 드래프트 룸은 박스스코어 playerId가 인스턴스 id — 해석기로 조회
            const data = await fetchMetaPlayersByRosterIds(room?.id, ids, 'id, name, position, base_attributes, tendencies, ovr_base, ovr_custom').catch(() => null);
            if (cancelled || !data) return;
            const map: Record<string, Player> = {};
            for (const raw of data) {
                // 4번째 인자 true = 고정 OVR 사용(이 호출부는 forceHealthy를 안 쓰므로 명시)
                map[String(raw.id)] = mapRawPlayerToRuntimePlayer(raw, useCustomOverrides, false, true);
            }
            setRosterCache(map);
        })();
        return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [displayState, boxIdsKey, useCustomOverrides]);

    // 호버카드의 "시즌 기록" 용(종료 화면 전용) — rosterCache(meta_players 기반)엔 stats가 없어서 리그 공용 시즌 스탯 쿼리(캐시 공유)로 덮어쓴다.
    const { data: seasonStatsBatch } = usePlayerSeasonStatsBatch(room?.id, displayState === 'final' ? boxPlayerIds : []);
    // 호버카드의 부상/출장정지 배지용 — 뉴스피드와 동일하게 "지금(가상 오늘) 기준 활성 부상"을 room_player_state에서 가볍게 조회.
    // 메인리그는 injury_history 날짜가 가상 캘린더라 currentSimDate(실제 KST) 대신 가상 날짜를 써야 한다.
    const virtualToday = useCurrentVirtualDate(schedule, league?.type, simStart, gprd, timeline);
    const { data: injuryRows } = usePlayerInjuryRowsBatch(room?.id, displayState === 'final' ? boxPlayerIds : []);
    const unrevealedKey = useUnrevealedGamesKey(schedule as any);
    const activeInjuryByPlayer = useMemo(() => {
        const teamByPlayer = new Map<string, string>();
        for (const b of gameData?.home_box ?? []) teamByPlayer.set(b.playerId, gameData!.home_team_id);
        for (const b of gameData?.away_box ?? []) teamByPlayer.set(b.playerId, gameData!.away_team_id);
        return buildActiveInjurySeverityMap(injuryRows, virtualToday ?? currentSimDate, room?.season_number, {
            schedule,
            getTeamId: id => teamByPlayer.get(id),
            nowMs: getServerNow(),   // [2026-11-07] 다른 공개 전 경기에서 생긴 부상·출장정지 숨김 — 갱신 시점은 unrevealedKey
        });
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [injuryRows, virtualToday, currentSimDate, room?.season_number, schedule, gameData, unrevealedKey]);
    const rosterCacheWithStats = useMemo(() => {
        if (!seasonStatsBatch && activeInjuryByPlayer.size === 0) return rosterCache;
        const out: Record<string, Player> = {};
        for (const [id, p] of Object.entries(rosterCache)) {
            const st = seasonStatsBatch?.[id];
            const inj = activeInjuryByPlayer.get(id);
            out[id] = (st || inj) ? {
                ...p,
                ...(st ? { stats: { ...p.stats, ...st } } : {}),
                ...(inj ? {
                    activeInjurySeverity: inj.severity,
                    injuryType: inj.injuryType,
                    activeInjuryDuration: inj.duration,
                    returnDate: inj.returnDate ?? undefined,
                } : {}),
            } : p;
        }
        return out;
    }, [rosterCache, seasonStatsBatch, activeInjuryByPlayer]);

    // ── 시간 기반 필터 ──────────────────────────────────────────────────────────

    // 라이브 필터들이 공유하는 "경기 시작 시각(ms)". 평소엔 game_pbp.game_start_time, devLive면 가짜 시계:
    // 반복 모드는 리플레이 길이로 나눈 나머지만큼 과거, 정지 모드는 지정 경기초에 해당하는 리플레이 ms만큼 과거.
    const gameStartMs = useMemo(() => {
        if (!gameData) return 0;
        if (!devLive) return new Date(gameData.game_start_time).getTime();
        const replayMs = getReplayDurationMs();
        if (devEnd) return (devEndAnchorRef.current ?? serverNow) + DEV_END_LEAD_MS - replayLengthMsFor(gameOtPeriods);
        if (devLiveFreezeSec != null) return serverNow - (Math.min(devLiveFreezeSec, TOTAL_GAME_SECONDS) / TOTAL_GAME_SECONDS) * replayMs;
        return serverNow - ((serverNow - devAnchorRef.current) % replayMs);
    }, [gameData, devLive, devEnd, gameOtPeriods, devLiveFreezeSec, serverNow]);
    // 라이브 필터 공용 경과 시간(ms). 종료 뒤 머무르는 중엔 전부 공개.
    // [2026-12-08] 서버가 폴링 주기보다 긴 구간을 미리 내려주므로(liveGameView LIVE_LOOKAHEAD_MS) 받은 것 중 제시각이 된 것만 여기서 드러낸다.
    const liveElapsedMs = holdLive ? Number.MAX_SAFE_INTEGER : serverNow - gameStartMs;

    // live가 아니면(final/레거시) 항상 전체를 표시 — reveal 상태가 단일 진실 소스이므로
    // game_start_time 기반 elapsed와 displayState 간 엣지케이스 불일치를 방지한다.
    // [2026-10-23 perf] 참조 안정화 — 이 두 memo는 serverNow(매초) 때문에 매초 다시 돌며 새 배열을 만들었고, 공개된 이벤트 수가
    // 그대로인 초에도 참조가 바뀌어 하류 memo 전부(filteredLogs·computeTeamStats×2·currentScore·쿼터 득점·파울/타임아웃 집계·
    // 샷차트 SVG)가 재계산·재조정됐다(트레이스: 조용한 초에도 70~130ms). 같은 원본 배열에서 같은 개수가 나오면 이전 결과를
    // 그대로 돌려준다(라이브 공개 이벤트는 단조 증가 — devLive 반복 모드에서 되감기면 개수가 줄어 자연히 새 배열이 된다).
    // 원본(gameData.events)은 폴링이 새 이벤트를 붙일 때만 새 배열이 되므로 그때는 정상적으로 다시 계산된다.
    const visibleEventsRef = useRef<{ src: PbpLog[] | null; out: PbpLog[] }>({ src: null, out: [] });
    const visibleEvents = useMemo<PbpLog[]>(() => {
        if (!gameData) return [];
        const all = gameData?.events as PbpLog[];
        if (displayState !== 'live') return all;
        const elapsed = liveElapsedMs;
        const next = all.filter(e => {
            const replayMs = (toGameSeconds(e) / TOTAL_GAME_SECONDS) * getReplayDurationMs();
            return replayMs <= elapsed;
        });
        const prev = visibleEventsRef.current;
        if (prev.src === all && prev.out.length === next.length) return prev.out;
        visibleEventsRef.current = { src: all, out: next };
        return next;
    }, [gameData, liveElapsedMs, displayState]);

    const visibleShotsRef = useRef<{ src: ShotEvent[] | null; out: ShotEvent[] }>({ src: null, out: [] });
    const visibleShotEvents = useMemo<ShotEvent[]>(() => {
        if (!gameData) return [];
        const all = (gameData?.shot_events ?? []) as ShotEvent[];
        if (displayState !== 'live') return all;
        const elapsed = liveElapsedMs;
        const next = all.filter(s => {
            const secs    = shotGameSeconds(s.quarter, (s as any).gameClock ?? 0);   // [2026-10-26] 연장 5분 반영
            const replayMs = (secs / TOTAL_GAME_SECONDS) * getReplayDurationMs();
            return replayMs <= elapsed;
        });
        const prev = visibleShotsRef.current;
        if (prev.src === all && prev.out.length === next.length) return prev.out;
        visibleShotsRef.current = { src: all, out: next };
        return next;
    }, [gameData, liveElapsedMs, displayState]);

    // [Fix 2026-08-05] "최신 로그 행 배경 페이드" 인터랙션을 위해 각 로그에 visibleEvents 기준
    // 안정적인 원래 인덱스(idx)를 같이 들고 다닌다 — 새 로그가 계속 앞쪽(reverse 후 index 0)에
    // 추가되므로 배열 포지션(map의 i)만으로 key를 주면 매번 다른 로그가 같은 DOM 노드를 재사용해
    // key가 바뀌지 않고, 그러면 새로 추가된 애니메이션 클래스도 재마운트가 안 돼서 CSS 애니메이션이
    // 다시 재생되지 않는다. idx는 visibleEvents에 계속 append만 되므로 로그 하나당 항상 고유하고
    // 불변이라 안정적인 key로 쓸 수 있다.
    // [2026-10-26] 지금까지 공개된 연장 수("N차 연장 시작" 로그) — 라이브 중엔 연장이 시작돼야 늘어나 스포일러 없음.
    // 옛 경기(연장전 도입 전)의 5쿼터 종료·버저비터 로그는 연장이 아니므로 4쿼터로 접는다(utils/periodLabel).
    const otVisible = useMemo(() => countOvertimePeriods(visibleEvents), [visibleEvents]);
    const filteredLogs = useMemo<{ log: PbpLog; idx: number }[]>(() => {
        const indexed = visibleEvents.map((log, idx) => ({ log, idx }));
        const base = quarterFilter === 0
            ? indexed
            : indexed.filter(e => normalizePeriod(e.log.quarter, otVisible) === quarterFilter);
        return base.filter(e => e.log.text.trim() !== '').slice().reverse();
    }, [visibleEvents, quarterFilter, otVisible]);

    // ── 팀 정보 ────────────────────────────────────────────────────────────────
    // [Fix 2026-08-04] "시작 전 경기도 실제 시뮬레이션 뷰(헤더 포함)로 들어가서 점보트론에
    // 카운트다운을 보고 싶다" 요청 — 이전엔 gameData가 있어야만(=live/final) 팀 정보가 채워졌는데,
    // scheduled 상태는 game_pbp를 아예 조회하지 않아 gameData가 계속 null. schedule(이미 로드된
    // 시즌 일정)에서 homeTeamId/awayTeamId를 폴백으로 가져와 gameData 없이도 헤더가 정상 표시되게 함.

    const scheduleGame = useMemo(() => schedule.find(g => g.id === resolvedGameId), [schedule, resolvedGameId]);
    const homeTeamId = gameData?.home_team_id ?? scheduleGame?.homeTeamId;
    const awayTeamId = gameData?.away_team_id ?? scheduleGame?.awayTeamId;
    // isAllstarGame(state)는 loadGame() effect가 채우기 전까지 false다 — schedule(이미 로드된
    // 시즌 일정)에 먼저 잡히면 그것도 함께 본다(homeTeamId/awayTeamId와 동일한 폴백 패턴).
    const isAllstar = isAllstarGame || !!scheduleGame?.isAllstar;

    const homeTeam = useMemo(() => leagueTeams.find(t => t.team_slug === homeTeamId), [leagueTeams, homeTeamId]);
    const awayTeam = useMemo(() => leagueTeams.find(t => t.team_slug === awayTeamId), [leagueTeams, awayTeamId]);

    // [2026-10-06] 종료 화면 헤더 가운데 상단 정보 라인 — 1줄: 가상 날짜(GameDateStrip과 동일한
    // kstDateKey 기준), 2줄(플레이오프 경기만): "{라운드} {n}차전 · 시리즈 {상위시드} w-l {하위시드}".
    // n차전/시리즈 스코어는 TournamentBracketView의 seriesTallies와 같은 방식 — 같은 시리즈의
    // 공개된(isFinal) 경기를 날짜순으로 누적해 "이 경기까지의" 전적을 계산한다(스포일러 방지:
    // 이 경기 이후의 결과는 포함하지 않음).
    const finalHeaderDateLabel = practice
        ? (practiceRow ? fmtFullDate(practiceRow.virtual_date) : null)
        : scheduleGame
            ? fmtFullDate(kstDateKey(scheduleGame, league?.type === 'main_league'))
            : null;
    const finalHeaderStage = useMemo<{ stage: string; score: string | null } | null>(() => {
        if (practice) return { stage: '트레이닝', score: null };
        if (!scheduleGame?.isPlayoff || !scheduleGame.seriesId) return null;
        const seriesList: any[] = (league?.bracket_data as any)?.series ?? [];
        const series = seriesList.find(sr => sr.id === scheduleGame.seriesId);
        if (!series) return { stage: '플레이오프', score: null };
        const stage = computePlayoffStageLabel(series, league?.bracket_data);
        const games = schedule
            .filter(g => g.seriesId === scheduleGame.seriesId)
            .sort((a, b) => a.date.localeCompare(b.date));
        const idx = games.findIndex(g => g.id === scheduleGame.id);
        let hi = 0, lo = 0;
        for (const g of games.slice(0, idx < 0 ? games.length : idx + 1)) {
            if (!isFinal(g, serverNow) || g.homeScore == null || g.awayScore == null) continue;
            const winnerId = g.homeScore > g.awayScore ? g.homeTeamId : g.awayTeamId;
            if (winnerId === series.higherSeedId) hi++;
            else if (winnerId === series.lowerSeedId) lo++;
        }
        const abbrOf = (slug: string) => leagueTeams.find(t => t.team_slug === slug)?.team_abbr ?? slug.toUpperCase().slice(0, 3);
        return { stage, score: `${abbrOf(series.higherSeedId)} ${hi} - ${lo} ${abbrOf(series.lowerSeedId)}` };
    }, [practice, scheduleGame, league?.bracket_data, schedule, serverNow, leagueTeams]);
    // [2026-10-28] 폰 상단 줄(H4) — 공용 상단 바 대신 ‹ + "날짜 · 단계"(플레이오프면 라운드 · 시리즈 스코어). 레이아웃이 game 라우트에서 상단 바를 생략한다.
    const phoneHeaderTitle = [
        finalHeaderDateLabel,
        finalHeaderStage ? finalHeaderStage.stage : (isAllstar ? null : '정규시즌'),
        finalHeaderStage?.score ?? null,
    ].filter(Boolean).join(' · ');
    const phoneHeader = isPhone ? (
        <MobilePushHeader
            title={<span className="text-sm font-semibold text-slate-300 truncate">{phoneHeaderTitle}</span>}
            onBack={() => {
                if (((window.history.state as { idx?: number } | null)?.idx ?? 0) > 0) navigate(-1);
                else navigate(practice ? `/multi/leagues/${leagueId}/season/tactics?tab=trainingLog` : `/multi/leagues/${leagueId}/season/schedule`);
            }}
        />
    ) : null;
    // 폰은 하단 탭 바(fixed)가 화면 위에 겹치므로 루트에 그 높이만큼 아래 여백 — 안쪽 스크롤 상자들이 탭 바 위에서 끝난다.
    const phoneRootStyle: React.CSSProperties | undefined = isPhone ? { paddingBottom: `calc(${MOBILE_TAB_BAR_HEIGHT}px + env(safe-area-inset-bottom))` } : undefined;
    // 올스타/라이징스타는 가상 팀 ID라 leagueTeams에 없다 — useAllStarTeamDisplay가 이름/테마색/
    // 로스터를 대신 제공(동부·서부는 컨퍼런스 대표색, 라이징스타는 시즌별 주장 성 기반 팀명).
    const homeAllstarInfo = homeTeamId ? allstarDisplay[homeTeamId] : undefined;
    const awayAllstarInfo = awayTeamId ? allstarDisplay[awayTeamId] : undefined;

    const homeColor = homeTeam?.color_primary ?? homeAllstarInfo?.colorPrimary ?? '#4f46e5';
    const homeText  = homeTeam?.color_text    ?? homeAllstarInfo?.colorText    ?? getReadableTextColor(homeColor);
    const awayColor = awayTeam?.color_primary ?? awayAllstarInfo?.colorPrimary ?? '#0f172a';
    const awayText  = awayTeam?.color_text    ?? awayAllstarInfo?.colorText    ?? getReadableTextColor(awayColor);
    const homeAbbr  = homeTeam?.team_abbr ?? homeAllstarInfo?.abbr ?? (homeTeamId?.toUpperCase().slice(0, 3) ?? 'HOM');
    const awayAbbr  = awayTeam?.team_abbr ?? awayAllstarInfo?.abbr ?? (awayTeamId?.toUpperCase().slice(0, 3) ?? 'AWY');
    const homeName  = homeTeam?.team_name ?? homeAllstarInfo?.name ?? homeTeamId ?? '';
    const awayName  = awayTeam?.team_name ?? awayAllstarInfo?.name ?? awayTeamId ?? '';
    const homeRosterIds = homeTeam?.roster ?? homeAllstarInfo?.roster ?? [];
    const awayRosterIds = awayTeam?.roster ?? awayAllstarInfo?.roster ?? [];
    // [Fix 2026-08-05] "경기 전환 시 헤더에 HOM/AWY 같은 하드코딩 폴백이 잠깐 보인다" 버그 —
    // homeTeamId/awayTeamId가 아직 없으면(짧은 코드→실제 game_id 변환 중, 또는 schedule에서
    // 아직 못 찾음) homeAbbr/awayAbbr가 마지막 방어선인 'HOM'/'AWY' 리터럴로 떨어진다.
    // 헤더 렌더 지점에서 이 값 대신 스켈레톤을 보여줄지 판단하는 플래그.
    const homeInfoLoading = !homeTeamId;
    const awayInfoLoading = !awayTeamId;

    // 헤더 팀명 아래 표시할 시즌 전적(W-L) — schedule 기반, final 처리된(리플레이 공개 완료) 경기만 집계.
    // [Fix 2026-08-05] revealedSeriesById와 동일한 이유로 serverNow 대신 15초 버킷 사용 —
    // 전적은 경기 하나가 리플레이 종료될 때만 바뀌므로 초 단위 정확도가 필요 없다.
    const wl = useMemo(() => {
        const slugs = [homeTeamId, awayTeamId].filter((s): s is string => !!s);
        return computeWL(schedule, slugs, serverNow, league?.type === 'tournament');
    }, [schedule, homeTeamId, awayTeamId, revealBucket, league?.type]); // eslint-disable-line react-hooks/exhaustive-deps
    const homeWL = homeTeamId ? wl[homeTeamId] : undefined;
    const awayWL = awayTeamId ? wl[awayTeamId] : undefined;

    // [Fix 2026-08-05] "박스스코어도 중계 종료 후 공개된다는 안내 대신 원래 박스스코어 그대로
    // (스탯 0)" 요청 — scheduled 상태엔 game_pbp가 없어 실제 스탯이 없지만, 팀 로스터
    // (league_teams.roster, 이미 확정된 선수 ID 배열)는 항상 있으므로 그 선수 명단으로 스탯
    // 전부 0인 PlayerBoxScore를 만들어 BoxScorePlaceholder 대신 실제 박스스코어 표처럼 보여준다.
    const [scheduledRosterCache, setScheduledRosterCache] = useState<Record<string, { name: string; position: string }>>({});
    // [Fix 2026-08-05] "경기 전환 시 선수 이름이 UUID로 잠깐 보인다" 버그 — 아래 buildZeroStatBox가
    // 이름을 못 구하면 UUID를 그대로 쓰던 게 원인. 캐시 자체도 리셋되지 않아 이전 경기의(다른 선수
    // ID 기준) 캐시가 새 경기에서도 안 맞게 남아있었다. resolvedGameId가 바뀌면 즉시 비운다.
    useEffect(() => {
        setScheduledRosterCache({});
    }, [resolvedGameId]);
    useEffect(() => {
        if (displayState !== 'scheduled') return;
        const ids = [...homeRosterIds, ...awayRosterIds];
        if (ids.length === 0) return;
        let cancelled = false;
        (async () => {
            const data = await fetchMetaPlayersByRosterIds(room?.id, ids, 'id, name, position').catch(() => null);
            if (cancelled || !data) return;
            const map: Record<string, { name: string; position: string }> = {};
            for (const raw of data) map[String(raw.id)] = { name: raw.name as string, position: raw.position as string };
            setScheduledRosterCache(map);
        })();
        return () => { cancelled = true; };
    }, [displayState, homeRosterIds, awayRosterIds]);

    const buildZeroStatBox = (roster: string[] | undefined): PlayerBoxScore[] =>
        (roster ?? []).map(id => ({
            playerId: id,
            // [Fix 2026-08-05] 캐시 미도착 시 UUID를 그대로 이름으로 쓰지 않음 — 빈 문자열을
            // 반환해 PlayerBoxPanel이 스켈레톤 바를 렌더링하도록 신호를 준다.
            playerName: scheduledRosterCache[id]?.name ?? '',
            position: scheduledRosterCache[id]?.position ?? '',
            pts: 0, reb: 0, offReb: 0, defReb: 0, ast: 0, stl: 0, blk: 0, tov: 0, tovForced: 0,
            fgm: 0, fga: 0, p3m: 0, p3a: 0, ftm: 0, fta: 0,
            rimM: 0, rimA: 0, midM: 0, midA: 0,
            mp: 0, g: 0, gs: 0, pf: 0, techFouls: 0, flagrantFouls: 0, plusMinus: 0,
            contestedAttempted: 0, contestedMade: 0,
            defRimAttempted: 0, defRimMade: 0, defMidAttempted: 0, defMidMade: 0,
            defThreeAttempted: 0, defThreeMade: 0,
            defRAAttempted: 0, defRAMade: 0, defITPAttempted: 0, defITPMade: 0,
            defMIDAttempted: 0, defMIDMade: 0, defCNRAttempted: 0, defCNRMade: 0,
            defWINGAttempted: 0, defWINGMade: 0, defATBAttempted: 0, defATBMade: 0,
            condition: 100,
        }));
    const scheduledHomeBox = useMemo(() => buildZeroStatBox(homeRosterIds), [homeRosterIds, scheduledRosterCache]);
    const scheduledAwayBox = useMemo(() => buildZeroStatBox(awayRosterIds), [awayRosterIds, scheduledRosterCache]);

    // ── 파생 상태 ──────────────────────────────────────────────────────────────

    const homeStats = useMemo(
        () => computeTeamStats(visibleEvents, visibleShotEvents, gameData?.home_team_id ?? ''),
        [visibleEvents, visibleShotEvents, gameData?.home_team_id],
    );
    const awayStats = useMemo(
        () => computeTeamStats(visibleEvents, visibleShotEvents, gameData?.away_team_id ?? ''),
        [visibleEvents, visibleShotEvents, gameData?.away_team_id],
    );
    // 인사이트 탭(ORTG/DRTG 포제션 추정)용 — 박스스코어 집계에서 팀 합산 공격 리바운드만 필요
    const homeOreb = useMemo(() => (gameData?.home_box ?? []).reduce((s, p) => s + (p.offReb || 0), 0), [gameData?.home_box]);
    const awayOreb = useMemo(() => (gameData?.away_box ?? []).reduce((s, p) => s + (p.offReb || 0), 0), [gameData?.away_box]);

    // ── 박스스코어 점진 공개 (live 구간) ────────────────────────────────────────
    const hasBoxTimeline = (gameData?.box_timeline?.length ?? 0) > 0;

    // 라이브 화면에 넘기는 박스 틱 — 받은 것(선공개 구간 포함) 중 제시각이 된 것만. 개수가 같으면 같은 배열을 돌려준다.
    const visibleTicksRef = useRef<{ src: BoxTick[] | null; out: BoxTick[] }>({ src: null, out: [] });
    const visibleBoxTimeline = useMemo<BoxTick[] | undefined>(() => {
        const all = gameData?.box_timeline;
        if (!all || displayState !== 'live') return all;
        const replayMs = getReplayDurationMs();
        let n = 0;
        while (n < all.length && (all[n].t / TOTAL_GAME_SECONDS) * replayMs <= liveElapsedMs) n++;
        const prev = visibleTicksRef.current;
        if (prev.src === all && prev.out.length === n) return prev.out;
        const out = n === all.length ? all : all.slice(0, n);
        visibleTicksRef.current = { src: all, out };
        return out;
    }, [gameData, liveElapsedMs, displayState]);

    const liveHomeBox = useMemo<PlayerBoxScore[]>(() => {
        if (!gameData || displayState !== 'live' || !hasBoxTimeline) return [];
        return buildLiveBox(gameData?.box_timeline ?? [], liveElapsedMs, gameData?.home_box ?? []);
    }, [gameData, liveElapsedMs, displayState, hasBoxTimeline]);

    const liveAwayBox = useMemo<PlayerBoxScore[]>(() => {
        if (!gameData || displayState !== 'live' || !hasBoxTimeline) return [];
        return buildLiveBox(gameData?.box_timeline ?? [], liveElapsedMs, gameData?.away_box ?? []);
    }, [gameData, liveElapsedMs, displayState, hasBoxTimeline]);

    // [2026-11-05] 팀 미스크 득점 4종(POTV/FBPS/PITP/SPTS) — 라이브는 박스 틱 m을 리플레이 시점까지 누적(스포일러 없음). 틱에 m이 없는 구버전 경기는 null(행 숨김).
    const liveMisc = useMemo(() => {
        if (!gameData || displayState !== 'live') return null;
        return buildLiveMisc(gameData.box_timeline ?? [], liveElapsedMs);
    }, [gameData, liveElapsedMs, displayState]);

    // 종료 화면 팀 기록 탭용 최종값 — 틱 m이 있으면 전체 합, 없는 구버전은 저장된 team_misc. 둘 다 없으면 null(4행 숨김).
    // 서버 응답(final)에 team_misc가 없을 때(서버 배포 전·구버전 응답)는 game_pbp에서 team_misc 한 컬럼만 직접 조회 — RLS가 공개(+지연) 뒤 멤버에게 허용.
    const [fetchedTeamMisc, setFetchedTeamMisc] = useState<GamePbpRow['team_misc']>(null);
    const needsMiscFetch = displayState === 'final' && !!gameData && !practice
        && !(gameData.box_timeline ?? []).some(t => t.m) && !gameData.team_misc;
    useEffect(() => {
        if (!needsMiscFetch || !room?.id || !resolvedGameId) return;
        let cancelled = false;
        supabase.from('game_pbp').select('team_misc').eq('room_id', room.id).eq('game_id', resolvedGameId).maybeSingle()
            .then(({ data }) => { if (!cancelled) setFetchedTeamMisc((data?.team_misc as GamePbpRow['team_misc']) ?? null); });
        return () => { cancelled = true; };
    }, [needsMiscFetch, room?.id, resolvedGameId]);
    const finalMisc = useMemo(() => {
        if (!gameData || displayState !== 'final') return null;
        const fromTicks = buildLiveMisc(gameData.box_timeline ?? [], Infinity);
        if (fromTicks) return fromTicks;
        const m = gameData.team_misc ?? fetchedTeamMisc;
        return m ? { home: [m.home.potv, m.home.fbps, m.home.pitp, m.home.spts], away: [m.away.potv, m.away.fbps, m.away.pitp, m.away.spts] } : null;
    }, [gameData, displayState, fetchedTeamMisc]);

    // ── 체력 배지 (docs/plan/multiplayer-fatigue.md 5장) ───────────────────────────
    // 예정: 현재 체력(공용 훅) / 라이브: box_timeline tick.c를 리플레이 시점까지 누적(없는 옛 경기는 훅 = 경기 전 체력) /
    // 종료: 최종 박스스코어의 condition(경기 종료 시점). 리플레이 시점 값이라 스포일러 아님.
    const rosterIdsKey = `${homeRosterIds.join(',')}|${awayRosterIds.join(',')}`;
    // eslint-disable-next-line react-hooks/exhaustive-deps
    const conditionIds = useMemo(() => [...homeRosterIds, ...awayRosterIds], [rosterIdsKey]);
    const dbConditions = useMultiPlayerConditions(conditionIds);
    const liveStatFlashes = useMemo(() => {
        if (!gameData || displayState !== 'live' || !hasBoxTimeline) return undefined;
        return liveStatFlashesAt(gameData.box_timeline ?? [], liveElapsedMs);
    }, [gameData, liveElapsedMs, displayState, hasBoxTimeline]);
    const liveConditions = useMemo(() => {
        if (!gameData || displayState !== 'live' || !hasBoxTimeline) return null;
        return liveConditionsAt(gameData.box_timeline ?? [], liveElapsedMs);
    }, [gameData, liveElapsedMs, displayState, hasBoxTimeline]);
    const finalConditions = useMemo(() => {
        if (displayState !== 'final' || !gameData) return null;
        return new Map<string, number | null>(
            [...(gameData.home_box ?? []), ...(gameData.away_box ?? [])]
                .filter(p => p.condition != null)
                .map(p => [p.playerId, p.condition]),
        );
    }, [displayState, gameData]);
    const boxConditions: Map<string, number | null> | undefined =
        finalConditions ?? liveConditions ?? dbConditions;

    // [2026-08-03] 라이브 화면에서도 인사이트 패널(GameInsightsPanel)을 실시간으로 보여주기 위한
    // 스포일러 세이프 값들 — homeOreb/awayOreb/maxQuarter는 항상 gameData 전체(최종 데이터)
    // 기준이라 그대로 넘기면 스포일러가 됨. liveHomeBox/liveAwayBox(box_timeline을 elapsed까지만
    // 누적)와 maxSelectableQ(지금까지 공개된 로그 기준 최대 쿼터) 기반으로 새로 계산.
    const liveHomeOreb = useMemo(() => liveHomeBox.reduce((s, p) => s + (p.offReb || 0), 0), [liveHomeBox]);
    const liveAwayOreb = useMemo(() => liveAwayBox.reduce((s, p) => s + (p.offReb || 0), 0), [liveAwayBox]);

    // ── 전광판(Jumbotron) 이벤트 감지 ───────────────────────────────────────
    // liveHomeBox/liveAwayBox는 serverNow가 틱할 때마다 재계산되므로, 직전 스냅샷과 비교해
    // "마일스톤을 새로 넘은" 선수만 찾아 큐에 쌓는다(모든 스탯 증가가 아니라 crossedMilestone 통과분만).
    const [jumbotronQueue, setJumbotronQueue] = useState<JumbotronEvent[]>([]);
    const [activeJumbotron, setActiveJumbotron] = useState<JumbotronEvent | null>(null);
    const jumbotronPrevRef = useRef<Record<string, Record<JumbotronStat, number>>>({});

    useEffect(() => {
        if (liveHomeBox.length === 0 && liveAwayBox.length === 0) return;
        const homeIds = new Set(liveHomeBox.map(p => p.playerId));
        const all = [...liveHomeBox, ...liveAwayBox];
        const prev = jumbotronPrevRef.current;
        const newEvents: JumbotronEvent[] = [];

        for (const p of all) {
            const snap: Record<JumbotronStat, number> = { pts: p.pts, reb: p.reb, ast: p.ast, stl: p.stl, blk: p.blk, tov: p.tov, pf: p.pf ?? 0 };
            const old = prev[p.playerId];
            if (old) {
                for (const stat of JUMBOTRON_STATS) {
                    const milestone = crossedMilestone(stat, old[stat], snap[stat]);
                    if (milestone != null) {
                        newEvents.push({ kind: 'stat', key: `${p.playerId}-${stat}-${milestone}`, player: p, stat, value: milestone, isHome: homeIds.has(p.playerId) });
                    }
                }
                const combo = crossedCombo(old, snap);
                if (combo != null) {
                    newEvents.push({ kind: 'combo', key: `${p.playerId}-combo-${combo}`, player: p, combo, isHome: homeIds.has(p.playerId) });
                }
            }
            prev[p.playerId] = snap;
        }

        // [Fix 2026-08-03] 큐를 무제한으로 쌓지 않고 최근 N개만 유지 — 이벤트가 표시시간(2.2초)보다
        // 자주 발생하면(득점만 해도 평균 ~3초 간격) 큐가 계속 밀려 PBP 로그보다 점점 뒤처져 보이는
        // 문제가 있었음. 아래 "큐 전진" 이펙트가 항상 큐의 마지막(최신) 항목만 꺼내 쓰므로, 여기서는
        // 한 렌더 틱에 몰릴 수 있는 이벤트에 대한 안전장치로만 살짝 캡을 둔다.
        if (newEvents.length > 0) setJumbotronQueue(q => [...q, ...newEvents].slice(-5));
    }, [liveHomeBox, liveAwayBox]);

    // [2026-12-08] 흐름 안내(경기 시작·쿼터 시작/종료·하프타임 등 teamId === 'SYSTEM')는 전광판에서 빼고 라이브코멘터리가 맡는다.
    // 라이브코멘터리는 가장 최근 한 줄만 띄우는데, 안내 줄은 바로 다음 플레이에 덮이므로(쿼터 사이에도 중계가 쉬지 않음)
    // 한 줄당 FLOW_COMMENTARY_HOLD_MS 동안 붙잡아 두고 그 뒤에 가장 최근 줄로 넘어간다. 플레이끼리는 바로 교체.
    // 안내 줄이 한꺼번에 여러 개 드러나면(쿼터 경계의 "1쿼터 종료" + "2쿼터 시작") 순서대로 하나씩 보여준다.
    // 처음 불러온 시점에 이미 지나간 줄은 기준선만 잡는다(중간 입장 시 지난 안내를 다시 띄우지 않음).
    const [commentaryIdx, setCommentaryIdx] = useState(-1);
    const commentarySeenRef = useRef<number | null>(null);
    const commentaryQueueRef = useRef<number[]>([]);                              // 아직 안 보여준 안내 줄(인덱스)
    const commentaryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);   // 안내 줄을 붙잡고 있는 동안만 값이 있음
    const visibleLenRef = useRef(0);
    visibleLenRef.current = visibleEvents.length;
    const advanceCommentaryRef = useRef<() => void>(() => {});
    advanceCommentaryRef.current = () => {
        const next = commentaryQueueRef.current.shift();
        if (next === undefined) {
            commentaryTimerRef.current = null;
            setCommentaryIdx(visibleLenRef.current - 1);
            return;
        }
        setCommentaryIdx(next);
        commentaryTimerRef.current = setTimeout(() => advanceCommentaryRef.current(), FLOW_COMMENTARY_HOLD_MS);
    };
    useEffect(() => {
        const resetHold = () => {
            commentaryQueueRef.current = [];
            if (commentaryTimerRef.current) { clearTimeout(commentaryTimerRef.current); commentaryTimerRef.current = null; }
        };
        if (!gameData) { commentarySeenRef.current = null; resetHold(); return; }
        const len = visibleEvents.length;
        const seen = commentarySeenRef.current;
        if (seen === null || len < seen) {   // 첫 기준선, 또는 되감기(개발용 반복 재생)
            commentarySeenRef.current = len;
            resetHold();
            setCommentaryIdx(len - 1);
            return;
        }
        if (len === seen) return;
        for (let i = seen; i < len; i++) {
            if (visibleEvents[i].teamId === 'SYSTEM' && !isGameEndLog(visibleEvents[i])) commentaryQueueRef.current.push(i);
        }
        commentarySeenRef.current = len;
        if (commentaryTimerRef.current) return;                    // 안내 줄을 붙잡는 중 — 끝나면 큐 또는 가장 최근 줄로
        if (commentaryQueueRef.current.length > 0) advanceCommentaryRef.current();
        else setCommentaryIdx(len - 1);
    }, [visibleEvents, gameData]);
    useEffect(() => () => { if (commentaryTimerRef.current) clearTimeout(commentaryTimerRef.current); }, []);

    // [Fix 2026-08-03] 큐의 "가장 오래된" 항목이 아니라 "가장 최신" 항목을 꺼내 쓰고, 나머지(더 오래된
    // 대기열)는 전부 버린다 — PBP 로그가 이미 지나간 옛날 이벤트를 뒤늦게 보여주는 대신, 항상 "지금
    // 막 일어난 일"에 가까운 걸 보여주는 실제 전광판/방송 그래픽에 가까운 동작. 표시시간도 4초 →
    // 2.2초로 줄여 큐가 애초에 잘 쌓이지 않도록 함.
    useEffect(() => {
        if (activeJumbotron || jumbotronQueue.length === 0) return;
        setActiveJumbotron(jumbotronQueue[jumbotronQueue.length - 1]);
        setJumbotronQueue([]);
    }, [jumbotronQueue, activeJumbotron]);

    useEffect(() => {
        if (!activeJumbotron) return;
        const t = setTimeout(() => setActiveJumbotron(null), 2200);
        return () => clearTimeout(t);
    }, [activeJumbotron]);

    // [2026-12-08] "경기 결과 보기" 버튼 — 종료 뒤 머무르는 동안 표시(전광판 종료 문구가 없어져 기다릴 것이 없음).
    const showResultButton = holdLive;

    // 현재 코트 위 선수(양 팀 합산) — 박스스코어 행 하이라이트용
    const onCourtIds = useMemo<Set<string>>(() => {
        // 종료 뒤 머무르는 중엔 코트 위 강조를 끈다
        if (!gameData || displayState !== 'live' || holdLive || !hasBoxTimeline) return new Set();
        return getOnCourtIds(gameData?.box_timeline ?? [], liveElapsedMs);
    }, [gameData, liveElapsedMs, displayState, holdLive, hasBoxTimeline]);

    const currentScore = useMemo(() => {
        const last = [...visibleEvents].reverse().find(e => e.homeScore != null);
        return last ? { home: last.homeScore ?? 0, away: last.awayScore ?? 0 } : { home: 0, away: 0 };
    }, [visibleEvents]);

    // 스코어링 런 — 마지막으로 공개된 득점 이벤트에 찍힌 런 상태를 그대로 표시.
    // 저장 당시 시뮬레이션이 실시간으로 판정한 값이라 싱글플레이어 라이브 화면과 동일한 정의를 따른다.
    const activeRun = useMemo(() => {
        if (holdLive) return null;   // 종료 뒤엔 런 표시 없음
        const lastScore = [...visibleEvents].reverse().find(e => e.type === 'score' || e.type === 'freethrow');
        if (!lastScore?.runTeamId) return null;
        const isHomeRunning = lastScore.runTeamId === gameData?.home_team_id;
        const teamPts = (isHomeRunning ? lastScore.runHomePts : lastScore.runAwayPts) ?? 0;
        const oppPts  = (isHomeRunning ? lastScore.runAwayPts : lastScore.runHomePts) ?? 0;
        return { teamId: lastScore.runTeamId, teamPts, oppPts };
    }, [visibleEvents, gameData?.home_team_id, holdLive]);

    const currentQuarter = visibleEvents.length > 0 ? normalizePeriod(visibleEvents[visibleEvents.length - 1].quarter, otVisible) : 1;

    // 파울(현재 쿼터) / 타임아웃 잔여 — 싱글플레이어와 동일하게 표시.
    // 파울은 지금까지 공개된 이벤트 중 '이번 쿼터'의 foul 타입 개수를 세어 파생하고,
    // 타임아웃은 마지막으로 공개된 타임아웃 로그의 잔여치를 그대로 읽는다(엔진이 저장해둔 값).
    // foulTeamId 기반으로 집계 — 'foul' 타입뿐 아니라 슈팅파울('freethrow' 타입, teamId는 공격팀으로
    // 찍혀 있어 이걸로는 못 셈)까지 정확히 잡는다. 오펜시브/테크니컬 파울은 팀파울(보너스)에 안 들어가므로 제외.
    const homeFouls = useMemo(
        () => visibleEvents.filter(e => e.foulTeamId === gameData?.home_team_id && e.quarter === currentQuarter).length,
        [visibleEvents, currentQuarter, gameData?.home_team_id],
    );
    const awayFouls = useMemo(
        () => visibleEvents.filter(e => e.foulTeamId === gameData?.away_team_id && e.quarter === currentQuarter).length,
        [visibleEvents, currentQuarter, gameData?.away_team_id],
    );
    const timeoutsLeft = useMemo(() => {
        const reversed = [...visibleEvents].reverse();
        const lastHome = reversed.find(e => e.timeoutsLeft != null && e.teamId === gameData?.home_team_id);
        const lastAway = reversed.find(e => e.timeoutsLeft != null && e.teamId === gameData?.away_team_id);
        return {
            home: lastHome?.timeoutsLeft ?? TEAM_TIMEOUTS_TOTAL,
            away: lastAway?.timeoutsLeft ?? TEAM_TIMEOUTS_TOTAL,
        };
    }, [visibleEvents, gameData?.home_team_id, gameData?.away_team_id]);

    const currentMinute  = useMemo(() => {
        if (visibleEvents.length === 0) return 0;
        const last = visibleEvents[visibleEvents.length - 1];
        return Math.floor(toGameSeconds(last) / 60);
    }, [visibleEvents]);

    // isLive/showBox: reveal 상태 자체가 단일 진실 소스 — scheduledAt+10분 전이면 live, 이후 final.
    const isLive         = displayState === 'live';
    const showBox        = displayState === 'final';
    const isScheduled    = displayState === 'scheduled';
    // [Fix 2026-08-04] "카운트다운을 별도 전체화면이 아니라 점보트론(헤더 가운데) 영역에" 요청 —
    // 예전엔 이 계산이 스케줄 전용 early-return 블록 안에만 있었음. 헤더에서도 써야 해서 위로 끌어올림.
    const scheduledStartMs      = scheduledAt ? new Date(scheduledAt).getTime() : null;
    const scheduledRemainingMs  = scheduledStartMs != null ? Math.max(0, scheduledStartMs - serverNow) : null;
    const scheduledStartLabel   = scheduledStartMs != null
        ? new Date(scheduledStartMs).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' })
        : '';
    const maxSelectableQ = visibleEvents.length > 0 ? normalizePeriod(Math.max(...visibleEvents.map(e => e.quarter)), otVisible) : 0;
    // [2026-10-23] 쿼터 셀렉터의 OT 칸은 "실제 플레이 로그"가 5쿼터 이상에 있을 때만. 엔진(liveEngine stepPossession)이
    // 4쿼터 종료 시 state.quarter=5로 올린 뒤 '경기 종료 (Final)' SYSTEM 로그를 남겨서, 연장이 없어도 그 로그 하나가
    // quarter 5로 저장된다 — 그래서 전체 로그 최대값으로 세면 항상 OT1이 떴음. SYSTEM 로그는 제외하고, 스포일러 방지를
    // 위해 공개된(visible) 로그 기준으로만 센다.
    // [2026-10-26] 4 + 실제 연장 수 — 예전엔 "SYSTEM 외 로그의 최대 쿼터"라 옛 경기의 동점 버저비터(5쿼터) 경기가 OT1로 잡혔다
    const maxQuarter     = 4 + otVisible;
    // 라이브 인사이트 패널용 — maxQuarter는 항상 최종 경기 기준이라 연장전 여부가 스포일러가 됨.
    // 지금까지 공개된 로그 기준(maxSelectableQ)으로 대체(최소 4쿼터는 보장).
    const liveMaxQuarter       = Math.max(maxSelectableQ, 4);
    const quarterLabel         = isLive && !holdLive ? periodShortLabel(currentQuarter, otVisible) : 'Final';
    const currentTimeRemaining = !holdLive && visibleEvents.length > 0 ? visibleEvents[visibleEvents.length - 1].timeRemaining : '';
    // [2026-12-08] 게임클락 1분 미만(각 쿼터·연장 공통)이면 빨간색 — timeRemaining은 "분:초" 문자열
    const clockUnderMinute = /^0?0:/.test(currentTimeRemaining);
    const clockColor = clockUnderMinute ? 'text-red-500' : 'text-slate-300';
    const openResult = () => setResultOpenedFor(resolvedGameId ?? null);
    // [2026-12-08] 경기 종료 코멘터리 — 종료 안내 줄이 공개된 뒤에만 만든다(그 시점엔 currentScore가 최종 점수).
    // 중계 로그(라이브·결과 화면)에서 "경기 종료 (Final)" 줄 대신 표시. 전광판 문구는 짧은 원문 그대로.
    const gameEndText = useMemo(() => {
        if (!visibleEvents.some(isGameEndLog)) return null;
        return gameEndCommentary({
            homeName, awayName, homeScore: currentScore.home, awayScore: currentScore.away,
            otPeriods: otVisible, buzzerPlayer: findBuzzerWinner(visibleEvents), seed: gameData?.game_id ?? resolvedGameId ?? '',
        });
    }, [visibleEvents, homeName, awayName, currentScore, otVisible, gameData?.game_id, resolvedGameId]);
    // [2026-12-08] 타임아웃 코멘터리 — 공개된 로그만 근거로 타임아웃 줄마다 문장을 만든다(키 = 로그 객체).
    // 중계 로그에는 뒤에 "(잔여 N회)"를 붙이고, 라이브코멘터리 박스에는 문장만.
    const timeoutTexts = useMemo(
        () => buildTimeoutCommentary(visibleEvents, { homeTeamId: homeTeamId ?? '', homeName, awayName, seed: gameData?.game_id ?? resolvedGameId ?? '' }),
        [visibleEvents, homeTeamId, homeName, awayName, gameData?.game_id, resolvedGameId],
    );
    // [2026-12-08] 흐름 안내 코멘터리 — 라이브코멘터리 박스에서만 사용(중계 로그는 엔진 원문 그대로).
    const flowTexts = useMemo(
        () => buildFlowCommentary(visibleEvents, { homeName, awayName, seed: gameData?.game_id ?? resolvedGameId ?? '' }),
        [visibleEvents, homeName, awayName, gameData?.game_id, resolvedGameId],
    );
    const pbpTextOf = (log: PbpLog): string => {
        const t = timeoutTexts.get(log);
        if (!t) return pbpDisplayText(log.text);
        return log.timeoutsLeft != null ? `${t} (잔여 ${log.timeoutsLeft}회)` : t;
    };
    const resultPbpLogs = useMemo(() => {
        const all = gameData?.events ?? [];
        if (!gameEndText && timeoutTexts.size === 0) return all;
        return all.map(e => {
            if (gameEndText && isGameEndLog(e)) return { ...e, text: gameEndText };
            const t = timeoutTexts.get(e);
            return t ? { ...e, text: e.timeoutsLeft != null ? `${t} (잔여 ${e.timeoutsLeft}회)` : t } : e;
        });
    }, [gameData?.events, gameEndText, timeoutTexts]);

    // 결과 화면(6섹션 통합 페이지) 스크롤스파이 — 뷰포트 상단 30% 안에 처음 걸리는 섹션을 active로 표시.
    // showBox(경기 종료) 상태에서만 의미가 있지만, 훅은 早리턴 이전에서 무조건 호출해야 하므로 여기 둠.
    useEffect(() => {
        if (!showBox || isPhone) return;   // 폰은 탭별 독립 화면 — 스크롤스파이 불필요
        const container = resultScrollRef.current;
        if (!container) return;
        const observer = new IntersectionObserver(
            (entries) => {
                const visible = entries.filter(e => e.isIntersecting);
                if (visible.length === 0) return;
                const topmost = visible.reduce((a, b) => (a.boundingClientRect.top < b.boundingClientRect.top ? a : b));
                const id = topmost.target.getAttribute('data-section');
                if (id) setActiveSection(id);
            },
            { root: container, rootMargin: '0px 0px -70% 0px', threshold: 0 }
        );
        Object.values(sectionRefs.current).forEach(el => el && observer.observe(el));
        return () => observer.disconnect();
    }, [showBox, gameData, isPhone]);

    // [2026-09-01] 박스스코어 딥링크 — 뉴스피드 등 외부에서 ?section=box로 들어오면 6섹션
    // 페이지가 준비되는 즉시(showBox=true) 그 섹션으로 스크롤. deepLinkedRef로 한 번만
    // 실행 — showBox/gameData가 폴링으로 계속 갱신돼도 사용자가 이미 다른 곳으로 스크롤한
    // 뒤에 강제로 다시 점프시키지 않는다.
    const deepLinkedRef = useRef(false);
    useEffect(() => {
        if (!showBox || deepLinkedRef.current) return;
        const section = searchParams.get('section');
        if (!section || !VALID_PBP_SECTIONS.includes(section as (typeof VALID_PBP_SECTIONS)[number])) return;
        if (isPhone) {
            deepLinkedRef.current = true;
            setActiveSection(section);
            return;
        }
        const el = sectionRefs.current[section];
        if (!el) return;
        deepLinkedRef.current = true;
        setActiveSection(section);
        el.scrollIntoView({ behavior: 'auto', block: 'start' });
    }, [showBox, gameData, searchParams, isPhone]);

    // ── final 전용: 싱글플레이어 탭 재사용을 위한 어댑터 + 집계 ─────────────────
    // [2026-10-23] 예정 상태(gameData 없음)엔 0스탯 로스터(scheduledHomeBox)로 어댑터를 만들어 박스스코어 탭에 명단이 뜨게 한다 —
    // rosterCache가 없어 스텁({id,name,position})만 들어가므로 OVR 칸은 PlayerIdentityCells의 스텁 판별로 스켈레톤이 된다(70 폴백 아님).
    const homeTeamAdapter = useMemo(
        () => buildTeamAdapter(homeTeamId ?? '', homeName, gameData?.home_box?.length ? gameData.home_box : scheduledHomeBox, rosterCacheWithStats),
        [homeTeamId, homeName, gameData?.home_box, scheduledHomeBox, rosterCacheWithStats],
    );
    const awayTeamAdapter = useMemo(
        () => buildTeamAdapter(awayTeamId ?? '', awayName, gameData?.away_box?.length ? gameData.away_box : scheduledAwayBox, rosterCacheWithStats),
        [awayTeamId, awayName, gameData?.away_box, scheduledAwayBox, rosterCacheWithStats],
    );
    const allBoxPlayers = useMemo(
        () => [...(gameData?.home_box ?? []), ...(gameData?.away_box ?? [])],
        [gameData?.home_box, gameData?.away_box],
    );
    const finalMvpId = useMemo(
        () => allBoxPlayers.length > 0
            ? allBoxPlayers.reduce((prev, curr) => (curr.pts > prev.pts ? curr : prev), allBoxPlayers[0]).playerId
            : '',
        [allBoxPlayers],
    );
    const finalLeaders = useMemo<GameStatLeaders>(() => ({
        pts: Math.max(0, ...allBoxPlayers.map(p => p.pts)),
        reb: Math.max(0, ...allBoxPlayers.map(p => p.reb)),
        ast: Math.max(0, ...allBoxPlayers.map(p => p.ast)),
        stl: Math.max(0, ...allBoxPlayers.map(p => p.stl)),
        blk: Math.max(0, ...allBoxPlayers.map(p => p.blk)),
        tov: Math.max(0, ...allBoxPlayers.map(p => p.tov)),
    }), [allBoxPlayers]);
    // [2026-10-23] 라이브 박스스코어 탭용 — 최종 박스(gameData.home_box)는 스포일러라 리플레이 시점 박스(liveHomeBox/liveAwayBox)로 리더·MVP 계산
    const liveAllBoxPlayers = useMemo(() => [...liveHomeBox, ...liveAwayBox], [liveHomeBox, liveAwayBox]);
    const liveMvpId = useMemo(
        () => liveAllBoxPlayers.length > 0
            ? liveAllBoxPlayers.reduce((prev, curr) => (curr.pts > prev.pts ? curr : prev), liveAllBoxPlayers[0]).playerId
            : '',
        [liveAllBoxPlayers],
    );
    const liveLeaders = useMemo<GameStatLeaders>(() => ({
        pts: Math.max(0, ...liveAllBoxPlayers.map(p => p.pts)),
        reb: Math.max(0, ...liveAllBoxPlayers.map(p => p.reb)),
        ast: Math.max(0, ...liveAllBoxPlayers.map(p => p.ast)),
        stl: Math.max(0, ...liveAllBoxPlayers.map(p => p.stl)),
        blk: Math.max(0, ...liveAllBoxPlayers.map(p => p.blk)),
        tov: Math.max(0, ...liveAllBoxPlayers.map(p => p.tov)),
    }), [liveAllBoxPlayers]);

    // ── Loading / Scheduled / Error ───────────────────────────────────────────

    // [Fix 2026-08-04] "다른 경기로 전환하면 화면 전체가 로더로 바뀐다" 피드백 — 이전엔 이
    // [2026-08-28] 날짜 스트립(GameDateStrip)은 더 이상 이 화면이 직접 그리지 않는다 —
    // MultiSeasonLayout이 헤더 바로 아래에 전역으로 하나만 그리도록 옮겨서(모든 시즌 화면에
    // 공통 배치), 여기서 또 그리면 이 화면(경기 관람)에서만 스트립이 중복 표시된다.

    // [Fix 2026-08-05] "예정 경기가 라이브로 전환되는 순간 박스스코어가 사라지고 안내 문구로
    // 바뀌었다가 다시 리셋된 것처럼 보인다" 버그 — scheduled→live는 resolvedGameId가 안 바뀌는
    // 자연스러운 시간 경과 전환인데, 이 두 게이트가 (a) isLoading이 방금 fetch를 시작하며 true로
    // 튀는 순간, (b) 그 fetch가 아직 안 끝나 gameData가 null인 순간을 매번 "화면 전체 교체"로
    // 처리해왔다. 실제로는 아래 useMemo들이 전부 `if (!gameData) return ...` 가드를 갖고 있어
    // gameData가 null이어도 본문이 크래시 없이 렌더되므로(스코어 0, 박스스코어는 팀 로스터 기반
    // 폴백 등), 굳이 전체 화면을 지울 필요가 없다. isLoading은 fetch 진행 여부를 나타낼 뿐 렌더를
    // 막을 필요는 없어 게이트에서 제거 — scheduledAt이 아직 미확정(최초 마운트/게임 전환 직후)일
    // 때만 스피너를 보여준다.
    if (scheduledAt === undefined) {
        return (
            <div className="flex flex-col h-full bg-slate-950 text-white overflow-hidden" style={phoneRootStyle}>
                {phoneHeader}
                <Spinner variant="page" className="bg-slate-950" />
            </div>
        );
    }

    // [Fix 2026-08-04] "시작 전 경기도 실제 시뮬레이션 뷰로 들어가서 점보트론에 카운트다운을
    // 보고 싶다" 요청으로, scheduled 전용 전체화면 분기를 제거 — 이제 헤더(팀 정보는 schedule
    // 폴백으로 채움, 가운데 컬럼엔 카운트다운)까지는 아래 메인 return을 그대로 타고, 본문만
    // "박스스코어/PBP 없음" 상태를 안내하는 자리표시자로 대체한다.
    // [Fix 2026-08-05] gameData가 null이라는 이유만으로 화면 전체를 안내 문구로 덮던 조건 제거 —
    // 위 주석과 동일한 이유로 본문이 null-safe하므로, 진짜 에러(error)일 때만 전체 화면을 대체한다.
    if (error) {
        return (
            <div className="flex flex-col h-full bg-slate-950 text-white overflow-hidden" style={phoneRootStyle}>
                {phoneHeader}
                {(() => {
                    const errorBody = (
                        <>
                            <InlineNotice tone={error.kind === 'preparing' ? 'info' : 'danger'} className="w-full max-w-md">{error.text}</InlineNotice>
                            {error.kind === 'preparing' && <span className="text-xs text-slate-500">5초 후 자동으로 다시 불러옵니다</span>}
                            {error.kind === 'failed' && <Button variant="secondary" onClick={() => setRetryTick(t => t + 1)}>다시 시도</Button>}
                            {error.kind === 'forbidden' && <Button variant="secondary" onClick={() => navigate(-1)}>뒤로가기</Button>}
                        </>
                    );
                    // [2026-11-17] 데스크톱은 오류 화면에서도 아래에 글로벌 푸터가 붙는다. 폰·태블릿은 예전 구조 그대로.
                    return hasFooterSlot
                        ? <BodyScroll className="flex flex-col items-center justify-center gap-4 px-6">{errorBody}</BodyScroll>
                        : <div className="flex-1 min-h-0 flex flex-col items-center justify-center gap-4 bg-slate-950 px-6">{errorBody}</div>;
                })()}
            </div>
        );
    }

    // 좌(원정)/우(홈) 박스스코어 패널 — 종료/라이브/예정(0스탯 로스터)/플레이스홀더 4분기를 한 헬퍼로(미러 블록 정리, 2026-10-13).
    // [Fix 2026-08-05] 예정→라이브 전환 직후 hasBoxTimeline이 아직 false인 짧은 구간에도 0스탯 로스터를 그대로 보여줘
    // BoxScorePlaceholder로 튀지 않게 — isScheduled 대신 "0스탯 로스터를 실제로 만들었는가"로 판단.
    const renderBoxPanel = (side: 'away' | 'home') => {
        const abbr = side === 'away' ? awayAbbr : homeAbbr;
        const linkProps = { playerById: rosterCache, getPlayerHref };
        if (showBox) return <PlayerBoxPanel players={(side === 'away' ? gameData?.away_box : gameData?.home_box) ?? []} label={abbr} conditions={boxConditions} {...linkProps} />;
        if (hasBoxTimeline) return <PlayerBoxPanel players={side === 'away' ? liveAwayBox : liveHomeBox} label={abbr} onCourtIds={onCourtIds} conditions={boxConditions} statFlashes={liveStatFlashes} {...linkProps} />;
        const scheduledBox = side === 'away' ? scheduledAwayBox : scheduledHomeBox;
        if (scheduledBox.length > 0) return <PlayerBoxPanel players={scheduledBox} label={abbr} conditions={boxConditions} {...linkProps} />;
        return <BoxScorePlaceholder label={abbr} />;
    };

    // [2026-10-23] PBP 피드 본문(헤더+쿼터 필터+로그 목록) — 게임 센터 가운데 카드와 플레이-바이-플레이 탭이 같은 JSX를 공유한다.
    // 훅은 없고 위에서 계산된 filteredLogs/quarterFilter 등만 참조하므로 렌더 직전에 한 번 만들어 두 곳에서 쓴다.
    const pbpFeedBody = (
        <>
        {/* 헤더(좌) + 쿼터 필터(우) */}
        <div className={`shrink-0 flex items-center bg-slate-800 border-b border-slate-700 ${isPhone ? 'pl-4 pr-3 h-11' : 'px-3 h-10'}`}>
            <div className="flex items-center justify-between gap-3 w-full">
                <p className={`${isPhone ? 'text-[13px] whitespace-nowrap' : 'text-sm'} text-slate-300 font-semibold`}>
                    플레이-바이-플레이
                </p>
                <SegmentedControl
                    size="sm"
                    value={String(quarterFilter)}
                    onChange={(v) => setQuarterFilter(Number(v))}
                    options={([0, 1, 2, 3, 4, ...(maxQuarter > 4 ? Array.from({ length: maxQuarter - 4 }, (_, i) => i + 5) : [])] as number[]).map(q => ({
                        value: String(q),
                        label: q === 0 ? '전체' : periodShortLabel(q, otVisible, '1Q'),
                        disabled: q > maxSelectableQ && q !== 0,
                    }))}
                />
            </div>
        </div>

        {/* PBP 스크롤 */}
        <div
            className="flex-1 min-h-0 overflow-y-auto text-sm bg-slate-900"
            style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' } as React.CSSProperties}
        >
            {/* [Fix 2026-08-05] "원정 코멘터리 | 원정 점수 | 쿼터 | 시간 | 홈 점수 | 홈 코멘터리"
                구조로 재편 — 이벤트가 어느 팀 소속인지에 따라 코멘터리가 좌(원정)/우(홈) 중
                한쪽에만 채워지고 반대쪽은 비워둔다(중앙 쿼터/시계/점수 기준 좌우 대칭 레이아웃). */}
            {isPhone ? (
            // [2026-10-28] 폰(§9-7, 목업 G2·G4): 원정 좌/홈 우 기록 분할 → 가운데 3칸을 왼쪽에 두고 기록 1칸. 글자 12(사용자 지시), 3칸 26·50·26 간격 2
            <div className="flex items-center gap-2 px-4 h-8 bg-slate-950 sticky top-0 z-10 border-b border-slate-800 shadow-sm">
                <div className="flex items-center gap-0.5 flex-shrink-0">
                    <div className="w-[26px] text-center text-[11px] font-black text-slate-500 whitespace-nowrap">{awayAbbr}</div>
                    <div className="w-[50px] text-center text-xs font-black text-slate-500">시간</div>
                    <div className="w-[26px] text-center text-[11px] font-black text-slate-500 whitespace-nowrap">{homeAbbr}</div>
                </div>
                <div className="flex-1 text-xs font-black text-slate-500">기록</div>
            </div>
            ) : (
            <div className="flex items-center gap-2 px-3 h-8 bg-slate-950 sticky top-0 z-10 border-b border-slate-800 shadow-sm">
                <div className="flex-1 text-right text-sm font-black text-slate-500 truncate">{awayName}</div>
                {/* [Fix 2026-08-05] "양 팀 스코어와 시간 컬럼 간격이 너무 넓다" 요청 — 이 3칸만
                    별도 gap-1로 묶어서 본문 행의 centerCols와 동일하게 좁힘(바깥 코멘터리 칸
                    사이 gap-2는 그대로 유지). */}
                <div className="flex items-center gap-1 flex-shrink-0">
                    <div className="w-8 text-center text-sm font-black text-slate-500"></div>
                    <div className="w-20 text-center text-sm font-black text-slate-500">시간</div>
                    <div className="w-8 text-center text-sm font-black text-slate-500"></div>
                </div>
                <div className="flex-1 text-sm font-black text-slate-500 truncate">{homeName}</div>
            </div>
            )}
            {/* [2026-10-23] divide-y 대신 행마다 border-b — divide-y는 맨 위 행(첫 자식)엔 선이 없다가 새 로그가 위에
                끼어들어 둘째 행이 되는 순간 border-top이 생기는데, 그 행의 border-color가 preflight 기본(gray-200)에서
                slate로 바뀌는 걸 transition-colors가 150ms 동안 보간해 흰 선이 번쩍였다. 행마다 색을 마운트 때 고정하면 사라진다. */}
            <div>
                {filteredLogs.map(({ log, idx }, i) => {
                    const isHome      = log.teamId === (homeTeamId ?? '');
                    const isScore     = log.type === 'score';
                    const isFT        = log.type === 'freethrow';
                    const isFoul      = log.type === 'foul';
                    const isTurnover  = log.type === 'turnover';
                    const isBlock     = log.type === 'block';
                    const isInfo      = log.type === 'info' || log.type === 'timeout';
                    const isInjury    = log.type === 'injury';
                    // [Fix] teamId === 'SYSTEM'이 실제 엔진 마커 — 텍스트 매칭은 "2쿼터 시작"처럼
                    // '경기 시작'/'종료'/'하프 타임'을 포함하지 않는 로그를 놓쳤음 (GamePbpTab.tsx 동일 수정 참고)
                    const isFlowEvent = log.teamId === 'SYSTEM';

                    // [Fix 2026-08-05] "가장 최신 로그 행은 배경을 살짝 밝게 켰다가 시간에 따라
                    // 페이드"— 지금 필터/정렬 결과에서 맨 위(i===0)가 항상 가장 최근 로그.
                    // key를 idx(visibleEvents 기준 불변 인덱스)로 줘서, 새 로그가 들어와 이
                    // 자리를 넘겨받을 때마다 실제로 새 DOM 노드가 마운트되어 CSS 애니메이션이
                    // 매번 처음부터 재생된다(포지션 기반 key였다면 노드가 재사용돼 재생 안 됨).
                    const flashClass = i === 0 ? ' animate-pbp-row-flash' : '';

                    // [2026-11-05] 공통 줄(SYSTEM) = 안내 — 가운데 배치, 배너 배경·아이콘·굵게 없음 (utils/pbpLogStyle)
                    if (isFlowEvent) {
                        return (
                            <div key={idx} className={`flex items-center justify-center ${isPhone ? 'py-2 px-4 text-xs' : 'py-2 px-3 text-sm'} border-b border-slate-800/50 leading-relaxed text-center ${PBP_TEXT_COLOR.system}${flashClass}`}>
                                {gameEndText && isGameEndLog(log) ? gameEndText : log.text}
                            </div>
                        );
                    }
                    const category = pbpLogCategory(log);
                    const scored = pbpScored(log);
                    const lineColor = category === 'injury' ? PBP_TEXT_COLOR.injury : PBP_TEXT_COLOR.play;
                    const lineText = pbpTextOf(log);

                    if (isPhone) {
                        const subIn  = log.text.startsWith('교체:') ? log.text.match(/IN \[(.*?)\]/) : null;
                        const subOut = log.text.startsWith('교체:') ? log.text.match(/OUT \[(.*?)\]/) : null;
                        return (
                            <div key={idx} className={`flex items-start py-2 px-4 gap-2 border-b border-slate-800/50${flashClass}`}>
                                <div className="flex items-start gap-0.5 flex-shrink-0 text-xs leading-relaxed">
                                    <div className="w-[26px] text-center">
                                        {log.awayScore !== undefined && <span className={`font-black tracking-tight tabular-nums ${!isHome && scored ? PBP_SCORE_HIGHLIGHT : 'text-slate-500'}`}>{log.awayScore}</span>}
                                    </div>
                                    <div className="w-[50px] text-center text-slate-500 font-bold tabular-nums whitespace-nowrap">{periodShortLabel(log.quarter, otVisible, '1Q')} {log.timeRemaining || '-'}</div>
                                    <div className="w-[26px] text-center">
                                        {log.homeScore !== undefined && <span className={`font-black tracking-tight tabular-nums ${isHome && scored ? PBP_SCORE_HIGHLIGHT : 'text-slate-500'}`}>{log.homeScore}</span>}
                                    </div>
                                </div>
                                <div className="flex-1 min-w-0 flex items-start gap-1.5 text-xs leading-relaxed">
                                    <span className="shrink-0 text-[11px] font-black text-slate-500">{isHome ? homeAbbr : awayAbbr}</span>
                                    {subIn && subOut
                                        ? <SubChangeBlock side="home" inPlayers={subIn[1].split(',').map(t => t.trim())} outPlayers={subOut[1].split(',').map(t => t.trim())} />
                                        : <span className={`min-w-0 break-words ${lineColor}`}>{lineText}</span>}
                                </div>
                            </div>
                        );
                    }

                    const centerCols = (
                        <div className="flex items-center gap-1 flex-shrink-0">
                            <div className="w-8 text-center pt-0.5 overflow-hidden">
                                {log.awayScore !== undefined && (
                                    <span className={`text-sm font-black tracking-tight tabular-nums ${!isHome && scored ? PBP_SCORE_HIGHLIGHT : 'text-slate-500'}`}>
                                        {log.awayScore}
                                    </span>
                                )}
                            </div>
                            <div className="w-20 text-slate-500 font-bold text-sm text-center tabular-nums pt-0.5 overflow-hidden">
                                {periodShortLabel(log.quarter, otVisible, '1Q')} {log.timeRemaining || '-'}
                            </div>
                            <div className="w-8 text-center pt-0.5 overflow-hidden">
                                {log.homeScore !== undefined && (
                                    <span className={`text-sm font-black tracking-tight tabular-nums ${isHome && scored ? PBP_SCORE_HIGHLIGHT : 'text-slate-500'}`}>
                                        {log.homeScore}
                                    </span>
                                )}
                            </div>
                        </div>
                    );

                    if (log.text.startsWith('교체:')) {
                        const inMatch  = log.text.match(/IN \[(.*?)\]/);
                        const outMatch = log.text.match(/OUT \[(.*?)\]/);
                        if (inMatch && outMatch) {
                            const inPlayers  = inMatch[1].split(',').map(s => s.trim());
                            const outPlayers = outMatch[1].split(',').map(s => s.trim());
                            const isSubHome  = log.teamId === (homeTeamId ?? '');
                            return (
                                <div key={idx} className={`flex items-start py-2 px-3 gap-2 border-b border-slate-800/50 hover:bg-white/5 transition-colors text-sm${flashClass}`}>
                                    <div className="flex-1 min-w-0">
                                        {!isSubHome && <SubChangeBlock side="away" abbr={awayAbbr} inPlayers={inPlayers} outPlayers={outPlayers} />}
                                    </div>
                                    {centerCols}
                                    <div className="flex-1 min-w-0">
                                        {isSubHome && <SubChangeBlock side="home" abbr={homeAbbr} inPlayers={inPlayers} outPlayers={outPlayers} />}
                                    </div>
                                </div>
                            );
                        }
                    }

                    return (
                        <div key={idx} className={`flex items-center py-2 px-3 gap-2 border-b border-slate-800/50 hover:bg-white/5 transition-colors${flashClass}`}>
                            <div className={`flex-1 min-w-0 text-right break-words leading-relaxed text-sm ${lineColor}`}>
                                {!isHome ? lineText : ''}
                            </div>
                            {centerCols}
                            <div className={`flex-1 min-w-0 break-words leading-relaxed text-sm ${lineColor}`}>
                                {isHome ? lineText : ''}
                            </div>
                        </div>
                    );
                })}

                {filteredLogs.length === 0 && (
                    <div className="py-10 text-center text-slate-600 text-sm ko-normal">
                        {isLive || isScheduled ? '경기 시작 대기 중…' : '해당 쿼터의 기록이 없습니다.'}
                    </div>
                )}
            </div>
        </div>
        </>
    );

    // [2026-12-08] 라이브코멘터리(게임 센터 탭, 샷차트 위) — 가장 최근 줄 하나(commentaryIdx: 흐름 안내 줄은 잠깐 붙잡아 둠).
    // 플레이 = 박스 배경이 그 플레이를 한 팀의 테마 색, 글자색은 배경 밝기에 따라 흰색/검은색(getReadableTextColor).
    // 흐름 안내(SYSTEM — 경기 시작·쿼터 시작/종료·하프타임 등) = 어느 팀 것도 아니므로 중립 배경(slate-800)·흰 글자·기본 테두리.
    // 높이 고정(샷차트가 밀리지 않게).
    // 데스크톱 = 카드(76px, 사방 테두리 2px 서브 컬러, 글자 18). 폰 = 바깥 여백(사방 8) 안의 박스(56px, 모서리 6px, 사방 테두리 2px 서브 컬러, 글자 14 — 모바일 §9-7).
    const renderLiveCommentary = (phone: boolean) => {
        const shell = phone ? 'h-14 overflow-hidden rounded-md border border-slate-800' : `shrink-0 h-[76px] ${LIVE_CARD}`;
        // 폰은 박스 바깥에 여백(사방 8)
        const wrap = (box: React.ReactNode) => (phone ? <div className="shrink-0 p-2">{box}</div> : box);
        const idx = Math.min(commentaryIdx, visibleEvents.length - 1);
        const log = idx >= 0 ? visibleEvents[idx] : null;
        if (!log) return wrap(<div className={shell} />);
        // 흐름 안내 줄 — 중립 배경. 경기가 끝나면 종료 코멘터리(버저비터 포함)를 승리 팀 색으로
        const isFlow = !gameEndText && log.teamId === 'SYSTEM';
        const isHomePlay = gameEndText ? currentScore.home > currentScore.away : log.teamId === homeTeamId;
        const bg = isFlow ? '#1e293b' : isHomePlay ? homeColor : awayColor;
        // 테두리 = 그 팀의 서브 컬러(없는 팀 — 올스타 등 — 과 흐름 안내는 기본 테두리색 그대로)
        const borderColor = isFlow ? undefined : (isHomePlay ? homeTeam : awayTeam)?.color_secondary || undefined;
        return wrap(
            <div className={`${shell} ${borderColor ? 'border-2' : ''}`} style={borderColor ? { borderColor } : undefined}>
                <div
                    key={gameEndText ? 'end' : idx}
                    className="h-full flex items-center justify-center px-4 text-center animate-in fade-in duration-300"
                    // 팀 색 위에 위→아래 밝음→어두움 그라데이션(주황 CTA 버튼과 같은 방향)
                    style={{ backgroundColor: bg, backgroundImage: 'linear-gradient(to bottom, rgba(255,255,255,0.16), rgba(0,0,0,0.22))', color: getReadableTextColor(bg) }}
                >
                    <LiveCommentaryText text={gameEndText ?? timeoutTexts.get(log) ?? flowTexts.get(log) ?? pbpDisplayText(log.text)} phone={phone} />
                </div>
            </div>
        );
    };

    // 스코어버그 점보트론 칸 — 이벤트(마일스톤)가 있으면 2.2초간 쿼터표 자리를 교체. 데스크톱·폰 공용(compact = 폰 글자 크기).
    const renderJumbotronSlot = (compact: boolean) => (
        activeJumbotron ? (
            activeJumbotron.kind === 'combo' ? (
                <MilestoneJumbotronBody
                    key={activeJumbotron.key}
                    teamAbbr={activeJumbotron.isHome ? homeAbbr : awayAbbr}
                    playerName={activeJumbotron.player.playerName}
                    accentClass={COMBO_ACCENT[activeJumbotron.combo]}
                    label={COMBO_LABEL[activeJumbotron.combo]}
                    compact={compact}
                />
            ) : (
                <MilestoneJumbotronBody
                    key={activeJumbotron.key}
                    teamAbbr={activeJumbotron.isHome ? homeAbbr : awayAbbr}
                    playerName={activeJumbotron.player.playerName}
                    accentClass={JUMBOTRON_ACCENT[activeJumbotron.stat]}
                    label={`${activeJumbotron.value}${JUMBOTRON_LABEL[activeJumbotron.stat]}`}
                    compact={compact}
                />
            )
        ) : (
            <QuarterScores
                allLogs={visibleEvents}
                homeTeamId={(homeTeamId ?? '')}
                currentQuarter={currentQuarter}
                homeAbbr={homeAbbr}
                awayAbbr={awayAbbr}
                compact
            />
        )
    );

    // [2026-10-28] 폰 라이브/예정 스코어버그(§9-7, 목업 G1·G2·G7~G9) — 데스크톱과 같은 재료(팀색 밴드 30/40/30 · slate-950 가운데 ·
    // LED 도트 · TeamLogo · 쿼터 | 시계 · 런 🔥 + 주황 글로우 · FoulBonusBadge · TimeoutDots · 점보트론 칸)를 두 줄로:
    // 1행 = 로고·약어 세로 묶음 + 점수 / 쿼터 | 시계 + 런, 2행(slate-950 띠) = 파울/BONUS · 타임아웃 점 / 쿼터표 ↔ 마일스톤. 전적·팀 이름은 폭이 없어 생략.
    const phoneTeamBand = (side: 'away' | 'home') => {
        const isAway = side === 'away';
        const slug = (isAway ? awayTeamId : homeTeamId) ?? '';
        const abbr = isAway ? awayAbbr : homeAbbr;
        const loading = isAway ? awayInfoLoading : homeInfoLoading;
        const mark = (
            <span className="flex flex-col items-center gap-0.5 shrink-0">
                {loading
                    ? <Skeleton className="h-[30px] w-[30px] rounded-full" />
                    : <TeamLogo teamId={slug} teamName={abbr} size="custom" className="h-[30px] w-[30px]" shadow={false} />}
                <span className="text-[11px] leading-3 font-black tracking-wider">{abbr}</span>
            </span>
        );
        const scoreValue = isAway ? currentScore.away : currentScore.home;
        // 3자리(100+)는 30% 밴드 안에 로고·약어와 같이 안 들어가 밖으로 나감 → 글자·여백 축소
        const threeDigits = scoreValue >= 100;
        const score = <span className={`${threeDigits ? 'text-[28px]' : 'text-[34px]'} leading-none font-black tabular-nums tracking-tighter`}>{scoreValue}</span>;
        return (
            <div className={`flex items-center gap-1 py-2 shrink-0 ${threeDigits ? 'px-2' : 'px-2.5'}`} style={{ width: '30%', color: isAway ? awayText : homeText }}>
                {isAway ? <>{mark}<span className="flex-1" />{score}</> : <>{score}<span className="flex-1" />{mark}</>}
            </div>
        );
    };
    const phoneScorebug = (
        <div className="relative shrink-0 bg-slate-900 border-b border-slate-800 overflow-hidden">
            <div className="relative">
                <div className="absolute inset-y-0 left-0 pointer-events-none" style={{ width: '30%', backgroundColor: awayColor }} />
                <div className="absolute inset-y-0 right-0 pointer-events-none" style={{ width: '30%', backgroundColor: homeColor }} />
                <div className="absolute inset-y-0 bg-slate-950 pointer-events-none" style={{ left: '30%', width: '40%' }} />
                <div
                    className="absolute inset-0 pointer-events-none opacity-70"
                    style={{ backgroundImage: 'radial-gradient(rgba(255,255,255,0.09) 1px, transparent 1px)', backgroundSize: '4px 4px' }}
                />
                {isLive && activeRun && (
                    <>
                        <div className="absolute top-0 h-14 pointer-events-none animate-pulse" style={{ left: '30%', width: '40%', background: 'radial-gradient(ellipse 60% 70% at 50% 0%, rgba(255,120,0,0.55) 0%, rgba(239,68,68,0.35) 45%, rgba(239,68,68,0) 75%)', filter: 'blur(6px)' }} />
                        <div className="absolute bottom-0 h-14 pointer-events-none animate-pulse" style={{ left: '30%', width: '40%', background: 'radial-gradient(ellipse 60% 70% at 50% 100%, rgba(255,120,0,0.55) 0%, rgba(239,68,68,0.35) 45%, rgba(239,68,68,0) 75%)', filter: 'blur(6px)' }} />
                    </>
                )}
                <div className="relative z-10 flex items-stretch">
                    {phoneTeamBand('away')}
                    <div className="flex flex-col items-center justify-center gap-0.5 px-1 py-2 shrink-0" style={{ width: '40%' }}>
                        {isScheduled ? (
                            <>
                                <span className="text-xs font-black text-white ko-tight text-center">
                                    {scheduledStartLabel ? `${scheduledStartLabel} 시작 예정` : '경기 시작 전'}
                                </span>
                                {scheduledRemainingMs != null && (
                                    <span className="text-lg font-black tabular-nums text-slate-300 leading-none">{fmtCountdown(scheduledRemainingMs)}</span>
                                )}
                            </>
                        ) : (
                            <>
                                <span className="flex items-center gap-1.5">
                                    <span className="text-xl font-black tabular-nums text-white leading-none">{quarterLabel}</span>
                                    {currentTimeRemaining && (
                                        <>
                                            <span className="text-slate-600 text-xl leading-none font-light">|</span>
                                            <span className={`text-xl font-black tabular-nums leading-none ${clockColor}`}>{currentTimeRemaining}</span>
                                        </>
                                    )}
                                </span>
                                {showResultButton && <Button variant="success" size="xs" onClick={openResult}>경기 결과 보기</Button>}
                                {activeRun && (
                                    <span className="text-xs font-bold text-white whitespace-nowrap">
                                        🔥 {(activeRun.teamId === gameData?.home_team_id ? homeAbbr : awayAbbr)}{' '}
                                        {activeRun.teamPts}-{activeRun.oppPts}
                                    </span>
                                )}
                            </>
                        )}
                    </div>
                    {phoneTeamBand('home')}
                </div>
            </div>
            {isLive && (
                <div className="relative z-10 flex items-center justify-between gap-2 px-3 pt-1.5 pb-2 bg-slate-950 border-t border-slate-800">
                    <span className="flex flex-col items-start gap-1">
                        <FoulBonusBadge fouls={awayFouls} align="left" size="sm" />
                        <TimeoutDots left={timeoutsLeft.away} size="sm" />
                    </span>
                    <div className="min-h-[44px] flex items-center justify-center">{renderJumbotronSlot(true)}</div>
                    <span className="flex flex-col items-end gap-1">
                        <FoulBonusBadge fouls={homeFouls} align="right" size="sm" />
                        <TimeoutDots left={timeoutsLeft.home} size="sm" />
                    </span>
                </div>
            )}
        </div>
    );

    return (
        <div className="flex flex-col h-full bg-slate-950 text-white overflow-hidden" style={phoneRootStyle}>
            {phoneHeader}
            {!showBox && isPhone && phoneScorebug}

            {/* ═══ 스코어버그 헤더 — 시작 전/라이브 전용(종료 화면과 완전히 분리된 별도 블록) ═══
                종료 화면 헤더는 아래 종료 전용 블록. 한쪽만 수정해도 다른 쪽에 영향 없음(TeamHeaderColumn만 공유). */}
            {/* ── 스코어버그 헤더 ──
                좌:중:우 = 4:3:4 고정 비율. 좌/우 컬럼은 팀 메인컬러 단색 배경(absolute 레이어로
                헤더 높이 전체를 채움 — 그라데이션 대신 각 팀 컬러가 정확히 4/11 폭만큼 하드엣지로 채워짐),
                중앙 3fr은 배경 없이 slate-900 그대로 노출. 단색 배경 위 텍스트는 배지와 동일한
                대비색(awayText/homeText)을 써야 흰/밝은 팀 배경에서도 글자가 묻히지 않는다. */}
            {!showBox && !isPhone && (
                <div className="relative bg-slate-900 border-b border-slate-800 shrink-0 overflow-hidden">
                    {/* [Fix 2026-08-04] "헤더 좌우 섹션 너비를 바디 좌우 섹션(w-[30%])과 동일하게" 요청 —
                        바디는 좌/중/우 = 30%/40%/30%(w-[30%] + flex-1)라서 헤더도 동일 비율로 맞춤
                        (4fr/3fr/4fr → 3fr/4fr/3fr, 10등분이라 정확히 30/40/30%로 딱 떨어짐). */}
                    <div className="absolute inset-y-0 left-0 pointer-events-none" style={{ width: '30%', backgroundColor: awayColor }} />
                    <div className="absolute inset-y-0 right-0 pointer-events-none" style={{ width: '30%', backgroundColor: homeColor }} />
                    {/* [2026-08-04] 중앙 섹션 — 기존엔 배경 없이 부모 bg-slate-900이 그대로 보였음, slate-950으로 분리 */}
                    <div className="absolute inset-y-0 bg-slate-950 pointer-events-none" style={{ left: '30%', width: '40%' }} />
                    {/* [Fix 2026-08-04] "헤더 전체를 점보트론 영역으로" 요청 — 예전에 바디 상단 검은 바에만
                        있던 LED 도트 매트릭스 텍스처를 헤더 전체(좌/중/우 컬러 밴드 포함)로 확장. */}
                    <div
                        className="absolute inset-0 pointer-events-none opacity-70"
                        style={{ backgroundImage: 'radial-gradient(rgba(255,255,255,0.09) 1px, transparent 1px)', backgroundSize: '4px 4px' }}
                    />

                    {/* [Fix 2026-08-04] "중앙과 우측 사이에 틈이 보인다" 리포트 — 원인은 CSS Grid의 fr 트랙
                        폭 계산과, 위 배경 오버레이 3개(left/right/left+width 조합의 순수 %)의 폭 계산이
                        서로 다른 알고리즘이라 브라우저 반올림이 어긋날 수 있다는 것. 특히 away(left:0)/
                        center(left:30%)는 같은 "left 기준" 계산이라 우연히 잘 맞았지만, home은 anchor가
                        반대(right:0)라 유독 그 경계에서만 1px대 오차가 보였던 것으로 추정. grid+fr 대신
                        flex + 오버레이와 완전히 동일한 인라인 style={{width:'30%'/'40%'/'30%'}}를 각 컬럼에
                        직접 줘서, 오버레이와 콘텐츠 컬럼이 정확히 같은 계산식(%)을 공유하도록 통일. */}
                    <div className="relative z-10 flex items-center">
                        {/* [Fix 2026-08-05] "팀이름/성적 길이에 따라 점수 위치가 밀리는 대신, 점수는 항상
                            안쪽(원정=우측)에 밀착되도록" 요청 — 중앙 점보트론처럼 이 컬럼도 3구획(약어=바깥쪽
                            고정 / 이름·성적=가변(1fr, 넘치면 truncate) / 점수=안쪽 고정) grid로 재구성.
                            flex+justify-start였을 때는 세 요소가 한 덩어리로 붙어 있어서 이름이 짧으면 점수가
                            같이 왼쪽(바깥쪽)으로 딸려왔었음 — 이제 이름 칸이 남는 공간을 전부 흡수하므로
                            점수는 이름 길이와 무관하게 항상 컬럼 안쪽 경계에 붙는다. */}
                        <TeamHeaderColumn side="away" teamSlug={awayTeamId ?? ''} abbr={awayAbbr} score={currentScore.away} textColor={awayText} infoLoading={awayInfoLoading} />

                        {/* Center: Final(또는 쿼터/시계)과 쿼터별 득점 테이블을 한 블록으로 묶어 고정 3fr
                            컬럼 안에서 항상 정중앙에 위치한다. */}
                        <div className="flex flex-col items-center justify-center shrink-0" style={{ width: '40%' }}>
                            {/* [Fix 2026-08-04] "경기중 화면 헤더를 전부 점보트론 영역으로" 요청 — 좌/우 팀
                                컬럼에 있던 파울/보너스/타임아웃을 가운데로 통합하고, activeJumbotron(마일스톤/
                                쿼터·경기 시작·종료)이 있으면 이 섹션 전체를 이벤트 문구로 교체(별도 검은 바
                                대신 헤더 가운데 자체가 점보트론 역할). 3fr 컬럼 폭에 맞춰 기존 점보트론의
                                상세 6스탯 줄은 생략하고 팀/선수명+마일스톤 값만 남긴 압축 버전. */}
                            {isScheduled ? (
                                // [Fix 2026-08-04] "카운트다운을 별도 전체화면 대신 점보트론(헤더 가운데)에" 요청.
                                // [Fix 2026-08-05] 시계 아이콘 삭제, "시작까지 00:00" → "00:00"만, 2xl로 확대.
                                <div className="flex flex-col items-center gap-1 animate-in fade-in duration-300">
                                    <span className="text-sm font-black text-white ko-tight">
                                        {scheduledStartLabel ? `${scheduledStartLabel} 시작 예정` : '경기 시작 전'}
                                    </span>
                                    {scheduledRemainingMs != null && (
                                        // [Fix 2026-08-05] 라이브 게임클락과 동일한 폰트 스타일 적용
                                        <span className="text-3xl font-black tabular-nums text-slate-300 leading-none">
                                            {fmtCountdown(scheduledRemainingMs)}
                                        </span>
                                    )}
                                </div>
                            ) : isLive ? (
                            // [Fix 2026-08-05] "경기 중 화면 헤더 수정이 경기 종료 화면 헤더에도 영향을 미친다,
                            // 둘을 분리해달라" 요청 — 이 grid(점보트론 idle 3단 레이아웃)는 이제 isLive일
                            // 때만 렌더되고, showBox(종료 화면)일 땐 null로 완전히 분리된다. 이전엔 else(항상
                            // 렌더)라 종료 화면에서도 이 grid의 min-h-20 등이 그대로 적용돼 헤더 높이/여백에
                            // 영향을 주고 있었음.
                            // [Fix 2026-08-05] "평시 디자인을 3단으로" 요청 — 1행: 원정 파울/보너스+타임아웃 |
                            // 쿼터+게임클락 | 홈 타임아웃+파울/보너스(좌우 대칭, grid-cols-[1fr_auto_1fr]로
                            // 중앙 열은 콘텐츠만큼만, 양옆 열은 남는 공간을 1:1로 나눠 가짐). 2행: 스코어링
                            // 런이 있을 때만 중앙 열 아래에 추가(좌우 열은 빈 칸 — grid auto-flow가 3칸씩 채운
                            // 뒤 자동으로 다음 행으로 넘어가는 걸 이용). self-stretch — 이 wrapper 자체가
                            // 가운데 컬럼 전체 폭(40%)까지 늘어나야 내부 grid가 진짜 40% 폭 기준으로 계산됨.
                            // [2026-10-23] 가운데 컬럼 2행 grid —
                            //   파울/보너스 │ 쿼터·게임클락 (+런이 있을 때만 그 아래 한 줄)
                            //   타임아웃    │ 쿼터별 득점표 ↔ 마일스톤        (좌우는 2행을 합친 높이의 세로 중앙)
                            // 좌우 칸은 row-span-2 + self-center. 점보트론 이벤트는 2행만 대체.
                            <div className="relative self-stretch w-full px-4 py-2">
                                {/* 런 글로우 위·아래 — 아래는 바닥에서 솟는 타원, 위는 상하 반전 */}
                                {!showBox && isLive && activeRun && (
                                    <>
                                        <div
                                            className="absolute left-1/2 -translate-x-1/2 -z-10 pointer-events-none animate-pulse"
                                            style={{
                                                top: '-40px',
                                                width: '900px',
                                                height: '200px',
                                                background: 'radial-gradient(ellipse 50% 50% at 50% 0%, rgba(255,120,0,0.6) 0%, rgba(239,68,68,0.4) 45%, rgba(239,68,68,0) 75%)',
                                                filter: 'blur(10px)',
                                            }}
                                        />
                                        <div
                                            className="absolute left-1/2 -translate-x-1/2 -z-10 pointer-events-none animate-pulse"
                                            style={{
                                                bottom: '-40px',
                                                width: '900px',
                                                height: '200px',
                                                background: 'radial-gradient(ellipse 50% 50% at 50% 100%, rgba(255,120,0,0.6) 0%, rgba(239,68,68,0.4) 45%, rgba(239,68,68,0) 75%)',
                                                filter: 'blur(10px)',
                                            }}
                                        />
                                    </>
                                )}
                                <div className="w-full grid grid-cols-[1fr_auto_1fr] grid-rows-[auto_auto] items-center gap-x-2 gap-y-1">
                                    {/* 1열: 원정 파울/보너스 + 타임아웃 — 3행 전체를 차지하고(row-span-3) 그 안에서 세로 중앙 */}
                                    <div className="col-start-1 row-start-1 row-span-2 self-center justify-self-start flex flex-col items-start gap-1.5 text-xl text-slate-400">
                                        <FoulBonusBadge fouls={awayFouls} align="left" />
                                        <TimeoutDots left={timeoutsLeft.away} />
                                    </div>

                                    {/* 2열 1행: 쿼터 | 게임클락 + (런이 있을 때만) 그 아래 스코어링 런 — 런 자리를 예약하지 않아 런이 없으면
                                        클락이 빈 공간 없이 1행을 꽉 채운다(좌우 파울/타임아웃은 row-span-2 self-center라 영향 없음) */}
                                    <div className="col-start-2 row-start-1 flex flex-col items-center justify-center gap-0.5">
                                        <div className="flex items-center justify-center gap-2">
                                            {isLive && (
                                                <span className="text-3xl font-black tabular-nums text-white leading-none">{quarterLabel}</span>
                                            )}
                                            {isLive && currentTimeRemaining && (
                                                <>
                                                    <span className="text-slate-600 text-3xl leading-none font-light">|</span>
                                                    <span className={`text-3xl font-black tabular-nums leading-none ${clockColor}`}>{currentTimeRemaining}</span>
                                                </>
                                            )}
                                        </div>
                                        {showResultButton && <Button variant="success" size="sm" onClick={openResult}>경기 결과 보기</Button>}
                                        {!showBox && isLive && activeRun && (
                                            <span className="text-base font-bold text-white whitespace-nowrap">
                                                🔥 {(activeRun.teamId === gameData?.home_team_id ? homeAbbr : awayAbbr)}{' '}
                                                {activeRun.teamPts}-{activeRun.oppPts}
                                            </span>
                                        )}
                                    </div>
                                    {/* 2열 2행: 쿼터별 득점표 ↔ 점보트론 이벤트. min-h로 표 높이 예약 */}
                                    <div className="col-start-2 row-start-2 flex items-center justify-center min-h-[64px]">
                                        {renderJumbotronSlot(false)}
                                    </div>

                                    {/* 3열: 홈 파울/보너스 + 타임아웃 — 1열과 대칭, 3행 전체 세로 중앙 */}
                                    <div className="col-start-3 row-start-1 row-span-2 self-center justify-self-end flex flex-col items-end gap-1.5 text-xl text-slate-400">
                                        <FoulBonusBadge fouls={homeFouls} align="right" />
                                        <TimeoutDots left={timeoutsLeft.home} />
                                    </div>
                                </div>
                            </div>
                            ) : null}
                        </div>

                        {/* [Fix 2026-08-05] 원정 컬럼과 동일한 이유로 3구획 grid로 재구성. DOM 순서(점수→이름→약어)는
                            그대로 유지 — grid는 순서대로 좌→우 배치되므로 점수(1열)가 컬럼 안쪽(좌측=중앙 쪽),
                            약어(3열)가 바깥쪽(우측)에 자동으로 고정된다. 이름/성적(2열)만 남는 공간을 흡수. */}
                        <TeamHeaderColumn side="home" teamSlug={homeTeamId ?? ''} abbr={homeAbbr} score={currentScore.home} textColor={homeText} infoLoading={homeInfoLoading} />
                    </div>
                </div>
            )}

            {/* ═══ 스코어버그 헤더 — 종료(박스스코어) 화면 전용(라이브 화면과 완전히 분리된 별도 블록) ═══
                [2026-10-06] 리그 공식 스코어보드 참고 레이아웃으로 단순화 — 팀 컬러 밴드/도트 텍스처 없이
                단색 배경 한 줄: [원정 로고] [원정 이름·전적 → 점수] [종료 + 쿼터별 표] [점수 ← 홈 이름·전적] [홈 로고].
                승리 팀 점수는 흰색+▸ 마커, 패배 팀 점수는 slate-500. 라이브 헤더는 위 라이브 전용 블록. */}
            {showBox && !isPhone && (() => {
                const awayWon = currentScore.away > currentScore.home;
                const homeWon = currentScore.home > currentScore.away;
                return (
                    <div className="shrink-0 bg-slate-900 border-b border-slate-800 px-8 py-5">
                        <div className="flex items-center gap-8">
                            <FinalHeaderLogo teamSlug={awayTeamId ?? ''} abbr={awayAbbr} />

                            {/* 원정: 이름·전적(우측 정렬) → 점수 → (승리 시) ◂ 마커 */}
                            <FinalTeamBlock side="away" name={awayName} wl={isAllstar ? undefined : awayWL} score={currentScore.away} won={awayWon} onClick={() => goTeamRoster(awayTeamId)} teamId={isAllstar ? undefined : awayTeamId} timeoutsLeft={timeoutsLeft.away} />

                            {/* 가운데: 종료 라벨 + 미니멀 쿼터별 득점 표 */}
                            <div className="flex flex-col items-center gap-1.5 shrink-0">
                                {/* 날짜 + (플레이오프) 스테이지/시리즈 스코어 — 종료 라벨 위 */}
                                {(finalHeaderDateLabel || finalHeaderStage) && (
                                    <div className="flex flex-col items-center gap-0.5 text-sm text-slate-400 tabular-nums whitespace-nowrap">
                                        {finalHeaderDateLabel && <span>{finalHeaderDateLabel}</span>}
                                        {finalHeaderStage && <span className="text-slate-300 font-semibold">{finalHeaderStage.stage}</span>}
                                        {finalHeaderStage?.score && <span className="text-slate-300 font-semibold">{finalHeaderStage.score}</span>}
                                    </div>
                                )}
                                <span className="text-base font-bold text-white">종료</span>
                                <QuarterScores
                                    allLogs={visibleEvents}
                                    homeTeamId={(homeTeamId ?? '')}
                                    currentQuarter={currentQuarter}
                                    homeAbbr={homeAbbr}
                                    awayAbbr={awayAbbr}
                                    compact
                                />
                            </div>

                            {/* 홈: (승리 시) ▸ 마커 → 점수 → 이름·전적(좌측 정렬) */}
                            <FinalTeamBlock side="home" name={homeName} wl={isAllstar ? undefined : homeWL} score={currentScore.home} won={homeWon} onClick={() => goTeamRoster(homeTeamId)} teamId={isAllstar ? undefined : homeTeamId} timeoutsLeft={timeoutsLeft.home} />

                            <FinalHeaderLogo teamSlug={homeTeamId ?? ''} abbr={homeAbbr} />
                        </div>
                    </div>
                );
            })()}

            {/* 탭 그룹 — 점보트론(스코어 헤더) 영역 하단 별도 그룹. 트레이드 화면과 동일한 공용 TabBar 디자인. */}
            {showBox && !isPhone && (
                <TabBar
                    tabs={RESULT_TABS}
                    activeTab={activeSection}
                    onTabChange={id => sectionRefs.current[id]?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
                />
            )}

            {/* [Fix 2026-08-05] "경기 시작 전 화면에서도 바디의 모든 섹션이 다 보이도록" 요청 —
                기존엔 scheduled 상태를 안내 문구 하나로 때웠지만(gameData.xxx 직접 참조라 null이면
                크래시하는 게 이유였음), 이제 이 블록 내부의 gameData 참조를 전부 옵셔널 체이닝/
                homeTeamId·awayTeamId(schedule 폴백 포함) 변수로 바꿔서 gameData가 null이어도 안전하게
                렌더된다 — scheduled에서도 라이브와 동일한 3열 레이아웃이 뜨고, 각 패널은 데이터가
                없으므로 자연스럽게 빈 상태(BoxScorePlaceholder, "경기 시작 대기 중…" 등)로 표시된다. */}
            {/* [2026-10-23] 라이브/예정 탭 그룹 — 점보트론(스코어버그 헤더) 바로 아래, 가운데 정렬. 종료 화면 TabBar와 같은 공용 컴포넌트 */}
            {(isLive || isScheduled) && (
                <TabBar
                    tabs={LIVE_TABS}
                    activeTab={liveTab}
                    onTabChange={setLiveTab}
                    align={isPhone ? 'start' : 'center'}
                    compact={isPhone}
                    bgClassName="bg-slate-900"
                    rightSlot={devLive && !isPhone ? (
                        <span className="text-xs font-bold text-amber-400 ko-normal" title="URL ?devLive 파라미터로 켜진 개발용 리플레이 — 실제 중계가 아닙니다">
                            DEV 리플레이{devEnd ? ' · 종료 직전' : devLiveFreezeSec != null ? ` · ${devLiveFreezeSec}초 정지` : ' · 반복'}
                        </span>
                    ) : undefined}
                />
            )}

            {(isLive || isScheduled) && liveTab === 'center' && isPhone && (
            // [2026-10-28] 폰 게임 센터(§9-7, 목업 G1·G2·G3): 데스크톱 3열(원정 패널 | 샷차트+피드 | 홈 패널)을 1열 전폭으로.
            // 샷차트는 팀명 헤더 없이(위 스코어버그 밴드가 팀 구분), 피드는 데스크톱 카드처럼 최대 70vh 안 스크롤, 패널은 카드 없이 위아래 선만.
            <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar-hide">
                {liveWarning && <div className="p-4 pb-0"><InlineNotice tone="warning">{liveWarning}</InlineNotice></div>}
                {/* 라이브코멘터리 — 탭 바로 아래, 샷차트 위(라이브 전용) */}
                {isLive && renderLiveCommentary(true)}
                <div className="border-b border-slate-800">
                    <MultiFullCourtChart
                        homeTeamId={(homeTeamId ?? '')}
                        homeColor={homeColor}
                        homeAbbr={homeAbbr}
                        awayTeamId={(awayTeamId ?? '')}
                        awayColor={awayColor}
                        awayAbbr={awayAbbr}
                        shotEvents={visibleShotEvents}
                        highlightLatest={isLive}
                        courtOwnerId={homeTeam?.user_id ?? null}
                        courtShowLogo={homeTeam?.court_show_logo}
                        headerVariant="none"
                    />
                </div>
                <div className="min-h-[160px] max-h-[70vh] flex flex-col bg-slate-900 border-b border-slate-800">
                    {pbpFeedBody}
                </div>
                <div className="h-4" />
                <div className="bg-slate-900 border-y border-slate-800">{renderBoxPanel('away')}</div>
                <div className="h-4" />
                <div className="bg-slate-900 border-y border-slate-800">{renderBoxPanel('home')}</div>
                <div className="h-4" />
            </div>
            )}

            {(isLive || isScheduled) && liveTab === 'center' && !isPhone && (
            // [Fix 2026-10-07] 바디 전체를 세로 스크롤 가능하게 — 바깥 래퍼가 스크롤을 맡고, 안쪽 3열
            // flex는 min-h-full로 최소 화면 높이를 채우되 컨텐츠가 길면 그만큼 늘어난다.
            // [2026-10-23] 3열을 카드화 — 바디 p-4 여백 + 열 사이 gap-4, 각 열은 공용 Table card 변형과 같은
            // 토큰(bg-slate-900 · border-slate-800 · rounded-xl · shadow-lg). items-start라 각 카드는 자기 내용 높이만큼만.
            <BodyScroll className="p-4">
            <div className="flex gap-4 items-start min-h-full">

                {/* LEFT: 원정팀 박스스코어(간소 컬럼). [2026-10-23] 여기 있던 인사이트 그래프는 플레이-바이-플레이 탭으로 이동 예정 */}
                <div className={`w-[30%] flex flex-col ${LIVE_CARD}`}>
                    {renderBoxPanel('away')}
                    {/* [2026-10-23] 인사이트 그래프(GameInsightsPanel)는 게임 센터에서 제거 — 플레이-바이-플레이 탭으로 이동 예정 */}
                </div>

                {/* CENTER: 풀코트 샷차트(상단, aspect-ratio) + PBP 피드(하단).
                    [Fix 2026-08-04] "PBP 코멘터리 영역을 가운데로" 요청 — LEFT 컬럼에 있던 PBP 피드를
                    이쪽으로 이동(인사이트 그래프와 자리를 맞바꿈). 전광판은 헤더 가운데 컬럼으로 통합돼
                    여기 있던 검은 LED 바는 삭제됨. */}
                {/* [2026-10-23] 샷차트와 PBP를 각각 별도 카드로 — 중앙 컬럼은 카드 두 장을 세로로 쌓는 컨테이너 */}
                <div className="flex-1 min-w-0 flex flex-col gap-4">
                    {liveWarning && <InlineNotice tone="warning" className="shrink-0">{liveWarning}</InlineNotice>}

                    {/* 라이브코멘터리 — 라이브 전용(예정 상태엔 플레이가 없어 그리지 않음) */}
                    {isLive && renderLiveCommentary(false)}

                    {/* 샷차트 카드 */}
                    <div className={`shrink-0 ${LIVE_CARD}`}>
                        <MultiFullCourtChart
                            homeTeamId={(homeTeamId ?? '')}
                            homeColor={homeColor}
                            homeAbbr={homeAbbr}
                            awayTeamId={(awayTeamId ?? '')}
                            awayColor={awayColor}
                            awayAbbr={awayAbbr}
                            shotEvents={visibleShotEvents}
                            highlightLatest={isLive}
                            courtOwnerId={homeTeam?.user_id ?? null}
                            courtShowLogo={homeTeam?.court_show_logo}
                            headerVariant="split"
                            awayTextColor={awayText}
                            homeTextColor={homeText}
                        />
                    </div>

                    {/* PBP 피드 카드 */}
                    <div className={`shrink-0 min-h-[160px] max-h-[70vh] flex flex-col ${LIVE_CARD}`}>
                        {pbpFeedBody}
                    </div>
                </div>

                {/* RIGHT: 홈팀 박스스코어(간소 컬럼). [2026-10-23] 여기 있던 쿼터별 득점표(점보트론으로 이동)와 팀 스탯 비교(팀 스탯 탭 예정)는 제거 */}
                <div className={`w-[30%] flex flex-col ${LIVE_CARD}`}>
                    {renderBoxPanel('home')}
                </div>
            </div>
            </BodyScroll>
            )}

            {/* [2026-10-23] 라이브 박스스코어 탭 — 종료 화면과 같은 GameBoxScoreTab(전체 컬럼·OVR·Traditional/Advanced/Defense)을
                리플레이 시점 박스(liveHomeBox/liveAwayBox)로 그린다. 예정 상태는 0스탯 로스터(scheduledHomeBox/AwayBox). 미출전 행은 "출전 대기". */}
            {(isLive || isScheduled) && liveTab === 'box' && (
                <BodyScroll className={isPhone ? 'pb-4' : 'p-4'}>
                    <div className={isPhone ? '' : LIVE_CARD}>
                        <GameBoxScoreTab
                            homeTeam={homeTeamAdapter}
                            awayTeam={awayTeamAdapter}
                            homeBox={hasBoxTimeline ? liveHomeBox : scheduledHomeBox}
                            awayBox={hasBoxTimeline ? liveAwayBox : scheduledAwayBox}
                            mvpId={liveMvpId}
                            leaders={liveLeaders}
                            teams={[]}
                            homeBadge={{ color: homeColor, abbr: homeAbbr }}
                            awayBadge={{ color: awayColor, abbr: awayAbbr }}
                            splitLayout
                            getPlayerHref={getPlayerHref}
                            loading={isLive && (!gameData || !hasBoxTimeline)}
                            dnpLabel="출전 대기"
                            hideOvr
                        />
                    </div>
                </BodyScroll>
            )}

            {/* [2026-10-23] 라이브 샷 차트 탭 — 종료 화면과 같은 GameShotChartTab(풀코트·선수 필터 표·존별 성공률·히트맵)을 공개된 슛(visibleShotEvents)과
                리플레이 시점 박스(POS/MP 열용)로 그린다. 예정 상태는 슛이 없어 빈 코트 + 0스탯 로스터. */}
            {(isLive || isScheduled) && liveTab === 'shot' && (
                <BodyScroll className={isPhone ? 'pb-4' : 'p-4'}>
                    <div className={isPhone ? '' : LIVE_CARD}>
                        <GameShotChartTab
                            homeTeam={homeTeamAdapter}
                            awayTeam={awayTeamAdapter}
                            shotEvents={visibleShotEvents}
                            homeBadge={{ color: homeColor, abbr: homeAbbr }}
                            awayBadge={{ color: awayColor, abbr: awayAbbr }}
                            homeBox={hasBoxTimeline ? liveHomeBox : scheduledHomeBox}
                            awayBox={hasBoxTimeline ? liveAwayBox : scheduledAwayBox}
                        />
                    </div>
                </BodyScroll>
            )}

            {/* [2026-10-23] 라이브 플레이-바이-플레이 탭 — 세로 한 열 가운데 정렬(팀 스탯 탭과 동일 폭). 위: 인사이트 그래프(게임 센터 좌측 하단에서 이동,
                고정 300px), 아래: PBP 피드(게임 센터 가운데 카드와 같은 pbpFeedBody, 여기선 더 길게 max-h-[75vh]). */}
            {(isLive || isScheduled) && liveTab === 'pbp' && (
                <BodyScroll className={`flex flex-col ${isPhone ? '' : 'p-4 gap-4'}`}>
                    {/* 인사이트 카드는 화면 좌우 꽉 채움(w-full), 아래 PBP 피드만 가운데 열(max-w-3xl). 폰은 둘 다 카드 없이 전폭(2026-10-28).
                        shrink-0 필수 — 래퍼가 flex-col이라 overflow-hidden(LIVE_CARD)인 이 카드는 세로 공간이 모자라면 min-height 0으로
                        취급돼 높이 0까지 찌그러진다(2026-10-23 실제 발생: 카드가 가는 선 하나로 보임). 축소 대신 래퍼 스크롤로 넘긴다. */}
                    <div className={`w-full shrink-0 ${isPhone ? 'border-b border-slate-800' : LIVE_CARD}`}>
                            <div className="h-10 px-4 flex items-center bg-slate-950 border-b border-slate-800 text-sm font-bold text-slate-400">인사이트</div>
                            <div className="h-[300px] overflow-y-auto" style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' } as React.CSSProperties}>
                                <GameInsightsPanel
                                    allLogs={visibleEvents}
                                    homeTeamId={(homeTeamId ?? '')}
                                    homeStats={homeStats}
                                    awayStats={awayStats}
                                    homeOreb={liveHomeOreb}
                                    awayOreb={liveAwayOreb}
                                    maxQuarter={liveMaxQuarter}
                                    homeColor={homeColor}
                                    awayColor={awayColor}
                                    homeAbbr={homeAbbr}
                                    awayAbbr={awayAbbr}
                                    boxTimeline={visibleBoxTimeline}
                                    homeBox={gameData?.home_box ?? []}
                                    awayBox={gameData?.away_box ?? []}
                                />
                            </div>
                    </div>
                    <div className={`w-full shrink-0 ${isPhone ? '' : 'max-w-3xl mx-auto'}`}>
                        <div className={`min-h-[160px] max-h-[75vh] flex flex-col ${isPhone ? 'bg-slate-900 border-b border-slate-800' : LIVE_CARD}`}>
                            {pbpFeedBody}
                        </div>
                    </div>
                </BodyScroll>
            )}

            {/* [2026-10-23] 라이브 팀 스탯 탭 — 좌: 쿼터별 득점(fullWidth 표), 우: 팀 스탯 비교(TeamStatsCompare card 변형). 둘 다 공개 로그(visibleEvents)·
                리플레이 시점 박스 기준이라 스포일러 없음. 게임 센터 우측 카드에서 뺀 두 표가 여기로 왔다. */}
            {(isLive || isScheduled) && liveTab === 'team' && (
                <BodyScroll className="p-4">
                    {/* 세로 배치 + 가운데 정렬 — 두 카드 폭을 같게(max-w-3xl) 묶어 한 열로 */}
                    <div className="flex flex-col items-stretch gap-4 w-full max-w-3xl mx-auto">
                        <div className={LIVE_CARD}>
                            <div className="h-10 px-4 flex items-center bg-slate-950 border-b border-slate-800 text-sm font-bold text-slate-400">쿼터별 득점</div>
                            <div className="p-2">
                                <QuarterScores
                                    allLogs={visibleEvents}
                                    homeTeamId={(homeTeamId ?? '')}
                                    currentQuarter={currentQuarter}
                                    homeAbbr={homeAbbr}
                                    awayAbbr={awayAbbr}
                                    fullWidth
                                />
                            </div>
                        </div>
                        <div className={LIVE_CARD}>
                            <div className="h-10 px-4 flex items-center justify-between bg-slate-950 border-b border-slate-800 text-sm font-bold text-slate-400">
                                <span>팀 스탯 비교</span>
                                <span className="flex items-center gap-3 text-xs">
                                    <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: awayColor }} />{awayAbbr}</span>
                                    <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: homeColor }} />{homeAbbr}</span>
                                </span>
                            </div>
                            <TeamStatsCompare
                                home={homeStats}
                                away={awayStats}
                                homeBox={hasBoxTimeline ? liveHomeBox : scheduledHomeBox}
                                awayBox={hasBoxTimeline ? liveAwayBox : scheduledAwayBox}
                                homeColor={homeColor}
                                awayColor={awayColor}
                                variant="card"
                                misc={liveMisc}
                            />
                        </div>
                    </div>
                </BodyScroll>
            )}

            {/* ── Body: 종료된 경기 — 6개 섹션(박스스코어/인사이트/경기기록/샷차트/로테이션/온오프)을
                세로로 이어붙인 통합 결과 페이지. [2026-08-03] 기존 탭 전환(finalTab) 방식을 걷어내고
                한 페이지로 통합 — 상단 바는 각 섹션으로 스크롤 이동하는 네비게이션 역할만 하고,
                활성 라벨은 스크롤스파이(위 IntersectionObserver, activeSection)로 갱신된다. ── */}
            {showBox && (
            <div className="flex-1 min-h-0 flex flex-col overflow-hidden bg-slate-950">
                <BodyScroll ref={resultScrollRef}>
                    {/* [2026-10-28] 폰(§9-7, 목업 G6·G10): 종료 헤더는 본문과 함께 스크롤되어 사라지고 섹션 탭 바만 상단 sticky —
                        헤더(약 200)까지 고정하면 본문이 400px 남짓만 남는다. 탭은 섹션별 독립 화면(한 번에 하나만 렌더, 사용자 지시). */}
                    {isPhone && (
                        <>
                            <div ref={phoneFinalHeaderRef} className="bg-slate-900 border-b border-slate-800 px-2 pt-3 pb-3.5">
                                <div className="flex items-center gap-1">
                                    <PhoneFinalTeamColumn teamSlug={awayTeamId ?? ''} abbr={awayAbbr} wl={isAllstar ? undefined : awayWL} score={currentScore.away} won={currentScore.away > currentScore.home} timeoutsLeft={timeoutsLeft.away} onClick={() => goTeamRoster(awayTeamId)} />
                                    <div className="flex-1 min-w-0 flex flex-col items-center justify-center gap-1.5">
                                        <span className="text-[13px] font-bold text-slate-400 whitespace-nowrap">
                                            {otVisible === 0 ? '종료' : otVisible === 1 ? '종료 · 연장' : `종료 · ${otVisible}차 연장`}
                                        </span>
                                        <QuarterScores
                                            allLogs={visibleEvents}
                                            homeTeamId={(homeTeamId ?? '')}
                                            currentQuarter={currentQuarter}
                                            homeAbbr={homeAbbr}
                                            awayAbbr={awayAbbr}
                                            phoneFinal
                                        />
                                    </div>
                                    <PhoneFinalTeamColumn teamSlug={homeTeamId ?? ''} abbr={homeAbbr} wl={isAllstar ? undefined : homeWL} score={currentScore.home} won={currentScore.home > currentScore.away} timeoutsLeft={timeoutsLeft.home} onClick={() => goTeamRoster(homeTeamId)} />
                                </div>
                            </div>
                            {/* z-[60]: 섹션 안 표 머리(thead z-40 · sticky th z-50)보다 위 — 같은 z면 뒤에 오는 표 머리가 탭 바를 덮는다(2026-10-28 지적). 상단 헤더(z-header 100)보다는 아래 */}
                            <div className="sticky top-0 z-[60]">
                                <TabBar
                                    tabs={RESULT_TABS}
                                    activeTab={activeSection}
                                    onTabChange={id => {
                                        // 탭별 독립 화면: 섹션 교체 + URL ?section= 보관(새로고침·공유 유지). 헤더를 이미 지나 내려와 있으면
                                        // 새 탭이 처음부터 보이도록 탭 바가 맨 위에 붙는 위치로, 헤더가 보이는 중이면 스크롤 그대로.
                                        setActiveSection(id);
                                        setSearchParams(prev => { const next = new URLSearchParams(prev); next.set('section', id); return next; }, { replace: true });
                                        const box = resultScrollRef.current;
                                        const headerH = phoneFinalHeaderRef.current?.offsetHeight ?? 0;
                                        if (box && box.scrollTop > headerH) box.scrollTop = headerH;
                                    }}
                                    compact
                                />
                            </div>
                        </>
                    )}
                    <ResultSection sectionKey="box" title="박스스코어" sectionRefs={sectionRefs} tabMode={isPhone} activeKey={activeSection}>
                        <GameBoxScoreTab
                            homeTeam={homeTeamAdapter}
                            awayTeam={awayTeamAdapter}
                            homeBox={gameData?.home_box ?? []}
                            awayBox={gameData?.away_box ?? []}
                            mvpId={finalMvpId}
                            leaders={finalLeaders}
                            teams={[]}
                            homeBadge={{ color: homeColor, abbr: homeAbbr }}
                            awayBadge={{ color: awayColor, abbr: awayAbbr }}
                            splitLayout
                            getPlayerHref={getPlayerHref}
                            loading={!gameData}
                        />
                    </ResultSection>

                    <ResultSection sectionKey="insights" title="인사이트" sectionRefs={sectionRefs} tabMode={isPhone} activeKey={activeSection}>
                        {/* [Fix 2026-08-04] 이 결과 페이지 컨텍스트에선 <section>이 일반 문서 흐름(높이 auto)이라
                            GameInsightsPanel 내부의 h-full/flex-1 체인이 참조할 확정 높이가 없음 — 이 경우
                            브라우저는 SVG의 viewBox 종횡비(800:220)로 높이를 역산해 렌더링해서 실제로는 "그래프
                            영역 높이를 줄인다"는 게 h-full/flex-1 값이 아니라 이 wrapper의 명시적 height로만
                            제어됨. 라이브뷰(2234번째 줄) 쪽은 이미 확정 높이를 가진 flex 컬럼 안에 있어 별도
                            영향 없음. */}
                        <div className="h-[300px]">
                            <GameInsightsPanel
                                allLogs={gameData?.events ?? []}
                                homeTeamId={(homeTeamId ?? '')}
                                homeStats={homeStats}
                                awayStats={awayStats}
                                homeOreb={homeOreb}
                                awayOreb={awayOreb}
                                maxQuarter={maxQuarter}
                                homeColor={homeColor}
                                awayColor={awayColor}
                                homeAbbr={homeAbbr}
                                awayAbbr={awayAbbr}
                                boxTimeline={gameData?.box_timeline}
                                homeBox={gameData?.home_box ?? []}
                                awayBox={gameData?.away_box ?? []}
                            />
                        </div>
                    </ResultSection>

                    <ResultSection sectionKey="pbp" title="경기 기록" sectionRefs={sectionRefs} tabMode={isPhone} activeKey={activeSection}>
                        <GamePbpTab
                            logs={resultPbpLogs}
                            homeTeam={homeTeamAdapter}
                            awayTeam={awayTeamAdapter}
                            shotEvents={gameData?.shot_events ?? []}
                            homeBadge={{ color: homeColor, abbr: homeAbbr }}
                            awayBadge={{ color: awayColor, abbr: awayAbbr }}
                            hidePlayTypes
                        />
                    </ResultSection>

                    {/* [2026-11-05] 팀 기록 탭 — 경기 기록 우측에 있던 플레이타입 차트 + 팀 스탯 비교(POTV/FBPS/PITP/SPTS 포함)를 한 영역으로 묶음 */}
                    <ResultSection sectionKey="team" title="팀 기록" sectionRefs={sectionRefs} tabMode={isPhone} activeKey={activeSection}>
                        <div className={`${isPhone ? '' : 'md:flex-row'} flex flex-col`}>
                            <div className={`${isPhone ? '' : 'flex-1'} min-w-0 border-b border-slate-800 md:border-b-0 md:border-r`}>
                                <PlayTypeStats
                                    shotEvents={gameData?.shot_events ?? []}
                                    homeTeamId={(homeTeamId ?? '')}
                                    awayTeamId={(awayTeamId ?? '')}
                                    homeBadge={{ color: homeColor, abbr: homeAbbr }}
                                    awayBadge={{ color: awayColor, abbr: awayAbbr }}
                                />
                            </div>
                            <div className={`${isPhone ? '' : 'flex-1'} min-w-0 bg-slate-900`}>
                                <div className="h-11 px-4 flex items-center justify-between border-b border-slate-800 text-sm font-bold text-slate-400">
                                    <span>팀 스탯 비교</span>
                                    <span className="flex items-center gap-3 text-xs">
                                        <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: awayColor }} />{awayAbbr}</span>
                                        <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: homeColor }} />{homeAbbr}</span>
                                    </span>
                                </div>
                                <TeamStatsCompare
                                    home={homeStats}
                                    away={awayStats}
                                    homeBox={gameData?.home_box ?? []}
                                    awayBox={gameData?.away_box ?? []}
                                    homeColor={homeColor}
                                    awayColor={awayColor}
                                    variant="card"
                                    misc={finalMisc}
                                />
                            </div>
                        </div>
                    </ResultSection>

                    <ResultSection sectionKey="shotchart" title="샷차트" sectionRefs={sectionRefs} tabMode={isPhone} activeKey={activeSection}>
                        <GameShotChartTab
                            homeTeam={homeTeamAdapter}
                            awayTeam={awayTeamAdapter}
                            shotEvents={gameData?.shot_events ?? []}
                            homeBadge={{ color: homeColor, abbr: homeAbbr }}
                            awayBadge={{ color: awayColor, abbr: awayAbbr }}
                            homeBox={gameData?.home_box ?? []}
                            awayBox={gameData?.away_box ?? []}
                        />
                    </ResultSection>

                    <ResultSection sectionKey="rotation" title="로테이션" sectionRefs={sectionRefs} tabMode={isPhone} activeKey={activeSection}>
                        <GameRotationTab
                            homeTeam={homeTeamAdapter}
                            awayTeam={awayTeamAdapter}
                            homeBox={gameData?.home_box ?? []}
                            awayBox={gameData?.away_box ?? []}
                            rotationData={gameData?.rotation_data}
                            homeBadge={{ color: homeColor, abbr: homeAbbr }}
                            awayBadge={{ color: awayColor, abbr: awayAbbr }}
                            pbpLogs={gameData?.events ?? []}
                            splitLayout
                            shotEvents={gameData?.shot_events ?? []}
                        />
                    </ResultSection>

                    <ResultSection sectionKey="onoff" title="온오프" sectionRefs={sectionRefs} tabMode={isPhone} activeKey={activeSection} className="pb-10">
                        <GameOnOffTab
                            boxTimeline={gameData?.box_timeline}
                            homeBox={gameData?.home_box ?? []}
                            awayBox={gameData?.away_box ?? []}
                            homeTeamId={(homeTeamId ?? '')}
                            awayTeamId={(awayTeamId ?? '')}
                            homeTeamName={homeName}
                            awayTeamName={awayName}
                            homeBadge={{ color: homeColor, abbr: homeAbbr }}
                            awayBadge={{ color: awayColor, abbr: awayAbbr }}
                        />
                    </ResultSection>
                </BodyScroll>
            </div>
            )}
        </div>
    );
};

export default MultiGamePbpView;
