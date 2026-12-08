
import React, { useState, useEffect, useRef, useMemo } from 'react';
import { Filter } from 'lucide-react';
import type { ShotEvent } from '../../../types';
import { useShotChartTooltip } from '../../../hooks/useShotChartTooltip';
import { ShotTooltip } from '../../../components/game/ShotTooltip';
import { getTeamLogoUrl } from '../../../utils/constants';
import { CourtPreview } from '../../../components/multi/CourtPreview';
import { useCourtLoadout } from '../../../hooks/usePoints';

interface MultiFullCourtChartProps {
    homeTeamId: string;
    homeColor:  string;
    homeAbbr:   string;
    awayTeamId: string;
    awayColor:  string;
    awayAbbr:   string;
    shotEvents: ShotEvent[];
    /** [2026-11-18] 홈팀 주인의 계정 id — 코트 모습은 이 계정의 인벤토리 장착 정보로 정한다(services/points/courtLoadout.ts).
     * 없으면(AI 팀) 기본 코트(하드 메이플). 예전 팀 행 코트 색(court_*)은 더 이상 쓰지 않는다. */
    courtOwnerId?: string | null;
    /** [2026-10-02] 홈팀의 "코트 중앙 로고" 설정 */
    courtShowLogo?:   boolean;
    /** [2026-10-23] 헤더 변형 — legend(기본): 범례 점 + 선수 필터 버튼. split: 좌(원정)/우(홈) 반반을 팀 테마 컬러로 칠한
     *  헤더, 선수 필터는 숨김(게임 센터 카드용). none[2026-10-28]: 헤더 없이 코트만(폰 게임 센터 — 팀 구분은 바로 위 스코어버그 밴드, §9-7). */
    headerVariant?: 'legend' | 'split' | 'none';
    /** split 헤더의 글자색 — 팀 컬러 위 대비색(점보트론과 같은 awayText/homeText). 없으면 흰색 */
    awayTextColor?: string;
    homeTextColor?: string;
    /** [2026-12-08] 가장 마지막 슛 강조(라이브용) — 찍히는 순간 크게 나타났다 줄고, 둘레에서 원이 몇 번 퍼진 뒤, 다음 슛까지 흰 테두리 유지 */
    highlightLatest?: boolean;
}

interface PlayerOption { id: string; name: string }

const PlayerFilterList: React.FC<{
    label: string;
    players: PlayerOption[];
    excludedIds: Set<string>;
    onToggle: (id: string) => void;
    onSelectAll: () => void;
    onDeselectAll: () => void;
}> = ({ label, players, excludedIds, onToggle, onSelectAll, onDeselectAll }) => {
    const allChecked  = players.length > 0 && players.every(p => !excludedIds.has(p.id));
    const noneChecked = players.every(p => excludedIds.has(p.id));
    const headerRef = useRef<HTMLInputElement>(null);

    useEffect(() => {
        if (headerRef.current) headerRef.current.indeterminate = !allChecked && !noneChecked;
    }, [allChecked, noneChecked]);

    return (
    <div className="flex-1 min-w-0">
        <label className="flex items-center gap-1.5 px-1 pb-1.5 mb-1 border-b border-slate-800 cursor-pointer select-none">
            <input
                ref={headerRef}
                type="checkbox"
                checked={allChecked}
                disabled={players.length === 0}
                onChange={() => (allChecked ? onDeselectAll() : onSelectAll())}
                className="w-3 h-3 accent-indigo-500 shrink-0 disabled:opacity-40"
            />
            <span className="text-[10px] font-bold text-slate-400 truncate">{label}</span>
        </label>
        <div className="flex flex-col gap-0.5">
            {players.length === 0 && (
                <span className="px-1 py-1 text-[11px] text-slate-600 ko-normal">슛 기록 없음</span>
            )}
            {players.map(p => (
                <label
                    key={p.id}
                    className="flex items-center gap-1.5 px-1 py-1 rounded hover:bg-slate-800/60 cursor-pointer select-none"
                >
                    <input
                        type="checkbox"
                        checked={!excludedIds.has(p.id)}
                        onChange={() => onToggle(p.id)}
                        className="w-3 h-3 accent-indigo-500 shrink-0"
                    />
                    <span className={`text-[11px] truncate ${excludedIds.has(p.id) ? 'text-slate-600' : 'text-slate-200'}`}>
                        {p.name}
                    </span>
                </label>
            ))}
        </div>
    </div>
    );
};

