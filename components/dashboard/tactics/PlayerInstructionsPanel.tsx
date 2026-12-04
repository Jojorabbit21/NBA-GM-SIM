// PlayerInstructionsPanel.tsx — 전술 화면 "선수 지침" 탭. [2026-12-05]
// 선수 × 지침 아홉 개를 표 하나로 편집한다(기획 docs/plan/player-instructions-plan.md, 엔진 쪽 읽기는 services/game/engine/pbp/playerInstructions.ts).
//   틀   : 뎁스 차트 탭과 같은 툴바 + 표. 행 = 뎁스 차트 순서(주전·벤치·써드 × PG~C) + 슬롯에 없는 로스터 선수("그 외").
//   칸   : 뎁스 차트 선수 칸과 같은 셀 드롭다운(DropdownCellTrigger). 칸에는 짧은 말, 목록에는 지침 문장.
//   폰   : 같은 표를 폰 밀도로 — 첫 열(선수)만 고정하고 묶음은 머리 행으로(폰 전용 화면은 아직 없음).
// 저장 형식: tactics.playerInstructions[선수 ID] = { 필드: 값 }. 기본(0)은 키를 두지 않고, 비게 된 선수 항목·전체 칸도 지운다
//   — 값을 되돌리면 "저장되지 않은 변경사항"이 꺼지고(isTacticsDirty = jsonEqual 비교), DB 검증(player_instructions_valid)과도 같은 모양이다.
// 지침 필드를 늘릴 때는 타입(PlayerInstruction) · utils/playerInstructions.ts 허용 값 표 · DB 함수 · 여기 GROUPS 네 곳을 같이 고칠 것.
import React, { useMemo, useState } from 'react';
import type { Player, GameTactics, DepthChart, PlayerInstruction } from '../../../types';
import { calculatePlayerOvr } from '../../../utils/constants';
import { Table, TableHead, TableBody, TableRow, TableHeaderCell, TableCell, TableGroupHeaderCell } from '../../common/Table';
import { TableEmptyRow } from '../../common/EmptyState';
import { Dropdown, DropdownCellTrigger } from '../../common/Dropdown';
import { Button } from '../../common/Button';
import { OvrBadge } from '../../common/OvrBadge';
import { InjuryStatusBadge } from '../../common/InjuryStatusBadge';
import { formatPlayerActiveInjuryLabel } from '../../../services/multi/activeInjuryStatus';
import { PhonePlayerCell, PHONE_STICKY_COL_WIDTH } from '../../roster/PhoneRosterOverview';
import { useIsPhone } from '../../../hooks/useViewportClass';

type Field = keyof PlayerInstruction;
/** label = 칸에 보이는 말, menu = 목록에 보이는 말(없으면 label) */
interface Option { value: number; label: string; menu?: string }
/** minW = 칸의 최소 폭(가장 긴 선택지 기준 — 값을 바꿔도 열 폭이 흔들리지 않게). Tailwind가 읽도록 완전한 클래스명으로 적는다. */
interface Column { field: Field; label: string; minW: string; menuWidth: string; options: Option[] }
interface Group { label: string; columns: Column[] }

const BASE: Option = { value: 0, label: '기본' };
const MORE_LESS: Option[] = [{ value: 1, label: '늘림' }, BASE, { value: -1, label: '줄임' }];

