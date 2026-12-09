import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import {
    adminListSuspiciousCases, adminResolveSuspiciousCase,
    type AdminSuspiciousCase, type SuspiciousRisk, type SuspiciousStatus,
} from '../services/admin/userAdminService';

const TH: React.FC<{ children: React.ReactNode; className?: string }> = ({ children, className = '' }) => (
    <th className={`px-3 py-2 text-left text-xs font-bold text-slate-500 uppercase tracking-wider whitespace-nowrap ${className}`}>
        {children}
    </th>
);

const fmtDate = (iso: string) => {
    const d = new Date(iso);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export const RISK_LABEL: Record<SuspiciousRisk, string> = { high: '높음', medium: '중간', low: '낮음' };
export const RISK_COLOR: Record<SuspiciousRisk, string> = { high: 'text-red-400', medium: 'text-amber-300', low: 'text-slate-400' };
export const STATUS_LABEL: Record<SuspiciousStatus, string> = { pending: '대기', cleared: '문제없음', actioned: '조치함' };

const STATUS_TABS: SuspiciousStatus[] = ['pending', 'cleared', 'actioned'];

// 겹친 리그 한 줄 — "리그 · AAA ↔ BBB · 트레이드 2건"
export const sharedRoomLines = (c: AdminSuspiciousCase): string[] =>
    c.shared_rooms.map(r => `${r.league ?? '리그'} · ${r.team_a ?? '?'} ↔ ${r.team_b ?? '?'}${r.trades > 0 ? ` · 트레이드 ${r.trades}건` : ''}`);

const AccountCell: React.FC<{ id: string; nickname: string | null; email: string | null; banned: boolean; device: string | null }> = ({ id, nickname, email, banned, device }) => {
    const navigate = useNavigate();
    return (
        <td className="px-3 py-2.5 max-w-[220px]">
            <button
                onClick={() => navigate(`/admin/editor/users/${id}`)}
                className="block w-full text-left hover:underline"
            >
                <span className="block font-bold text-white truncate">
                    {banned && <span className="mr-1.5 text-xs font-bold text-red-400">정지</span>}
                    {nickname || '—'}
                </span>
                <span className="block text-xs text-slate-400 truncate">{email ?? '삭제된 계정'}</span>
                <span className="block text-xs text-slate-500 truncate">{device ?? '기기 기록 없음'}</span>
            </button>
        </td>
    );
};

// Admin 편집기의 "의심 계정" 탭 — /admin/editor/suspicious.
// 같은 접속 주소를 쓴 계정 쌍을 DB 가 5분마다 찾아 올린다(migrations/add_suspicious_account_pipeline.sql).
// 여기서는 확인하고 '문제없음 / 조치함'으로 닫는다. 정지는 계정 이름을 눌러 사용자 상세에서 한다.
const AdminSuspiciousAccountsPage: React.FC = () => {
    const [status,    setStatus]    = useState<SuspiciousStatus>('pending');
    const [cases,     setCases]     = useState<AdminSuspiciousCase[]>([]);
    const [isLoading, setIsLoading] = useState(true);
    const [loadErr,   setLoadErr]   = useState<string | null>(null);
    // 처리 확인 중인 건 — 메모를 받고 확인을 눌러야 실행
    const [target,    setTarget]    = useState<{ id: number; to: SuspiciousStatus } | null>(null);
    const [note,      setNote]      = useState('');
    const [busy,      setBusy]      = useState(false);
    const [actionErr, setActionErr] = useState<string | null>(null);

    const load = useCallback(() => {
        setIsLoading(true);
        adminListSuspiciousCases(status).then(({ data, error }) => {
            setCases(data);
            setLoadErr(error);
            setIsLoading(false);
        });
    }, [status]);

    useEffect(() => { load(); }, [load]);

    const openConfirm = (id: number, to: SuspiciousStatus) => {
        setTarget({ id, to });
        setNote('');
        setActionErr(null);
    };

    const handleResolve = async () => {
        if (!target) return;
        setBusy(true);
        setActionErr(null);
        const { error } = await adminResolveSuspiciousCase(target.id, target.to, note);
        setBusy(false);
        if (error) { setActionErr(error); return; }
        setTarget(null);
        load();
    };

    return (
        <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-1.5">
                    {STATUS_TABS.map(s => (
                        <button
                            key={s}
                            onClick={() => { setStatus(s); setTarget(null); }}
                            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                                status === s ? 'bg-indigo-600 text-white' : 'bg-slate-800 hover:bg-slate-700 text-slate-300'
                            }`}
                        >
                            {STATUS_LABEL[s]}
                        </button>
                    ))}
                </div>
                <p className="text-sm text-slate-400">{cases.length}건</p>
            </div>

            {(loadErr || actionErr) && (
                <p className="text-xs text-red-400 ko-normal bg-red-900/20 border border-red-700/30 rounded-lg px-3 py-2">
                    {loadErr ?? actionErr}
                </p>
            )}

            <div className="bg-slate-900/60 border border-slate-800 rounded-xl overflow-hidden">
                {isLoading ? (
                    <div className="py-10 flex justify-center">
                        <Loader2 size={18} className="animate-spin text-slate-600" />
                    </div>
                ) : cases.length === 0 ? (
                    <p className="py-10 text-center text-sm text-slate-500">해당하는 건이 없습니다.</p>
                ) : (
                    <table className="w-full text-sm">
                        <thead className="bg-slate-900">
                            <tr>
                                <TH className="pl-4">번호</TH>
                                <TH>위험도</TH>
                                <TH>계정 1</TH>
                                <TH>계정 2</TH>
                                <TH>같은 리그</TH>
                                <TH>브라우저 정보</TH>
                                <TH>겹친 주소</TH>
                                <TH>처음 감지</TH>
                                <TH>최근 감지</TH>
                                <TH>메모</TH>
                                <TH className="pr-4 text-right">처리</TH>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-800">
                            {cases.map(c => {
                                const lines = sharedRoomLines(c);
                                const confirming = target?.id === c.id;
                                return (
                                    <tr key={c.id} className="align-top">
                                        <td className="pl-4 pr-2 py-2.5 text-slate-400 tabular-nums whitespace-nowrap">#{c.id}</td>
                                        <td className={`px-3 py-2.5 font-bold whitespace-nowrap ${RISK_COLOR[c.risk]}`}>{RISK_LABEL[c.risk]}</td>
                                        <AccountCell id={c.user_a} nickname={c.nickname_a} email={c.email_a} banned={c.banned_a} device={c.device_a} />
                                        <AccountCell id={c.user_b} nickname={c.nickname_b} email={c.email_b} banned={c.banned_b} device={c.device_b} />
                                        <td className="px-3 py-2.5 text-slate-300">
                                            {lines.length === 0 ? <span className="text-slate-500">—</span> : lines.map((l, i) => <p key={i}>{l}</p>)}
                                        </td>
                                        <td className={`px-3 py-2.5 whitespace-nowrap ${c.same_device ? 'text-amber-300 font-bold' : 'text-slate-400'}`}>
                                            {c.same_device ? '일치' : c.device_a && c.device_b ? '다름' : '—'}
                                        </td>
                                        <td className="px-3 py-2.5 text-slate-400 tabular-nums whitespace-nowrap">
                                            {(c.shared_ips ?? []).length === 0
                                                ? `${c.shared_ip_count}개`
                                                : c.shared_ips.map(ip => <p key={ip}>{ip}</p>)}
                                        </td>
                                        <td className="px-3 py-2.5 text-slate-500 tabular-nums whitespace-nowrap">{fmtDate(c.first_detected_at)}</td>
                                        <td className="px-3 py-2.5 text-slate-500 tabular-nums whitespace-nowrap">{fmtDate(c.last_detected_at)}</td>
                                        <td className="px-3 py-2.5 text-slate-400 ko-normal max-w-[200px]">{c.note || '—'}</td>
                                        <td className="pl-2 pr-4 py-2.5 text-right">
                                            {confirming ? (
                                                <div className="flex items-center justify-end gap-1.5">
                                                    <input
                                                        value={note}
                                                        onChange={e => setNote(e.target.value)}
                                                        placeholder="메모"
                                                        maxLength={200}
                                                        className="w-40 px-2.5 py-1 bg-slate-900 border border-slate-700 rounded-lg text-xs text-white placeholder-slate-600 focus:outline-none focus:border-indigo-500"
                                                    />
                                                    <button
                                                        onClick={handleResolve}
                                                        disabled={busy}
                                                        className="px-2.5 py-1 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 rounded-lg text-xs font-bold text-white transition-colors whitespace-nowrap"
                                                    >
                                                        {busy ? <Loader2 size={12} className="animate-spin" /> : `${STATUS_LABEL[target!.to]} 확인`}
                                                    </button>
                                                    <button
                                                        onClick={() => { setTarget(null); setActionErr(null); }}
                                                        disabled={busy}
                                                        className="px-2.5 py-1 bg-slate-700 hover:bg-slate-600 disabled:opacity-50 rounded-lg text-xs text-slate-300 transition-colors"
                                                    >
                                                        취소
                                                    </button>
                                                </div>
                                            ) : c.status === 'pending' ? (
                                                <div className="flex items-center justify-end gap-1.5">
                                                    <button
                                                        onClick={() => openConfirm(c.id, 'cleared')}
                                                        className="px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 rounded-lg text-xs font-bold text-slate-300 hover:text-white transition-colors whitespace-nowrap"
                                                    >
                                                        문제없음
                                                    </button>
                                                    <button
                                                        onClick={() => openConfirm(c.id, 'actioned')}
                                                        className="px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 rounded-lg text-xs font-bold text-slate-300 hover:text-white transition-colors whitespace-nowrap"
                                                    >
                                                        조치함
                                                    </button>
                                                </div>
                                            ) : (
                                                <button
                                                    onClick={() => openConfirm(c.id, 'pending')}
                                                    className="px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 rounded-lg text-xs font-bold text-slate-300 hover:text-white transition-colors whitespace-nowrap"
                                                >
                                                    다시 대기
                                                </button>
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

export default AdminSuspiciousAccountsPage;
