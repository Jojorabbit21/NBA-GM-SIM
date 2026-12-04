
import React, { useState, useEffect, useRef } from 'react';
import { InlineNotice } from '../../../components/common/InlineNotice';
import { Button } from '../../../components/common/Button';
import { Spinner } from '../../../components/common/Spinner';
import { EmptyState } from '../../../components/common/EmptyState';
import { useNavigate, useParams } from 'react-router-dom';
import { Save, CalendarDays, Clock, Users, Shield, Trash2, RotateCcw, Trophy, Activity, DollarSign, ArrowLeftRight, Wallet, Info, Crown, ClipboardList, TrendingUp, Link2, Copy, Check, UserPlus, Eye } from 'lucide-react';
import { TabBar } from '../../../components/common/TabBar';
import { useLeagueContext } from './LeagueLayout';
import { updateLeagueSettings, leaveLeague, runDraftLottery, startDraft, refreshDraftPool, resetTournament, updateTeamName, getRoomMemberEmails, deleteLeague, kickMemberToAi, createLeagueInvite, revokeLeagueInvite, listPendingInvites, buildInviteUrl, type LeagueInviteRow } from '../../../services/multi/leagueService';
import { supabase } from '../../../services/supabaseClient';
import { useGame } from '../../../hooks/useGameContext';
import { listDraftPicks, type LeagueTeamRow, type DraftPickRow } from '../../../services/multi/roomQueries';
import { DraftPoolSettings, type DraftFormat } from '../../../components/multi/DraftPoolSettings';
import { checkDraftPoolCapacity } from '../../../services/multi/draftPoolCapacity';
import type { DraftRetiredFilter } from '../../../services/multi/draftPoolQuery';
import { DraftSalaryScaleSettings } from '../../../components/multi/DraftSalaryScaleSettings';
import {
    type ContractMode, type DraftSalaryScale, normalizeDraftSalaryScale, validateDraftSalaryScale,
} from '../../../services/contracts/draftSalaryScale';
import { DEFAULT_SIM_SETTINGS, NORMALIZATION_LEVELS, DEFAULT_NORMALIZATION_LEVEL, MULTI_FATIGUE_DEFAULTS, MULTI_FATIGUE_RANGES, resolveMultiFatigueSettings, ENGINE_PROFILES, ENGINE_PROFILE_LABELS, storedEngineProfile, resolveEngineProfile, type PlayTypeEra, type EngineProfile } from '../../../types/simSettings';
import { PLAY_TYPE_ERAS, PLAY_TYPE_ERA_LABELS, DEFAULT_PLAY_TYPE_ERA, resolvePlayTypeEra } from '../../../services/game/config/playTypeProfiles';

// 체력 회복 설정은 "남는 부족분 비율(keep)"로 저장하지만 화면에는 "회복률(%) = (1 − keep) × 100"으로 보여준다.
const keepToRecoveryPct = (keep: number) => Math.round((1 - keep) * 100);
const recoveryPctToKeep = (pct: number) => Math.round((1 - pct / 100) * 100) / 100;
const OVERNIGHT_PCT_RANGE = { min: keepToRecoveryPct(MULTI_FATIGUE_RANGES.fatigueOvernightKeep.max), max: keepToRecoveryPct(MULTI_FATIGUE_RANGES.fatigueOvernightKeep.min) };
const REST_DAY_PCT_RANGE  = { min: keepToRecoveryPct(MULTI_FATIGUE_RANGES.fatigueRestDayKeep.max),   max: keepToRecoveryPct(MULTI_FATIGUE_RANGES.fatigueRestDayKeep.min) };
const B2B_RANGE = MULTI_FATIGUE_RANGES.fatigueB2BMultiplier;
const DRAIN_RANGE = MULTI_FATIGUE_RANGES.fatigueDrainMultiplier;
import { clearGameLeadersCache } from '../../../services/multi/gameLeadersCache';
import { getReadableTextColor } from '../../../utils/colorContrast';
import { MIN_SALARY_YOS_TABLE } from '../../../utils/constants';
import { getTradeDeadlineBounds, clampTradeDeadline } from '../../../utils/tradeDeadline';
import { loadSchedule } from '../../../services/multi/gameQueries';
import { daysBetweenKeys, addDaysToKey } from '../season/multiScheduleUtils';
import type { Game } from '../../../types';
import { ScheduleSettingsTab } from './settings/ScheduleSettingsTab';
import { PlayoffSettingsTab } from './settings/PlayoffSettingsTab';
import { AllStarSettingsTab } from './settings/AllStarSettingsTab';
import { PersonalDraftSettingsTab } from './settings/PersonalDraftSettingsTab';
import { ActionLogTab } from './settings/ActionLogTab';
import { TeamTacticsTab } from './settings/TeamTacticsTab';
import { ChatReviewTab } from './settings/ChatReviewTab';
import { AdminTradeBlock } from './settings/AdminTradeBlock';

function normalizationOverrideToLevel(normOverride: { enabled?: boolean; k?: number } | undefined): number {
    if (normOverride?.enabled === false) return 0;
    const k = normOverride?.k;
    if (k === undefined) return DEFAULT_NORMALIZATION_LEVEL;
    let closest = DEFAULT_NORMALIZATION_LEVEL, minDiff = Infinity;
    for (let i = 1; i < NORMALIZATION_LEVELS.length; i++) {
        const diff = Math.abs(NORMALIZATION_LEVELS[i].k - k);
        if (diff < minDiff) { minDiff = diff; closest = i; }
    }
    return closest;
}

// 2026-27 시즌 NBA 공식 발표 수치(2026-06 기준) — 신규 리그 DB 기본값과 동일하게 맞춤.
const CAP_DEFAULTS = {
    salaryCapAmount:   164_961_000,
    luxuryTaxAmount:   200_428_000,
    apron1Amount:      209_015_000,
    apron2Amount:      221_686_000,
    salaryFloorAmount: 148_465_000,
    capGrowthRate:     2.5,
};
const CAP_GROWTH_RATE_MIN = 0;
const CAP_GROWTH_RATE_MAX = 5;

// Two-Way 계약 데드라인 기본값 — virtualSeasonYear(시즌 개막 연도) 기준 다음 해 3월 4일
// (사용자 지정 고정 날짜). 트레이드 데드라인(utils/tradeDeadline.ts)과 달리 조정 가능
// 범위(min/max)는 따로 두지 않음 — 관리자가 시즌 시작~종료일 안에서 자유롭게 바꿀 수 있다.
function getDefaultTwoWayDeadline(virtualSeasonYear: number): string {
    return `${virtualSeasonYear + 1}-03-04`;
}

// 참가일시 표시(항상 KST 벽시계 시각 기준 — 이 파일의 다른 날짜 표시와 동일 규칙).
function fmtJoinedAt(iso: string | null | undefined): string {
    if (!iso) return '—';
    const kst = new Date(new Date(iso).getTime() + 9 * 60 * 60 * 1000);
    const y  = kst.getUTCFullYear();
    const m  = String(kst.getUTCMonth() + 1).padStart(2, '0');
    const d  = String(kst.getUTCDate()).padStart(2, '0');
    const hh = String(kst.getUTCHours()).padStart(2, '0');
    const mm = String(kst.getUTCMinutes()).padStart(2, '0');
    return `${y}.${m}.${d} ${hh}:${mm}`;
}

// 이 앱은 KST(UTC+9)를 기본 시간대로 고정한다 — 브라우저의 실제 로컬 타임존(해외 접속,
// 서버 환경 등)과 무관하게 항상 KST 벽시계 시각을 기준으로 표시/저장해야 하므로
// Date.getTimezoneOffset()(런타임의 로컬 타임존)에 의존하지 않고 오프셋을 직접 고정한다.
const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

// ISO datetime(UTC) → datetime-local input 값(항상 KST 벽시계 시각 기준)
function toInputValue(iso: string | null): string {
    if (!iso) return '';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    return new Date(d.getTime() + KST_OFFSET_MS).toISOString().slice(0, 16);
}
// datetime-local(KST 벽시계 시각으로 해석) → ISO (UTC), rounded up to nearest 5-minute boundary
function toIso(local: string): string | null {
    if (!local) return null;
    const ms = new Date(`${local}:00Z`).getTime() - KST_OFFSET_MS;
    const fiveMin = 5 * 60 * 1000;
    return new Date(Math.ceil(ms / fiveMin) * fiveMin).toISOString();
}


// ── 설정 탭 카테고리 ──────────────────────────────────────────────────────────

type SettingsTabId = 'league' | 'schedule' | 'playoff' | 'allstar' | 'draft' | 'trade' | 'cap' | 'roster' | 'finance' | 'engine' | 'log' | 'tactics' | 'chat';

const SETTINGS_TABS: { id: SettingsTabId; label: string }[] = [
    { id: 'league',   label: '리그' },
    // [2026-09-18] 일정 탭 — 총 진행기간/일일 시뮬 시간대 수정 + 남은 경기 재배치 + 경기별 시각 수동 편집
    // (views/multi/league/settings/ScheduleSettingsTab.tsx). 자체 저장 버튼을 가지므로 TAB_SAVE_MAP에는 없음.
    { id: 'schedule', label: '일정' },
    // [2026-10-24] 플레이오프 형식(진출 팀 수·플레이인·시리즈 길이·경기 간격) — 예전 "리그" 탭 섹션을 옮기고 시리즈 길이 추가.
    // 형식이 바뀌면 타임라인에 날짜를 덧붙이거나 줄인다(PlayoffSettingsTab.tsx). 자체 저장 버튼 — TAB_SAVE_MAP 미등록.
    { id: 'playoff',  label: '플레이오프' },
    // [2026-11-13] 올스타·라이징스타·3점·덩크 on/off + 키데이트(AllStarSettingsTab.tsx). 자체 저장 버튼 — TAB_SAVE_MAP 미등록.
    { id: 'allstar',  label: '올스타' },
    { id: 'draft',   label: '드래프트' },
    { id: 'trade',   label: '트레이드' },
    { id: 'cap',     label: '샐러리캡' },
    { id: 'roster',  label: '로스터' },
    { id: 'finance', label: '재정' },
    { id: 'engine',  label: '엔진' },
    // [2026-10-05] 세션 감사 로그(league_action_logs) 읽기 전용 탭 — 저장 버튼 없음(TAB_SAVE_MAP 미등록).
    { id: 'log',     label: '로그' },
    // [2026-10-05] 참가자 뎁스차트/전술값 읽기 전용 탭(room_members.tactics/depth_chart) — 저장 버튼 없음.
    { id: 'tactics', label: '팀 전술' },
    // [2026-10-21] 채팅 신고 내역·메시지 검색(ChatReviewTab) — 읽기 전용. DM 전체는 전역 어드민만, 오너는 신고된 대화만(서버 RPC가 판정).
    { id: 'chat',    label: '신고' },
];
const UNSAVED_TAB_DOT = { tone: 'warning', label: '저장하지 않은 변경사항' } as const;

// 로스터 최대 인원 — 실제 CBA 기준(15명 정원)을 바탕으로 한 범위. 리그 어드민이 15~20명
// 사이에서 자유롭게 조정할 수 있다(services/tradeEngine/tradeExecutor.ts의 트레이드
// 오버플로우 정리 기준 MAX_ROSTER_SIZE=15와는 별개 — 그쪽은 싱글플레이어 고정값).
const MIN_ROSTER_SIZE = 15;
const MAX_ROSTER_SIZE_CAP = 20;
const DEFAULT_MAX_ROSTER_SIZE = 15;

// Two-Way 계약 슬롯 수 — 정규 계약(max_roster_size)과 별개 슬롯. 실제 NBA는 팀당 2명
// 고정이지만, 이 리그는 어드민이 1~5명 사이에서 자유롭게 조정할 수 있게 한다.
const MIN_TWO_WAY_SLOTS = 1;
const MAX_TWO_WAY_SLOTS = 5;
const DEFAULT_TWO_WAY_SLOTS = 3;

// 리그 탭 좌측 "리그 정보" 요약 카드의 라벨-값 한 줄.
const InfoRow: React.FC<{ label: string; value: string; muted?: boolean }> = ({ label, value, muted }) => (
    <div className="flex justify-between text-xs py-1">
        <span className="text-slate-500 ko-normal">{label}</span>
        <span className={`${muted ? 'text-slate-600' : 'text-slate-300'}`}>{value}</span>
    </div>
);

// ── LeagueSettingsView ────────────────────────────────────────────────────────