// 값의 뜻은 엔진과 같아야 한다(1 = 켜는 쪽, -1 = 끄는 쪽, usage만 -2 = 최소).
const GROUPS: Group[] = [
    {
        label: '온볼',
        columns: [
            { field: 'usage', label: '공격 비중', minW: 'min-w-[84px]', menuWidth: 'w-28', options: [...MORE_LESS, { value: -2, label: '최소' }] },
            { field: 'shotPass', label: '슛·패스', minW: 'min-w-[108px]', menuWidth: 'w-32', options: [{ value: 1, label: '슛 우선' }, BASE, { value: -1, label: '패스 우선' }] },
        ],
    },
    {
        label: '오프볼',
        columns: [
            { field: 'catchShot', label: '받는 슛', minW: 'min-w-[84px]', menuWidth: 'w-28', options: MORE_LESS },
            { field: 'screen', label: '스크리너', minW: 'min-w-[120px]', menuWidth: 'w-32', options: [{ value: 1, label: '주 스크리너' }, BASE, { value: -1, label: '안 섬' }] },
        ],
    },
    {
        label: '수비',
        columns: [
            { field: 'contest', label: '컨테스트', minW: 'min-w-[84px]', menuWidth: 'w-60', options: [
                { value: 1, label: '적극', menu: '적극적으로 컨테스트하라' }, BASE, { value: -1, label: '소극', menu: '소극적으로 컨테스트하라' },
            ] },
            { field: 'steal', label: '스틸', minW: 'min-w-[84px]', menuWidth: 'w-60', options: [
                { value: 1, label: '적극', menu: '적극적으로 스틸을 노려라' }, BASE, { value: -1, label: '자제', menu: '무리한 스틸 시도를 자제하라' },
            ] },
            { field: 'rimDef', label: '골밑 수비', minW: 'min-w-[108px]', menuWidth: 'w-60', options: [
                { value: 1, label: '림 보호', menu: '적극적으로 림을 보호하라' }, BASE, { value: -1, label: '파울 자제', menu: '골밑에서 파울을 자제하라' },
            ] },
            { field: 'pnrDef', label: '픽앤롤 수비', minW: 'min-w-[120px]', menuWidth: 'w-60', options: [
                // 칸 말을 '골밑 수비'로 두면 옆 열 제목과 같아져 헷갈린다
                { value: 1, label: '핸들러 압박', menu: '볼 핸들러를 압박하라' }, BASE, { value: -1, label: '골밑 지킴', menu: '최대한 골밑을 수비하라' },
            ] },
            { field: 'help', label: '도움 수비', minW: 'min-w-[108px]', menuWidth: 'w-60', options: [
                { value: 1, label: '적극 가담', menu: '적극적으로 도움 수비에 가담하라' }, BASE, { value: -1, label: '자리 지킴', menu: '최대한 자리를 지켜라' },
            ] },
        ],
    },
];
const COLUMNS: Column[] = GROUPS.flatMap(g => g.columns);

const POSITIONS: (keyof DepthChart)[] = ['PG', 'SG', 'SF', 'PF', 'C'];
const DEPTH_LABELS = ['주전', '벤치', '써드'];
// 왼쪽 고정 열(데스크톱) — 묶음·포지션·OVR은 뎁스 차트 표와 같은 폭
const W = { GROUP: 56, POS: 40, NAME: 180, OVR: 40 } as const;
const LEFT = { GROUP: 0, POS: W.GROUP, NAME: W.GROUP + W.POS, OVR: W.GROUP + W.POS + W.NAME } as const;

interface RowGroup { label: string; rows: { pos: string; player: Player }[] }

/** 뎁스 차트 순서로 선수를 묶는다. 빈 슬롯은 건너뛰고, 어느 슬롯에도 없는 선수는 OVR 순으로 마지막 묶음에 둔다. */
function buildRowGroups(roster: Player[], depthChart: DepthChart | null): RowGroup[] {
    const byId = new Map(roster.map(p => [p.id, p]));
    const used = new Set<string>();
    const out: RowGroup[] = [];
    if (depthChart) {
        DEPTH_LABELS.forEach((label, depth) => {
            const rows: RowGroup['rows'] = [];
            for (const pos of POSITIONS) {
                const id = depthChart[pos]?.[depth];
                const player = id ? byId.get(id) : undefined;
                if (!player || used.has(player.id)) continue;
                used.add(player.id);
                rows.push({ pos: String(pos), player });
            }
            if (rows.length > 0) out.push({ label, rows });
        });
    }
    const rest = roster
        .filter(p => !used.has(p.id))
        .sort((a, b) => calculatePlayerOvr(b) - calculatePlayerOvr(a))
        .map(player => ({ pos: player.position, player }));
    if (rest.length > 0) out.push({ label: out.length > 0 ? '그 외' : '로스터', rows: rest });
    return out;
}

