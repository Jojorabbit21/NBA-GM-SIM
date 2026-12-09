import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Loader2, Trash2 } from 'lucide-react';
import {
    adminListUsers, adminDeleteUser, adminListBans, adminBanUser, adminBanIp, adminListUserAccess,
    type AdminUserRow, type AdminUserAccessRow, type AdminBanResult,
} from '../services/admin/userAdminService';
import { adminFetchAllWallets, adminGrantPointsAll } from '../services/admin/pointsAdminService';
import { PointsGrantForm } from '../components/admin/PointsGrantForm';
import type { WalletRow } from '../types/points';

const TH: React.FC<{ children: React.ReactNode; className?: string }> = ({ children, className = '' }) => (
    <th className={`px-3 py-2 text-left text-xs font-bold text-slate-500 uppercase tracking-wider whitespace-nowrap ${className}`}>
        {children}
    </th>
);

const pad = (n: number) => String(n).padStart(2, '0');
const fmtDate = (iso: string) => {
    const d = new Date(iso);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const fmtDateTime = (iso: string) => {
    const d = new Date(iso);
    return `${fmtDate(iso)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

const FILTER_INPUT = 'px-3 py-1.5 bg-slate-900 border border-slate-700 rounded-lg text-xs text-white placeholder-slate-600 focus:outline-none focus:border-indigo-500';

type StatusFilter = 'all' | 'normal' | 'banned' | 'ip_banned' | 'shared_ip';
type ActiveFilter = 'all' | 'd1' | 'd7' | 'd30' | 'over30' | 'none';

const STATUS_OPTIONS: { value: StatusFilter; label: string }[] = [
    { value: 'all',       label: '상태 전체' },
    { value: 'normal',    label: '정상' },
    { value: 'banned',    label: '계정 정지' },
    { value: 'ip_banned', label: 'IP 차단' },
    { value: 'shared_ip', label: 'IP 겹침' },
];
const ACTIVE_OPTIONS: { value: ActiveFilter; label: string }[] = [
    { value: 'all',    label: '최근 접속 전체' },
    { value: 'd1',     label: '24시간 이내' },
    { value: 'd7',     label: '7일 이내' },
    { value: 'd30',    label: '30일 이내' },
    { value: 'over30', label: '30일 넘게 없음' },
    { value: 'none',   label: '기록 없음' },
];
const DAY_MS = 86_400_000;

type RowAction = { id: string; kind: 'ban' | 'ip' | 'delete' };

// Admin 편집기의 "사용자 관리" 탭 — /admin/editor/users. profiles 테이블 전체를 Fly.io
// 서버(서비스 롤)를 거쳐 조회한다(RLS가 본인 행만 허용해서 클라이언트 직접 조회 불가).
// 행 클릭 시 AdminUserDetailPage(/admin/editor/users/:userId)로 이동해 상세 수정.
const AdminUserManagerPage: React.FC = () => {
    const navigate = useNavigate();
    const [users,       setUsers]       = useState<AdminUserRow[]>([]);
    const [isLoading,   setIsLoading]   = useState(true);
    const [loadErr,     setLoadErr]     = useState<string | null>(null);
    // [2026-12-09] 관리 열 — 한 번에 한 행만 확인 상태(계정차단·IP차단·삭제 공용)
    const [action,      setAction]      = useState<RowAction | null>(null);
    const [actionBusy,  setActionBusy]  = useState(false);
    const [actionErr,   setActionErr]   = useState<string | null>(null);
    const [banReason,   setBanReason]   = useState('');
    // 방금 정지한 계정의 팀 처리 결과
    const [banResult,   setBanResult]   = useState<{ nickname: string; result: AdminBanResult } | null>(null);
    // [2026-11-08] 포인트 열 — user_wallets 는 전역 어드민에게 SELECT 가 열려 있어 직접 읽는다. 행 없음 = 0 P
    const [wallets,     setWallets]     = useState<Record<string, WalletRow>>({});
    // [2026-12-09] 영구 정지된 계정 id — 이메일 칸에 '정지' 표시
    const [bannedIds,   setBannedIds]   = useState<Set<string>>(new Set());
    // [2026-12-09] 계정별 최근 접속 시각·주소
    const [access,      setAccess]      = useState<Record<string, AdminUserAccessRow>>({});

    // 필터 로우
    const [q,          setQ]          = useState('');
    const [ipQ,        setIpQ]        = useState('');
    const [status,     setStatus]     = useState<StatusFilter>('all');
    const [nation,     setNation]     = useState('');
    const [active,     setActive]     = useState<ActiveFilter>('all');
    const [joinedFrom, setJoinedFrom] = useState('');
    const [joinedTo,   setJoinedTo]   = useState('');

    const load = useCallback(() => {
        setIsLoading(true);
        Promise.all([
            adminListUsers(),
            adminFetchAllWallets().catch(() => ({} as Record<string, WalletRow>)),
            adminListBans(),
            adminListUserAccess(),
        ]).then(([{ data, error }, w, bans, acc]) => {
            setUsers(data);
            setLoadErr(error ?? acc.error);
            setWallets(w);
            setBannedIds(new Set(bans.data.map(b => b.user_id).filter((id): id is string => !!id)));
            setAccess(Object.fromEntries(acc.data.map(a => [a.user_id, a])));
            setIsLoading(false);
        });
    }, []);

    const handleGrantAll = async (amount: number, note: string) => {
        const { error } = await adminGrantPointsAll(amount, note);
        if (error) return error;
        load();
        return null;
    };

    useEffect(() => { load(); }, [load]);

    const openAction = (id: string, kind: RowAction['kind']) => {
        setAction({ id, kind });
        setActionErr(null);
        setBanReason('');
    };
    const closeAction = () => { setAction(null); setActionErr(null); };

    const runAction = async (u: AdminUserRow) => {
        if (!action) return;
        setActionBusy(true);
        setActionErr(null);
        let error: string | null = null;
        if (action.kind === 'delete') {
            ({ error } = await adminDeleteUser(u.id));
        } else if (action.kind === 'ban') {
            const res = await adminBanUser(u.id, banReason);
            error = res.error;
            if (!error && res.data) setBanResult({ nickname: u.nickname || u.email || '사용자', result: res.data });
        } else {
            const ip = access[u.id]?.last_ip;
            error = ip ? (await adminBanIp(ip, `${u.nickname || u.email || '사용자'} 계정 관련`)).error : '접속 주소 기록이 없습니다.';
        }
        setActionBusy(false);
        if (error) { setActionErr(error); return; }
        setAction(null);
        load();
    };

    const nations = useMemo(
        () => Array.from(new Set(users.map(u => u.nationality).filter((n): n is string => !!n))).sort(),
        [users],
    );

    const filtered = useMemo(() => {
        const kw = q.trim().toLowerCase();
        const ipKw = ipQ.trim().toLowerCase();
        const now = Date.now();
        return users.filter(u => {
            const a = access[u.id];
            if (kw) {
                const hay = [u.nickname, u.email, u.first_name, u.last_name, a?.device].filter(Boolean).join(' ').toLowerCase();
                if (!hay.includes(kw)) return false;
            }
            if (ipKw && !(a?.last_ip ?? '').toLowerCase().includes(ipKw)) return false;
            if (nation && u.nationality !== nation) return false;
            if (status === 'banned' && !bannedIds.has(u.id)) return false;
            if (status === 'ip_banned' && !a?.ip_banned) return false;
            if (status === 'shared_ip' && !((a?.other_accounts ?? 0) > 0)) return false;
            if (status === 'normal' && (bannedIds.has(u.id) || a?.ip_banned)) return false;
            if (joinedFrom && fmtDate(u.created_at) < joinedFrom) return false;
            if (joinedTo && fmtDate(u.created_at) > joinedTo) return false;
            if (active !== 'all') {
                const age = a?.last_active_at ? now - new Date(a.last_active_at).getTime() : null;
                if (active === 'none') { if (age !== null) return false; }
                else if (age === null) return false;
                else if (active === 'd1' && age > DAY_MS) return false;
                else if (active === 'd7' && age > 7 * DAY_MS) return false;
                else if (active === 'd30' && age > 30 * DAY_MS) return false;
                else if (active === 'over30' && age <= 30 * DAY_MS) return false;
            }
            return true;
        });
    }, [users, access, bannedIds, q, ipQ, status, nation, active, joinedFrom, joinedTo]);

    const filterOn = !!(q || ipQ || nation || joinedFrom || joinedTo || status !== 'all' || active !== 'all');
    const resetFilters = () => {
        setQ(''); setIpQ(''); setStatus('all'); setNation(''); setActive('all'); setJoinedFrom(''); setJoinedTo('');
    };

    const smallBtn = 'px-2.5 py-1.5 bg-slate-800 rounded-lg text-xs font-bold text-slate-300 hover:text-white transition-colors whitespace-nowrap';

    return (
        <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-sm text-slate-400">
                    {filterOn ? `${filtered.length}명 / 총 ${users.length}명` : `총 ${users.length}명`}
                </p>
                {/* 전체 지급/회수 — 전원 대상. 회수는 각자 잔액까지만(잔액 0 은 건너뜀) */}
                <div className="flex items-center gap-3">
                    <span className="text-xs font-bold text-slate-500 whitespace-nowrap">전체 BP</span>
                    <PointsGrantForm
                        onSubmit={handleGrantAll}
                        confirmText={{ grant: `전원에게 {n} BP 지급할까요?`, revoke: `전원에게서 {n} BP 회수할까요?` }}
                        successText={a => a > 0 ? `전원에게 ${a.toLocaleString('ko-KR')} BP 지급했습니다.` : `전원에게서 최대 ${(-a).toLocaleString('ko-KR')} BP 회수했습니다.`}
                    />
                </div>
            </div>

            {/* 필터 로우 */}
            <div className="flex flex-wrap items-center gap-2">
                <input value={q} onChange={e => setQ(e.target.value)} placeholder="닉네임 · 이메일 · 이름 · 기기" className={`${FILTER_INPUT} w-56`} />
                <input value={ipQ} onChange={e => setIpQ(e.target.value)} placeholder="접속 IP" className={`${FILTER_INPUT} w-36 tabular-nums`} />
                <select value={status} onChange={e => setStatus(e.target.value as StatusFilter)} className={FILTER_INPUT}>
                    {STATUS_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
                <select value={active} onChange={e => setActive(e.target.value as ActiveFilter)} className={FILTER_INPUT}>
                    {ACTIVE_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
                <select value={nation} onChange={e => setNation(e.target.value)} className={FILTER_INPUT}>
                    <option value="">국적 전체</option>
                    {nations.map(n => <option key={n} value={n}>{n}</option>)}
                </select>
                <span className="text-xs font-bold text-slate-500 whitespace-nowrap ml-1">가입일</span>
                <input type="date" value={joinedFrom} onChange={e => setJoinedFrom(e.target.value)} className={`${FILTER_INPUT} tabular-nums`} />
                <span className="text-xs text-slate-500">~</span>
                <input type="date" value={joinedTo} onChange={e => setJoinedTo(e.target.value)} className={`${FILTER_INPUT} tabular-nums`} />
                {filterOn && (
                    <button onClick={resetFilters} className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 rounded-lg text-xs font-bold text-slate-300 hover:text-white transition-colors">
                        초기화
                    </button>
                )}
            </div>

            {(loadErr || actionErr) && (
                <p className="text-xs text-red-400 ko-normal bg-red-900/20 border border-red-700/30 rounded-lg px-3 py-2">
                    {loadErr ?? actionErr}
                </p>
            )}

            {banResult && (
                <div className="text-xs text-slate-300 ko-normal bg-slate-900/60 border border-slate-700/60 rounded-lg px-3 py-2 space-y-0.5">
                    <p className="font-bold text-white">{banResult.nickname} 계정을 정지했습니다.</p>
                    {banResult.result.to_ai.length > 0 && <p>AI 팀으로 전환: {banResult.result.to_ai.map(l => l.name).join(', ')}</p>}
                    {banResult.result.left.length > 0 && <p>참가 취소: {banResult.result.left.map(l => l.name).join(', ')}</p>}
                    {banResult.result.skipped.length > 0 && <p className="text-amber-300">드래프트 중이라 팀을 그대로 둠: {banResult.result.skipped.map(l => l.name).join(', ')}</p>}
                    {banResult.result.admin_of.length > 0 && <p className="text-amber-300">이 사용자가 관리자인 리그: {banResult.result.admin_of.map(l => l.name).join(', ')}</p>}
                </div>
            )}

            <div className="bg-slate-900/60 border border-slate-800 rounded-xl overflow-x-auto">
                {isLoading ? (
                    <div className="py-10 flex justify-center">
                        <Loader2 size={18} className="animate-spin text-slate-600" />
                    </div>
                ) : filtered.length === 0 ? (
                    <p className="py-10 text-center text-sm text-slate-500">{users.length === 0 ? '사용자가 없습니다.' : '조건에 맞는 사용자가 없습니다.'}</p>
                ) : (
                    <table className="w-full text-sm">
                        <thead className="bg-slate-900">
                            <tr>
                                <TH className="pl-4">닉네임</TH>
                                <TH>이메일</TH>
                                <TH>이름</TH>
                                <TH>국적</TH>
                                <TH>생년</TH>
                                <TH className="text-right">BP</TH>
                                <TH>가입일</TH>
                                <TH>최근 접속</TH>
                                <TH>최근 접속 IP</TH>
                                <TH>최근 접속 기기</TH>
                                <TH className="pr-4 text-right">관리</TH>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-800">
                            {filtered.map(u => {
                                const isProtectedAdmin = u.is_admin;
                                const fullName = [u.last_name, u.first_name].filter(Boolean).join(' ');
                                const a = access[u.id];
                                const isBanned = bannedIds.has(u.id);
                                const mine = action?.id === u.id ? action : null;
                                return (
                                    <tr
                                        key={u.id}
                                        onClick={() => navigate(`/admin/editor/users/${u.id}`, { state: { user: u } })}
                                        className="hover:bg-slate-800/40 transition-colors cursor-pointer"
                                    >
                                        <td className="pl-4 pr-2 py-2.5 font-bold text-white max-w-[160px] truncate">
                                            {u.nickname || '—'}
                                            {isProtectedAdmin && <span className="ml-1.5 text-[10px] font-bold text-indigo-400">ADMIN</span>}
                                        </td>
                                        <td className="px-3 py-2.5 text-slate-400 max-w-[220px] truncate">{isBanned && <span className="mr-1.5 text-xs font-bold text-red-400">정지</span>}{u.email ?? '—'}</td>
                                        <td className="px-3 py-2.5 text-slate-400 whitespace-nowrap">{fullName || '—'}</td>
                                        <td className="px-3 py-2.5 text-slate-400 whitespace-nowrap">{u.nationality ?? '—'}</td>
                                        <td className="px-3 py-2.5 text-slate-400 tabular-nums whitespace-nowrap">{u.birth_year ?? '—'}</td>
                                        <td className="px-3 py-2.5 text-white font-bold tabular-nums whitespace-nowrap text-right">{(wallets[u.id]?.balance ?? 0).toLocaleString('ko-KR')} BP</td>
                                        <td className="px-3 py-2.5 text-slate-500 tabular-nums whitespace-nowrap">{fmtDate(u.created_at)}</td>
                                        <td className="px-3 py-2.5 text-slate-400 tabular-nums whitespace-nowrap">{a?.last_active_at ? fmtDateTime(a.last_active_at) : '—'}</td>
                                        <td className="px-3 py-2.5 text-slate-400 tabular-nums whitespace-nowrap">
                                            {a?.ip_banned && <span className="mr-1.5 text-xs font-bold text-red-400">차단</span>}
                                            {a?.last_ip ?? '—'}
                                            {(a?.other_accounts ?? 0) > 0 && <span className="ml-1.5 text-xs font-bold text-amber-300">+{a!.other_accounts}</span>}
                                        </td>
                                        <td className="px-3 py-2.5 text-slate-400 whitespace-nowrap">{a?.device ?? '—'}</td>
                                        <td className="pl-2 pr-4 py-2.5 text-right" onClick={e => e.stopPropagation()}>
                                            {isProtectedAdmin ? (
                                                <span className="text-xs text-slate-600">삭제 불가</span>
                                            ) : mine ? (
                                                <div className="flex items-center justify-end gap-1.5">
                                                    {mine.kind === 'ban' ? (
                                                        <input
                                                            value={banReason}
                                                            onChange={e => setBanReason(e.target.value)}
                                                            placeholder="정지 사유"
                                                            maxLength={200}
                                                            className={`${FILTER_INPUT} w-40 !py-1`}
                                                        />
                                                    ) : (
                                                        <span className="text-xs text-slate-400 mr-1 whitespace-nowrap">
                                                            {mine.kind === 'delete'
                                                                ? '삭제할까요?'
                                                                : `${a?.last_ip} 차단할까요?${(a?.other_accounts ?? 0) > 0 ? ` (다른 계정 ${a!.other_accounts}개)` : ''}`}
                                                        </span>
                                                    )}
                                                    <button
                                                        onClick={() => runAction(u)}
                                                        disabled={actionBusy}
                                                        className="px-2.5 py-1 bg-red-600 hover:bg-red-500 disabled:opacity-50 rounded-lg text-xs font-bold text-white transition-colors whitespace-nowrap"
                                                    >
                                                        {actionBusy ? <Loader2 size={12} className="animate-spin" /> : mine.kind === 'ban' ? '영구 정지' : '확인'}
                                                    </button>
                                                    <button
                                                        onClick={closeAction}
                                                        disabled={actionBusy}
                                                        className="px-2.5 py-1 bg-slate-700 hover:bg-slate-600 disabled:opacity-50 rounded-lg text-xs text-slate-300 transition-colors"
                                                    >
                                                        취소
                                                    </button>
                                                </div>
                                            ) : (
                                                <div className="flex items-center justify-end gap-1.5">
                                                    <button
                                                        onClick={() => openAction(u.id, 'ban')}
                                                        disabled={isBanned}
                                                        className={`${smallBtn} hover:bg-red-600 disabled:opacity-40 disabled:hover:bg-slate-800 disabled:hover:text-slate-300`}
                                                    >
                                                        {isBanned ? '정지됨' : '계정차단'}
                                                    </button>
                                                    <button
                                                        onClick={() => openAction(u.id, 'ip')}
                                                        disabled={!a?.last_ip || a.ip_banned}
                                                        className={`${smallBtn} hover:bg-red-600 disabled:opacity-40 disabled:hover:bg-slate-800 disabled:hover:text-slate-300`}
                                                    >
                                                        {a?.ip_banned ? '차단됨' : 'IP차단'}
                                                    </button>
                                                    <button
                                                        onClick={() => openAction(u.id, 'delete')}
                                                        className={`inline-flex items-center gap-1 ${smallBtn} hover:bg-red-600`}
                                                    >
                                                        <Trash2 size={12} />
                                                        삭제
                                                    </button>
                                                </div>
                                            )}
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                )}
            </div>
        </div>
    );
};

export default AdminUserManagerPage;