export const MultiFullCourtChart: React.FC<MultiFullCourtChartProps> = ({
    homeTeamId, homeColor, homeAbbr,
    awayTeamId, awayColor, awayAbbr,
    shotEvents,
    courtOwnerId, courtShowLogo,
    headerVariant = 'legend', awayTextColor, homeTextColor, highlightLatest = false,
}) => {
    // 강조할 마지막 슛 — 받은 슛 전체의 마지막(선수 필터로 가려졌으면 강조 없음)
    const latestShotId = highlightLatest && shotEvents.length > 0 ? shotEvents[shotEvents.length - 1].id : null;
    const { style: court } = useCourtLoadout(courtOwnerId);
    // [Fix 2026-08-04] 컨테이너 크기를 별도 ResizeObserver state로 추적하던 방식 제거 — 그 state가
    // 최신 렌더 크기를 못 따라잡은 순간(마운트 직후 등)엔 툴팁 위치 계산이 크게 어긋났다. 이제
    // useShotChartTooltip이 호버 시점의 getBoundingClientRect()에서 컨테이너 크기도 함께 캡처해
    // tooltip state에 담아주므로 여기서 별도로 추적할 필요가 없다.
    const containerRef = useRef<HTMLDivElement>(null);

    // ── 선수 필터 ────────────────────────────────────────────────────────────
    const [filterOpen, setFilterOpen] = useState(false);
    const [excludedIds, setExcludedIds] = useState<Set<string>>(new Set());
    const filterRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        const handleClickOutside = (e: MouseEvent) => {
            if (filterRef.current && !filterRef.current.contains(e.target as Node)) {
                setFilterOpen(false);
            }
        };
        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, []);

    const { homePlayers, awayPlayers } = useMemo(() => {
        const map = new Map<string, { id: string; name: string; teamId: string }>();
        for (const s of shotEvents) {
            if (!map.has(s.playerId)) {
                map.set(s.playerId, { id: s.playerId, name: s.playerName || s.playerId, teamId: s.teamId });
            }
        }
        const all = Array.from(map.values());
        return {
            homePlayers: all.filter(p => p.teamId === homeTeamId).sort((a, b) => a.name.localeCompare(b.name)),
            awayPlayers: all.filter(p => p.teamId === awayTeamId).sort((a, b) => a.name.localeCompare(b.name)),
        };
    }, [shotEvents, homeTeamId, awayTeamId]);

    const toggleExcluded = (id: string) => {
        setExcludedIds(prev => {
            const next = new Set(prev);
            if (next.has(id)) next.delete(id); else next.add(id);
            return next;
        });
    };

    // 팀별 전체 선택/해제 — 다른 팀의 excluded 상태는 건드리지 않는다.
    const selectAllTeam = (players: PlayerOption[]) => {
        setExcludedIds(prev => {
            const next = new Set(prev);
            for (const p of players) next.delete(p.id);
            return next;
        });
    };
    const deselectAllTeam = (players: PlayerOption[]) => {
        setExcludedIds(prev => {
            const next = new Set(prev);
            for (const p of players) next.add(p.id);
            return next;
        });
    };

    const filteredShotEvents = useMemo(
        () => excludedIds.size === 0 ? shotEvents : shotEvents.filter(s => !excludedIds.has(s.playerId)),
        [shotEvents, excludedIds],
    );

    const activeFilterCount = excludedIds.size;

    const { tooltip, highlightShotIds, svgRef, handleMouseMove, handleMouseLeave, handleClick, isPinned, closePinned } =
        useShotChartTooltip(filteredShotEvents, 10);

    return (
        <div className="w-full">
            {/* [2026-10-23] split: 헤더를 반으로 나눠 좌(원정)/우(홈) 팀 테마 컬러. 필터 버튼 없음(필터 로직은 유지, 렌더만 생략) */}
            {headerVariant === 'split' && (
                <div className="flex h-10 border-b border-slate-700">
                    <div className="flex-1 flex items-center justify-center px-3 text-base font-black truncate" style={{ backgroundColor: awayColor, color: awayTextColor ?? '#ffffff' }}>
                        {awayAbbr}
                    </div>
                    <div className="flex-1 flex items-center justify-center px-3 text-base font-black truncate" style={{ backgroundColor: homeColor, color: homeTextColor ?? '#ffffff' }}>
                        {homeAbbr}
                    </div>
                </div>
            )}
            {/* Legend */}
            {headerVariant === 'legend' && (
            <div className="relative flex items-center gap-4 px-3 h-9 bg-slate-800 border-b border-x border-slate-700">
                <div className="flex items-center gap-1.5">
                    <div className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: awayColor }} />
                    <span className="text-xs font-bold text-slate-300">{awayAbbr} 원정</span>
                </div>
                <div className="flex items-center gap-1.5">
                    <div className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: homeColor }} />
                    <span className="text-xs font-bold text-slate-300">{homeAbbr} 홈</span>
                </div>
                <div className="flex-1" />

                <div ref={filterRef} className="relative">
                    <button
                        onClick={() => setFilterOpen(v => !v)}
                        className="flex items-center gap-1 px-2 py-1 rounded text-[10px] font-bold text-white bg-indigo-600 hover:bg-indigo-500 transition-colors"
                    >
                        <Filter size={11} />
                        필터
                        {activeFilterCount > 0 && (
                            <span className="text-[9px]">-{activeFilterCount}</span>
                        )}
                    </button>

                    {filterOpen && (
                        <div className="absolute top-full right-0 mt-1.5 w-64 bg-slate-900 border border-slate-700 rounded-lg shadow-2xl z-50 p-2.5 flex gap-3 animate-in fade-in zoom-in-95 duration-150">
                            <PlayerFilterList
                                label={awayAbbr}
                                players={awayPlayers}
                                excludedIds={excludedIds}
                                onToggle={toggleExcluded}
                                onSelectAll={() => selectAllTeam(awayPlayers)}
                                onDeselectAll={() => deselectAllTeam(awayPlayers)}
                            />
                            <PlayerFilterList
                                label={homeAbbr}
                                players={homePlayers}
                                excludedIds={excludedIds}
                                onToggle={toggleExcluded}
                                onSelectAll={() => selectAllTeam(homePlayers)}
                                onDeselectAll={() => deselectAllTeam(homePlayers)}
                            />
                        </div>
                    )}
                </div>
            </div>
            )}

            {/* Court — aspect ratio 940:500, fills width */}
            <div
                ref={containerRef}
                className="relative w-full"
                style={{ aspectRatio: '940/500' }}
                onMouseMove={handleMouseMove}
                onMouseLeave={handleMouseLeave}
                onClick={handleClick}
            >
                <svg ref={svgRef} viewBox="0 0 940 500" className="w-full h-full">
                    <CourtPreview {...court} logoUrl={courtShowLogo ? getTeamLogoUrl(homeTeamId) : null} />

                    {/* Shots — raw coords (no normalization), ×10 to SVG units */}
                    {filteredShotEvents.map((shot, i) => {
                        const isHl  = highlightShotIds.has(shot.id);
                        const color = shot.teamId === homeTeamId ? homeColor : awayColor;
                        const cx    = shot.x * 10;
                        const cy    = shot.y * 10;
                        // 마지막 슛 강조 — key에 표시를 넣어 "마지막이 된 순간" 새로 마운트되며 애니메이션이 처음부터 재생된다
                        if (latestShotId != null && shot.id === latestShotId) {
                            return (
                                <g key={`${shot.id}-${i}-latest`} transform={`translate(${cx},${cy})`} pointerEvents="none">
                                    <circle r={9} fill="none" stroke={shot.isMake ? color : '#fff'} strokeWidth={2} className="shot-latest-ping" />
                                    <g className="shot-latest-land">
                                        {shot.isMake ? (
                                            <circle r={8.5} fill={color} stroke="#fff" strokeWidth={2} />
                                        ) : (
                                            <>
                                                <line x1="-6" y1="-6" x2="6" y2="6" stroke="#fff" strokeWidth={5.5} strokeLinecap="round" />
                                                <line x1="-6" y1="6" x2="6" y2="-6" stroke="#fff" strokeWidth={5.5} strokeLinecap="round" />
                                                <line x1="-6" y1="-6" x2="6" y2="6" stroke={color} strokeWidth={3} strokeLinecap="round" />
                                                <line x1="-6" y1="6" x2="6" y2="-6" stroke={color} strokeWidth={3} strokeLinecap="round" />
                                            </>
                                        )}
                                    </g>
                                </g>
                            );
                        }
                        return (
                            <g key={`${shot.id}-${i}`}>
                                {shot.isMake ? (
                                    <circle
                                        cx={cx} cy={cy}
                                        r={isHl ? 8.5 : 6.5}
                                        fill={color}
                                        stroke={isHl ? '#fff' : 'white'}
                                        strokeWidth={isHl ? 2 : 1}
                                        opacity={isHl ? 1 : 0.9}
                                        className="transition-all duration-150"
                                    />
                                ) : (
                                    <g
                                        transform={`translate(${cx},${cy})`}
                                        opacity={isHl ? 1 : 0.5}
                                        className="transition-all duration-150"
                                    >
                                        <line x1="-5" y1="-5" x2="5" y2="5"
                                            stroke={isHl ? '#fff' : color}
                                            strokeWidth={isHl ? 3 : 2.5} />
                                        <line x1="-5" y1="5" x2="5" y2="-5"
                                            stroke={isHl ? '#fff' : color}
                                            strokeWidth={isHl ? 3 : 2.5} />
                                    </g>
                                )}
                            </g>
                        );
                    })}
                </svg>

                {tooltip && (
                    <ShotTooltip
                        tooltip={tooltip}
                        isPinned={isPinned}
                        onClose={closePinned}
                    />
                )}
            </div>
        </div>
    );
};