const LeagueSettingsView: React.FC = () => {
    const navigate              = useNavigate();
    const { leagueId }          = useParams<{ leagueId: string }>();
    const { session, isAdmin: isGlobalAdmin } = useGame();
    const { league, room, members, leagueTeams, isLoading, error, reload } = useLeagueContext();

    const userId      = session?.user?.id ?? null;
    // 이 화면에서의 isAdmin은 "이 리그를 관리할 수 있는가"를 뜻한다 — 그 리그를 만든 사람
    // 본인이거나(league.admin_user_id === userId), 전역 어드민(isGlobalAdmin, profiles.is_admin
    // 단일 출처 — migrations/allow_global_admin_manage_league_settings.sql이 DB 쪽 짝).
    const isAdmin     = !!(league && userId && (league.admin_user_id === userId || isGlobalAdmin));
    const isInProgress = league?.status === 'in_progress';
    // [2026-09-22] 드래프트 계약 규칙은 드래프트 시작(drafting) 이후엔 이미 풀/계약에 반영됐으므로 recruiting에서만 편집.
    const contractSettingsEditable = league?.status === 'recruiting';
    // [2026-09-18] 토너먼트 개인 팩 드래프트 — 드래프트 탭은 PersonalDraftSettingsTab이 대신 렌더하고,
    // 공유풀 드래프트 전용 섹션(일정/라운드/추첨/결과)과 부상 토글은 숨기거나 잠근다.
    const isPersonalDraft = !!league?.personal_draft_format;

    // ── form state ────────────────────────────────────────────────────────────
    const [nameInput,    setNameInput]    = useState('');
    const [spectateEnabled, setSpectateEnabled] = useState(false);
    const [lotteryAt,         setLotteryAt]         = useState('');
    const [draftAt,           setDraftAt]           = useState('');
    const [tournamentStartAt, setTournamentStartAt] = useState('');
    const [pickSec,      setPickSec]      = useState(30);
    const [totalRounds,  setTotalRounds]  = useState(10);
    const [autoPickAfterMisses, setAutoPickAfterMisses] = useState(1);
    const [maxTeams,     setMaxTeams]     = useState(8);
    const [draftOvrMin,       setDraftOvrMin]       = useState(0);
    const [draftOvrMax,       setDraftOvrMax]       = useState(99);
    const [draftYearMin,      setDraftYearMin]      = useState(2001);
    const [draftYearMax,      setDraftYearMax]      = useState(2025);
    const [retiredFilter,      setRetiredFilter]     = useState<DraftRetiredFilter>('all');
    const [alltimeOnly,        setAlltimeOnly]       = useState(false);
    const [useCustomOverrides, setUseCustomOverrides] = useState(false);
    const [draftFormat,       setDraftFormat]       = useState<DraftFormat>('snake');
    const [matchFormat,      setMatchFormat]      = useState('best_of_1');
    const [finalsMatchFormat, setFinalsMatchFormat] = useState('best_of_1');
    const [tournamentIntervalMin, setTournamentIntervalMin] = useState(30);
    const [injuriesEnabled,    setInjuriesEnabled]    = useState(DEFAULT_SIM_SETTINGS.injuriesEnabled);
    const [injuryFrequency,      setInjuryFrequency]      = useState(DEFAULT_SIM_SETTINGS.injuryFrequency);
    const [majorInjuryFrequency, setMajorInjuryFrequency] = useState(DEFAULT_SIM_SETTINGS.majorInjuryFrequency);
    const [suspensionsEnabled,  setSuspensionsEnabled]  = useState(DEFAULT_SIM_SETTINGS.suspensionsEnabled);
    const [suspensionFrequency, setSuspensionFrequency] = useState(DEFAULT_SIM_SETTINGS.suspensionFrequency);
    const [garbageTimeEnabled, setGarbageTimeEnabled] = useState(DEFAULT_SIM_SETTINGS.garbageTimeEnabled);
    // [2026-10-26] 연장전 — sim_settings가 아니라 리그 칼럼(leagues.overtime_enabled). 서버 simRunner가 엔진에 주입
    const [overtimeEnabled,    setOvertimeEnabled]    = useState(false);
    const [normalizationLevel, setNormalizationLevel] = useState(DEFAULT_NORMALIZATION_LEVEL);
    // [2026-11-08] 시대별 플레이타입 기본 비율(sim_settings.playTypeEra, 미지정 = 2020s)
    const [playTypeEra, setPlayTypeEra] = useState<PlayTypeEra>(DEFAULT_PLAY_TYPE_ERA);
    // [2026-11-17] 방 단위 엔진 프로필(sim_settings.engineProfile) — 전역 어드민만 변경.
    // [2026-12-05] 이 화면의 값은 '저장된 세션 종류'다(기본 = 일반 세션, 테스트 = 포인트·통산 제외). 도는 엔진(resolveEngineProfile)을 화면 값으로 쓰면
    //   기본 엔진이 next인 지금 일반 세션이 '테스트'로 보이고, 저장하는 순간 테스트 세션으로 바뀐다 — storedEngineProfile을 쓸 것.
    const [engineProfile, setEngineProfile] = useState<EngineProfile>('stable');
    // 정규화 칸은 배포 엔진 보관본으로 도는 방에만 뜻이 있다(지금 엔진에는 정규화가 없다) — 기본 엔진이 next인 동안은 항상 false
    const runsSnapshotEngine = resolveEngineProfile(engineProfile) === 'stable';
    // 체력 회복/백투백 (docs/plan/multiplayer-fatigue.md 3-6) — 회복률은 % 정수로 편집
    const [overnightRecoveryPct, setOvernightRecoveryPct] = useState(keepToRecoveryPct(MULTI_FATIGUE_DEFAULTS.fatigueOvernightKeep));
    const [restDayRecoveryPct,   setRestDayRecoveryPct]   = useState(keepToRecoveryPct(MULTI_FATIGUE_DEFAULTS.fatigueRestDayKeep));
    const [b2bMultiplier,        setB2bMultiplier]        = useState<number>(MULTI_FATIGUE_DEFAULTS.fatigueB2BMultiplier);
    const [drainMultiplier,      setDrainMultiplier]      = useState<number>(MULTI_FATIGUE_DEFAULTS.fatigueDrainMultiplier);
    const [saving,      setSaving]      = useState(false);
    const [saveOk,      setSaveOk]      = useState(false);
    const [saveErr,     setSaveErr]     = useState<string | null>(null);
    const [activeTab,   setActiveTab]   = useState<SettingsTabId>('league');

    // ── 리그 탭 통합 저장(이름 + 참가팀 수 + 플레이오프 형식) 상태 ──────────────
    const [savingLeague,  setSavingLeague]  = useState(false);
    const [saveLeagueOk,  setSaveLeagueOk]  = useState(false);
    const [saveLeagueErr, setSaveLeagueErr] = useState<string | null>(null);

    // ── 샐러리캡 설정(관리자 전용) — 마스터 스위치(capEnabled) + 세부 항목 5개(각각 개별 on/off + 금액) ──
    const [capEnabled,         setCapEnabled]         = useState(true);
    // [2026-09-18] CBA 규정 기본값 켜짐(DB 기본값도 true로 변경) — 값이 없는 구 리그도 켜진 것으로 취급.
    const [cbaRulesEnabled,    setCbaRulesEnabled]    = useState(true);
    // [2026-09-22] 드래프트 계약 생성 규칙 — 드래프트 시작 후엔 이미 적용된 값이라 읽기 전용(recruiting에서만 편집).
    const [contractMode,       setContractMode]       = useState<ContractMode>('standard');
    const [draftSalaryScale,   setDraftSalaryScale]   = useState<DraftSalaryScale>(() => normalizeDraftSalaryScale(null));
    const [salaryCapAmount,    setSalaryCapAmount]    = useState(CAP_DEFAULTS.salaryCapAmount);
    const [luxuryTaxEnabled,   setLuxuryTaxEnabled]   = useState(true);
    const [luxuryTaxAmount,    setLuxuryTaxAmount]    = useState(CAP_DEFAULTS.luxuryTaxAmount);
    const [apron1Enabled,      setApron1Enabled]      = useState(true);
    const [apron1Amount,       setApron1Amount]       = useState(CAP_DEFAULTS.apron1Amount);
    const [apron2Enabled,      setApron2Enabled]      = useState(true);
    const [apron2Amount,       setApron2Amount]       = useState(CAP_DEFAULTS.apron2Amount);
    const [salaryFloorEnabled, setSalaryFloorEnabled] = useState(true);
    const [salaryFloorAmount, setSalaryFloorAmount]   = useState(CAP_DEFAULTS.salaryFloorAmount);
    // 0~5% 범위, 기본값 2.5% — 0보다 크면(10년 전망 테이블 비노출 조건) 현재 금액 기준 복리 전망만 화면에 표시, 실제 시즌 갱신에는 미반영.
    const [capGrowthRate, setCapGrowthRate] = useState<number>(CAP_DEFAULTS.capGrowthRate);
    // [2026-09-16] Two-Way 계약 전환 데드라인(가상 시즌 캘린더 날짜) — leagues.two_way_deadline_date에
    // 직접 저장. 빈 문자열이면 미설정(무제한) 상태로 취급 — 트레이드 데드라인과 달리 실제 NBA
    // 규정의 구체적 산출 공식은 아직 검증된 바 없어 자동 기본값을 계산하지 않고, 관리자가
    // 직접 날짜를 고르게 한다(시즌 시작~종료일 범위로만 제한).
    const [twoWayDeadlineDate, setTwoWayDeadlineDate] = useState<string>(() => getDefaultTwoWayDeadline(2026));
    // 미니멈 샐러리 테이블 상단 드롭다운에서 선택한 시즌 — capProjection 배열 인덱스(0~9).
    const [minSalarySeasonIdx, setMinSalarySeasonIdx] = useState(0);
    // 날짜별/연차별(일할계산) 미니멈 샐러리 표용 — 실제 games 테이블 스케줄. 2026-27(진행 중인
    // 첫 시즌)만 games 테이블에 확정된 일정이 있고, 그 이후 전망 시즌은 아직 생성 전이라
    // 날짜 기준 표는 2026-27을 선택했을 때만 의미가 있다(아래 렌더링부에서 체크).
    const [minSalaryDateSchedule, setMinSalaryDateSchedule] = useState<Game[]>([]);
    useEffect(() => {
        if (!room?.id) return;
        let cancelled = false;
        loadSchedule(room.id).then(games => { if (!cancelled) setMinSalaryDateSchedule(games); });
        return () => { cancelled = true; };
    }, [room?.id]);
    const [savingCap,  setSavingCap]  = useState(false);
    const [saveCapOk,  setSaveCapOk]  = useState(false);
    const [saveCapErr, setSaveCapErr] = useState<string | null>(null);

    // ── 엔진 설정(관리자 전용) 저장 상태 — 스케줄 저장과 독립적으로 진행 중 세션에서도 변경 가능 ──
    const [savingSim,  setSavingSim]  = useState(false);
    const [saveSimOk,  setSaveSimOk]  = useState(false);
    const [saveSimErr, setSaveSimErr] = useState<string | null>(null);

    // ── 트레이드 설정(관리자 전용) — sim_settings에 함께 저장, 엔진 설정과 독립 저장 ──
    const [tradeMinValueRatio,      setTradeMinValueRatio]      = useState(DEFAULT_SIM_SETTINGS.tradeMinValueRatio);
    const [cpuTradeBaseProbability, setCpuTradeBaseProbability] = useState(DEFAULT_SIM_SETTINGS.cpuTradeBaseProbability);
    // [2026-09-16] 트레이드 데드라인(가상 시즌 캘린더 날짜) — leagues.trade_deadline_date에
    // 직접 저장(sim_settings JSON이 아님). null이면 저장 안 된 상태로 취급해 기본값을 보여준다.
    const [tradeDeadlineDate, setTradeDeadlineDate] = useState<string>(() => getTradeDeadlineBounds(2026).default);
    // [2026-09-16] 데드라인 강제 여부 마스터 스위치 — 꺼도 날짜 값은 그대로 유지.
    const [tradeDeadlineEnabled, setTradeDeadlineEnabled] = useState(true);
    // [2026-09-29] CBA 샐러리 매칭(캡/에이프런 구간별 트레이드 제약) 강제 여부 — cap_enabled와
    // 별개 축. respond_trade_offer(accept)가 cap_enabled && 이 값일 때만 강제한다.
    const [tradeSalaryMatchingEnabled, setTradeSalaryMatchingEnabled] = useState(true);
    const [savingTrade,  setSavingTrade]  = useState(false);
    const [saveTradeOk,  setSaveTradeOk]  = useState(false);
    const [saveTradeErr, setSaveTradeErr] = useState<string | null>(null);

    // ── 로스터 설정(관리자 전용) — leagues.max_roster_size에 직접 저장, 15~20명 범위 ──
    const [maxRosterSize, setMaxRosterSize] = useState<number>(DEFAULT_MAX_ROSTER_SIZE);
    // [2026-09-16] Two-Way 계약 슬롯 수 — leagues.two_way_slots에 직접 저장, 1~5명 범위(기본 3).
    // 정규 계약 슬롯(maxRosterSize)과 별개라 같은 "로스터" 탭에 두되 저장은 함께 처리.
    const [twoWaySlots, setTwoWaySlots] = useState<number>(DEFAULT_TWO_WAY_SLOTS);
    // [2026-09-18] Two-Way 계약 사용 여부(leagues.two_way_enabled, 기본 true) — 끄면 슬롯 설정/표시가 사라지고
    // 협상 화면에서 투웨이 유형을 고를 수 없으며 서버 RPC도 two_way 계약을 거부한다.
    const [twoWayEnabled, setTwoWayEnabled] = useState<boolean>(true);
    const [savingRoster,  setSavingRoster]  = useState(false);
    const [saveRosterOk,  setSaveRosterOk]  = useState(false);
    const [saveRosterErr, setSaveRosterErr] = useState<string | null>(null);

    // ── lottery state ─────────────────────────────────────────────────────────
    const [lotteryRunning, setLotteryRunning] = useState(false);
    const [lotteryErr,     setLotteryErr]     = useState<string | null>(null);
    const lotteryDone = leagueTeams.some(t => t.draft_order !== null);

    // ── 드래프트 즉시 시작 상태 — 추첨 완료 후 예정 시각 전에 어드민이 수동으로 시작 ──────
    const [draftStarting, setDraftStarting] = useState(false);
    // [2026-10-25] 드래프트 룸 데이터 최신화 버튼 상태
    const [poolRefreshing, setPoolRefreshing] = useState(false);
    const [poolRefreshErr, setPoolRefreshErr] = useState<string | null>(null);
    const [poolRefreshMsg, setPoolRefreshMsg] = useState<string | null>(null);
    const [draftStartErr, setDraftStartErr] = useState<string | null>(null);

    // ── kick state ────────────────────────────────────────────────────────────
    const [kickingId, setKickingId] = useState<string | null>(null);

    // ── 세션 중 초대 링크 (AI 팀 인계) — team_id(league_teams.id) 기준 ───────────
    const [invites,     setInvites]     = useState<Record<string, LeagueInviteRow>>({});
    const [invitingId,  setInvitingId]  = useState<string | null>(null);
    const [inviteErrs,  setInviteErrs]  = useState<Record<string, string>>({});
    const [copiedTeamId, setCopiedTeamId] = useState<string | null>(null);

    // ── 팀 이름 편집 상태(어드민 전용, 팀 목록 인라인) ──────────────────────────
    const [teamNameDrafts,   setTeamNameDrafts]   = useState<Record<string, string>>({});
    const [savingTeamNameId, setSavingTeamNameId] = useState<string | null>(null);
    const [teamNameErrs,     setTeamNameErrs]     = useState<Record<string, string>>({});

    // ── 멤버 이메일(어드민 전용 RPC로 조회, user_id → email) ────────────────────
    const [memberEmails, setMemberEmails] = useState<Record<string, string>>({});

    // ── 드래프트 결과(draft_picks 테이블, "드래프트" 탭 결과 조회용) ────────────
    const [draftPicks, setDraftPicks] = useState<DraftPickRow[]>([]);

    // ── reset state ───────────────────────────────────────────────────────────
    const [resetConfirm,  setResetConfirm]  = useState(false);
    const [resetting,     setResetting]     = useState(false);
    const [resetErr,      setResetErr]      = useState<string | null>(null);

    // ── 리그 삭제 state (어드민 전용) ────────────────────────────────────────
    const [deleteConfirm, setDeleteConfirm] = useState(false);
    const [deleting,      setDeleting]      = useState(false);
    const [deleteErr,     setDeleteErr]     = useState<string | null>(null);

    // 같은 league.id면 재초기화 하지 않음 — Realtime reload() 시 폼 덮어쓰기 방지
    const initializedLeagueIdRef = useRef<string | null>(null);

    useEffect(() => {
        if (!league) return;
        if (initializedLeagueIdRef.current === league.id) return;
        initializedLeagueIdRef.current = league.id;
        setNameInput(league.name);
        setSpectateEnabled(!!league.spectate_enabled);
        setLotteryAt(toInputValue(league.lottery_scheduled_at));
        setDraftAt(toInputValue(league.draft_scheduled_at));
        setTournamentStartAt(toInputValue((league as any).tournament_start_at));
        setPickSec(league.draft_pick_duration_sec ?? 30);
        setTotalRounds(league.draft_total_rounds ?? 10);
        setAutoPickAfterMisses(league.draft_auto_pick_after_misses ?? 1);
        setMaxTeams(league.max_teams ?? 8);
        setDraftOvrMin(league.draft_ovr_min ?? 0);
        setDraftOvrMax(league.draft_ovr_max ?? 99);
        setDraftYearMin(league.draft_year_min ?? 2001);
        setDraftYearMax(league.draft_year_max ?? 2025);
        setRetiredFilter(league.draft_retired_filter ?? 'all');
        setAlltimeOnly(league.draft_alltime_only ?? false);
        setUseCustomOverrides((league as any).use_custom_overrides ?? false);
        setDraftFormat((league.draft_pool_strategy ?? 'snake') as DraftFormat);
        setMatchFormat(league.match_format ?? 'best_of_1');
        setFinalsMatchFormat(league.finals_match_format ?? league.match_format ?? 'best_of_1');
        const gprd = (league as any).games_per_real_day ?? 48;
        setTournamentIntervalMin(Math.round(1440 / gprd));
        setMaxRosterSize((league as any).max_roster_size ?? DEFAULT_MAX_ROSTER_SIZE);
        setTwoWaySlots((league as any).two_way_slots ?? DEFAULT_TWO_WAY_SLOTS);
        setTwoWayEnabled((league as any).two_way_enabled ?? true);
        setInjuriesEnabled(room?.sim_settings?.injuriesEnabled ?? DEFAULT_SIM_SETTINGS.injuriesEnabled);
        setInjuryFrequency(room?.sim_settings?.injuryFrequency ?? DEFAULT_SIM_SETTINGS.injuryFrequency);
        setMajorInjuryFrequency(room?.sim_settings?.majorInjuryFrequency ?? DEFAULT_SIM_SETTINGS.majorInjuryFrequency);
        setSuspensionsEnabled(room?.sim_settings?.suspensionsEnabled ?? DEFAULT_SIM_SETTINGS.suspensionsEnabled);
        setSuspensionFrequency(room?.sim_settings?.suspensionFrequency ?? DEFAULT_SIM_SETTINGS.suspensionFrequency);
        setGarbageTimeEnabled(room?.sim_settings?.garbageTimeEnabled ?? DEFAULT_SIM_SETTINGS.garbageTimeEnabled);
        setNormalizationLevel(normalizationOverrideToLevel(room?.sim_settings?.normalization));
        setPlayTypeEra(resolvePlayTypeEra(room?.sim_settings?.playTypeEra));
        setEngineProfile(storedEngineProfile(room?.sim_settings?.engineProfile));
        const fatigueSettings = resolveMultiFatigueSettings(room?.sim_settings);
        setOvernightRecoveryPct(keepToRecoveryPct(fatigueSettings.fatigueOvernightKeep));
        setRestDayRecoveryPct(keepToRecoveryPct(fatigueSettings.fatigueRestDayKeep));
        setB2bMultiplier(fatigueSettings.fatigueB2BMultiplier);
        setDrainMultiplier(fatigueSettings.fatigueDrainMultiplier);
        setTradeMinValueRatio(room?.sim_settings?.tradeMinValueRatio ?? DEFAULT_SIM_SETTINGS.tradeMinValueRatio);
        setCpuTradeBaseProbability(room?.sim_settings?.cpuTradeBaseProbability ?? DEFAULT_SIM_SETTINGS.cpuTradeBaseProbability);
        setTradeDeadlineDate((league as any).trade_deadline_date ?? getTradeDeadlineBounds((league as any).virtual_season_year ?? new Date().getFullYear()).default);
        setTradeDeadlineEnabled((league as any).trade_deadline_enabled ?? true);
        setOvertimeEnabled((league as any).overtime_enabled ?? false);
        setTradeSalaryMatchingEnabled((league as any).trade_salary_matching_enabled ?? true);
        setCapEnabled((league as any).cap_enabled ?? true);
        setCbaRulesEnabled((league as any).cba_rules_enabled ?? true);
        setContractMode(((league as any).contract_mode ?? 'standard') as ContractMode);
        setDraftSalaryScale(normalizeDraftSalaryScale((league as any).draft_salary_scale));
        setSalaryCapAmount((league as any).salary_cap_amount ?? CAP_DEFAULTS.salaryCapAmount);
        setLuxuryTaxEnabled((league as any).luxury_tax_enabled ?? true);
        setLuxuryTaxAmount((league as any).luxury_tax_amount ?? CAP_DEFAULTS.luxuryTaxAmount);
        setApron1Enabled((league as any).apron1_enabled ?? true);
        setApron1Amount((league as any).apron1_amount ?? CAP_DEFAULTS.apron1Amount);
        setApron2Enabled((league as any).apron2_enabled ?? true);
        setApron2Amount((league as any).apron2_amount ?? CAP_DEFAULTS.apron2Amount);
        setSalaryFloorEnabled((league as any).salary_floor_enabled ?? true);
        setSalaryFloorAmount((league as any).salary_floor_amount ?? CAP_DEFAULTS.salaryFloorAmount);
        setCapGrowthRate((league as any).cap_growth_rate ?? CAP_DEFAULTS.capGrowthRate);
        setTwoWayDeadlineDate((league as any).two_way_deadline_date ?? getDefaultTwoWayDeadline((league as any).virtual_season_year ?? new Date().getFullYear()));
    }, [league]);

    // 비어드민 접근 차단
    useEffect(() => {
        if (!isLoading && league && !isAdmin) {
            navigate(`/multi/leagues/${leagueId}/season`, { replace: true });
        }
    }, [isLoading, league, isAdmin, leagueId, navigate]);

    // 팀 목록의 이메일 컬럼용 — 어드민 확정 후 room.id 기준으로 한 번 조회.
    useEffect(() => {
        if (!isAdmin || !room?.id) return;
        let cancelled = false;
        getRoomMemberEmails(room.id).then(({ data, error }) => {
            if (!cancelled && !error) setMemberEmails(data);
        });
        return () => { cancelled = true; };
    }, [isAdmin, room?.id]);

    // "드래프트" 탭 결과 테이블용 — room.id 기준으로 한 번 조회(드래프트 진행 중엔
    // 실시간 반영 없음, 완료된 픽 결과 조회 용도라 폴링/구독 없이 마운트 시 1회로 충분).
    useEffect(() => {
        if (!isAdmin || !room?.id) return;
        let cancelled = false;
        listDraftPicks(room.id).then(picks => {
            if (!cancelled) setDraftPicks(picks);
        });
        return () => { cancelled = true; };
    }, [isAdmin, room?.id]);

    // 리그 탭 통합 저장 — 이름 + 참가팀 수 + (메인리그·플레이오프 시작 전이면) 플레이오프 형식.
    // 예전엔 이름/플레이오프/참가팀수가 각자 다른 버튼(헤더 인라인/플레이오프 섹션/드래프트
    // 탭의 스케줄 저장)을 눌러야 반영됐는데, 탭 헤더 우측 저장 버튼 하나로 일원화하면서
    // "리그" 탭에 보이는 필드는 전부 이 함수 하나로 묶었다.
    const handleSaveLeagueTab = async () => {
        if (!league?.id) return;
        setSavingLeague(true);
        setSaveLeagueOk(false);
        setSaveLeagueErr(null);
        // 참가팀 수가 늘면 필요 픽 수(팀 × 라운드)도 늘어난다 — 저장 전 풀 용량 확인.
        // (isMaxTeamsDirty와 같은 식이지만 그 const가 이 함수보다 아래에서 선언되므로 인라인으로 계산)
        if (maxTeams !== (league.max_teams ?? 8)) {
            try {
                const capacityErr = await validateDraftPoolCapacity();
                if (capacityErr) { setSavingLeague(false); setSaveLeagueErr(capacityErr); return; }
            } catch (e: any) {
                setSavingLeague(false); setSaveLeagueErr(e?.message ?? '드래프트 풀 조회 실패'); return;
            }
        }
        const trimmedName = nameInput.trim();
        const { error: err } = await updateLeagueSettings({
            leagueId: league.id,
            roomId: room?.id,
            ...(trimmedName && trimmedName !== league.name ? { name: trimmedName } : {}),
            maxTeams,
            spectateEnabled,
        });
        setSavingLeague(false);
        if (err) { setSaveLeagueErr(err); return; }
        setSaveLeagueOk(true);
        setTimeout(() => setSaveLeagueOk(false), 2000);
        reload();
    };


    // 드래프트 풀 용량 가드(참가팀 × 라운드 ≤ 풀 크기) — 드래프트 탭(라운드/풀 범위)과 리그 탭
    // (참가팀 수) 어느 쪽을 저장하든 현재 폼 값 기준으로 검사한다. 부족하면 서버 DraftRoom이
    // 마지막 픽에서 선수 고갈로 영영 멈추므로(2026-09-17 "New League" 세션) 저장 자체를 막는다.
    // 드래프트가 이미 진행 중이면 풀/라운드가 잠겨 있어 검사할 의미가 없다.
    const validateDraftPoolCapacity = async (): Promise<string | null> => {
        if (isInProgress) return null;
        return checkDraftPoolCapacity({
            teamCount: maxTeams, totalRounds,
            draftYearMin, draftYearMax, retiredFilter, alltimeOnly, ovrMin: draftOvrMin, ovrMax: draftOvrMax, useCustomOverrides,
            contractMode, seasonStartYear: (league as any)?.virtual_season_year ?? new Date().getFullYear(), rookieClassYear: draftYearMax,
        });
    };

    const handleSave = async () => {
        if (!league?.id) return;
        setSaving(true);
        setSaveOk(false);
        setSaveErr(null);
        try {
            const capacityErr = await validateDraftPoolCapacity();
            if (capacityErr) { setSaving(false); setSaveErr(capacityErr); return; }
        } catch (e: any) {
            setSaving(false); setSaveErr(e?.message ?? '드래프트 풀 조회 실패'); return;
        }
        const { error: err } = await updateLeagueSettings({
            leagueId: league.id,
            lotteryScheduledAt:  toIso(lotteryAt),
            draftScheduledAt:    toIso(draftAt),
            tournamentStartAt:   toIso(tournamentStartAt),
            draftPickDurationSec: pickSec,
            draftTotalRounds:    totalRounds,
            draftAutoPickAfterMisses: autoPickAfterMisses,
            draftPoolStrategy:    draftFormat,
            draftOvrMin,
            draftOvrMax,
            draftYearMin,
            draftYearMax,
            draftRetiredFilter: retiredFilter,
            draftAlltimeOnly:   alltimeOnly,
            useCustomOverrides,
            // [2026-10-24] 경기 포맷은 토너먼트만 — 메인리그는 "플레이오프" 탭이 관리(예전엔 여기서 단판으로 덮어썼음)
            ...(league?.type === 'tournament'
                ? {
                    matchFormat,
                    finalsMatchFormat: finalsMatchFormat !== matchFormat ? finalsMatchFormat : null,
                    gamesPerRealDay: Math.round(1440 / Math.max(1, tournamentIntervalMin)),
                }
                : {}),
        });
        setSaving(false);
        if (err) { setSaveErr(err); return; }
        setSaveOk(true);
        setTimeout(() => setSaveOk(false), 2000);
        reload();
    };

    const handleSaveSimSettings = async () => {
        if (!league?.id) return;
        setSavingSim(true);
        setSaveSimOk(false);
        setSaveSimErr(null);
        const { error: err } = await updateLeagueSettings({
            leagueId: league.id,
            roomId: room?.id,
            simSettings: {
                ...DEFAULT_SIM_SETTINGS,
                ...(room?.sim_settings ?? {}),
                injuriesEnabled,
                injuryFrequency,
                majorInjuryFrequency,
                suspensionsEnabled,
                suspensionFrequency,
                garbageTimeEnabled,
                playTypeEra,
                // 전역 어드민이 아니면 방에 저장된 값을 그대로 둔다(위 스프레드)
                ...(isGlobalAdmin ? { engineProfile } : {}),
                // [2026-11-17] 정규화는 배포 엔진 보관본에만 있다 — 지금 엔진으로 도는 방은 저장된 값을 건드리지 않는다
                normalization: runsSnapshotEngine ? {
                    ...(room?.sim_settings?.normalization ?? {}),
                    enabled: NORMALIZATION_LEVELS[normalizationLevel].enabled,
                    k: NORMALIZATION_LEVELS[normalizationLevel].k,
                } : room?.sim_settings?.normalization,
                // resolveMultiFatigueSettings가 범위 밖 값을 경계값으로 맞춰준다(입력 중 blur 전 저장 대비)
                ...resolveMultiFatigueSettings({
                    fatigueOvernightKeep: recoveryPctToKeep(overnightRecoveryPct),
                    fatigueRestDayKeep: recoveryPctToKeep(restDayRecoveryPct),
                    fatigueB2BMultiplier: b2bMultiplier,
                    fatigueDrainMultiplier: drainMultiplier,
                }),
            },
            overtimeEnabled,
        });
        setSavingSim(false);
        if (err) { setSaveSimErr(err); return; }
        setSaveSimOk(true);
        setTimeout(() => setSaveSimOk(false), 2000);
        reload();
    };

    const handleSaveTradeSettings = async () => {
        if (!league?.id) return;
        setSavingTrade(true);
        setSaveTradeOk(false);
        setSaveTradeErr(null);
        const { error: err } = await updateLeagueSettings({
            leagueId: league.id,
            roomId: room?.id,
            simSettings: {
                ...DEFAULT_SIM_SETTINGS,
                ...(room?.sim_settings ?? {}),
                tradeMinValueRatio,
                cpuTradeBaseProbability,
            },
            tradeDeadlineDate,
            tradeDeadlineEnabled,
            tradeSalaryMatchingEnabled,
        });
        setSavingTrade(false);
        if (err) { setSaveTradeErr(err); return; }
        setSaveTradeOk(true);
        setTimeout(() => setSaveTradeOk(false), 2000);
        reload();
    };

    const handleSaveRosterSettings = async () => {
        if (!league?.id) return;
        setSavingRoster(true);
        setSaveRosterOk(false);
        setSaveRosterErr(null);
        const { error: err } = await updateLeagueSettings({
            leagueId: league.id,
            maxRosterSize,
            twoWaySlots,
            twoWayEnabled,
        });
        setSavingRoster(false);
        if (err) { setSaveRosterErr(err); return; }
        setSaveRosterOk(true);
        setTimeout(() => setSaveRosterOk(false), 2000);
        reload();
    };

    const handleSaveCapSettings = async () => {
        if (!league?.id) return;
        setSavingCap(true);
        setSaveCapOk(false);
        setSaveCapErr(null);
        if (contractSettingsEditable && contractMode === 'alternative') {
            const v = validateDraftSalaryScale(draftSalaryScale, totalRounds, maxTeams, {});
            if (!v.ok) { setSavingCap(false); setSaveCapErr(`드래프트 계약 표 오류: ${v.errors[0]}`); return; }
        }
        const { error: err } = await updateLeagueSettings({
            leagueId: league.id,
            capEnabled,
            cbaRulesEnabled,
            // 드래프트 시작 후엔 이미 적용된 값 — 폼이 읽기 전용이므로 보내지 않는다(서버 값 보존).
            ...(contractSettingsEditable ? { contractMode, draftSalaryScale } : {}),
            salaryCapAmount,
            luxuryTaxEnabled,
            luxuryTaxAmount,
            apron1Enabled,
            apron1Amount,
            apron2Enabled,
            apron2Amount,
            salaryFloorEnabled,
            salaryFloorAmount,
            capGrowthRate,
            twoWayDeadlineDate: twoWayDeadlineDate || null,
        });
        setSavingCap(false);
        if (err) { setSaveCapErr(err); return; }
        setSaveCapOk(true);
        setTimeout(() => setSaveCapOk(false), 2000);
        reload();
    };

    // 폼 값만 기본값(2026-27 시즌 NBA 공식 수치)으로 되돌림 — on/off 여부는 건드리지 않고
    // 금액만 초기화, 실제 저장은 "저장" 버튼을 눌러야 반영됨.
    const handleResetCapDefaults = () => {
        setSalaryCapAmount(CAP_DEFAULTS.salaryCapAmount);
        setLuxuryTaxAmount(CAP_DEFAULTS.luxuryTaxAmount);
        setApron1Amount(CAP_DEFAULTS.apron1Amount);
        setApron2Amount(CAP_DEFAULTS.apron2Amount);
        setSalaryFloorAmount(CAP_DEFAULTS.salaryFloorAmount);
        setCapGrowthRate(CAP_DEFAULTS.capGrowthRate);
        setSaveCapOk(false);
        setSaveCapErr(null);
    };

    const handleRunLottery = async () => {
        if (!room || !userId || !league?.id) return;
        const token = (await supabase.auth.getSession()).data.session?.access_token;
        if (!token) { setLotteryErr('인증 정보를 가져올 수 없습니다.'); return; }
        setLotteryRunning(true);
        setLotteryErr(null);
        const { error: err } = await runDraftLottery(room.id, league.id, token);
        setLotteryRunning(false);
        if (err) { setLotteryErr(err); return; }
        reload();
    };

    // 예정 시각(draft_scheduled_at) 전이라도 어드민이 수동으로 드래프트를 즉시 시작 —
    // 서버(handleStartDraft)가 league.status==='recruiting'인지, 방이 이미 활성화됐는지
    // 재검증하므로 여기서는 lotteryDone 여부만 미리 걸러 불필요한 요청을 막는다.
    const handleStartDraft = async () => {
        if (!league?.id) return;
        const token = (await supabase.auth.getSession()).data.session?.access_token;
        if (!token) { setDraftStartErr('인증 정보를 가져올 수 없습니다.'); return; }
        setDraftStarting(true);
        setDraftStartErr(null);
        const { error: err } = await startDraft(league.id, token);
        setDraftStarting(false);
        if (err) { setDraftStartErr(err); return; }
        reload();
    };

    // 방 준비 후 수정된 선수 데이터/풀 멤버십을 대기 중 드래프트 룸에 반영(접속자 화면도 즉시 갱신).
    const handleRefreshDraftPool = async () => {
        if (!league?.id) return;
        const token = (await supabase.auth.getSession()).data.session?.access_token;
        if (!token) { setPoolRefreshErr('인증 정보를 가져올 수 없습니다.'); return; }
        setPoolRefreshing(true);
        setPoolRefreshErr(null);
        setPoolRefreshMsg(null);
        const { data, error: err } = await refreshDraftPool(league.id, token);
        setPoolRefreshing(false);
        if (err || !data) { setPoolRefreshErr(err ?? '최신화에 실패했습니다.'); return; }
        setPoolRefreshMsg(`최신화 완료 — 풀 ${data.poolSize}명 (추가 ${data.added}, 제외 ${data.removed})`);
    };

    const handleReset = async () => {
        if (!league?.id || !room) return;
        setResetting(true);
        setResetErr(null);
        const { error: err, archiveEdition } = await resetTournament(league.id, room.id);
        setResetting(false);
        if (err) { setResetErr(err); return; }
        // 토너먼트 게임 ID(T_R{round}_M{matchIndex})는 위치 기반이라 리셋 후 같은 room.id로
        // 새 토너먼트를 시작하면 예전과 동일한 game_id가 재사용된다 — PTS/REB/AST 캐시가
        // 옛 경기 결과를 새 경기에 잘못 붙이지 않도록 리셋 시 반드시 같이 비운다.
        clearGameLeadersCache(room.id);
        setResetConfirm(false);
        // 아카이브 edition 정보 로그 (디버깅)
        console.log('[resetTournament] archive edition:', archiveEdition);
        reload();
        navigate(`/multi/leagues/${leagueId}/season`);
    };

    const handleDeleteLeague = async () => {
        if (!league?.id || !userId) return;
        setDeleting(true);
        setDeleteErr(null);
        const { error: err } = await deleteLeague(league.id);
        setDeleting(false);
        if (err) { setDeleteErr(err); return; }
        navigate('/', { replace: true });
    };

    // 세션이 실제로 돌아가는 중(모집/드래프트/종료 제외) — 이때만 강퇴=AI 전환, 초대 링크 사용 가능
    const sessionLive = !!league && league.status !== 'recruiting' && league.status !== 'drafting' && league.status !== 'finished';
    // [2026-10-13] 추방 실패를 버리지 않는다(예전엔 반환값 무시 + leagueStatus 미전달로 사전 차단 문구가 죽은 코드).
    const [kickErrs, setKickErrs] = useState<Record<string, string>>({});
    const handleKick = async (kickUserId: string) => {
        if (!room) return;
        setKickingId(kickUserId);
        setKickErrs(prev => { if (!(kickUserId in prev)) return prev; const n = { ...prev }; delete n[kickUserId]; return n; });
        // 모집 중엔 팀을 비우고 멤버를 삭제(기존), 세션 시작 후엔 팀을 AI로 전환 — 일정이 깨지지 않게 팀은 남긴다.
        const { error: kickErr } = sessionLive
            ? await kickMemberToAi(room.id, kickUserId)
            : await leaveLeague(room.id, kickUserId, league?.status);
        setKickingId(null);
        if (kickErr) { setKickErrs(prev => ({ ...prev, [kickUserId]: kickErr })); return; }
        reload();
    };

    const refreshInvites = React.useCallback(async () => {
        if (!room?.id) return;
        const { data } = await listPendingInvites(room.id);
        setInvites(Object.fromEntries(data.map(i => [i.team_id, i])));
    }, [room?.id]);
    useEffect(() => { if (sessionLive) refreshInvites(); }, [sessionLive, refreshInvites, leagueTeams]);

    const handleCreateInvite = async (teamId: string) => {
        if (!room) return;
        setInvitingId(teamId);
        setInviteErrs(prev => { const n = { ...prev }; delete n[teamId]; return n; });
        const { error: invErr } = await createLeagueInvite(room.id, teamId);
        setInvitingId(null);
        if (invErr) { setInviteErrs(prev => ({ ...prev, [teamId]: invErr })); return; }
        await refreshInvites();
    };

    const handleRevokeInvite = async (teamId: string, inviteId: string) => {
        setInvitingId(teamId);
        const { error: revErr } = await revokeLeagueInvite(inviteId);
        setInvitingId(null);
        if (revErr) { setInviteErrs(prev => ({ ...prev, [teamId]: revErr })); return; }
        await refreshInvites();
    };

    const handleCopyInvite = async (teamId: string, token: string) => {
        try {
            await navigator.clipboard.writeText(buildInviteUrl(token));
            setCopiedTeamId(teamId);
            setTimeout(() => setCopiedTeamId(cur => (cur === teamId ? null : cur)), 1500);
        } catch {
            setInviteErrs(prev => ({ ...prev, [teamId]: '복사에 실패했습니다. 링크를 직접 선택해 복사하세요.' }));
        }
    };

    const handleSaveTeamName = async (teamId: string) => {
        const draft = teamNameDrafts[teamId];
        const trimmed = draft?.trim();
        if (!trimmed) return;
        setSavingTeamNameId(teamId);
        setTeamNameErrs(prev => { const next = { ...prev }; delete next[teamId]; return next; });
        const { error: err } = await updateTeamName(teamId, trimmed);
        setSavingTeamNameId(null);
        if (err) {
            setTeamNameErrs(prev => ({ ...prev, [teamId]: err }));
            return;
        }
        setTeamNameDrafts(prev => { const next = { ...prev }; delete next[teamId]; return next; });
        reload();
    };

    if (isLoading) {
        return <Spinner variant="page" />;
    }
    if (error || !league) {
        return (
            <div className="h-full flex-1 min-h-0 flex flex-col items-center justify-center gap-3 px-6">
                <InlineNotice tone="danger" className="max-w-md">{error ?? '리그를 찾을 수 없습니다.'}</InlineNotice>
                <Button variant="secondary" onClick={() => reload()}>다시 불러오기</Button>
            </div>
        );
    }

    const humanMembers = members.filter(m => !m.is_ai);

    // ── 리그 정보 요약(좌측 상단 카드)용 계산값 ──
    const seasonStartLabel = league.season_start_date
        ? new Date(`${league.season_start_date}T00:00:00`).toLocaleDateString('ko-KR', { year: 'numeric', month: 'long', day: 'numeric' })
        : '—';
    const currentSeasonLabel = (() => {
        if (league.status === 'recruiting' || league.status === 'drafting') return '시작 전';
        if (!league.season_start_date) return '—';
        const days = Math.floor((Date.now() - new Date(`${league.season_start_date}T00:00:00`).getTime()) / 86_400_000) + 1;
        return `${Math.max(1, days)}일째 진행중`;
    })();
    const leagueTypeLabel = league.type === 'main_league'
        ? `메인리그${league.tier ? ` · ${league.tier.toUpperCase()}` : ''}`
        : '토너먼트';
    // single_elim 토너먼트는 결승까지 브라켓 방식이라 "플레이오프 있음"으로 취급, round_robin은 없음.
    const hasPlayoff = league.type === 'main_league' || league.tournament_format === 'single_elim';

    // ── 탭별 dirty 여부 — 헤더 통합 저장 버튼의 활성화 조건 + 탭 전환 시 "저장 안 됨" 확인용.
    // 각 비교식은 위 초기화 useEffect가 state를 채울 때 쓴 소스 표현식과 반드시 동일해야
    // "저장 직후 dirty가 false로 떨어짐"이 보장된다(둘이 어긋나면 저장해도 계속 dirty로 보임).
    const isNameDirty = nameInput.trim() !== '' && nameInput.trim() !== league.name;
    const isMaxTeamsDirty = maxTeams !== (league.max_teams ?? 8);
    const isSpectateDirty = spectateEnabled !== !!league.spectate_enabled;
    const isLeagueTabDirty = isNameDirty || isMaxTeamsDirty || isSpectateDirty;

    const isDraftTabDirty = !isInProgress && (
        lotteryAt !== toInputValue(league.lottery_scheduled_at) ||
        draftAt !== toInputValue(league.draft_scheduled_at) ||
        totalRounds !== (league.draft_total_rounds ?? 10) ||
        pickSec !== (league.draft_pick_duration_sec ?? 30) ||
        autoPickAfterMisses !== (league.draft_auto_pick_after_misses ?? 1) ||
        draftOvrMin !== (league.draft_ovr_min ?? 0) ||
        draftOvrMax !== (league.draft_ovr_max ?? 99) ||
        draftYearMin !== (league.draft_year_min ?? 2001) ||
        draftYearMax !== (league.draft_year_max ?? 2025) ||
        retiredFilter !== (league.draft_retired_filter ?? 'all') ||
        alltimeOnly !== (league.draft_alltime_only ?? false) ||
        useCustomOverrides !== ((league as any).use_custom_overrides ?? false) ||
        draftFormat !== (league.draft_pool_strategy ?? 'snake') ||
        (league.type === 'tournament' && (
            tournamentStartAt !== toInputValue((league as any).tournament_start_at) ||
            tournamentIntervalMin !== Math.round(1440 / Math.max(1, (league as any).games_per_real_day ?? 48)) ||
            matchFormat !== (league.match_format ?? 'best_of_1') ||
            finalsMatchFormat !== (league.finals_match_format ?? league.match_format ?? 'best_of_1')
        ))
    );

    const isTradeTabDirty =
        tradeMinValueRatio !== (room?.sim_settings?.tradeMinValueRatio ?? DEFAULT_SIM_SETTINGS.tradeMinValueRatio) ||
        cpuTradeBaseProbability !== (room?.sim_settings?.cpuTradeBaseProbability ?? DEFAULT_SIM_SETTINGS.cpuTradeBaseProbability) ||
        tradeDeadlineDate !== ((league as any).trade_deadline_date ?? getTradeDeadlineBounds((league as any).virtual_season_year ?? new Date().getFullYear()).default) ||
        tradeDeadlineEnabled !== ((league as any).trade_deadline_enabled ?? true) ||
        tradeSalaryMatchingEnabled !== ((league as any).trade_salary_matching_enabled ?? true);

    const isRosterTabDirty =
        maxRosterSize !== ((league as any).max_roster_size ?? DEFAULT_MAX_ROSTER_SIZE) ||
        twoWaySlots !== ((league as any).two_way_slots ?? DEFAULT_TWO_WAY_SLOTS) ||
        twoWayEnabled !== ((league as any).two_way_enabled ?? true);

    const isCapTabDirty =
        capEnabled !== ((league as any).cap_enabled ?? true) ||
        cbaRulesEnabled !== ((league as any).cba_rules_enabled ?? true) ||
        contractMode !== (((league as any).contract_mode ?? 'standard') as ContractMode) ||
        JSON.stringify(draftSalaryScale) !== JSON.stringify(normalizeDraftSalaryScale((league as any).draft_salary_scale)) ||
        salaryCapAmount !== ((league as any).salary_cap_amount ?? CAP_DEFAULTS.salaryCapAmount) ||
        luxuryTaxEnabled !== ((league as any).luxury_tax_enabled ?? true) ||
        luxuryTaxAmount !== ((league as any).luxury_tax_amount ?? CAP_DEFAULTS.luxuryTaxAmount) ||
        apron1Enabled !== ((league as any).apron1_enabled ?? true) ||
        apron1Amount !== ((league as any).apron1_amount ?? CAP_DEFAULTS.apron1Amount) ||
        apron2Enabled !== ((league as any).apron2_enabled ?? true) ||
        apron2Amount !== ((league as any).apron2_amount ?? CAP_DEFAULTS.apron2Amount) ||
        salaryFloorEnabled !== ((league as any).salary_floor_enabled ?? true) ||
        salaryFloorAmount !== ((league as any).salary_floor_amount ?? CAP_DEFAULTS.salaryFloorAmount) ||
        capGrowthRate !== ((league as any).cap_growth_rate ?? CAP_DEFAULTS.capGrowthRate) ||
        twoWayDeadlineDate !== ((league as any).two_way_deadline_date ?? getDefaultTwoWayDeadline((league as any).virtual_season_year ?? new Date().getFullYear()));

    // 캡 증가율이 설정된 경우(0보다 큰 값)에만 향후 10년 전망 계산 — 현재 입력 중인 금액 기준 매년 복리 성장 가정.
    // 실제 시즌 진행 시 자동 반영되는 로직은 없음(참고용 표시일 뿐).
    const capProjection = React.useMemo(() => {
        if (capGrowthRate <= 0) return null;
        const rate = 1 + capGrowthRate / 100;
        const baseSeason = league?.season_number ?? 1;
        // "2026-27" 형식 시즌명 계산용 시작 연도 — league.virtual_season_year가 현재 season_number 기준
        // 표시 연도이므로, 인덱스만큼 그대로 더하면 미래 시즌명이 됨(실제 DB에 반영되는 값은 아니고 전망 표시 전용).
        const baseYear = (league as any)?.virtual_season_year ?? new Date().getFullYear();
        const rows: { season: number; seasonLabel: string; cap: number; floor: number; tax: number; apron1: number; apron2: number }[] = [];
        for (let i = 0; i < 10; i++) {
            const mult = Math.pow(rate, i);
            const year = baseYear + i;
            rows.push({
                season: baseSeason + i,
                seasonLabel: `${year}-${String(year + 1).slice(-2)}`,
                cap:    Math.round(salaryCapAmount * mult),
                floor:  Math.round(salaryFloorAmount * mult),
                tax:    Math.round(luxuryTaxAmount * mult),
                apron1: Math.round(apron1Amount * mult),
                apron2: Math.round(apron2Amount * mult),
            });
        }
        return rows;
    }, [capGrowthRate, salaryCapAmount, salaryFloorAmount, luxuryTaxAmount, apron1Amount, apron2Amount, league?.season_number, (league as any)?.virtual_season_year]);

    // 드롭다운으로 선택한 시즌(capProjection 인덱스)의 캡을 기준으로 YOS별 미니멈 샐러리 계산.
    const minSalaryRows = React.useMemo(() => {
        if (!capProjection) return null;
        const idx = Math.min(Math.max(minSalarySeasonIdx, 0), capProjection.length - 1);
        const seasonCap = capProjection[idx].cap;
        return MIN_SALARY_YOS_TABLE.map(({ label, capPct }) => ({
            label,
            capPct,
            salary: Math.round(seasonCap * (capPct / 100)),
        }));
    }, [capProjection, minSalarySeasonIdx]);

    // 날짜별/연차별(일할계산 적용) 미니멈 샐러리 — 실제 CBA는 시즌 도중 미니멈 계약을 맺으면
    // "시즌이 진행된 만큼" 첫 시즌 연봉이 일할계산(proration)된다(공식은
    // MultiNegotiationView.tsx의 seasonProration과 동일). 이 표는 그 값을 날짜별로 미리
    // 보여주는 참고용 — 전망 시즌(2027-28 이후)은 아직 games 테이블에 실제 일정이 생성되지
    // 않아 정확한 날짜를 알 수 없으므로, games 테이블에 확정된 일정이 존재하는 2026-27을
    // 선택했을 때만 계산/노출한다.
    const isMinSalaryScheduleSeason = capProjection?.[minSalarySeasonIdx]?.seasonLabel === '2026-27';
    const minSalaryByDateRows = React.useMemo(() => {
        if (!isMinSalaryScheduleSeason || !capProjection) return null;
        const regularSeasonDates = minSalaryDateSchedule
            .filter(g => !g.isPlayoff && !g.isAllstar)
            .map(g => g.date)
            .sort();
        if (regularSeasonDates.length === 0) return null;
        const firstDate = regularSeasonDates[0];
        const lastDate = regularSeasonDates[regularSeasonDates.length - 1];
        const daysInSeason = daysBetweenKeys(firstDate, lastDate) + 1;
        if (daysInSeason <= 0) return null;
        const seasonCap = capProjection[minSalarySeasonIdx].cap;
        const rows: { date: string; dayNum: number; daysRemaining: number; pct: number; salaries: number[] }[] = [];
        for (let dayNum = 1; dayNum <= daysInSeason; dayNum++) {
            const daysRemaining = daysInSeason - (dayNum - 1);
            const pct = daysRemaining / daysInSeason;
            rows.push({
                date: addDaysToKey(firstDate, dayNum - 1),
                dayNum,
                daysRemaining,
                pct,
                salaries: MIN_SALARY_YOS_TABLE.map(({ capPct }) => Math.round(seasonCap * (capPct / 100) * pct)),
            });
        }
        return rows;
    }, [isMinSalaryScheduleSeason, capProjection, minSalarySeasonIdx, minSalaryDateSchedule]);

    const isEngineTabDirty =
        injuriesEnabled !== (room?.sim_settings?.injuriesEnabled ?? DEFAULT_SIM_SETTINGS.injuriesEnabled) ||
        injuryFrequency !== (room?.sim_settings?.injuryFrequency ?? DEFAULT_SIM_SETTINGS.injuryFrequency) ||
        majorInjuryFrequency !== (room?.sim_settings?.majorInjuryFrequency ?? DEFAULT_SIM_SETTINGS.majorInjuryFrequency) ||
        suspensionsEnabled !== (room?.sim_settings?.suspensionsEnabled ?? DEFAULT_SIM_SETTINGS.suspensionsEnabled) ||
        suspensionFrequency !== (room?.sim_settings?.suspensionFrequency ?? DEFAULT_SIM_SETTINGS.suspensionFrequency) ||
        garbageTimeEnabled !== (room?.sim_settings?.garbageTimeEnabled ?? DEFAULT_SIM_SETTINGS.garbageTimeEnabled) ||
        overtimeEnabled !== ((league as any)?.overtime_enabled ?? false) ||
        (runsSnapshotEngine && normalizationLevel !== normalizationOverrideToLevel(room?.sim_settings?.normalization)) ||
        playTypeEra !== resolvePlayTypeEra(room?.sim_settings?.playTypeEra) ||
        (!!isGlobalAdmin && engineProfile !== storedEngineProfile(room?.sim_settings?.engineProfile)) ||
        overnightRecoveryPct !== keepToRecoveryPct(resolveMultiFatigueSettings(room?.sim_settings).fatigueOvernightKeep) ||
        restDayRecoveryPct !== keepToRecoveryPct(resolveMultiFatigueSettings(room?.sim_settings).fatigueRestDayKeep) ||
        b2bMultiplier !== resolveMultiFatigueSettings(room?.sim_settings).fatigueB2BMultiplier ||
        drainMultiplier !== resolveMultiFatigueSettings(room?.sim_settings).fatigueDrainMultiplier;

    type TabSaveInfo = { dirty: boolean; saving: boolean; ok: boolean; err: string | null; onSave: () => void };
    const TAB_SAVE_MAP: Partial<Record<SettingsTabId, TabSaveInfo>> = {
        league: { dirty: isLeagueTabDirty, saving: savingLeague, ok: saveLeagueOk, err: saveLeagueErr, onSave: handleSaveLeagueTab },
        // 개인 팩 드래프트는 PersonalDraftSettingsTab이 자체 저장 버튼을 가지므로 상단 공용 저장 버튼을 숨긴다.
        ...(isPersonalDraft ? {} : {
            draft: { dirty: isDraftTabDirty, saving: saving, ok: saveOk, err: saveErr, onSave: handleSave } as TabSaveInfo,
        }),
        trade:  { dirty: isTradeTabDirty,  saving: savingTrade,  ok: saveTradeOk,  err: saveTradeErr,  onSave: handleSaveTradeSettings },
        cap:    { dirty: isCapTabDirty,    saving: savingCap,    ok: saveCapOk,    err: saveCapErr,    onSave: handleSaveCapSettings },
        roster: { dirty: isRosterTabDirty, saving: savingRoster, ok: saveRosterOk, err: saveRosterErr, onSave: handleSaveRosterSettings },
        engine: { dirty: isEngineTabDirty, saving: savingSim,    ok: saveSimOk,    err: saveSimErr,    onSave: handleSaveSimSettings },
    };
    const activeSaveInfo = TAB_SAVE_MAP[activeTab] ?? null;
    // [2026-10-13] 미저장 탭은 라벨 옆에 경고 점 — 지금 탭을 떠나지 않아도 어느 탭을 고쳤는지 보이게.
    // 저장 실패는 탭 바 아래 danger 슬롯이 담당하므로 점은 warning 하나만(같은 슬롯 danger/warning 겹침 없음).
    // 자체 저장 흐름을 가진 탭(일정·재정·로그·팀 전술, 개인 드래프트일 때의 드래프트)은 TAB_SAVE_MAP에 없어 점도 없다.
    const tabsWithDot = SETTINGS_TABS.map(t =>
        TAB_SAVE_MAP[t.id]?.dirty ? { ...t, dot: UNSAVED_TAB_DOT } : t,
    );
    // [2026-10-13] 다른 탭으로 옮기면 이전 탭의 저장 실패 문구는 소거
    useEffect(() => { setSaveLeagueErr(null); setSaveErr(null); setSaveTradeErr(null); setSaveCapErr(null); setSaveRosterErr(null); setSaveSimErr(null); }, [activeTab]);

    // 탭을 옮기기 전에 현재 탭에 저장 안 된 변경사항이 있으면 한 번 더 확인.
    const handleTabChange = (tab: SettingsTabId) => {
        if (activeSaveInfo?.dirty) {
            const proceed = window.confirm('저장하지 않은 변경사항이 있습니다. 다른 탭으로 이동하시겠습니까?');
            if (!proceed) return;
        }
        setActiveTab(tab);
    };

    const memberListPanel = (
        <section className="space-y-3">
            <h2 className="text-sm font-bold text-white flex items-center gap-2">
                <Users size={14} className="text-slate-400" />
                팀 목록
                <span className="text-xs font-normal text-slate-500 ml-1">
                    {leagueTeams.length}팀 · 인간 GM {humanMembers.length}명
                </span>
            </h2>

            <div className="overflow-x-auto">
                <table className="w-full text-sm">
                    <thead>
                        <tr className="border-b border-slate-800">
                            <th className="px-2 py-2 text-left text-sm font-bold text-slate-400">팀</th>
                            <th className="px-2 py-2 text-left text-sm font-bold text-slate-400">GM</th>
                            <th className="px-2 py-2 text-left text-sm font-bold text-slate-400">이메일</th>
                            <th className="px-2 py-2 text-left text-sm font-bold text-slate-400">참가일시</th>
                            <th className="px-2 py-2 text-center text-sm font-bold text-slate-400">드래프트 오더</th>
                            <th className="px-2 py-2" />
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800">
                        {leagueTeams.map(t => {
                            const isHuman = !t.is_ai && t.user_id !== null;
                            const isMe    = t.user_id === userId;
                            const joinedAt = isHuman ? members.find(m => m.user_id === t.user_id)?.joined_at ?? null : null;
                            const nameDraft = teamNameDrafts[t.id];
                            const nameDirty = nameDraft !== undefined && nameDraft.trim() !== '' && nameDraft.trim() !== t.team_name;
                            return (
                                <tr key={t.id}>
                                    {/* 팀 (편집 가능) */}
                                    <td className="px-2 py-2">
                                        <div className="flex items-center gap-2">
                                            <input
                                                type="text"
                                                value={nameDraft ?? t.team_name}
                                                onChange={e => setTeamNameDrafts(prev => ({ ...prev, [t.id]: e.target.value }))}
                                                maxLength={40}
                                                disabled={league.status === 'drafting'}
                                                className="bg-slate-900 border border-slate-700 rounded-lg px-2 py-1 focus:outline-none focus:border-indigo-500 text-sm font-bold text-white transition-colors min-w-0 flex-1 disabled:opacity-50 disabled:cursor-not-allowed"
                                            />
                                            {nameDirty && (
                                                <Button
                                                    variant="primary"
                                                    size="xs"
                                                    className="shrink-0"
                                                    onClick={() => handleSaveTeamName(t.id)}
                                                    isLoading={savingTeamNameId === t.id}
                                                    icon={<Save size={10} />}
                                                />
                                            )}
                                        </div>
                                        {teamNameErrs[t.id] && (
                                            <InlineNotice tone="danger" size="sm" className="mt-0.5">{teamNameErrs[t.id]}</InlineNotice>
                                        )}
                                    </td>

                                    {/* GM (어드민이면 닉네임 우측에 왕관 아이콘) */}
                                    <td className="px-2 py-2">
                                        <div className="flex items-center gap-1.5">
                                            {isHuman
                                                ? <span className="text-xs text-slate-300 ko-normal">{t.nickname ?? '선점됨'}</span>
                                                : <span className="text-xs text-slate-600">AI</span>
                                            }
                                            {t.user_id === league.admin_user_id && (
                                                <Crown size={11} className="text-amber-400 shrink-0" />
                                            )}
                                        </div>
                                    </td>

                                    {/* 이메일 */}
                                    <td className="px-2 py-2 text-xs text-slate-400 whitespace-nowrap">
                                        {isHuman ? (memberEmails[t.user_id!] ?? '—') : '—'}
                                    </td>

                                    {/* 참가일시 */}
                                    <td className="px-2 py-2 text-xs text-slate-400 whitespace-nowrap">
                                        {fmtJoinedAt(joinedAt)}
                                    </td>

                                    {/* 드래프트 오더 (단순 텍스트) */}
                                    <td className="px-2 py-2 text-center text-xs font-bold">
                                        {t.draft_order !== null
                                            ? <span className="text-amber-400">#{t.draft_order}</span>
                                            : <span className="text-slate-700">—</span>
                                        }
                                    </td>

                                    {/* 추방 — AI 팀/본인도 버튼은 항상 노출, 클릭만 불가 */}
                                    <td className="px-2 py-2 text-right">
                                        {(() => {
                                            const canKick = isHuman && !isMe && !!room;
                                            // kickingId 기본값(null)과 AI 팀의 t.user_id(역시 null)가
                                            // 우연히 같아서 `kickingId === t.user_id`만 쓰면 AI 팀 행에서
                                            // 로더가 항상 켜진 것처럼 보인다 — null 여부를 먼저 걸러야 함.
                                            const isKickingThis = kickingId !== null && kickingId === t.user_id;
                                            return (
                                                <Button
                                                    variant="dangerSoft"
                                                    size="xs"
                                                    className="ml-auto"
                                                    onClick={() => {
                                                        if (!canKick) return;
                                                        if (sessionLive && !window.confirm(`${t.team_name}의 GM을 강퇴하고 팀을 AI로 전환할까요? 로스터와 전술은 유지되며, 이후 초대 링크로 새 유저가 이어받을 수 있습니다.`)) return;
                                                        handleKick(t.user_id!);
                                                    }}
                                                    disabled={!canKick}
                                                    isLoading={isKickingThis}
                                                    icon={<Trash2 size={11} />}
                                                >
                                                    {sessionLive ? '강퇴' : '추방'}
                                                </Button>
                                            );
                                        })()}
                                        {sessionLive && t.is_ai && !t.user_id && (() => {
                                            const inv = invites[t.id];
                                            const busy = invitingId === t.id;
                                            return (
                                                <div className="mt-1 flex flex-col items-end gap-1">
                                                    {inv ? (
                                                        <div className="flex items-center gap-1 max-w-full">
                                                            <input
                                                                readOnly
                                                                value={buildInviteUrl(inv.token)}
                                                                onFocus={e => e.currentTarget.select()}
                                                                className="bg-slate-900 border border-slate-700 rounded px-2 py-1 text-xs text-slate-300 w-52 min-w-0"
                                                            />
                                                            <Button variant="secondary" size="xs" onClick={() => handleCopyInvite(t.id, inv.token)}
                                                                icon={copiedTeamId === t.id ? <Check size={11} /> : <Copy size={11} />}>
                                                                {copiedTeamId === t.id ? '복사됨' : '복사'}
                                                            </Button>
                                                            <Button variant="dangerSoft" size="xs" isLoading={busy} onClick={() => handleRevokeInvite(t.id, inv.id)}>취소</Button>
                                                        </div>
                                                    ) : (
                                                        <Button variant="secondary" size="xs" isLoading={busy} onClick={() => handleCreateInvite(t.id)} icon={<UserPlus size={11} />}>
                                                            초대 링크
                                                        </Button>
                                                    )}
                                                    {inv && (
                                                        <span className="text-xs text-slate-500">
                                                            <Link2 size={10} className="inline mr-1" />{inv.expires_at ? `${new Date(inv.expires_at).toLocaleDateString('ko-KR')}까지 유효` : '기간 제한 없음'} · 팀이 인계되면 자동 소멸
                                                        </span>
                                                    )}
                                                    {inviteErrs[t.id] && <InlineNotice tone="danger" size="sm" className="text-right">{inviteErrs[t.id]}</InlineNotice>}
                                                </div>
                                            );
                                        })()}
                                        {t.user_id && kickErrs[t.user_id] && (
                                            <InlineNotice tone="danger" size="sm" className="mt-1 text-right">{kickErrs[t.user_id]}</InlineNotice>
                                        )}
                                    </td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            </div>
        </section>
    );

    return (
        <div className="h-full flex flex-col overflow-hidden animate-in fade-in duration-300">

            <TabBar
                tabs={tabsWithDot}
                activeTab={activeTab}
                onTabChange={handleTabChange}
                rightSlot={activeSaveInfo && (
                    <>
                        <Button
                            variant="primary"
                            size="sm"
                            onClick={activeSaveInfo.onSave}
                            disabled={!activeSaveInfo.dirty}
                            isLoading={activeSaveInfo.saving}
                            loadingText="저장 중…"
                            icon={activeSaveInfo.ok ? undefined : <Save size={12} />}
                        >
                            {activeSaveInfo.ok ? '저장됨 ✓' : '저장'}
                        </Button>
                    </>
                )}
            />

            {/* [2026-10-13] 탭 공용 저장 실패 — 탭 바 우측 슬롯(폭 부족)이 아니라 탭 바 바로 아래, 스크롤 영역 밖(에러 표시 정책 0-7) */}
            {activeSaveInfo?.err && <InlineNotice tone="danger" className="shrink-0">{activeSaveInfo.err}</InlineNotice>}

            <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar p-8 space-y-6">

            {/* ── 세션 진행 중 안내 — 실제로 잠기는 리그/드래프트 탭에서만(trade·cap·roster·engine·schedule은 진행 중에도 저장 가능) ── */}
            {isInProgress && (activeTab === 'league' || activeTab === 'draft') && (
                <InlineNotice tone="info">세션이 진행 중입니다. 리그 기본 설정과 드래프트 설정은 변경할 수 없습니다.</InlineNotice>
            )}

            {/* ── 일정 (총 진행기간/시간대 + 재배치 + 경기별 시각 편집) ──────────── */}
            {activeTab === 'playoff' && (
                <PlayoffSettingsTab league={league} onLeagueSaved={reload} />
            )}
            {activeTab === 'allstar' && (
                <AllStarSettingsTab league={league} onLeagueSaved={reload} />
            )}
            {activeTab === 'schedule' && (
                <ScheduleSettingsTab league={league} room={room} leagueTeams={leagueTeams} onLeagueSaved={reload} />
            )}

            {/* ── 로그 (세션 감사 로그, 읽기 전용) ────────────────────────────── */}
            {activeTab === 'log' && (
                <ActionLogTab room={room} leagueTeams={leagueTeams} />
            )}

            {/* ── 신고 (채팅 신고 내역·메시지 검색, 읽기 전용) ─────────────────── */}
            {activeTab === 'chat' && (
                <ChatReviewTab room={room} leagueTeams={leagueTeams} isGlobalAdmin={!!isGlobalAdmin} />
            )}

            {/* ── 팀 전술 (참가자 뎁스차트/전술값, 읽기 전용) ─────────────────── */}
            {activeTab === 'tactics' && (
                <TeamTacticsTab room={room} leagueTeams={leagueTeams} />
            )}

            {/* ── 리그 (좌: 제너럴 설정 / 우: 멤버) ────────────────────────────── */}
            {activeTab === 'league' && (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
                    {/* 좌측: 리그 제너럴 설정 */}
                    <div className="space-y-6">
                        <section className="bg-slate-800/60 border border-slate-700/40 rounded-2xl p-6 space-y-3">
                            <div>
                                <input
                                    type="text"
                                    value={nameInput}
                                    onChange={e => setNameInput(e.target.value)}
                                    maxLength={40}
                                    className="text-xl font-black text-white ko-tight bg-slate-900 border border-slate-700 rounded-lg px-3 py-1.5 focus:outline-none focus:border-indigo-500 transition-colors w-full"
                                />
                                <p className="text-xs text-slate-500 ko-normal mt-0.5">세션 설정 — 어드민 전용</p>
                            </div>

                            <h2 className="text-sm font-bold text-white flex items-center gap-2">
                                <Info size={14} className="text-indigo-400" />
                                리그 정보
                            </h2>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 bg-slate-900/60 rounded-xl p-4">
                                <InfoRow label="시작 시즌" value={seasonStartLabel} />
                                <InfoRow label="현재 시즌" value={currentSeasonLabel} />
                                <InfoRow label="리그 유형" value={leagueTypeLabel} />
                                <InfoRow label="플레이오프 여부" value={hasPlayoff ? '있음' : '없음'} />
                                <InfoRow
                                    label="플레이인 토너먼트 여부"
                                    value={league.type === 'main_league' ? ((league.play_in_enabled ?? true) ? '켜짐' : '꺼짐') : '해당없음'}
                                />
                                <InfoRow
                                    label="플레이오프 진출팀 수"
                                    value={league.type === 'main_league' ? `컨퍼런스당 ${league.playoff_team_count ?? 8}팀` : '해당없음'}
                                />
                                <InfoRow
                                    label="플레이인 진출팀 수"
                                    value={league.type === 'main_league' && (league.play_in_enabled ?? true) ? '4팀 (7~10위)' : '해당없음'}
                                />
                                <InfoRow
                                    label="올스타"
                                    value={league.type === 'main_league' ? (league.allstar_enabled !== false ? '켜짐' : '꺼짐') : '해당없음'}
                                />
                                <InfoRow label="정규시즌 수상" value="상시 활성 (토글 미지원)" muted />
                                <InfoRow label="부상" value={injuriesEnabled ? '켜짐' : '꺼짐'} />
                                <InfoRow label="출전정지" value={suspensionsEnabled ? '켜짐' : '꺼짐'} />
                                <InfoRow label="샐러리캡" value={capEnabled ? '켜짐' : '꺼짐'} />
                                <InfoRow label="CBA 규정(버드권한/RFA-QO/협상)" value={cbaRulesEnabled ? '켜짐' : '꺼짐'} />
                            </div>
                        </section>

                        <section className="bg-slate-800/60 border border-slate-700/40 rounded-2xl p-6 space-y-3">
                            <h2 className="text-sm font-bold text-white flex items-center gap-2">
                                <Eye size={14} className="text-indigo-400" />
                                관전 허용
                            </h2>
                            <div className={`flex items-center gap-3 px-3 py-2 rounded-xl transition-colors ${
                                spectateEnabled ? 'bg-amber-600/20 border border-amber-600/50' : 'bg-slate-900/60 border border-transparent'
                            }`}>
                                <input
                                    type="checkbox"
                                    checked={spectateEnabled}
                                    onChange={e => setSpectateEnabled(e.target.checked)}
                                    className="w-4 h-4 rounded accent-amber-500 cursor-pointer"
                                />
                                <span className={`text-xs font-bold flex-1 ${spectateEnabled ? 'text-white' : 'text-slate-400'}`}>참가하지 않은 유저의 관전 허용</span>
                            </div>
                            <p className="text-[11px] text-slate-600 ko-normal px-1">
                                켜면 로그인한 비참가자가 홈·뉴스·팀(로스터)·순위·리더보드·일정·선수 비교를 읽기 전용으로 볼 수 있습니다.
                                전술·트레이드·자유 계약 등 모든 행동은 막히며, 드래프트 단계(모집·드래프트 중)에는 관전할 수 없습니다.
                            </p>
                        </section>

                        {!isInProgress && (
                            <section className="bg-slate-800/60 border border-slate-700/40 rounded-2xl p-6 space-y-4">
                                <h2 className="text-sm font-bold text-white flex items-center gap-2">
                                    <Users size={14} className="text-indigo-400" />
                                    참가팀 수
                                </h2>
                                <div className="flex gap-2 flex-wrap">
                                    {(league.type === 'tournament' ? [4, 8, 16, 32, 64] : [10, 20, 30]).map(n => {
                                        const tooSmall = n < humanMembers.length;
                                        return (
                                            <button
                                                key={n}
                                                onClick={() => !tooSmall && setMaxTeams(n)}
                                                disabled={tooSmall}
                                                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                                                    maxTeams === n
                                                        ? 'bg-indigo-600 text-white'
                                                        : tooSmall
                                                        ? 'bg-slate-800 text-slate-600 cursor-not-allowed'
                                                        : 'bg-slate-800 text-slate-400 hover:text-white'
                                                }`}
                                            >
                                                {n}팀
                                            </button>
                                        );
                                    })}
                                </div>
                                {humanMembers.length > 0 && (
                                    <p className="text-xs text-slate-500 ko-normal">
                                        현재 참가 인원 {humanMembers.length}명 이상으로만 설정 가능
                                    </p>
                                )}
                            </section>
                        )}

                        {league.status === 'finished' && (
                            <section className="bg-emerald-500/10 border border-emerald-500/30 rounded-2xl p-6 space-y-4">
                                <div className="flex items-center gap-2">
                                    <Trophy size={14} className="text-emerald-400" />
                                    <h2 className="text-sm font-bold text-emerald-300 ko-tight">토너먼트 종료</h2>
                                    <span className="text-xs text-emerald-500/70 ko-normal ml-auto">기록 자동 저장 완료</span>
                                </div>

                                <p className="text-xs text-slate-400 ko-normal leading-relaxed">
                                    토너먼트가 종료되었습니다. 모든 경기 기록과 선수 박스스코어가 히스토리에 저장되었습니다.
                                    세션을 초기화하면 드래프트부터 다시 시작할 수 있습니다.
                                </p>

                                {!resetConfirm ? (
                                    <button
                                        onClick={() => setResetConfirm(true)}
                                        className="flex items-center gap-2 px-4 py-2 bg-emerald-600 hover:bg-emerald-500 rounded-xl text-sm font-bold text-white transition-colors"
                                    >
                                        <RotateCcw size={13} />
                                        기록 저장 &amp; 초기화
                                    </button>
                                ) : (
                                    <div className="bg-slate-900/60 border border-slate-700/60 rounded-xl p-4 space-y-3">
                                        <p className="text-sm font-bold text-white ko-tight">정말 초기화하시겠습니까?</p>
                                        <p className="text-xs text-slate-400 ko-normal">
                                            모든 로스터, 드래프트 오더, 경기 일정이 초기화됩니다.
                                            히스토리 기록은 유지됩니다.
                                        </p>
                                        {resetErr && (
                                            <InlineNotice tone="danger">{resetErr}</InlineNotice>
                                        )}
                                        <div className="flex gap-2">
                                            <Button
                                                variant="danger"
                                                shape="xl"
                                                onClick={handleReset}
                                                isLoading={resetting}
                                                loadingText="초기화 중…"
                                                icon={<RotateCcw size={13} />}
                                            >
                                                초기화 실행
                                            </Button>
                                            <button
                                                onClick={() => { setResetConfirm(false); setResetErr(null); }}
                                                disabled={resetting}
                                                className="px-4 py-2 bg-slate-700 hover:bg-slate-600 disabled:opacity-50 rounded-xl text-sm text-slate-300 transition-colors"
                                            >
                                                취소
                                            </button>
                                        </div>
                                    </div>
                                )}
                            </section>
                        )}

                        {/* ── 리그 삭제 (어드민 전용, 되돌릴 수 없음) ─────────────────── */}
                        <section className="bg-red-500/10 border border-red-500/30 rounded-2xl p-6 space-y-4">
                            <h2 className="text-sm font-bold text-red-300 flex items-center gap-2">
                                <Trash2 size={14} className="text-red-400" />
                                리그 삭제
                            </h2>
                            <p className="text-xs text-slate-400 ko-normal leading-relaxed">
                                이 리그를 완전히 삭제합니다. 참가팀, 로스터, 경기 일정, 진행 상황이 모두 사라지며
                                되돌릴 수 없습니다.
                            </p>

                            {!deleteConfirm ? (
                                <button
                                    onClick={() => setDeleteConfirm(true)}
                                    className="flex items-center gap-2 px-4 py-2 bg-red-600 hover:bg-red-500 rounded-xl text-sm font-bold text-white transition-colors"
                                >
                                    <Trash2 size={13} />
                                    리그 삭제
                                </button>
                            ) : (
                                <div className="bg-slate-900/60 border border-slate-700/60 rounded-xl p-4 space-y-3">
                                    <p className="text-sm font-bold text-white ko-tight">정말 삭제하시겠습니까?</p>
                                    <p className="text-xs text-slate-400 ko-normal">
                                        "{league.name}" 리그가 영구적으로 삭제됩니다. 이 작업은 되돌릴 수 없습니다.
                                    </p>
                                    {deleteErr && (
                                        <InlineNotice tone="danger">{deleteErr}</InlineNotice>
                                    )}
                                    <div className="flex gap-2">
                                        <Button
                                            variant="danger"
                                            shape="xl"
                                            onClick={handleDeleteLeague}
                                            isLoading={deleting}
                                            loadingText="삭제 중…"
                                            icon={<Trash2 size={13} />}
                                        >
                                            삭제 실행
                                        </Button>
                                        <button
                                            onClick={() => { setDeleteConfirm(false); setDeleteErr(null); }}
                                            disabled={deleting}
                                            className="px-4 py-2 bg-slate-700 hover:bg-slate-600 disabled:opacity-50 rounded-xl text-sm text-slate-300 transition-colors"
                                        >
                                            취소
                                        </button>
                                    </div>
                                </div>
                            )}
                        </section>
                    </div>

                    {/* 우측: 멤버 설정 */}
                    <div>
                        {memberListPanel}
                    </div>
                </div>
            )}

            {/* ── 엔진 설정 (관리자 전용, 진행 중 세션에서도 변경 가능) ─────────── */}
            {activeTab === 'engine' && (
            <section className="bg-slate-800/60 border border-slate-700/40 rounded-2xl p-6 space-y-4">
                <h2 className="text-sm font-bold text-white flex items-center gap-2">
                    <Activity size={14} className="text-indigo-400" />
                    엔진 설정
                </h2>
                <p className="text-xs text-slate-500 ko-normal">
                    관리자만 변경할 수 있으며, 저장 즉시 이후 경기부터 적용됩니다.
                </p>

                <div className="space-y-2">
                    <label
                        className={`flex items-center gap-3 px-3 py-2 rounded-xl cursor-pointer transition-colors ${
                            injuriesEnabled ? 'bg-indigo-600/20 border border-indigo-600/50' : 'bg-slate-900/60 border border-transparent hover:border-slate-600'
                        }`}
                    >
                        <input
                            type="checkbox"
                            checked={injuriesEnabled}
                            disabled={isPersonalDraft}
                            onChange={e => setInjuriesEnabled(e.target.checked)}
                            className="w-4 h-4 rounded accent-indigo-500 cursor-pointer disabled:cursor-not-allowed disabled:opacity-50"
                        />
                        <div className="flex-1 min-w-0">
                            <span className={`text-xs font-bold ${injuriesEnabled ? 'text-white' : 'text-slate-400'}`}>부상 시스템</span>
                            <span className="ml-2 text-xs text-slate-500 ko-normal">
                                {isPersonalDraft ? '개인 팩 드래프트 토너먼트에서는 항상 꺼져 있습니다' : '경기 중 부상 발생 활성화'}
                            </span>
                        </div>
                    </label>

                    <div className="pl-1 space-y-2">
                        <div className="flex items-center justify-between px-1">
                            <span className="text-xs font-bold text-slate-300">부상 빈도 배율</span>
                            <input
                                type="number"
                                min={0}
                                max={2}
                                step={0.1}
                                value={injuryFrequency}
                                onChange={e => setInjuryFrequency(Math.min(2, Math.max(0, Number(e.target.value) || 0)))}
                                className="w-16 bg-slate-800 border border-slate-700 rounded-lg px-2 py-1 text-sm text-white text-center focus:outline-none focus:border-indigo-500"
                            />
                        </div>
                        <div className="flex items-center justify-between px-1">
                            <span className="text-xs font-bold text-slate-300">중대 부상 비율</span>
                            <input
                                type="number"
                                min={0}
                                max={2}
                                step={0.1}
                                value={majorInjuryFrequency}
                                onChange={e => setMajorInjuryFrequency(Math.min(2, Math.max(0, Number(e.target.value) || 0)))}
                                className="w-16 bg-slate-800 border border-slate-700 rounded-lg px-2 py-1 text-sm text-white text-center focus:outline-none focus:border-indigo-500"
                            />
                        </div>
                        <p className="text-[11px] text-slate-600 ko-normal px-1">
                            부상 빈도는 전체 부상 발생 확률(1.0=기본), 중대 부상 비율은 그중 Major/Season-Ending
                            비중(1.0=기본, 0=전부 경미한 부상)을 조절합니다.
                        </p>
                    </div>

                    <label
                        className={`flex items-center gap-3 px-3 py-2 rounded-xl cursor-pointer transition-colors ${
                            suspensionsEnabled ? 'bg-indigo-600/20 border border-indigo-600/50' : 'bg-slate-900/60 border border-transparent hover:border-slate-600'
                        }`}
                    >
                        <input
                            type="checkbox"
                            checked={suspensionsEnabled}
                            onChange={e => setSuspensionsEnabled(e.target.checked)}
                            className="w-4 h-4 rounded accent-indigo-500 cursor-pointer"
                        />
                        <div className="flex-1 min-w-0">
                            <span className={`text-xs font-bold ${suspensionsEnabled ? 'text-white' : 'text-slate-400'}`}>출장정지 시스템</span>
                            <span className="ml-2 text-xs text-slate-500 ko-normal">경기 중 다혈질 선수의 싸움/출장정지 이벤트 활성화</span>
                        </div>
                    </label>

                    <div className="pl-1">
                        <div className="flex items-center justify-between px-1">
                            <span className="text-xs font-bold text-slate-300">출장정지 빈도 배율</span>
                            <input
                                type="number"
                                min={0}
                                max={3}
                                step={0.1}
                                value={suspensionFrequency}
                                onChange={e => setSuspensionFrequency(Math.min(3, Math.max(0, Number(e.target.value) || 0)))}
                                className="w-16 bg-slate-800 border border-slate-700 rounded-lg px-2 py-1 text-sm text-white text-center focus:outline-none focus:border-indigo-500"
                            />
                        </div>
                    </div>

                    <label
                        className={`flex items-center gap-3 px-3 py-2 rounded-xl cursor-pointer transition-colors ${
                            garbageTimeEnabled ? 'bg-indigo-600/20 border border-indigo-600/50' : 'bg-slate-900/60 border border-transparent hover:border-slate-600'
                        }`}
                    >
                        <input
                            type="checkbox"
                            checked={garbageTimeEnabled}
                            onChange={e => setGarbageTimeEnabled(e.target.checked)}
                            className="w-4 h-4 rounded accent-indigo-500 cursor-pointer"
                        />
                        <div className="flex-1 min-w-0">
                            <span className={`text-xs font-bold ${garbageTimeEnabled ? 'text-white' : 'text-slate-400'}`}>가비지타임 자동 벤치</span>
                            <span className="ml-2 text-xs text-slate-500 ko-normal">Q4 대량 점수차 시 주전 자동 벤치 및 후보 투입</span>
                        </div>
                    </label>

                    {/* [2026-10-26] 연장전 — 리그 칼럼(overtime_enabled), 다음 경기부터 적용 */}
                    <label
                        className={`flex items-center gap-3 px-3 py-2 rounded-xl cursor-pointer transition-colors ${
                            overtimeEnabled ? 'bg-indigo-600/20 border border-indigo-600/50' : 'bg-slate-900/60 border border-transparent hover:border-slate-600'
                        }`}
                    >
                        <input
                            type="checkbox"
                            checked={overtimeEnabled}
                            onChange={e => setOvertimeEnabled(e.target.checked)}
                            className="w-4 h-4 rounded accent-indigo-500 cursor-pointer"
                        />
                        <div className="flex-1 min-w-0">
                            <span className={`text-xs font-bold ${overtimeEnabled ? 'text-white' : 'text-slate-400'}`}>연장전</span>
                            <span className="ml-2 text-xs text-slate-500 ko-normal">4쿼터 동점 시 5분 연장(최대 2회, 그래도 동점이면 결승 공격). 경기 시작·연장은 점프볼로 시작하고, 연장 경기는 결과가 연장 길이만큼 늦게 공개됩니다. 다음 경기부터 적용</span>
                        </div>
                    </label>

                    {/* [2026-11-08] 시대별 플레이타입 기본 비율 — 다음 경기부터 적용 */}
                    <div className="flex items-center justify-between px-1">
                        <span className="text-xs font-bold text-slate-300">플레이타입 시대</span>
                        <select
                            value={playTypeEra}
                            onChange={e => setPlayTypeEra(resolvePlayTypeEra(e.target.value))}
                            className="bg-slate-800 border border-slate-700 rounded-lg px-2 py-1 text-xs text-white focus:outline-none focus:border-indigo-500"
                        >
                            {PLAY_TYPE_ERAS.map(era => (
                                <option key={era} value={era}>{PLAY_TYPE_ERA_LABELS[era]}</option>
                            ))}
                        </select>
                    </div>

                    {/* [2026-11-17] 방 단위 엔진 프로필 — 전역 어드민만, 다음 경기부터 적용 */}
                    {isGlobalAdmin && (
                    <div className="flex items-center justify-between px-1">
                        <span className="text-xs font-bold text-slate-300">엔진 프로필</span>
                        <select
                            value={engineProfile}
                            onChange={e => setEngineProfile(storedEngineProfile(e.target.value))}
                            className="bg-slate-800 border border-slate-700 rounded-lg px-2 py-1 text-xs text-white focus:outline-none focus:border-indigo-500"
                        >
                            {ENGINE_PROFILES.map(p => (
                                <option key={p} value={p}>{ENGINE_PROFILE_LABELS[p]}</option>
                            ))}
                        </select>
                    </div>
                    )}

                    {/* [2026-11-17] 정규화는 배포 엔진 보관본으로 도는 방에만 있다 — 지금 엔진으로 도는 방이면 숨김 */}
                    {runsSnapshotEngine && (
                    <div>
                        <div className="flex items-center justify-between px-1">
                            <span className="text-xs font-bold text-slate-300">리그 상대 정규화 강도</span>
                            <input
                                type="number"
                                min={0}
                                max={5}
                                step={1}
                                value={normalizationLevel}
                                onChange={e => setNormalizationLevel(Math.min(5, Math.max(0, Math.round(Number(e.target.value) || 0))))}
                                className="w-16 bg-slate-800 border border-slate-700 rounded-lg px-2 py-1 text-sm text-white text-center focus:outline-none focus:border-indigo-500"
                            />
                        </div>
                        <p className="text-[11px] text-slate-600 ko-normal mt-1 px-1">
                            0이면 정규화가 완전히 꺼집니다. 올타임 등 고OVR 드래프트 풀에서 득점이 비현실적으로 치솟는 걸 억제하는 기능이며, 1~5로 갈수록 표준 NBA 수준으로 강하게 압축됩니다.
                        </p>
                    </div>
                    )}

                    {/* 체력 회복/백투백 (docs/plan/multiplayer-fatigue.md 3-6) */}
                    <div className="pl-1 space-y-2">
                        <div className="flex items-center justify-between px-1">
                            <span className="text-xs font-bold text-slate-300">경기 후 하룻밤 회복률 (%)</span>
                            <input
                                type="number"
                                min={OVERNIGHT_PCT_RANGE.min}
                                max={OVERNIGHT_PCT_RANGE.max}
                                step={5}
                                value={overnightRecoveryPct}
                                onChange={e => setOvernightRecoveryPct(Math.round(Number(e.target.value) || 0))}
                                onBlur={() => setOvernightRecoveryPct(v => Math.min(OVERNIGHT_PCT_RANGE.max, Math.max(OVERNIGHT_PCT_RANGE.min, v)))}
                                className="w-16 bg-slate-800 border border-slate-700 rounded-lg px-2 py-1 text-sm text-white text-center focus:outline-none focus:border-indigo-500"
                            />
                        </div>
                        <div className="flex items-center justify-between px-1">
                            <span className="text-xs font-bold text-slate-300">휴식일 회복률 (%)</span>
                            <input
                                type="number"
                                min={REST_DAY_PCT_RANGE.min}
                                max={REST_DAY_PCT_RANGE.max}
                                step={5}
                                value={restDayRecoveryPct}
                                onChange={e => setRestDayRecoveryPct(Math.round(Number(e.target.value) || 0))}
                                onBlur={() => setRestDayRecoveryPct(v => Math.min(REST_DAY_PCT_RANGE.max, Math.max(REST_DAY_PCT_RANGE.min, v)))}
                                className="w-16 bg-slate-800 border border-slate-700 rounded-lg px-2 py-1 text-sm text-white text-center focus:outline-none focus:border-indigo-500"
                            />
                        </div>
                        <div className="flex items-center justify-between px-1">
                            <span className="text-xs font-bold text-slate-300">백투백 체력 소모 배율</span>
                            <input
                                type="number"
                                min={B2B_RANGE.min}
                                max={B2B_RANGE.max}
                                step={B2B_RANGE.step}
                                value={b2bMultiplier}
                                onChange={e => setB2bMultiplier(Math.round((Number(e.target.value) || 0) * 100) / 100)}
                                onBlur={() => setB2bMultiplier(v => Math.min(B2B_RANGE.max, Math.max(B2B_RANGE.min, v)))}
                                className="w-16 bg-slate-800 border border-slate-700 rounded-lg px-2 py-1 text-sm text-white text-center focus:outline-none focus:border-indigo-500"
                            />
                        </div>
                        <div className="flex items-center justify-between px-1">
                            <span className="text-xs font-bold text-slate-300">경기 중 체력 소모 계수</span>
                            <input
                                type="number"
                                min={DRAIN_RANGE.min}
                                max={DRAIN_RANGE.max}
                                step={DRAIN_RANGE.step}
                                value={drainMultiplier}
                                onChange={e => setDrainMultiplier(Math.round((Number(e.target.value) || 0) * 100) / 100)}
                                onBlur={() => setDrainMultiplier(v => Math.min(DRAIN_RANGE.max, Math.max(DRAIN_RANGE.min, v)))}
                                className="w-16 bg-slate-800 border border-slate-700 rounded-lg px-2 py-1 text-sm text-white text-center focus:outline-none focus:border-indigo-500"
                            />
                        </div>
                        <p className="text-[11px] text-slate-600 ko-normal px-1">
                            경기 사이 체력 회복 속도를 조절합니다. 가상 날짜가 바뀔 때마다, 그날 뛴 선수는 부족한 체력의 하룻밤 회복률만큼,
                            쉰 선수는 휴식일 회복률만큼 회복합니다(지구력·내구도가 높을수록 더 회복). 백투백 배율은 전날에도 경기한 팀의
                            경기 중 체력 소모를 늘립니다(1.0 = 페널티 없음).
                            체력 소모 계수는 모든 선수의 경기 중 체력 소모에 곱해집니다(1.0 = 기본, 낮을수록 덜 지치고 높을수록 빨리 지침, 이후 경기부터 적용).
                            기본값 {keepToRecoveryPct(MULTI_FATIGUE_DEFAULTS.fatigueOvernightKeep)}% /
                            {' '}{keepToRecoveryPct(MULTI_FATIGUE_DEFAULTS.fatigueRestDayKeep)}% / ×{MULTI_FATIGUE_DEFAULTS.fatigueB2BMultiplier} / ×{MULTI_FATIGUE_DEFAULTS.fatigueDrainMultiplier}.
                        </p>
                    </div>
                </div>
            </section>
            )}

            {/* ── 트레이드 설정 (관리자 전용, 진행 중 세션에서도 변경 가능) ─────── */}
            {activeTab === 'trade' && (
            <section className="bg-slate-800/60 border border-slate-700/40 rounded-2xl p-6 space-y-4">
                <h2 className="text-sm font-bold text-white flex items-center gap-2">
                    <ArrowLeftRight size={14} className="text-amber-400" />
                    트레이드 설정
                </h2>
                <p className="text-xs text-slate-500 ko-normal">
                    CPU 트레이드 엔진의 판단 기준을 조절합니다. 저장 즉시 이후 트레이드 평가부터 적용됩니다.
                </p>

                <div>
                    <div className="flex items-center justify-between px-1">
                        <span className="text-xs font-bold text-slate-300">트레이드 수락 기준</span>
                        <input
                            type="number"
                            min={0.70}
                            max={1.20}
                            step={0.05}
                            value={tradeMinValueRatio}
                            onChange={e => setTradeMinValueRatio(Math.min(1.20, Math.max(0.70, Number(e.target.value) || 0)))}
                            className="w-20 bg-slate-800 border border-slate-700 rounded-lg px-2 py-1 text-sm text-white text-center focus:outline-none focus:border-amber-500"
                        />
                    </div>
                    <p className="text-[11px] text-slate-600 ko-normal mt-1 px-1">
                        상대 팀 자산 대비 최소 가치 비율(0.70~1.20, 기본 0.95). 낮을수록 CPU가 트레이드를 쉽게 수락합니다.
                    </p>
                </div>

                <div>
                    <div className="flex items-center justify-between px-1">
                        <span className="text-xs font-bold text-slate-300">CPU 트레이드 확률</span>
                        <input
                            type="number"
                            min={0}
                            max={0.5}
                            step={0.05}
                            value={cpuTradeBaseProbability}
                            onChange={e => setCpuTradeBaseProbability(Math.min(0.5, Math.max(0, Number(e.target.value) || 0)))}
                            className="w-20 bg-slate-800 border border-slate-700 rounded-lg px-2 py-1 text-sm text-white text-center focus:outline-none focus:border-amber-500"
                        />
                    </div>
                    <p className="text-[11px] text-slate-600 ko-normal mt-1 px-1">
                        CPU 팀 간 일일 트레이드 발생 기본 확률(0~0.5, 기본 0.15).
                    </p>
                </div>

                {(() => {
                    const bounds = getTradeDeadlineBounds((league as any).virtual_season_year ?? new Date().getFullYear());
                    return (
                        <div>
                            <div className={`flex items-center gap-3 px-3 py-2 rounded-xl transition-colors ${
                                tradeDeadlineEnabled ? 'bg-amber-600/20 border border-amber-600/50' : 'bg-slate-900/60 border border-transparent'
                            }`}>
                                <input
                                    type="checkbox"
                                    checked={tradeDeadlineEnabled}
                                    onChange={e => setTradeDeadlineEnabled(e.target.checked)}
                                    className="w-4 h-4 rounded accent-amber-500 cursor-pointer"
                                />
                                <span className={`text-xs font-bold flex-1 ${tradeDeadlineEnabled ? 'text-white' : 'text-slate-400'}`}>트레이드 데드라인</span>
                                <input
                                    type="date"
                                    value={tradeDeadlineDate}
                                    min={bounds.min}
                                    max={bounds.max}
                                    disabled={!tradeDeadlineEnabled}
                                    onChange={e => setTradeDeadlineDate(clampTradeDeadline(e.target.value, bounds))}
                                    className="bg-slate-800 border border-slate-700 rounded-lg px-2 py-1 text-sm text-white focus:outline-none focus:border-amber-500 disabled:opacity-50"
                                />
                            </div>
                            <p className="text-[11px] text-slate-600 ko-normal mt-1 px-1">
                                켜져 있으면 이 날짜(가상 시즌 캘린더 기준)가 지날 때 새 트레이드 제안을 보내거나 대기 중인 제안을 수락할 수 없습니다. 끄면 시즌 내내 트레이드가 무제한입니다.
                                기본값은 {bounds.default}(2월 둘째 주 목요일)이며, 이보다 늦출 수는 없고 최대 한 달 전({bounds.min})까지만 앞당길 수 있습니다.
                            </p>
                        </div>
                    );
                })()}

                <div>
                    <div className={`flex items-center gap-3 px-3 py-2 rounded-xl transition-colors ${
                        tradeSalaryMatchingEnabled ? 'bg-amber-600/20 border border-amber-600/50' : 'bg-slate-900/60 border border-transparent'
                    }`}>
                        <input
                            type="checkbox"
                            checked={tradeSalaryMatchingEnabled}
                            onChange={e => setTradeSalaryMatchingEnabled(e.target.checked)}
                            className="w-4 h-4 rounded accent-amber-500 cursor-pointer"
                        />
                        <span className={`text-xs font-bold flex-1 ${tradeSalaryMatchingEnabled ? 'text-white' : 'text-slate-400'}`}>샐러리 매칭 강제</span>
                    </div>
                    <p className="text-[11px] text-slate-600 ko-normal mt-1 px-1">
                        켜져 있으면 트레이드 수락 시 CBA 캡/에이프런 구간별 샐러리 매칭 규칙(캡 이하 팀은 자유,
                        캡~1차 에이프런은 송신액 기준 3단계, 1차 에이프런 이상은 100% 매칭, 2차 에이프런 이상은
                        추가로 다수 선수 합산 매칭 금지)을 강제합니다. 끄면 샐러리캡(위 "샐러리캡 설정" 탭)은
                        추적하되 트레이드 자체는 제한 없이 자유롭게 진행됩니다.
                    </p>
                </div>
            </section>
            )}

            {/* ── 어드민 트레이드 (트레이드 설정 블록 하단, 2026-10-06) ─────────── */}
            {activeTab === 'trade' && <AdminTradeBlock />}

            {/* ── 재정 설정 (준비 중) ──────────────────────────────────────────── */}
            {activeTab === 'finance' && (
            <section className="bg-slate-800/60 border border-slate-700/40 rounded-2xl p-6 space-y-3">
                <h2 className="text-sm font-bold text-white flex items-center gap-2">
                    <Wallet size={14} className="text-emerald-400" />
                    재정 설정
                </h2>
                <p className="text-xs text-slate-500 ko-normal leading-relaxed">
                    리그 단위 재정 파라미터(예산 난이도, 출석·머천다이즈 수익 배율 등)는 아직 설정 화면에 노출되지 않았습니다.
                    현재 재정 엔진은 팀별로 자동 계산되며, 세션 단위 커스터마이징은 준비 중입니다.
                </p>
            </section>
            )}

            {/* ── 샐러리캡 설정 (관리자 전용, 진행 중 세션에서도 변경 가능) ─────────── */}
            {activeTab === 'cap' && (
            <section className="bg-slate-800/60 border border-slate-700/40 rounded-2xl p-6 space-y-4">
                <h2 className="text-sm font-bold text-white flex items-center gap-2">
                    <DollarSign size={14} className="text-emerald-400" />
                    샐러리캡 설정
                </h2>
                <p className="text-xs text-slate-500 ko-normal">
                    마스터 스위치를 끄면 세부 항목과 무관하게 캡 전체가 비활성화됩니다. 현재는 값 저장만 하며, 트레이드 로직에는 아직 강제 적용되지 않습니다.
                </p>

                <label
                    className={`flex items-center gap-3 px-3 py-2 rounded-xl cursor-pointer transition-colors ${
                        capEnabled ? 'bg-emerald-600/20 border border-emerald-600/50' : 'bg-slate-900/60 border border-transparent hover:border-slate-600'
                    }`}
                >
                    <input
                        type="checkbox"
                        checked={capEnabled}
                        onChange={e => setCapEnabled(e.target.checked)}
                        className="w-4 h-4 rounded accent-emerald-500 cursor-pointer"
                    />
                    <div className="flex-1 min-w-0">
                        <span className={`text-xs font-bold ${capEnabled ? 'text-white' : 'text-slate-400'}`}>샐러리캡 활성화</span>
                        <span className="ml-2 text-xs text-slate-500 ko-normal">전체 마스터 스위치</span>
                    </div>
                </label>

                <label
                    className={`flex items-center gap-3 px-3 py-2 rounded-xl cursor-pointer transition-colors ${
                        cbaRulesEnabled ? 'bg-emerald-600/20 border border-emerald-600/50' : 'bg-slate-900/60 border border-transparent hover:border-slate-600'
                    }`}
                >
                    <input
                        type="checkbox"
                        checked={cbaRulesEnabled}
                        onChange={e => setCbaRulesEnabled(e.target.checked)}
                        className="w-4 h-4 rounded accent-emerald-500 cursor-pointer"
                    />
                    <div className="flex-1 min-w-0">
                        <span className={`text-xs font-bold ${cbaRulesEnabled ? 'text-white' : 'text-slate-400'}`}>CBA 규정 활성화</span>
                        <span className="ml-2 text-xs text-slate-500 ko-normal">
                            버드권한 · RFA/QO · 루키스케일 구조 등 — 켜면 FA 영입 시 즉시 사인 대신 연봉 협상 화면을 거치게 됨(구현 예정)
                        </span>
                    </div>
                </label>

                {/* [2026-09-22] 드래프트 계약 생성 규칙 — 드래프트 시작 후엔 읽기 전용 */}
                <div className="rounded-xl bg-slate-900/40 border border-slate-700/40 p-3">
                    {!contractSettingsEditable && (
                        <InlineNotice tone="info" className="mb-2">드래프트가 시작된 뒤에는 계약 생성 규칙을 바꿀 수 없습니다(이미 풀/계약에 반영됨).</InlineNotice>
                    )}
                    <DraftSalaryScaleSettings
                        contractMode={contractMode}
                        onContractModeChange={setContractMode}
                        scale={draftSalaryScale}
                        onScaleChange={setDraftSalaryScale}
                        totalRounds={totalRounds}
                        teamCount={maxTeams}
                        salaryCap={salaryCapAmount}
                        taxPct={luxuryTaxAmount / salaryCapAmount * 100}
                        apron1Pct={apron1Amount / salaryCapAmount * 100}
                        apron2Pct={apron2Amount / salaryCapAmount * 100}
                        readOnly={!contractSettingsEditable}
                        draftYearMin={draftYearMin}
                    />
                </div>

                <div className={`space-y-2 ${capEnabled ? '' : 'opacity-40 pointer-events-none'}`}>
                    <div className="flex items-center justify-between px-3 py-2 rounded-xl bg-slate-900/60 border border-transparent">
                        <span className="text-xs font-bold text-slate-300">캡 금액</span>
                        <div className="flex items-center gap-2">
                            <span className="text-xs text-slate-500">$</span>
                            <input
                                type="number"
                                min={0}
                                step={1_000_000}
                                value={salaryCapAmount}
                                onChange={e => setSalaryCapAmount(Math.max(0, Math.round(Number(e.target.value) || 0)))}
                                className="w-28 bg-slate-800 border border-slate-700 rounded-lg px-2 py-1 text-sm text-white text-right focus:outline-none focus:border-emerald-500"
                            />
                        </div>
                    </div>

                    <div className={`flex items-center gap-3 px-3 py-2 rounded-xl transition-colors ${
                        luxuryTaxEnabled ? 'bg-emerald-600/20 border border-emerald-600/50' : 'bg-slate-900/60 border border-transparent'
                    }`}>
                        <input
                            type="checkbox"
                            checked={luxuryTaxEnabled}
                            onChange={e => setLuxuryTaxEnabled(e.target.checked)}
                            className="w-4 h-4 rounded accent-emerald-500 cursor-pointer"
                        />
                        <span className={`text-xs font-bold flex-1 ${luxuryTaxEnabled ? 'text-white' : 'text-slate-400'}`}>사치세</span>
                        <div className="flex items-center gap-2">
                            <span className="text-xs text-slate-500">$</span>
                            <input
                                type="number"
                                min={0}
                                step={1_000_000}
                                value={luxuryTaxAmount}
                                onChange={e => setLuxuryTaxAmount(Math.max(0, Math.round(Number(e.target.value) || 0)))}
                                className="w-28 bg-slate-800 border border-slate-700 rounded-lg px-2 py-1 text-sm text-white text-right focus:outline-none focus:border-emerald-500"
                            />
                        </div>
                    </div>

                    <div className={`flex items-center gap-3 px-3 py-2 rounded-xl transition-colors ${
                        apron1Enabled ? 'bg-emerald-600/20 border border-emerald-600/50' : 'bg-slate-900/60 border border-transparent'
                    }`}>
                        <input
                            type="checkbox"
                            checked={apron1Enabled}
                            onChange={e => setApron1Enabled(e.target.checked)}
                            className="w-4 h-4 rounded accent-emerald-500 cursor-pointer"
                        />
                        <span className={`text-xs font-bold flex-1 ${apron1Enabled ? 'text-white' : 'text-slate-400'}`}>1차 에이프런</span>
                        <div className="flex items-center gap-2">
                            <span className="text-xs text-slate-500">$</span>
                            <input
                                type="number"
                                min={0}
                                step={1_000_000}
                                value={apron1Amount}
                                onChange={e => setApron1Amount(Math.max(0, Math.round(Number(e.target.value) || 0)))}
                                className="w-28 bg-slate-800 border border-slate-700 rounded-lg px-2 py-1 text-sm text-white text-right focus:outline-none focus:border-emerald-500"
                            />
                        </div>
                    </div>

                    <div className={`flex items-center gap-3 px-3 py-2 rounded-xl transition-colors ${
                        apron2Enabled ? 'bg-emerald-600/20 border border-emerald-600/50' : 'bg-slate-900/60 border border-transparent'
                    }`}>
                        <input
                            type="checkbox"
                            checked={apron2Enabled}
                            onChange={e => setApron2Enabled(e.target.checked)}
                            className="w-4 h-4 rounded accent-emerald-500 cursor-pointer"
                        />
                        <span className={`text-xs font-bold flex-1 ${apron2Enabled ? 'text-white' : 'text-slate-400'}`}>2차 에이프런</span>
                        <div className="flex items-center gap-2">
                            <span className="text-xs text-slate-500">$</span>
                            <input
                                type="number"
                                min={0}
                                step={1_000_000}
                                value={apron2Amount}
                                onChange={e => setApron2Amount(Math.max(0, Math.round(Number(e.target.value) || 0)))}
                                className="w-28 bg-slate-800 border border-slate-700 rounded-lg px-2 py-1 text-sm text-white text-right focus:outline-none focus:border-emerald-500"
                            />
                        </div>
                    </div>

                    <div className={`flex items-center gap-3 px-3 py-2 rounded-xl transition-colors ${
                        salaryFloorEnabled ? 'bg-emerald-600/20 border border-emerald-600/50' : 'bg-slate-900/60 border border-transparent'
                    }`}>
                        <input
                            type="checkbox"
                            checked={salaryFloorEnabled}
                            onChange={e => setSalaryFloorEnabled(e.target.checked)}
                            className="w-4 h-4 rounded accent-emerald-500 cursor-pointer"
                        />
                        <span className={`text-xs font-bold flex-1 ${salaryFloorEnabled ? 'text-white' : 'text-slate-400'}`}>샐러리 플로어</span>
                        <div className="flex items-center gap-2">
                            <span className="text-xs text-slate-500">$</span>
                            <input
                                type="number"
                                min={0}
                                step={1_000_000}
                                value={salaryFloorAmount}
                                onChange={e => setSalaryFloorAmount(Math.max(0, Math.round(Number(e.target.value) || 0)))}
                                className="w-28 bg-slate-800 border border-slate-700 rounded-lg px-2 py-1 text-sm text-white text-right focus:outline-none focus:border-emerald-500"
                            />
                        </div>
                    </div>

                    <div className="flex items-center gap-3 px-3 py-2 rounded-xl bg-slate-900/60 border border-transparent">
                        <TrendingUp size={14} className="text-emerald-400 shrink-0" />
                        <span className="text-xs font-bold flex-1 text-slate-300">연간 캡 증가율</span>
                        <span className="text-[11px] text-slate-500 ko-normal">{CAP_GROWTH_RATE_MIN}~{CAP_GROWTH_RATE_MAX}%</span>
                        <div className="flex items-center gap-2">
                            <input
                                type="number"
                                min={CAP_GROWTH_RATE_MIN}
                                max={CAP_GROWTH_RATE_MAX}
                                step={0.1}
                                value={capGrowthRate}
                                onChange={e => {
                                    const raw = Number(e.target.value) || 0;
                                    setCapGrowthRate(Math.min(CAP_GROWTH_RATE_MAX, Math.max(CAP_GROWTH_RATE_MIN, raw)));
                                }}
                                className="w-20 bg-slate-800 border border-slate-700 rounded-lg px-2 py-1 text-sm text-white text-right focus:outline-none focus:border-emerald-500"
                            />
                            <span className="text-xs text-slate-500">%</span>
                        </div>
                    </div>

                    {/* [2026-09-18] Two-Way 계약을 끈 리그(로스터 탭)는 데드라인도 의미가 없어 숨긴다. */}
                    {twoWayEnabled && cbaRulesEnabled && (
                    <div>
                        <div className="flex items-center gap-3 px-3 py-2 rounded-xl bg-slate-900/60 border border-transparent">
                            <CalendarDays size={14} className="text-emerald-400 shrink-0" />
                            <span className="text-xs font-bold flex-1 text-slate-300">Two-Way 계약 데드라인</span>
                            <input
                                type="date"
                                value={twoWayDeadlineDate}
                                min={league.season_start_date ?? undefined}
                                max={league.season_end_date ?? undefined}
                                onChange={e => setTwoWayDeadlineDate(e.target.value)}
                                className="bg-slate-800 border border-slate-700 rounded-lg px-2 py-1 text-sm text-white focus:outline-none focus:border-emerald-500"
                            />
                        </div>
                        <p className="text-[11px] text-slate-600 ko-normal mt-1 px-1">
                            이 날짜(가상 시즌 캘린더 기준)까지 Two-Way 계약을 정규 계약으로 전환해야
                            합니다. 기본값은 3월 4일이며, 비워두면 데드라인 없음으로 취급됩니다.
                        </p>
                    </div>
                    )}
                </div>

                <div>
                    <button
                        onClick={handleResetCapDefaults}
                        disabled={savingCap}
                        className="flex items-center gap-2 px-4 py-2 bg-slate-700 hover:bg-slate-600 disabled:opacity-50 rounded-xl text-sm font-bold text-slate-300 transition-colors"
                    >
                        <RotateCcw size={13} />
                        기본값으로 복원
                    </button>
                </div>

                {capEnabled && capProjection && (
                    <div className="pt-4 border-t border-slate-700/40">
                        <h3 className="text-xs font-bold text-slate-300 mb-1 flex items-center gap-2">
                            <TrendingUp size={13} className="text-emerald-400" />
                            향후 10년 캡 전망 (연 {capGrowthRate}% 복리 가정)
                        </h3>
                        <p className="text-[11px] text-slate-500 ko-normal mb-2">
                            현재 입력된 금액을 기준으로 계산한 참고용 전망이며, 시즌이 실제로 진행되어도 자동으로 반영되지 않습니다. 매 시즌 위 금액을 직접 조정 후 저장해야 합니다.
                        </p>
                        <div className="overflow-x-auto">
                            <table className="w-full text-xs">
                                <thead>
                                    <tr className="text-slate-400 border-b border-slate-800">
                                        <th className="text-left py-1.5 pr-2 font-normal">시즌</th>
                                        <th className="text-right py-1.5 px-2 font-normal">캡</th>
                                        <th className="text-right py-1.5 px-2 font-normal">플로어</th>
                                        <th className="text-right py-1.5 px-2 font-normal">사치세</th>
                                        <th className="text-right py-1.5 px-2 font-normal">1차 에이프런</th>
                                        <th className="text-right py-1.5 pl-2 font-normal">2차 에이프런</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {capProjection.map((row, i) => (
                                        <tr key={row.season} className={i === 0 ? 'text-slate-300' : 'text-slate-400'}>
                                            <td className="py-1 pr-2">{row.season}</td>
                                            <td className="py-1 px-2 text-right">${row.cap.toLocaleString()}</td>
                                            <td className="py-1 px-2 text-right">${row.floor.toLocaleString()}</td>
                                            <td className="py-1 px-2 text-right">${row.tax.toLocaleString()}</td>
                                            <td className="py-1 px-2 text-right">${row.apron1.toLocaleString()}</td>
                                            <td className="py-1 pl-2 text-right">${row.apron2.toLocaleString()}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>

                        {minSalaryRows && (
                            <div className="mt-5 pt-4 border-t border-slate-700/40">
                                <div className="flex items-center justify-between mb-2">
                                    <h3 className="text-xs font-bold text-slate-300 flex items-center gap-2">
                                        <DollarSign size={13} className="text-emerald-400" />
                                        YOS(서비스타임)별 미니멈 샐러리
                                    </h3>
                                    <div className="flex items-center gap-2">
                                        <span className="text-[11px] text-slate-500 ko-normal">기준 시즌</span>
                                        <select
                                            value={minSalarySeasonIdx}
                                            onChange={e => setMinSalarySeasonIdx(Number(e.target.value))}
                                            className="bg-slate-800 border border-slate-700 rounded-lg px-2 py-1 text-xs text-white focus:outline-none focus:border-emerald-500"
                                        >
                                            {capProjection.map((row, i) => (
                                                <option key={row.season} value={i}>{row.seasonLabel}</option>
                                            ))}
                                        </select>
                                    </div>
                                </div>
                                <div className="overflow-x-auto">
                                    <table className="w-full text-xs">
                                        <thead>
                                            <tr className="text-slate-400 border-b border-slate-800">
                                                <th className="text-left py-1.5 pr-2 font-normal">YOS</th>
                                                <th className="text-right py-1.5 px-2 font-normal">캡 대비 %</th>
                                                <th className="text-right py-1.5 pl-2 font-normal">미니멈 샐러리</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {minSalaryRows.map(row => (
                                                <tr key={row.label} className="text-slate-400">
                                                    <td className="py-1 pr-2 text-slate-200">{row.label}</td>
                                                    <td className="py-1 px-2 text-right">{row.capPct.toFixed(2)}%</td>
                                                    <td className="py-1 pl-2 text-right">${row.salary.toLocaleString()}</td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                            </div>
                        )}

                        {isMinSalaryScheduleSeason && minSalaryByDateRows && (
                            <div className="mt-5 pt-4 border-t border-slate-700/40">
                                <h3 className="text-xs font-bold text-slate-300 mb-1 flex items-center gap-2">
                                    <CalendarDays size={13} className="text-emerald-400" />
                                    날짜별/연차별 미니멈 샐러리 (일할계산, 2026-27)
                                </h3>
                                <p className="text-[11px] text-slate-500 ko-normal mb-2">
                                    시즌 도중 Minimum Salary Exception 계약을 맺으면 실제 CBA 규정대로 체결일
                                    기준 잔여 일수 비율만큼만 첫 시즌 연봉이 지급됩니다(일할계산/proration).
                                    이 표는 games 테이블에 실제 일정이 확정된 2026-27 시즌을 선택했을 때만
                                    표시되며, 전망 시즌(2027-28 이후)은 아직 일정이 생성되지 않아 계산할 수
                                    없습니다.
                                </p>
                                <div className="overflow-x-auto max-h-[420px] overflow-y-auto">
                                    <table className="w-full text-xs">
                                        <thead>
                                            <tr className="text-slate-400 border-b border-slate-800">
                                                <th className="text-left py-1.5 pr-2 font-normal whitespace-nowrap">체결일</th>
                                                <th className="text-right py-1.5 px-2 font-normal whitespace-nowrap">경과일</th>
                                                <th className="text-right py-1.5 px-2 font-normal whitespace-nowrap">잔여일</th>
                                                <th className="text-right py-1.5 px-2 font-normal whitespace-nowrap">지급 비율</th>
                                                {MIN_SALARY_YOS_TABLE.map(({ label }) => (
                                                    <th key={label} className="text-right py-1.5 px-2 font-normal whitespace-nowrap">{label}</th>
                                                ))}
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {minSalaryByDateRows.map(row => (
                                                <tr key={row.date} className="text-slate-400">
                                                    <td className="py-1 pr-2 text-slate-200 whitespace-nowrap">{row.date}</td>
                                                    <td className="py-1 px-2 text-right whitespace-nowrap">{row.dayNum}일차</td>
                                                    <td className="py-1 px-2 text-right whitespace-nowrap">{row.daysRemaining}일</td>
                                                    <td className="py-1 px-2 text-right whitespace-nowrap">{(row.pct * 100).toFixed(1)}%</td>
                                                    {row.salaries.map((salary, i) => (
                                                        <td key={i} className="py-1 px-2 text-right whitespace-nowrap">${salary.toLocaleString()}</td>
                                                    ))}
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                            </div>
                        )}
                    </div>
                )}
            </section>
            )}

            {/* ── 로스터 설정 ─────────────────────────────────────────────────── */}
            {activeTab === 'roster' && (
                <section className="bg-slate-800/60 border border-slate-700/40 rounded-2xl p-6 space-y-4">
                    <h2 className="text-sm font-bold text-white flex items-center gap-2">
                        <Users size={14} className="text-indigo-400" />
                        로스터
                    </h2>
                    <p className="text-xs text-slate-500 ko-normal">
                        각 팀이 보유할 수 있는 최대 로스터 인원입니다. FA 계약 등 로스터에 선수를
                        추가하는 모든 시점에 이 값을 기준으로 슬롯이 가득 찼는지 확인하며, 가득 찬
                        팀은 방출 등으로 자리를 비우기 전까지 추가 계약을 맺을 수 없습니다.
                    </p>

                    <div>
                        <div className="flex items-center justify-between px-1">
                            <span className="text-xs font-bold text-slate-300">최대 로스터 인원</span>
                            <input
                                type="number"
                                min={MIN_ROSTER_SIZE}
                                max={MAX_ROSTER_SIZE_CAP}
                                step={1}
                                value={maxRosterSize}
                                onChange={e => setMaxRosterSize(Math.min(MAX_ROSTER_SIZE_CAP, Math.max(MIN_ROSTER_SIZE, Math.round(Number(e.target.value) || 0))))}
                                className="w-16 bg-slate-800 border border-slate-700 rounded-lg px-2 py-1 text-sm text-white text-center focus:outline-none focus:border-indigo-500"
                            />
                        </div>
                        <p className="text-[11px] text-slate-600 ko-normal mt-1 px-1">
                            {MIN_ROSTER_SIZE}명(NBA 기본 정원)~{MAX_ROSTER_SIZE_CAP}명 사이에서 정할 수 있습니다.
                        </p>
                    </div>

                    {/* [2026-09-17] CBA 규정이 꺼진 리그는 투웨이 계약 경로 자체가 없으므로(즉시계약
                        RPC만 사용) 슬롯 수 설정도 숨긴다 — 로스터 화면 푸터(MultiRosterView→
                        RosterOverviewGrid showTwoWaySlots)와 같은 기준. 값 자체는 state에 유지돼
                        CBA를 다시 켜면 그대로 복원된다. */}
                    {/* [2026-09-18] Two-Way 계약 사용 스위치 — 끄면 아래 슬롯 설정과 로스터 화면의 슬롯 표시가 사라지고,
                        협상 화면에서 투웨이 유형을 고를 수 없으며 서버(sign_free_agent_negotiated)도 two_way 계약을 거부한다.
                        이미 체결된 투웨이 계약은 그대로 남는다(자동 전환/방출 없음). */}
                    {cbaRulesEnabled && (
                    <label
                        className={`flex items-center gap-3 px-3 py-2 rounded-xl cursor-pointer transition-colors ${
                            twoWayEnabled ? 'bg-indigo-600/20 border border-indigo-600/50' : 'bg-slate-900/60 border border-transparent hover:border-slate-600'
                        }`}
                    >
                        <input
                            type="checkbox"
                            checked={twoWayEnabled}
                            onChange={e => setTwoWayEnabled(e.target.checked)}
                            className="w-4 h-4 rounded accent-indigo-500 cursor-pointer"
                        />
                        <div className="flex-1 min-w-0">
                            <span className={`text-xs font-bold ${twoWayEnabled ? 'text-white' : 'text-slate-400'}`}>Two-Way 계약 사용</span>
                            <span className="ml-2 text-xs text-slate-500 ko-normal">
                                끄면 투웨이 슬롯이 사라지고 새 투웨이 계약을 맺을 수 없습니다. 이미 체결된 투웨이 계약은 유지됩니다.
                            </span>
                        </div>
                    </label>
                    )}
                    {cbaRulesEnabled && twoWayEnabled && (
                    <div>
                        <div className="flex items-center justify-between px-1">
                            <span className="text-xs font-bold text-slate-300">Two-Way 슬롯 수</span>
                            <input
                                type="number"
                                min={MIN_TWO_WAY_SLOTS}
                                max={MAX_TWO_WAY_SLOTS}
                                step={1}
                                value={twoWaySlots}
                                onChange={e => setTwoWaySlots(Math.min(MAX_TWO_WAY_SLOTS, Math.max(MIN_TWO_WAY_SLOTS, Math.round(Number(e.target.value) || 0))))}
                                className="w-16 bg-slate-800 border border-slate-700 rounded-lg px-2 py-1 text-sm text-white text-center focus:outline-none focus:border-indigo-500"
                            />
                        </div>
                        <p className="text-[11px] text-slate-600 ko-normal mt-1 px-1">
                            {MIN_TWO_WAY_SLOTS}명~{MAX_TWO_WAY_SLOTS}명 사이에서 정할 수 있습니다(기본 {DEFAULT_TWO_WAY_SLOTS}명).
                            정규 계약 슬롯(최대 로스터 인원)과 별개로 취급됩니다.
                        </p>
                    </div>
                    )}
                </section>
            )}

            {/* ── 스케줄 설정 ─────────────────────────────────────────────────── */}
            {/* ── 개인 팩 드래프트(토너먼트) — 공유풀 드래프트 섹션 전부를 대체 ────────── */}
            {activeTab === 'draft' && isPersonalDraft && (
                <PersonalDraftSettingsTab league={league} room={room} isInProgress={isInProgress} onSaved={reload} />
            )}

            {activeTab === 'draft' && !isPersonalDraft && !isInProgress && <section className="bg-slate-800/60 border border-slate-700/40 rounded-2xl p-6 space-y-5">
                <h2 className="text-sm font-bold text-white flex items-center gap-2">
                    <CalendarDays size={14} className="text-indigo-400" />
                    스케줄
                </h2>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                        <label className="text-xs text-slate-400 ko-normal block mb-1">드래프트 추첨 일시 (5분 단위)</label>
                        <input
                            type="datetime-local"
                            step="300"
                            value={lotteryAt}
                            onChange={e => setLotteryAt(e.target.value)}
                            className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-indigo-500"
                        />
                    </div>
                    <div>
                        <label className="text-xs text-slate-400 ko-normal block mb-1">드래프트 시작 일시 (5분 단위)</label>
                        <input
                            type="datetime-local"
                            step="300"
                            value={draftAt}
                            onChange={e => setDraftAt(e.target.value)}
                            className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-indigo-500"
                        />
                    </div>
                </div>

                {/* 토너먼트 시작 일시 + 경기 간격 */}
                {league.type === 'tournament' && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div>
                            <label className="text-xs text-slate-400 ko-normal block mb-1">토너먼트 시작 일시</label>
                            <input
                                type="datetime-local"
                                value={tournamentStartAt}
                                onChange={e => setTournamentStartAt(e.target.value)}
                                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-indigo-500"
                            />
                            <p className="text-xs text-slate-600 ko-normal mt-1">
                                첫 경기 시작 시각. 이후 경기는 아래 간격만큼씩 한 경기씩 순서대로 배정됩니다.
                            </p>
                        </div>
                        <div>
                            <label className="text-xs text-slate-400 ko-normal block mb-1">경기 간격 (분) <span className="text-slate-600">15–180</span></label>
                            <input
                                type="number"
                                min={15}
                                max={180}
                                step={5}
                                value={tournamentIntervalMin}
                                onChange={e => setTournamentIntervalMin(Math.min(180, Math.max(15, Number(e.target.value))))}
                                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-indigo-500"
                            />
                            <p className="text-xs text-slate-600 ko-normal mt-1">
                                기본 30분. 경기 리플레이 공개 시간(10분)보다 짧으면 앞 경기 결과가 끝나기 전에 다음 경기가 시작될 수 있어 최소 15분으로 제한합니다.
                            </p>
                        </div>
                    </div>
                )}

                <div className="grid grid-cols-2 gap-4">
                    <div>
                        <label className="text-xs text-slate-400 ko-normal block mb-1">드래프트 라운드 <span className="text-slate-600">10–15</span></label>
                        <input
                            type="number"
                            min={10}
                            max={15}
                            value={totalRounds}
                            onChange={e => setTotalRounds(Math.min(15, Math.max(10, Number(e.target.value))))}
                            className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-indigo-500"
                        />
                    </div>
                    <div>
                        <label className="text-xs text-slate-400 ko-normal block mb-1 flex items-center gap-1">
                            <Clock size={11} />픽 제한 시간(초) <span className="text-slate-600">15–60</span>
                        </label>
                        <input
                            type="number"
                            min={15}
                            max={60}
                            value={pickSec}
                            onChange={e => setPickSec(Math.min(60, Math.max(15, Number(e.target.value))))}
                            className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-indigo-500"
                        />
                    </div>
                    <div>
                        <label className="text-xs text-slate-400 ko-normal block mb-1">
                            오토픽 전환 기준(연속 미스) <span className="text-slate-600">1–5</span>
                        </label>
                        <input
                            type="number"
                            min={1}
                            max={5}
                            value={autoPickAfterMisses}
                            onChange={e => setAutoPickAfterMisses(Math.min(5, Math.max(1, Number(e.target.value))))}
                            className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-indigo-500"
                        />
                        <p className="text-xs text-slate-600 ko-normal mt-1">
                            픽 제한 시간을 이 횟수만큼 연속으로 넘기면 자동으로 오토픽 모드로 전환됩니다.
                        </p>
                    </div>
                </div>

                <DraftPoolSettings
                    ovrMin={draftOvrMin}
                    onOvrMinChange={setDraftOvrMin}
                    ovrMax={draftOvrMax}
                    onOvrMaxChange={setDraftOvrMax}
                    draftYearMin={draftYearMin}
                    onDraftYearMinChange={setDraftYearMin}
                    draftYearMax={draftYearMax}
                    retiredFilter={retiredFilter}
                    onRetiredFilterChange={setRetiredFilter}
                    alltimeOnly={alltimeOnly}
                    onAlltimeOnlyChange={setAlltimeOnly}
                    onDraftYearMaxChange={setDraftYearMax}
                    draftFormat={draftFormat}
                    onDraftFormatChange={setDraftFormat}
                    useCustomOverrides={useCustomOverrides}
                    onUseCustomOverridesChange={setUseCustomOverrides}
                    teamCount={maxTeams}
                    totalRounds={totalRounds}
                    contractMode={contractMode}
                    seasonStartYear={(league as any)?.virtual_season_year ?? new Date().getFullYear()}
                    rookieClassYear={draftYearMax}
                />

                {/* 경기 포맷 — 토너먼트만 */}
                {league.type === 'tournament' && (
                    <div className="space-y-3 pt-3 border-t border-slate-700/40">
                        <div>
                            <label className="text-xs text-slate-400 ko-normal block mb-1.5">경기 포맷 (일반전)</label>
                            <div className="flex gap-2 flex-wrap">
                                {(['best_of_1', 'best_of_3', 'best_of_5', 'best_of_7'] as const).map(f => (
                                    <button
                                        key={f}
                                        onClick={() => setMatchFormat(f)}
                                        className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                                            matchFormat === f ? 'bg-indigo-600 text-white' : 'bg-slate-800 text-slate-400 hover:text-white'
                                        }`}
                                    >
                                        {f === 'best_of_1' ? '단판' : f === 'best_of_3' ? 'Bo3' : f === 'best_of_5' ? 'Bo5' : 'Bo7'}
                                    </button>
                                ))}
                            </div>
                        </div>
                        {league.tournament_format === 'single_elim' && (
                            <div>
                                <label className="text-xs text-slate-400 ko-normal block mb-1.5">경기 포맷 (결승)</label>
                                <div className="flex gap-2 flex-wrap">
                                    {(['best_of_1', 'best_of_3', 'best_of_5', 'best_of_7'] as const).map(f => (
                                        <button
                                            key={f}
                                            onClick={() => setFinalsMatchFormat(f)}
                                            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                                                finalsMatchFormat === f ? 'bg-indigo-600 text-white' : 'bg-slate-800 text-slate-400 hover:text-white'
                                            }`}
                                        >
                                            {f === 'best_of_1' ? '단판' : f === 'best_of_3' ? 'Bo3' : f === 'best_of_5' ? 'Bo5' : 'Bo7'}
                                        </button>
                                    ))}
                                </div>
                                {finalsMatchFormat === matchFormat && (
                                    <p className="text-[11px] text-slate-600 ko-normal mt-1">일반전과 동일 포맷</p>
                                )}
                            </div>
                        )}
                    </div>
                )}
            </section>}

            {/* ── 드래프트 추첨 (수동) ─────────────────────────────────────────── */}
            {activeTab === 'draft' && !isPersonalDraft && !isInProgress && <section className="bg-slate-800/60 border border-slate-700/40 rounded-2xl p-6 space-y-4">
                <h2 className="text-sm font-bold text-white flex items-center gap-2">
                    <Shield size={14} className="text-amber-400" />
                    드래프트 순서 추첨
                </h2>

                {lotteryDone ? (
                    <div className="space-y-3">
                        <p className="text-xs text-emerald-400 ko-normal">추첨 완료. 드래프트 오더가 확정되었습니다.</p>
                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                            {[...leagueTeams]
                                .filter(t => t.draft_order !== null)
                                .sort((a, b) => (a.draft_order ?? 0) - (b.draft_order ?? 0))
                                .map(t => (
                                    <div key={t.id} className="flex items-center gap-2 bg-slate-900/60 rounded-lg px-3 py-2">
                                        <span className="text-xs font-bold text-amber-400 w-5 shrink-0">#{t.draft_order}</span>
                                        <div
                                            className="w-5 h-5 rounded flex items-center justify-center text-[9px] font-black shrink-0"
                                            style={{ backgroundColor: t.color_primary, color: t.color_text ?? getReadableTextColor(t.color_primary) }}
                                        >
                                            {t.team_abbr.slice(0, 2)}
                                        </div>
                                        <span className="text-xs text-slate-300 truncate">{t.team_name}</span>
                                        {!t.is_ai && t.user_id && (
                                            <span className="text-[9px] font-bold text-indigo-400 shrink-0">GM</span>
                                        )}
                                    </div>
                                ))
                            }
                        </div>

                        {league.status === 'recruiting' && (
                            <div className="space-y-2 pt-1">
                                <p className="text-xs text-slate-400 ko-normal">
                                    드래프트 시작 전에 선수 데이터(OVR·능력치 등)나 풀 설정을 수정했다면 눌러서 드래프트 룸에 반영하세요.
                                    접속 중인 참가자 화면도 바로 갱신됩니다.
                                </p>
                                {poolRefreshErr && <InlineNotice tone="danger" size="sm">{poolRefreshErr}</InlineNotice>}
                                {poolRefreshMsg && <InlineNotice tone="success" size="sm">{poolRefreshMsg}</InlineNotice>}
                                <Button
                                    variant="secondary"
                                    shape="xl"
                                    onClick={handleRefreshDraftPool}
                                    isLoading={poolRefreshing}
                                    loadingText="최신화 중…"
                                >
                                    드래프트 룸 데이터 최신화
                                </Button>
                            </div>
                        )}

                        {/* [2026-09-11] 예정 시각(draft_scheduled_at) 전이라도 어드민이 바로
                            드래프트를 시작할 수 있게 — league.status가 여전히 'drafting'으로
                            바뀌기 전(즉 아직 'recruiting')에만 노출. */}
                        {league.status === 'recruiting' && (
                            <div className="space-y-2 pt-1">
                                {draftStartErr && <InlineNotice tone="danger" size="sm">{draftStartErr}</InlineNotice>}
                                <Button
                                    variant="primary"
                                    shape="xl"
                                    onClick={handleStartDraft}
                                    isLoading={draftStarting}
                                    loadingText="시작 중…"
                                >
                                    드래프트 시작
                                </Button>
                            </div>
                        )}
                    </div>
                ) : (
                    <div className="space-y-3">
                        <p className="text-xs text-slate-400 ko-normal">
                            추첨을 실행하면 드래프트 오더가 무작위로 확정됩니다.
                            이후 팀 선점 변경이 불가능합니다.
                        </p>
                        {lotteryErr && <InlineNotice tone="danger" size="sm">{lotteryErr}</InlineNotice>}
                        <Button
                            variant="warning"
                            shape="xl"
                            onClick={handleRunLottery}
                            disabled={league.status !== 'recruiting'}
                            isLoading={lotteryRunning}
                            loadingText="추첨 중…"
                        >
                            드래프트 순서 추첨 시작
                        </Button>
                        {league.status !== 'recruiting' && (
                            <InlineNotice tone="info" size="sm">모집 중 상태에서만 추첨할 수 있습니다.</InlineNotice>
                        )}
                    </div>
                )}
            </section>}

            {/* ── 드래프트 결과 (진행 중/완료 여부와 무관하게 항상 조회 가능) ─────── */}
            {activeTab === 'draft' && !isPersonalDraft && (
                <section className="bg-slate-800/60 border border-slate-700/40 rounded-2xl p-6 space-y-3">
                    <h2 className="text-sm font-bold text-white flex items-center gap-2">
                        <ClipboardList size={14} className="text-emerald-400" />
                        드래프트 결과
                        {draftPicks.length > 0 && (
                            <span className="text-xs font-normal text-slate-500 ml-1">{draftPicks.length}픽</span>
                        )}
                    </h2>

                    {draftPicks.length === 0 ? (
                        <EmptyState title="아직 드래프트 결과가 없습니다." padding="sm" />
                    ) : (() => {
                        // 팀 × 라운드 매트릭스로 재구성 — 팀은 1라운드 픽 순서(pick_index) 기준 정렬.
                        const rounds = Array.from(new Set(draftPicks.map(p => p.round))).sort((a, b) => a - b);
                        const pickByTeamRound = new Map<string, Map<number, DraftPickRow>>();
                        const firstPickIndexByTeam = new Map<string, number>();
                        const teamNameById = new Map<string, string>();
                        for (const p of draftPicks) {
                            if (!pickByTeamRound.has(p.team_id)) pickByTeamRound.set(p.team_id, new Map());
                            pickByTeamRound.get(p.team_id)!.set(p.round, p);
                            teamNameById.set(p.team_id, p.team_name ?? p.team_id);
                            const cur = firstPickIndexByTeam.get(p.team_id);
                            if (cur === undefined || p.pick_index < cur) firstPickIndexByTeam.set(p.team_id, p.pick_index);
                        }
                        const teamIds = Array.from(teamNameById.keys())
                            .sort((a, b) => (firstPickIndexByTeam.get(a)! - firstPickIndexByTeam.get(b)!));

                        return (
                            <div className="overflow-x-auto max-h-[480px] overflow-y-auto">
                                <table className="w-full text-sm">
                                    <thead>
                                        <tr className="border-b border-slate-800">
                                            <th className="px-2 py-2 text-left text-sm font-bold text-slate-400">팀</th>
                                            {rounds.map(r => (
                                                <th key={r} className="px-2 py-2 text-left text-sm font-bold text-slate-400 whitespace-nowrap">{r}R</th>
                                            ))}
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-800">
                                        {teamIds.map(teamId => (
                                            <tr key={teamId}>
                                                <td className="px-2 py-2 text-xs font-bold text-white whitespace-nowrap">{teamNameById.get(teamId)}</td>
                                                {rounds.map(r => {
                                                    const pick = pickByTeamRound.get(teamId)?.get(r);
                                                    return (
                                                        <td key={r} className="px-2 py-2 text-xs text-slate-200 whitespace-nowrap">
                                                            {pick ? `${pick.player_name}(${pick.position},${pick.ovr})` : '—'}
                                                        </td>
                                                    );
                                                })}
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        );
                    })()}
                </section>
            )}

            </div>
        </div>
    );
};

export default LeagueSettingsView;