const InstructionCell: React.FC<{ column: Column; value: number; phone: boolean; onChange: (value: number) => void }> = ({ column, value, phone, onChange }) => {
    const [open, setOpen] = useState(false);
    // 목록에 없는 값이 저장돼 있으면 기본으로 보여 준다(저장 때 sanitizePlayerInstructions가 지운다)
    const current = column.options.find(o => o.value === value) ?? BASE;
    return (
        <Dropdown
            className="w-full"
            width={column.menuWidth}
            align="left"
            isOpen={open}
            onOpenChange={setOpen}
            trigger={
                // 높이는 !로 못박는다 — 트리거의 h-full은 부모(Dropdown 래퍼)가 auto라 글자 높이로만 잡혀, 칸 위아래 여백이 눌리지 않는다
                <DropdownCellTrigger isOpen={open} className={`${phone ? '!h-11' : '!h-9'} ${column.minW}`}>
                    <span className={current.value === 0 ? 'text-slate-500' : 'text-slate-200'}>{current.label}</span>
                </DropdownCellTrigger>
            }
            items={column.options.map(o => ({
                id: String(o.value),
                label: o.menu ?? o.label,
                active: o.value === current.value,
                onClick: () => onChange(o.value),
            }))}
        />
    );
};

interface PlayerInstructionsPanelProps {
    tactics: GameTactics;
    depthChart: DepthChart | null;
    roster: Player[];
    onUpdateTactics: (t: GameTactics) => void;
}

