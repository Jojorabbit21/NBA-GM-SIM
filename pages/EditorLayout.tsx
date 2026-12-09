import React, { useEffect, useState } from 'react';
import { Outlet, NavLink, useNavigate, useLocation } from 'react-router-dom';
import { adminListSuspiciousCases } from '../services/admin/userAdminService';

const EditorLayout: React.FC<{ userId?: string; isAdmin?: boolean }> = ({ userId, isAdmin }) => {
    const navigate = useNavigate();
    // [2026-12-09] "의심 계정" 탭 옆 대기 건수 — 탭을 옮길 때마다 다시 센다(처리 직후 숫자가 남지 않게)
    const { pathname } = useLocation();
    const [pendingCases, setPendingCases] = useState(0);
    useEffect(() => {
        if (!isAdmin) return;
        let alive = true;
        adminListSuspiciousCases('pending').then(({ data }) => { if (alive) setPendingCases(data.length); });
        return () => { alive = false; };
    }, [isAdmin, pathname]);
    return (
        <div className="min-h-screen bg-slate-950 text-slate-200 pretendard">
            <div className="p-4 md:p-6">
                <div className="flex items-center gap-4 mb-5">
                    <button onClick={() => navigate(-1)} className="text-slate-400 hover:text-white text-sm">
                        ← 뒤로
                    </button>
                    <h1 className="text-lg font-bold text-white">Admin 편집기</h1>
                </div>
                <div className="flex gap-0 border-b border-slate-800 mb-6">
                    <NavLink
                        to="player"
                        className={({ isActive }) =>
                            `px-5 py-2 text-sm transition-colors border-b-2 -mb-px ${
                                isActive
                                    ? 'text-white border-indigo-500'
                                    : 'text-slate-400 border-transparent hover:text-white'
                            }`
                        }
                    >
                        선수 편집
                    </NavLink>
                    <NavLink
                        to="cards"
                        className={({ isActive }) =>
                            `px-5 py-2 text-sm transition-colors border-b-2 -mb-px ${
                                isActive
                                    ? 'text-white border-indigo-500'
                                    : 'text-slate-400 border-transparent hover:text-white'
                            }`
                        }
                    >
                        카드 관리
                    </NavLink>
                    <NavLink
                        to="card-collections"
                        className={({ isActive }) =>
                            `px-5 py-2 text-sm transition-colors border-b-2 -mb-px ${
                                isActive
                                    ? 'text-white border-indigo-500'
                                    : 'text-slate-400 border-transparent hover:text-white'
                            }`
                        }
                    >
                        카드 컬렉션
                    </NavLink>
                    <NavLink
                        to="archetype"
                        className={({ isActive }) =>
                            `px-5 py-2 text-sm transition-colors border-b-2 -mb-px ${
                                isActive
                                    ? 'text-white border-indigo-500'
                                    : 'text-slate-400 border-transparent hover:text-white'
                            }`
                        }
                    >
                        아키타입 설정
                    </NavLink>
                    <NavLink
                        to="draft-sim"
                        className={({ isActive }) =>
                            `px-5 py-2 text-sm transition-colors border-b-2 -mb-px ${
                                isActive
                                    ? 'text-white border-indigo-500'
                                    : 'text-slate-400 border-transparent hover:text-white'
                            }`
                        }
                    >
                        드래프트 시뮬
                    </NavLink>
                    <NavLink
                        to="physics-lab"
                        className={({ isActive }) =>
                            `px-5 py-2 text-sm transition-colors border-b-2 -mb-px ${
                                isActive
                                    ? 'text-white border-indigo-500'
                                    : 'text-slate-400 border-transparent hover:text-white'
                            }`
                        }
                    >
                        물리 랩
                    </NavLink>
                    <NavLink
                        to="league"
                        className={({ isActive }) =>
                            `px-5 py-2 text-sm transition-colors border-b-2 -mb-px ${
                                isActive
                                    ? 'text-white border-indigo-500'
                                    : 'text-slate-400 border-transparent hover:text-white'
                            }`
                        }
                    >
                        리그 관리
                    </NavLink>
                    <NavLink
                        to="users"
                        className={({ isActive }) =>
                            `px-5 py-2 text-sm transition-colors border-b-2 -mb-px ${
                                isActive
                                    ? 'text-white border-indigo-500'
                                    : 'text-slate-400 border-transparent hover:text-white'
                            }`
                        }
                    >
                        사용자 관리
                    </NavLink>
                    <NavLink
                        to="suspicious"
                        className={({ isActive }) =>
                            `px-5 py-2 text-sm transition-colors border-b-2 -mb-px ${
                                isActive
                                    ? 'text-white border-indigo-500'
                                    : 'text-slate-400 border-transparent hover:text-white'
                            }`
                        }
                    >
                        의심 계정
                        {pendingCases > 0 && <span className="ml-1.5 text-xs font-bold text-red-400 tabular-nums">{pendingCases}</span>}
                    </NavLink>
                    <NavLink
                        to="bans"
                        className={({ isActive }) =>
                            `px-5 py-2 text-sm transition-colors border-b-2 -mb-px ${
                                isActive
                                    ? 'text-white border-indigo-500'
                                    : 'text-slate-400 border-transparent hover:text-white'
                            }`
                        }
                    >
                        정지 관리
                    </NavLink>
                    <NavLink
                        to="app-settings"
                        className={({ isActive }) =>
                            `px-5 py-2 text-sm transition-colors border-b-2 -mb-px ${
                                isActive
                                    ? 'text-white border-indigo-500'
                                    : 'text-slate-400 border-transparent hover:text-white'
                            }`
                        }
                    >
                        기본 설정
                    </NavLink>
                </div>
                <Outlet context={{ userId, isAdmin }} />
            </div>
        </div>
    );
};

export default EditorLayout;
