import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import {
    adminListBans, adminUnbanUser, adminListIpBans, adminBanIp, adminUnbanIp,
    type AdminBanRow, type AdminIpBanRow,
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

// 행 끝의 "해제" — 한 번 누르면 확인/취소로 바뀐다(사용자 관리 탭의 삭제 버튼과 같은 방식)
const LiftCell: React.FC<{ confirming: boolean; busy: boolean; onAsk: () => void; onConfirm: () => void; onCancel: () => void }> = ({
    confirming, busy, onAsk, onConfirm, onCancel,
}) => (
    <td className="pl-2 pr-4 py-2.5 text-right" onClick={e => e.stopPropagation()}>
        {confirming ? (
            <div className="flex items-center justify-end gap-1.5">
                <span className="text-xs text-slate-400 mr-1">해제할까요?</span>
                <button
                    onClick={onConfirm}
                    disabled={busy}
                    className="px-2.5 py-1 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 rounded-lg text-xs font-bold text-white transition-colors"
                >
                    {busy ? <Loader2 size={12} className="animate-spin" /> : '확인'}
                </button>
                <button
                    onClick={onCancel}
                    disabled={busy}
                    className="px-2.5 py-1 bg-slate-700 hover:bg-slate-600 disabled:opacity-50 rounded-lg text-xs text-slate-300 transition-colors"
                >
                    취소
                </button>
            </div>
        ) : (
            <button
                onClick={onAsk}
                className="px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 rounded-lg text-xs font-bold text-slate-300 hover:text-white transition-colors"
            >
                해제
            </button>
        )}
    </td>
);

// Admin 편집기의 "정지 관리" 탭 — /admin/editor/bans.
// 위: 영구 정지된 계정(해제만 여기서, 정지는 사용자 상세에서). 아래: 차단된 접속 주소(추가·해제).
const AdminBanManagerPage: React.FC = () => {
    const navigate = useNavigate();
    const [bans,      setBans]      = useState<AdminBanRow[]>([]);
    const [ipBans,    setIpBans]    = useState<AdminIpBanRow[]>([]);
    const [isLoading, setIsLoading] = useState(true);
    const [err,       setErr]       = useState<string | null>(null);
    // 해제 확인 중인 행 — 'u:<user_id>' 또는 'i:<id>'
    const [liftKey,   setLiftKey]   = useState<string | null>(null);
    const [busy,      setBusy]      = useState(false);
    const [ip,        setIp]        = useState('');
    const [reason,    setReason]    = useState('');
    const [adding,    setAdding]    = useState(false);

    const load = useCallback(() => {
        setIsLoading(true);
        Promise.all([adminListBans(), adminListIpBans()]).then(([b, i]) => {
            setBans(b.data);
            setIpBans(i.data);
            setErr(b.error ?? i.error);
            setIsLoading(false);
        });
    }, []);

    useEffect(() => { load(); }, [load]);

    const lift = async (run: () => Promise<{ error: string | null }>) => {
        setBusy(true);
        setErr(null);
        const { error } = await run();
        setBusy(false);
        if (error) { setErr(error); return; }
        setLiftKey(null);
        load();
    };

    const handleAdd = async () => {
        if (!ip.trim()) return;
        setAdding(true);
        setErr(null);
        const { error } = await adminBanIp(ip, reason);
        setAdding(false);
        if (error) { setErr(error); return; }
        setIp('');
        setReason('');
        load();
    };

    return (
        <div className="space-y-6">
            {err && (
                <p className="text-xs text-red-400 ko-normal bg-red-900/20 border border-red-700/30 rounded-lg px-3 py-2">{err}</p>
            )}

            <div className="space-y-3">
                <p className="text-sm text-slate-400">정지된 계정 {bans.length}개</p>
                <div className="bg-slate-900/60 border border-slate-800 rounded-xl overflow-hidden">
                    {isLoading ? (
                        <div className="py-10 flex justify-center">
                            <Loader2 size={18} className="animate-spin text-slate-600" />
                        </div>
                    ) : bans.length === 0 ? (
                        <p className="py-10 text-center text-sm text-slate-500">정지된 계정이 없습니다.</p>
                    ) : (
                        <table className="w-full text-sm">
                            <thead className="bg-slate-900">
                                <tr>
                                    <TH className="pl-4">닉네임</TH>
                                    <TH>이메일</TH>
                                    <TH>사유</TH>
                                    <TH>정지일</TH>
                                    <TH>계정</TH>
                                    <TH className="pr-4 text-right">관리</TH>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-800">
                                {bans.map(b => {
                                    const key = `u:${b.user_id ?? b.email}`;
                                    const canOpen = b.account_exists && !!b.user_id;
                                    return (
                                        <tr
                                            key={key}
                                            onClick={canOpen ? () => navigate(`/admin/editor/users/${b.user_id}`) : undefined}
                                            className={canOpen ? 'hover:bg-slate-800/40 transition-colors cursor-pointer' : ''}
                                        >
                                            <td className="pl-4 pr-2 py-2.5 font-bold text-white max-w-[160px] truncate">{b.nickname || '—'}</td>
                                            <td className="px-3 py-2.5 text-slate-400 max-w-[240px] truncate">{b.email}</td>
                                            <td className="px-3 py-2.5 text-slate-400 ko-normal max-w-[320px]">{b.reason || '—'}</td>
                                            <td className="px-3 py-2.5 text-slate-500 tabular-nums whitespace-nowrap">{fmtDate(b.banned_at)}</td>
                                            <td className="px-3 py-2.5 text-slate-400 whitespace-nowrap">{b.account_exists ? '있음' : '삭제됨'}</td>
                                            {b.user_id ? (
                                                <LiftCell
                                                    confirming={liftKey === key}
                                                    busy={busy}
                                                    onAsk={() => { setLiftKey(key); setErr(null); }}
                                                    onConfirm={() => lift(() => adminUnbanUser(b.user_id!))}
                                                    onCancel={() => setLiftKey(null)}
                                                />
                                            ) : (
                                                <td className="pl-2 pr-4 py-2.5 text-right text-xs text-slate-600">—</td>
                                            )}
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    )}
                </div>
            </div>

            <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <p className="text-sm text-slate-400">차단된 접속 주소 {ipBans.length}개</p>
                    <div className="flex items-center gap-2">
                        <input
                            value={ip}
                            onChange={e => setIp(e.target.value)}
                            placeholder="접속 주소"
                            maxLength={64}
                            className="w-44 px-3 py-1.5 bg-slate-900 border border-slate-700 rounded-lg text-xs text-white placeholder-slate-600 tabular-nums focus:outline-none focus:border-indigo-500"
                        />
                        <input
                            value={reason}
                            onChange={e => setReason(e.target.value)}
                            placeholder="사유"
                            maxLength={200}
                            className="w-56 px-3 py-1.5 bg-slate-900 border border-slate-700 rounded-lg text-xs text-white placeholder-slate-600 focus:outline-none focus:border-indigo-500"
                        />
                        <button
                            onClick={handleAdd}
                            disabled={adding || !ip.trim()}
                            className="px-3 py-1.5 bg-red-600 hover:bg-red-500 disabled:opacity-50 rounded-lg text-xs font-bold text-white transition-colors whitespace-nowrap"
                        >
                            {adding ? <Loader2 size={12} className="animate-spin" /> : '차단'}
                        </button>
                    </div>
                </div>
                <div className="bg-slate-900/60 border border-slate-800 rounded-xl overflow-hidden">
                    {isLoading ? (
                        <div className="py-10 flex justify-center">
                            <Loader2 size={18} className="animate-spin text-slate-600" />
                        </div>
                    ) : ipBans.length === 0 ? (
                        <p className="py-10 text-center text-sm text-slate-500">차단된 주소가 없습니다.</p>
                    ) : (
                        <table className="w-full text-sm">
                            <thead className="bg-slate-900">
                                <tr>
                                    <TH className="pl-4">접속 주소</TH>
                                    <TH>사유</TH>
                                    <TH>차단일</TH>
                                    <TH className="text-right">이 주소를 쓴 계정</TH>
                                    <TH className="pr-4 text-right">관리</TH>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-800">
                                {ipBans.map(b => {
                                    const key = `i:${b.id}`;
                                    return (
                                        <tr key={key}>
                                            <td className="pl-4 pr-2 py-2.5 font-bold text-white tabular-nums whitespace-nowrap">{b.ip}</td>
                                            <td className="px-3 py-2.5 text-slate-400 ko-normal max-w-[360px]">{b.reason || '—'}</td>
                                            <td className="px-3 py-2.5 text-slate-500 tabular-nums whitespace-nowrap">{fmtDate(b.banned_at)}</td>
                                            <td className={`px-3 py-2.5 tabular-nums whitespace-nowrap text-right ${b.account_count > 1 ? 'text-amber-300 font-bold' : 'text-slate-400'}`}>
                                                {b.account_count}개
                                            </td>
                                            <LiftCell
                                                confirming={liftKey === key}
                                                busy={busy}
                                                onAsk={() => { setLiftKey(key); setErr(null); }}
                                                onConfirm={() => lift(() => adminUnbanIp(b.id))}
                                                onCancel={() => setLiftKey(null)}
                                            />
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    )}
                </div>
            </div>
        </div>
    );
};

export default AdminBanManagerPage;