export const PlayerInstructionsPanel: React.FC<PlayerInstructionsPanelProps> = ({ tactics, depthChart, roster, onUpdateTactics }) => {
    const phone = useIsPhone();
    const groups = useMemo(() => buildRowGroups(roster, depthChart), [roster, depthChart]);
    const instructions = tactics.playerInstructions;

    const setValue = (playerId: string, field: Field, value: number) => {
        const all: Record<string, PlayerInstruction> = { ...(instructions ?? {}) };
        const inst: Record<string, number> = { ...(all[playerId] ?? {}) };
        if (value === 0) delete inst[field];
        else inst[field] = value;
        if (Object.keys(inst).length > 0) all[playerId] = inst as PlayerInstruction;
        else delete all[playerId];
        const next: GameTactics = { ...tactics };
        if (Object.keys(all).length > 0) next.playerInstructions = all;
        else delete next.playerInstructions;
        onUpdateTactics(next);
    };

    const handleReset = () => {
        if (!instructions || Object.keys(instructions).length === 0) return;
        if (!window.confirm('선수 지침을 전부 기본으로 초기화하시겠습니까?')) return;
        const next: GameTactics = { ...tactics };
        delete next.playerInstructions;
        onUpdateTactics(next);
    };

    const leadCols = phone ? 1 : 4;

    return (
        <div className="flex flex-col h-full overflow-hidden">
            {/* ── 툴바 — 뎁스 차트·팀 전술 탭과 같은 구성(제목 좌측, 초기화 우측). 폰은 뎁스 차트 폰판과 같은 44 높이 줄 ── */}
            {phone ? (
                <div className="shrink-0 h-11 px-4 flex items-center justify-end bg-slate-900 border-b border-slate-800">
                    <Button variant="secondary" onClick={handleReset}>초기화</Button>
                </div>
            ) : (
                <div className="px-6 py-3 bg-slate-800 border-b border-slate-600 flex items-center justify-between flex-shrink-0 gap-4">
                    <span className="text-base font-black text-white shrink-0">선수 지침</span>
                    <Button variant="secondary" onClick={handleReset}>초기화</Button>
                </div>
            )}

            <div className="flex-1 min-h-0">
                <Table variant="flush" density={phone ? 'phone' : 'compact'} pageFooter>
                    <TableHead noRow>
                        <tr className={phone ? 'h-7' : 'h-8'}>
                            {phone
                                ? <TableGroupHeaderCell stickyLeft={0} className="!px-4"><span className="block text-left">선수 정보</span></TableGroupHeaderCell>
                                : <TableGroupHeaderCell colSpan={leadCols} stickyLeft={0}>선수 정보</TableGroupHeaderCell>}
                            {GROUPS.map(g => (
                                <TableGroupHeaderCell key={g.label} colSpan={g.columns.length}>{g.label}</TableGroupHeaderCell>
                            ))}
                        </tr>
                        <tr className={`text-slate-400 font-bold ${phone ? 'h-9 text-xs' : 'h-8 text-sm'}`}>
                            {phone ? (
                                <TableHeaderCell stickyLeft={0} width={PHONE_STICKY_COL_WIDTH} align="left" className="pl-4">선수</TableHeaderCell>
                            ) : (
                                <>
                                    <TableHeaderCell stickyLeft={LEFT.GROUP} width={W.GROUP + W.POS} colSpan={2}>슬롯</TableHeaderCell>
                                    <TableHeaderCell stickyLeft={LEFT.NAME} width={W.NAME} align="left" className="!px-3">선수</TableHeaderCell>
                                    <TableHeaderCell stickyLeft={LEFT.OVR} width={W.OVR} className="!px-0">OVR</TableHeaderCell>
                                </>
                            )}
                            {COLUMNS.map(c => (
                                <TableHeaderCell key={c.field} align="left" className="!px-3">{c.label}</TableHeaderCell>
                            ))}
                        </tr>
                    </TableHead>
                    <TableBody>
                        {groups.length === 0 && (
                            <TableEmptyRow colSpan={leadCols + COLUMNS.length}>로스터에 선수가 없습니다.</TableEmptyRow>
                        )}
                        {groups.map(group => (
                            <React.Fragment key={group.label}>
                                {/* 폰: 묶음 머리 행(뎁스 차트 폰판의 그룹 머리와 같은 톤) */}
                                {phone && (
                                    <tr className="h-8">
                                        <TableHeaderCell stickyLeft={0} width={PHONE_STICKY_COL_WIDTH} align="left" className="pl-4 !bg-slate-950 text-xs font-bold text-slate-400">
                                            {group.label}
                                        </TableHeaderCell>
                                        <TableHeaderCell colSpan={COLUMNS.length} className="bg-slate-950" />
                                    </tr>
                                )}
                                {group.rows.map(({ pos, player }, i) => {
                                    // 묶음의 마지막 행은 굵은 아래 선(뎁스 차트 표와 같은 구분)
                                    const groupEnd = !phone && i === group.rows.length - 1 ? '!border-b-2' : '';
                                    return (
                                        <TableRow key={player.id}>
                                            {phone ? (
                                                <TableCell stickyLeft={0} width={PHONE_STICKY_COL_WIDTH} align="left" className="pl-4">
                                                    <PhonePlayerCell player={player} />
                                                </TableCell>
                                            ) : (
                                                <>
                                                    {i === 0 && (
                                                        <TableCell rowSpan={group.rows.length} stickyLeft={LEFT.GROUP} width={W.GROUP} className="!px-0 !bg-slate-800 align-middle !border-b-2">
                                                            <span className="text-sm font-bold text-white">{group.label}</span>
                                                        </TableCell>
                                                    )}
                                                    <TableCell stickyLeft={LEFT.POS} width={W.POS} className={`!px-0 ${groupEnd}`}>
                                                        <span className="text-sm font-bold text-white">{pos}</span>
                                                    </TableCell>
                                                    <TableCell stickyLeft={LEFT.NAME} width={W.NAME} align="left" className={`!px-3 ${groupEnd}`}>
                                                        <div className="flex items-center gap-1.5 min-w-0">
                                                            <span className="min-w-0 truncate text-sm font-semibold text-slate-200">{player.name}</span>
                                                            {player.activeInjurySeverity && (
                                                                <InjuryStatusBadge
                                                                    severity={player.activeInjurySeverity}
                                                                    title={formatPlayerActiveInjuryLabel(player) ?? undefined}
                                                                    size={16}
                                                                    iconSize={12}
                                                                    strokeWidth={4}
                                                                />
                                                            )}
                                                        </div>
                                                    </TableCell>
                                                    <TableCell stickyLeft={LEFT.OVR} width={W.OVR} className={`!px-0 ${groupEnd}`}>
                                                        <div className="flex justify-center">
                                                            <OvrBadge value={calculatePlayerOvr(player)} size="sm" className="!shadow-none" />
                                                        </div>
                                                    </TableCell>
                                                </>
                                            )}
                                            {COLUMNS.map(c => (
                                                <TableCell key={c.field} align="left" className={`!p-0 ${groupEnd}`}>
                                                    <InstructionCell
                                                        column={c}
                                                        value={instructions?.[player.id]?.[c.field] ?? 0}
                                                        phone={phone}
                                                        onChange={v => setValue(player.id, c.field, v)}
                                                    />
                                                </TableCell>
                                            ))}
                                        </TableRow>
                                    );
                                })}
                            </React.Fragment>
                        ))}
                        {/* 폰: 목록 끝 여백(하단 탭 바 자리 — 뎁스 차트 폰판과 같은 값) */}
                        {phone && groups.length > 0 && (
                            <tr aria-hidden="true">
                                <td colSpan={leadCols + COLUMNS.length} className="h-14 pb-safe" />
                            </tr>
                        )}
                    </TableBody>
                </Table>
            </div>
        </div>
    );
};
