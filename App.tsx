
import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { Routes, Route, Navigate, Outlet, useNavigate, useLocation, useParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from './hooks/useAuth';
import { useGameData } from './hooks/useGameData';
import { useSimulation } from './hooks/useSimulation';
import { RosterMode, DraftPoolType, Player } from './types';
import { PendingOffseasonAction, PlayMode } from './types/app';
import { fetchUnreadMessageCount } from './services/messageService';
import { supabase } from './services/supabaseClient';
import { useFullSeasonSim } from './hooks/useFullSeasonSim';
import { FullSeasonSimModal } from './components/simulation/FullSeasonSimModal';
import { checkUserHasSubmitted } from './services/hallOfFameService';
import { useUpdateChecker } from './hooks/useUpdateChecker';
import { UpdateToast } from './components/UpdateToast';
import GameContext from './hooks/useGameContext';
import type { GameContextValue } from './hooks/useGameContext';

import Loader, { DatabaseErrorView } from './components/Loader';
import ProtectedLayout from './components/ProtectedLayout';
import MultiProtectedLayout from './components/MultiProtectedLayout';
import AdminGuard from './components/AdminGuard';

// Multi Pages — 비동기 로드
import LeagueSettingsView from './views/multi/league/LeagueSettingsView';
import MultiDraftView from './views/multi/league/MultiDraftView';
import PersonalDraftView from './views/multi/league/PersonalDraftView';
import { LeagueLayout } from './views/multi/league/LeagueLayout';
import MultiSeasonPage from './pages/MultiSeasonPage';
import { MultiSeasonLayout } from './views/multi/season/MultiSeasonLayout';
import MobileMoreView from './views/multi/season/MobileMoreView';
import MultiStandingsView from './views/multi/season/MultiStandingsView';
import NotFound from './components/NotFound';
// dev 전용 목업 — 운영 빌드에서는 null이라 dynamic import 자체가 제거된다.
const PlayoffRaceMock = import.meta.env.DEV ? React.lazy(() => import('./views/dev/PlayoffRaceMock')) : null;
import MultiPlayoffRaceView from './views/multi/season/MultiPlayoffRaceView';
import MultiPlayoffsView from './views/multi/season/MultiPlayoffsView';
import MultiAllStarView from './views/multi/season/MultiAllStarView';
import MultiScheduleView from './views/multi/season/MultiScheduleView';
import MultiNewsFeedView from './views/multi/season/MultiNewsFeedView';
import MultiRosterView from './views/multi/season/MultiRosterView';
import MultiFrontOfficeView from './views/multi/season/MultiFrontOfficeView';
import MultiDraftPoolView from './views/multi/season/MultiDraftPoolView';
import MultiDraftResultView from './views/multi/season/MultiDraftResultView';
import MultiTacticsView from './views/multi/season/MultiTacticsView';
import MultiGamePbpView from './views/multi/season/MultiGamePbpView';
import MultiLeaderboardView from './views/multi/season/MultiLeaderboardView';
import MultiPlayerCompareView from './views/multi/season/MultiPlayerCompareView';
import MultiPlayerDetailView from './views/multi/season/MultiPlayerDetailView';
import MultiNegotiationView from './views/multi/season/MultiNegotiationView';
import MultiReleaseView from './views/multi/season/MultiReleaseView';
import AdminSimView from './views/multi/league/AdminSimView';

// Pages — 비보호 라우트
import AuthPage from './pages/AuthPage';
import ShopPage from './pages/ShopPage';
import ProfilePage from './pages/ProfilePage';
import LeagueInvitePage from './pages/LeagueInvitePage';
import QuickGamePage from './pages/QuickGamePage';
import ModeSelectPage from './pages/ModeSelectPage';
import DraftPoolSelectPage from './pages/DraftPoolSelectPage';
import TeamSelectPage from './pages/TeamSelectPage';
import GMCreationPage from './pages/GMCreationPage';
import OnboardingPage from './pages/OnboardingPage';

// Pages — 보호 라우트
import HomePage from './pages/HomePage';
import DashboardPage from './pages/DashboardPage';
import RosterPage from './pages/RosterPage';
import SchedulePage from './pages/SchedulePage';
import StandingsPage from './pages/StandingsPage';
import LeaderboardPage from './pages/LeaderboardPage';
import TransactionsPage from './pages/TransactionsPage';
import PlayoffsPage from './pages/PlayoffsPage';
import InboxPage from './pages/InboxPage';
import HelpPage from './pages/HelpPage';
import FrontOfficePage from './pages/FrontOfficePage';
import FAMarketPage from './pages/FAMarketPage';
import HallOfFamePage from './pages/HallOfFamePage';
import PlayerDetailPage from './pages/PlayerDetailPage';
import CoachDetailPage from './pages/CoachDetailPage';
import GMDetailPage from './pages/GMDetailPage';
import GameResultPage from './pages/GameResultPage';
import DraftLotteryPage from './pages/DraftLotteryPage';
import DraftRoomPage from './pages/DraftRoomPage';
import DraftBoardPage from './pages/DraftBoardPage';
import DraftHistoryPage from './pages/DraftHistoryPage';
import TacticsPage from './pages/TacticsPage';
import PlayerEditorPage from './pages/PlayerEditorPage';
import PlayerCardEditorPage from './pages/PlayerCardEditorPage';
import PlayerCardCollectionPage from './pages/PlayerCardCollectionPage';
import EditorLayout from './pages/EditorLayout';
import ArchetypeConfigPage from './pages/ArchetypeConfigPage';
import DraftSimPage from './pages/DraftSimPage';
import PhysicsLabPage from './pages/PhysicsLabPage';
import AdminLeagueManagerPage from './pages/AdminLeagueManagerPage';
import AdminUserManagerPage from './pages/AdminUserManagerPage';
import AdminAppSettingsPage from './pages/AdminAppSettingsPage';
import AdminSuspiciousAccountsPage from './pages/AdminSuspiciousAccountsPage';
import AdminBanManagerPage from './pages/AdminBanManagerPage';
import AdminUserDetailPage from './pages/AdminUserDetailPage';

// 오프시즌 이벤트 → URL 매핑 (useSimulation onOffseasonEvent 용)
const OFFSEASON_VIEW_TO_PATH: Record<string, string> = {
    DraftLottery: '/draft-lottery',
    DraftRoom:    '/draft/',
};

/** /season/free-agent → /season/transaction?tab=fa (2026-10-14 FA 화면이 트레이드 화면 하위 탭으로 이동) */
const FreeAgentRedirect: React.FC = () => {
    const { leagueId } = useParams<{ leagueId: string }>();
    return <Navigate to={`/multi/leagues/${leagueId}/season/transaction?tab=fa`} replace />;
};

const App: React.FC = () => {
    const queryClient = useQueryClient();
    const navigate = useNavigate();
    const { pathname } = useLocation();
    const { session, isGuestMode, authLoading, isAdmin, isAdminLoading, handleLogout } = useAuth();
    const [quickplayOnly, setQuickplayOnly] = useState(false);
    const [rosterMode, setRosterModeState] = useState<RosterMode | null>(() => {
        const stored = localStorage.getItem('nbagm:rosterMode');
        return stored === 'custom' || stored === 'standard' ? stored : null;
    });
    const setRosterMode = useCallback((mode: RosterMode | null) => {
        setRosterModeState(mode);
        if (mode) localStorage.setItem('nbagm:rosterMode', mode);
        else      localStorage.removeItem('nbagm:rosterMode');
    }, []);
    const [playModeState, setPlayModeState] = useState<PlayMode | null>(() => {
        const stored = localStorage.getItem('nbagm:playMode');
        return stored === 'single' || stored === 'multi' ? stored : null;
    });
    const setPlayMode = useCallback((mode: PlayMode | null) => {
        setPlayModeState(mode);
        if (mode) localStorage.setItem('nbagm:playMode', mode);
        else      localStorage.removeItem('nbagm:playMode');
    }, []);
    const isAdminRoute = pathname.startsWith('/admin');
    // [2026-09-04] 모드 선택 화면(/, /auth)과 퀵플레이(/quick)는 아직 싱글플레이에 들어간 게
    // 아닌데도 로그인만 돼 있으면 useBaseData(meta_players 전체+시즌 일정, 실측 5.9MB)가
    // 무조건 실행되고 있었음(FA 렉 조사 중 발견 — localStorage 영속 캐시 quota 초과의
    // 주요 원인 중 하나). 로비 화면의 팀 이름/로고 표시는 TEAM_DATA/getTeamLogoUrl로
    // DB 없이 대체했고(views/home/StartMenu.tsx), 퀵플레이는 애초에 getAllTeamsList()로 별도 동작해
    // baseData가 필요 없으므로 안전하게 스킵 대상에 추가.
    const shouldSkipSingleLoad = pathname.startsWith('/multi') || pathname === '/' || pathname === '/auth' || pathname === '/quick';
    const gameData = useGameData(isAdminRoute ? null : session, isGuestMode, rosterMode, shouldSkipSingleLoad);

    // ─── App-level state ──────────────────────────────────────────────────────
    const [toastMessage, setToastMessage] = useState<string | null>(null);
    const [viewPlayerData, setViewPlayerData] = useState<{ player: Player; teamName?: string; teamId?: string } | null>(null);
    const [viewCoachData, setViewCoachData] = useState<{ coach: any; teamId: string } | null>(null);
    const [viewGMTeamId, setViewGMTeamId] = useState<string | null>(null);
    const [selectedTeamId, setSelectedTeamId] = useState<string | null>(null);
    const [unreadCount, setUnreadCount] = useState(0);
    const [isResetModalOpen, setIsResetModalOpen] = useState(false);
    const [isResetting, setIsResetting] = useState(false);
    const [isEditorModalOpen, setIsEditorModalOpen] = useState(false);
    const [draftPoolType, setDraftPoolTypeState] = useState<DraftPoolType | null>(() => {
        const stored = localStorage.getItem('nbagm:draftPoolType');
        return stored === 'current' || stored === 'alltime' ? stored : null;
    });
    const setDraftPoolType = useCallback((type: DraftPoolType | null) => {
        setDraftPoolTypeState(type);
        if (type) localStorage.setItem('nbagm:draftPoolType', type);
        else      localStorage.removeItem('nbagm:draftPoolType');
    }, []);
    const [hasSubmittedHof, setHasSubmittedHof] = useState(false);
    useUpdateChecker();
    const [isSimSettingsOpen, setIsSimSettingsOpen] = useState(false);

    // ─── Callbacks ───────────────────────────────────────────────────────────
    const handleResetClick = useCallback(() => setIsResetModalOpen(true), []);
    const handleEditorClick = useCallback(() => setIsEditorModalOpen(true), []);
    const handleSimSettingsClick = useCallback(() => setIsSimSettingsOpen(true), []);

    const advanceDate = useCallback((newDate: string, overrides: any) => {
        gameData.setCurrentSimDate(newDate);
        if (overrides.teams) gameData.setTeams(overrides.teams);
        if (overrides.schedule) gameData.setSchedule(overrides.schedule);
        if (overrides.seasonNumber) gameData.setSeasonNumber(overrides.seasonNumber);
        if (overrides.currentSeason) gameData.setCurrentSeason(overrides.currentSeason);
    }, [gameData]);

    const refreshUnreadCount = useCallback(async () => {
        if (session?.user?.id && gameData.myTeamId) {
            const count = await fetchUnreadMessageCount(session.user.id, gameData.myTeamId);
            setUnreadCount(count);
        }
    }, [session, gameData.myTeamId]);

    // ─── useSimulation ────────────────────────────────────────────────────────
    const sim = useSimulation(
        gameData.teams, gameData.setTeams, gameData.schedule, gameData.setSchedule,
        gameData.myTeamId, gameData.currentSimDate, advanceDate,
        gameData.playoffSeries, gameData.setPlayoffSeries,
        gameData.transactions, gameData.setTransactions,
        gameData.setNews, setToastMessage, gameData.forceSave,
        session, isGuestMode, refreshUnreadCount, gameData.depthChart,
        gameData.tendencySeed || undefined,
        gameData.hofId,
        () => setHasSubmittedHof(true),
        gameData.simSettings,
        gameData.coachingData,
        gameData.leagueTradeBlocks,
        gameData.setLeagueTradeBlocks,
        gameData.leagueTradeOffers,
        gameData.leaguePickAssets,
        gameData.leagueGMProfiles,
        gameData.seasonConfig,
        gameData.lotteryResult,
        gameData.setLotteryResult,
        gameData.offseasonPhase,
        gameData.setOffseasonPhase,
        useCallback((targetView: string) => {
            const path = OFFSEASON_VIEW_TO_PATH[targetView];
            if (path) navigate(path);
        }, [navigate]),
        gameData.prospects,
        gameData.setProspects,
        gameData.setLeaguePickAssets,
        gameData.setResolvedDraftOrder,
        gameData.retiredPlayerIds,
        gameData.setRetiredPlayerIds,
        gameData.setLeagueFAMarket,
        gameData.leagueFAMarket,
        gameData.myTeamId ? (gameData.leagueInvestmentState[gameData.myTeamId]?.allocationConfirmed ?? false) : false,
        gameData.setLeagueInvestmentState,
        gameData.setLeagueTradeOffers,
    );

    // ─── useFullSeasonSim ─────────────────────────────────────────────────────
    const { handleSimulateSeason, batchProgress, handleCancelBatch } = useFullSeasonSim(
        gameData.teams, gameData.setTeams, gameData.schedule, gameData.setSchedule,
        gameData.myTeamId, gameData.currentSimDate, gameData.setCurrentSimDate,
        gameData.playoffSeries, gameData.setPlayoffSeries,
        gameData.transactions, gameData.setTransactions,
        gameData.forceSave, session, isGuestMode,
        gameData.userTactics, gameData.depthChart,
        gameData.tendencySeed || undefined,
        gameData.hofId,
        () => setHasSubmittedHof(true),
        gameData.simSettings,
        gameData.coachingData,
        gameData.seasonConfig,
        gameData.offseasonPhase,
        gameData.leagueTradeBlocks,
        gameData.leaguePickAssets,
        gameData.leagueTradeOffers,
        gameData.leagueGMProfiles,
        gameData.seasonNumber,
        gameData.leagueFAMarket,
        gameData.setOffseasonPhase,
        gameData.setLeagueFAMarket,
    );

    // ─── pendingOffseasonAction ───────────────────────────────────────────────
    const pendingOffseasonAction = useMemo<PendingOffseasonAction>(() => {
        if (gameData.offseasonPhase !== 'POST_LOTTERY') return null;
        if (gameData.lotteryResult && !gameData.lotteryResult.viewed) return 'lottery';
        const rookieDraftDate = gameData.seasonConfig?.keyDates?.rookieDraft;
        if (gameData.prospects?.length > 0 && rookieDraftDate && gameData.currentSimDate >= rookieDraftDate) return 'draft';
        return null;
    }, [gameData.offseasonPhase, gameData.lotteryResult, gameData.prospects, gameData.seasonConfig, gameData.currentSimDate]);

    const logout = useCallback(() => {
        handleLogout(() => {
            gameData.cleanupData();
            setRosterMode(null);
            setDraftPoolType(null);
            setPlayMode(null);
        });
    }, [handleLogout, gameData, setRosterMode, setDraftPoolType, setPlayMode]);

    // ─── handleResetConfirm ───────────────────────────────────────────────────
    const handleResetConfirm = async () => {
        setIsResetting(true);
        await gameData.handleResetData();
        setRosterMode(null);
        setDraftPoolType(null);
        setPlayMode(null);
        setIsResetting(false);
        setIsResetModalOpen(false);
    };

    // ─── contextValue ─────────────────────────────────────────────────────────
    const contextValue: GameContextValue = {
        session,
        isGuestMode,
        authLoading,
        isAdmin,
        isAdminLoading,
        logout,
        gameData,
        sim,
        handleSimulateSeason,
        batchProgress,
        handleCancelBatch,
        setToastMessage,
        unreadCount,
        refreshUnreadCount,
        pendingOffseasonAction,
        playMode: playModeState,
        setPlayMode,
        rosterMode,
        setRosterMode,
        draftPoolType,
        setDraftPoolType,
        hasSubmittedHof,
        viewPlayerData,
        setViewPlayerData,
        viewCoachData,
        setViewCoachData,
        viewGMTeamId,
        setViewGMTeamId,
        selectedTeamId,
        setSelectedTeamId,
        toastMessage,
        isResetModalOpen,
        isResetting,
        openResetModal: handleResetClick,
        closeResetModal: () => setIsResetModalOpen(false),
        handleResetConfirm,
        isEditorModalOpen,
        openEditor: handleEditorClick,
        closeEditor: () => setIsEditorModalOpen(false),
        isSimSettingsOpen,
        openSimSettings: handleSimSettingsClick,
        closeSimSettings: () => setIsSimSettingsOpen(false),
    };

    // ─── useEffects ───────────────────────────────────────────────────────────
    // HOF 제출 여부 확인
    useEffect(() => {
        if (gameData.hofId) {
            checkUserHasSubmitted(gameData.hofId).then(setHasSubmittedHof);
        } else {
            setHasSubmittedHof(false);
        }
    }, [gameData.hofId]);

    // 시뮬 날짜 변경 시 미읽음 카운트 갱신
    useEffect(() => { refreshUnreadCount(); }, [refreshUnreadCount, gameData.currentSimDate]);

    // 탭이 다시 활성화될 때 클라이언트 상태 동기화
    // (background throttling으로 시뮬 중 씹힌 메시지/카운트를 자동 복구)
    useEffect(() => {
        const handleVisibilityChange = () => {
            if (document.visibilityState === 'visible') {
                refreshUnreadCount();
            }
        };
        document.addEventListener('visibilitychange', handleVisibilityChange);
        return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
    }, [refreshUnreadCount]);

    useEffect(() => {
        supabase
            .from('meta_config')
            .select('value')
            .eq('key', 'quickplay_only')
            .single()
            .then(({ data }) => {
                setQuickplayOnly(data?.value === true);
            });
    }, []);

    const shouldRestrictToQuickPlay = quickplayOnly && !isAdmin;

    // ─── 전역 가드 ────────────────────────────────────────────────────────────
    // 인증 확인/기초 데이터 오류 가드는 Routes 안의 pathless 레이아웃 라우트로 옮김 — 예전엔 Router 진입
    // 전에 early return이라 존재하지 않는 URL(404)도 로딩 화면을 한 번 거쳤다. 404는 인증이 필요 없다.
    const guardElement = authLoading
        ? <Loader message="잠시만 기다려주세요..." />
        : gameData.isBaseDataError
            ? <DatabaseErrorView onRetry={() => queryClient.invalidateQueries({ queryKey: ['baseData'] })} onLogout={logout} />
            : <Outlet />;

    // ─── 메인 렌더 ────────────────────────────────────────────────────────────
    return (
        <GameContext.Provider value={contextValue}>
            <>
                <Routes>
                    <Route element={guardElement}>
                    {/* ── Admin 라우트 (AdminGuard: 미로그인 → /auth?redirect=, 비관리자 → /) ── */}
                    <Route path="/admin/player-editor" element={<Navigate to="/admin/editor/player" replace />} />
                    <Route element={<AdminGuard />}>
                        <Route path="/admin" element={<Navigate to="/admin/editor/player" replace />} />
                        <Route path="/admin/editor" element={<EditorLayout userId={session?.user?.id} isAdmin={isAdmin} />}>
                            <Route index element={<Navigate to="player" replace />} />
                            <Route path="player" element={<PlayerEditorPage />} />
                            <Route path="cards" element={<PlayerCardEditorPage />} />
                            <Route path="card-collections" element={<PlayerCardCollectionPage />} />
                            <Route path="archetype" element={<ArchetypeConfigPage />} />
                            <Route path="draft-sim" element={<DraftSimPage />} />
                            <Route path="physics-lab" element={<PhysicsLabPage />} />
                            <Route path="league" element={<AdminLeagueManagerPage />} />
                            <Route path="users" element={<AdminUserManagerPage />} />
                            <Route path="suspicious" element={<AdminSuspiciousAccountsPage />} />
                            <Route path="bans" element={<AdminBanManagerPage />} />
                            <Route path="app-settings" element={<AdminAppSettingsPage />} />
                            <Route path="users/:userId" element={<AdminUserDetailPage />} />
                        </Route>
                    </Route>

                    {/* ── 비보호 라우트 ── */}
                    <Route path="/" element={<AuthPage quickplayOnly={shouldRestrictToQuickPlay} />} />
                    <Route path="/auth" element={<AuthPage quickplayOnly={shouldRestrictToQuickPlay} />} />
                    <Route path="/shop" element={<ShopPage />} />
                    <Route path="/profile" element={<ProfilePage />} />
                    {/* [2026-11-18] 인벤토리는 프로필 화면의 "코트 · 인벤토리" 탭으로 합침 */}
                    <Route path="/inventory" element={<Navigate to="/profile" replace />} />
                    {/* [2026-11-09] About/Terms/Privacy — 홈 화면(로고·푸터)은 그대로 두고 가운데 컨텐츠만 스왑(StartScreen 이 pathname 으로 분기) */}
                    <Route path="/about" element={<AuthPage quickplayOnly={shouldRestrictToQuickPlay} />} />
                    <Route path="/terms" element={<AuthPage quickplayOnly={shouldRestrictToQuickPlay} />} />
                    <Route path="/privacy" element={<AuthPage quickplayOnly={shouldRestrictToQuickPlay} />} />
                    <Route path="/quick" element={<QuickGamePage />} />
                    <Route path="/multi/invite/:token" element={<LeagueInvitePage />} />
                    <Route path="/mode-select" element={<ModeSelectPage />} />
                    <Route path="/draft-pool-select" element={<DraftPoolSelectPage />} />
                    <Route path="/select-team" element={<TeamSelectPage />} />
                    <Route path="/gm-creation" element={<GMCreationPage />} />
                    <Route path="/onboarding" element={<OnboardingPage />} />

                    {/* ── 멀티플레이어 라우트 (quickplay_only 모드에서도 항상 노출 — 어드민 제한은 싱글만 해당) ── */}
                    <Route element={<MultiProtectedLayout />}>
                        <Route element={<LeagueLayout />}>
                            <Route path="/multi/leagues/:leagueId/admin/sim" element={<AdminSimView />} />
                            {/* [2026-09-11] /draft를 /season과 같은 LeagueLayout 서브트리로 통합 —
                                예전엔 별도 브랜치(MultiDraftLayout)에 물려 있어 /season→/draft
                                이동 시 LeagueLayout이 통째로 언마운트→재마운트되며 이미 로드된
                                리그 데이터를 처음부터 다시 fetch, 로더가 두 번 뜨는 원인이었다
                                (사용자 리포트). MultiDraftLayout은 MultiProtectedLayout과 인증
                                가드 로직이 완전히 동일해 별도 유지할 이유가 없어 함께 제거. */}
                            <Route path="/multi/leagues/:leagueId/draft" element={<MultiDraftView />} />
                            <Route path="/multi/leagues/:leagueId/personal-draft" element={<PersonalDraftView />} />
                            <Route path="/multi/leagues/:leagueId/season" element={<MultiSeasonLayout />}>
                                <Route index element={<MultiSeasonPage />} />
                                <Route path="news"         element={<MultiNewsFeedView />} />
                                <Route path="roster"       element={<MultiRosterView />} />
                                <Route path="standings"    element={<MultiStandingsView />} />
                                <Route path="race"         element={<MultiPlayoffRaceView />} />
                                <Route path="playoffs"     element={<MultiPlayoffsView />} />
                                <Route path="allstar"      element={<MultiAllStarView />} />
                                <Route path="schedule"     element={<MultiScheduleView />} />
                                <Route path="leaderboard"  element={<MultiLeaderboardView />} />
                                <Route path="compare"      element={<MultiPlayerCompareView />} />
                                <Route path="tactics"      element={<MultiTacticsView />} />
                                <Route path="transaction"  element={<MultiFrontOfficeView />} />
                                {/* [2026-10-14] 자유 계약은 트레이드 화면의 하위 탭으로 흡수 — 옛 링크(북마크·외부 참조)는 그 탭으로 */}
                                <Route path="free-agent"   element={<FreeAgentRedirect />} />
                                <Route path="pool"         element={<MultiDraftPoolView />} />
                                {/* [2026-10-22] 드래프트 결과 — 헤더 "리그" 드롭다운에서만 진입(사이드바 메뉴 없음) */}
                                <Route path="draft-result" element={<MultiDraftResultView />} />
                                <Route path="game/:gameId" element={<MultiGamePbpView />} />
                                <Route path="practice/:gameId" element={<MultiGamePbpView practice />} />
                                <Route path="player/:playerId" element={<MultiPlayerDetailView />} />
                                <Route path="negotiate/:playerId" element={<MultiNegotiationView />} />
                                <Route path="release/:playerId" element={<MultiReleaseView />} />
                                <Route path="settings"     element={<LeagueSettingsView />} />
                                {/* [2026-10-27] 모바일 셸 "더보기" 탭(폰·태블릿) — 사이드바와 같은 항목의 리스트 메뉴. 데스크톱에서 열어도 동작한다. */}
                                <Route path="more"         element={<MobileMoreView />} />
                            </Route>
                        </Route>
                    </Route>

                    {/* ── 싱글플레이어 보호 라우트 (quickplay_only 모드에서는 어드민 제외 비활성) ── */}
                    {!shouldRestrictToQuickPlay && (
                        <Route element={<ProtectedLayout />}>
                            <Route path="/home" element={<HomePage />} />
                            <Route path="/locker-room" element={<DashboardPage />} />
                            <Route path="/roster" element={<RosterPage />} />
                            <Route path="/roster/:teamId" element={<RosterPage />} />
                            <Route path="/schedule" element={<SchedulePage />} />
                            <Route path="/standings" element={<StandingsPage />} />
                            <Route path="/leaderboard" element={<LeaderboardPage />} />
                            <Route path="/transactions" element={<TransactionsPage />} />
                            <Route path="/playoffs" element={<PlayoffsPage />} />
                            <Route path="/inbox" element={<InboxPage />} />
                            <Route path="/help" element={<HelpPage />} />
                            <Route path="/front-office" element={<FrontOfficePage />} />
                            <Route path="/fa-market" element={<FAMarketPage />} />
                            <Route path="/hall-of-fame" element={<HallOfFamePage />} />
                            <Route path="/player/:playerId" element={<PlayerDetailPage />} />
                            <Route path="/coach/:coachId" element={<CoachDetailPage />} />
                            <Route path="/gm/:teamId" element={<GMDetailPage />} />
                            <Route path="/result/:gameId" element={<GameResultPage />} />
                            <Route path="/draft-lottery" element={<DraftLotteryPage />} />
                            <Route path="/draft/*" element={<DraftRoomPage />} />
                            <Route path="/rookie-draft" element={<DraftRoomPage />} />
                            <Route path="/draft-board" element={<DraftBoardPage />} />
                            <Route path="/draft-history" element={<DraftHistoryPage />} />
                            <Route path="/tactics" element={<TacticsPage />} />
                        </Route>
                    )}

                    </Route>

                    {/* 매칭되지 않은 모든 경로 → 404 (예전엔 싱글 /home, quickplay_only 모드는 /quick으로 조용히 리다이렉트) */}
                    {PlayoffRaceMock && (
                        <Route path="/dev/race-mock" element={<React.Suspense fallback={null}><PlayoffRaceMock /></React.Suspense>} />
                    )}

                    {/* 리그 시즌 하위 잘못된 경로 — 시즌/리그 레이아웃 "바깥"에 둬야 한다. 안쪽에 두면 리그 데이터 전체를
                        로드(수 초)한 뒤에야 404가 그려진다(트레이스로 확인). 정적 경로(standings 등)가 splat보다 우선하므로
                        실제 화면 매칭에는 영향 없음. */}
                    <Route path="/multi/leagues/:leagueId/season/*" element={<NotFound />} />
                    <Route path="*" element={<NotFound />} />
                </Routes>

                {/* 시즌 전체 시뮬레이션 프로그레스 모달 — Routes 바깥에서 렌더링 */}
                {batchProgress && (
                    <FullSeasonSimModal progress={batchProgress} onCancel={() => handleCancelBatch()} />
                )}
                <UpdateToast />
            </>
        </GameContext.Provider>
    );
};

export default App;
