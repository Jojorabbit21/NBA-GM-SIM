/**
 * /admin 페이지 "사용자 관리" 탭 전용.
 * profiles 테이블 RLS(본인 행만 SELECT/UPDATE 허용, DELETE 정책 없음)로는 전체 유저
 * 조회·타인 수정·계정 삭제가 불가능해서, 서비스 롤 클라이언트를 쓰는 Fly.io 서버
 * (server/src/index.ts의 /admin/users*)를 거친다. 호출자가 고정 어드민 계정인지는
 * 서버에서 재검증한다.
 */
import { supabase } from '../supabaseClient';
import { FLY_SERVER } from '../multi/leagueService';

export interface AdminUserRow {
    id: string;
    email: string | null;
    nickname: string | null;
    first_name: string | null;
    last_name: string | null;
    birth_year: number | null;
    nationality: string | null;
    avatar_url: string | null;
    created_at: string;
    updated_at: string;
    is_admin: boolean;
}

// is_admin은 이 일반 프로필 편집 경로가 아니라 set_global_admin RPC를 통해서만 바뀐다.
export type AdminUserEditableFields = Omit<AdminUserRow, 'id' | 'created_at' | 'updated_at' | 'is_admin'>;

async function authHeader(): Promise<Record<string, string>> {
    const token = (await supabase.auth.getSession()).data.session?.access_token;
    return token ? { Authorization: `Bearer ${token}` } : {};
}

export const adminListUsers = async (): Promise<{ data: AdminUserRow[]; error: string | null }> => {
    try {
        const res = await fetch(`${FLY_SERVER}/admin/users`, { headers: await authHeader() });
        const data = await res.json().catch(() => ({})) as any;
        if (!res.ok) return { data: [], error: data?.error ?? `HTTP ${res.status}` };
        return { data: data.users as AdminUserRow[], error: null };
    } catch (e: any) {
        return { data: [], error: e?.message ?? '사용자 목록 조회 실패' };
    }
};

export const adminUpdateUser = async (
    userId: string,
    fields: AdminUserEditableFields,
): Promise<{ data: AdminUserRow | null; error: string | null }> => {
    try {
        const res = await fetch(`${FLY_SERVER}/admin/users/update`, {
            method:  'POST',
            headers: { 'Content-Type': 'application/json', ...(await authHeader()) },
            body:    JSON.stringify({ userId, ...fields }),
        });
        const data = await res.json().catch(() => ({})) as any;
        if (!res.ok) return { data: null, error: data?.error ?? `HTTP ${res.status}` };
        return { data: data.user as AdminUserRow, error: null };
    } catch (e: any) {
        return { data: null, error: e?.message ?? '사용자 정보 저장 실패' };
    }
};

export const adminDeleteUser = async (userId: string): Promise<{ error: string | null }> => {
    try {
        const res = await fetch(`${FLY_SERVER}/admin/users/delete`, {
            method:  'POST',
            headers: { 'Content-Type': 'application/json', ...(await authHeader()) },
            body:    JSON.stringify({ userId }),
        });
        const data = await res.json().catch(() => ({})) as any;
        if (!res.ok) return { error: data?.error ?? `HTTP ${res.status}` };
        return { error: null };
    } catch (e: any) {
        return { error: e?.message ?? '사용자 삭제 실패' };
    }
};

// ─── 영구 정지 ────────────────────────────────────────────────────────────────
// [2026-12-09] Fly 서버를 거치지 않고 DB 함수를 직접 부른다(migrations/add_user_permanent_ban.sql).
// 전역 어드민 여부는 함수 안에서 검증한다. 정지 = 로그인·토큰 갱신 차단 + 세션 제거 + 진행 중 리그의 팀을 AI로 전환
// + 차단 목록 등록(같은 이메일 재가입 거부). 해제해도 팀은 돌아오지 않는다.

export interface AdminBanRow {
    user_id: string | null;
    email: string;
    nickname: string | null;
    reason: string | null;
    banned_at: string;
    /** false = 정지 뒤 계정이 삭제됨(차단 목록에만 남아 재가입을 막는 상태) */
    account_exists: boolean;
}

interface BanLeagueRef { league_id: string; name: string; status?: string }
export interface AdminBanResult {
    /** AI 팀으로 전환된 리그 */
    to_ai: BanLeagueRef[];
    /** 참가가 취소된 리그(모집 중) */
    left: BanLeagueRef[];
    /** 드래프트 중이라 손대지 못한 리그 — 리그 관리자가 따로 처리해야 한다 */
    skipped: BanLeagueRef[];
    /** 이 사용자가 관리자인 진행 중 리그 */
    admin_of: BanLeagueRef[];
}

export const adminListBans = async (): Promise<{ data: AdminBanRow[]; error: string | null }> => {
    const { data, error } = await supabase.rpc('admin_list_bans');
    if (error) return { data: [], error: error.message };
    return { data: (data ?? []) as AdminBanRow[], error: null };
};

export const adminBanUser = async (userId: string, reason: string): Promise<{ data: AdminBanResult | null; error: string | null }> => {
    const { data, error } = await supabase.rpc('admin_ban_user', { p_user_id: userId, p_reason: reason });
    if (error) return { data: null, error: error.message };
    return { data: data as AdminBanResult, error: null };
};

export const adminUnbanUser = async (userId: string): Promise<{ error: string | null }> => {
    const { error } = await supabase.rpc('admin_unban_user', { p_user_id: userId });
    return { error: error?.message ?? null };
};

// ─── 의심 계정 (같은 접속 주소를 쓴 계정 쌍) ─────────────────────────────────
// [2026-12-09] DB 가 5분마다 대조해 suspicious_account_cases 에 쌓는다. 전역 관리자 전용 RPC.

export type SuspiciousRisk = 'high' | 'medium' | 'low';
export type SuspiciousStatus = 'pending' | 'cleared' | 'actioned';

export interface SuspiciousSharedRoom {
    room_id: string;
    league: string | null;
    team_a: string | null;
    team_b: string | null;
    /** 두 팀 사이에 성사된 트레이드 수 */
    trades: number;
}

export interface AdminSuspiciousCase {
    id: number;
    risk: SuspiciousRisk;
    status: SuspiciousStatus;
    shared_ip_count: number;
    shared_rooms: SuspiciousSharedRoom[];
    user_a: string;
    email_a: string | null;
    nickname_a: string | null;
    banned_a: boolean;
    user_b: string;
    email_b: string | null;
    nickname_b: string | null;
    banned_b: boolean;
    first_detected_at: string;
    last_detected_at: string;
    note: string | null;
    resolved_at: string | null;
    /** 겹친 주소에서 본 각 계정의 기기(운영체제 + 브라우저). 기록 없으면 null */
    device_a: string | null;
    device_b: string | null;
    /** 브라우저 정보 문자열이 완전히 같음 — 흔한 조합이라 단서일 뿐 증거는 아님 */
    same_device: boolean;
    /** 두 계정이 함께 쓴 접속 주소(최근순) */
    shared_ips: string[];
}

/** status = null 이면 전체 */
export const adminListSuspiciousCases = async (
    status: SuspiciousStatus | null
): Promise<{ data: AdminSuspiciousCase[]; error: string | null }> => {
    const { data, error } = await supabase.rpc('admin_list_suspicious_cases', { p_status: status });
    if (error) return { data: [], error: error.message };
    return { data: (data ?? []) as AdminSuspiciousCase[], error: null };
};

export const adminResolveSuspiciousCase = async (
    id: number, status: SuspiciousStatus, note: string
): Promise<{ error: string | null }> => {
    const { error } = await supabase.rpc('admin_resolve_suspicious_case', { p_id: id, p_status: status, p_note: note });
    return { error: error?.message ?? null };
};

// ─── 접속 주소 차단 ───────────────────────────────────────────────────────────
// [2026-12-09] 차단된 주소에서 오는 데이터 요청은 DB 가 전부 403 으로 막는다(migrations/add_ip_ban.sql).

export interface AdminIpBanRow {
    id: number;
    ip: string;
    reason: string | null;
    banned_at: string;
    /** 최근 90일 안에 이 주소를 쓴 계정 수 — 여럿이면 무관한 사람까지 막힌다 */
    account_count: number;
}

export interface AdminUserIpRow {
    ip: string;
    first_seen: string;
    last_seen: string;
    /** 같은 주소를 쓴 다른 계정 수 */
    other_accounts: number;
    banned: boolean;
}

const IP_BAN_ERRORS: Record<string, string> = {
    invalid_ip: '주소 형식이 올바르지 않습니다.',
    cannot_ban_own_ip: '지금 접속 중인 내 주소는 차단할 수 없습니다.',
    already_banned: '이미 차단된 주소입니다.',
    not_banned: '차단 상태가 아닙니다.',
};
const ipBanError = (message: string) => IP_BAN_ERRORS[message] ?? message;

export const adminListIpBans = async (): Promise<{ data: AdminIpBanRow[]; error: string | null }> => {
    const { data, error } = await supabase.rpc('admin_list_ip_bans');
    if (error) return { data: [], error: error.message };
    return { data: (data ?? []) as AdminIpBanRow[], error: null };
};

export const adminBanIp = async (ip: string, reason: string): Promise<{ error: string | null }> => {
    const { error } = await supabase.rpc('admin_ban_ip', { p_ip: ip, p_reason: reason });
    return { error: error ? ipBanError(error.message) : null };
};

export const adminUnbanIp = async (id: number): Promise<{ error: string | null }> => {
    const { error } = await supabase.rpc('admin_unban_ip', { p_id: id });
    return { error: error ? ipBanError(error.message) : null };
};

export const adminListUserIps = async (userId: string): Promise<{ data: AdminUserIpRow[]; error: string | null }> => {
    const { data, error } = await supabase.rpc('admin_list_user_ips', { p_user_id: userId });
    if (error) return { data: [], error: error.message };
    return { data: (data ?? []) as AdminUserIpRow[], error: null };
};

/** 사용자 관리 목록용 — 계정별 최근 접속 시각·주소 */
export interface AdminUserAccessRow {
    user_id: string;
    last_active_at: string | null;
    last_ip: string | null;
    /** 그 주소를 쓴 다른 계정 수 */
    other_accounts: number;
    ip_banned: boolean;
    /** 최근 접속 기기(운영체제 + 브라우저) */
    device: string | null;
}

export const adminListUserAccess = async (): Promise<{ data: AdminUserAccessRow[]; error: string | null }> => {
    const { data, error } = await supabase.rpc('admin_list_user_access');
    if (error) return { data: [], error: error.message };
    return { data: (data ?? []) as AdminUserAccessRow[], error: null };
};

// ─── 멀티플레이 전적 (홈 화면 MultiplayerHistory.tsx와 동일 소스 테이블) ─────────
// league_user_history / tournament_team_records 모두 tournament_team_records의
// UPDATE/DELETE RLS 정책이 아예 없어서 서비스 롤이 필요 — Fly 서버 경유로 통일.

export interface AdminLeagueHistoryRow {
    group_id: string;
    user_id: string;
    season_number: number;
    tier: string;
    league_id: string | null;
    league_name: string;
    team_count: number;
    wins: number;
    losses: number;
    playoff_wins: number;
    playoff_losses: number;
    final_rank: number | null;
    playoff_result: string | null;
    completed_at: string;
}

export interface AdminTournamentHistoryRow {
    id: string;
    archive_id: string;
    placement: number;
    final_round: number;
    series_wins: number;
    series_losses: number;
    game_wins: number;
    game_losses: number;
    pts_for: number;
    pts_against: number;
    tournament_archives: { name: string; team_count: number | null; completed_at: string | null } | null;
}

export type AdminLeagueHistoryEditable = Pick<AdminLeagueHistoryRow,
    'league_name' | 'team_count' | 'wins' | 'losses' | 'playoff_wins' | 'playoff_losses' | 'final_rank' | 'playoff_result'>;

export type AdminTournamentHistoryEditable = Pick<AdminTournamentHistoryRow,
    'placement' | 'final_round' | 'series_wins' | 'series_losses' | 'game_wins' | 'game_losses' | 'pts_for' | 'pts_against'>;

async function postJson(path: string, body: unknown): Promise<{ data: any; error: string | null }> {
    try {
        const res = await fetch(`${FLY_SERVER}${path}`, {
            method:  'POST',
            headers: { 'Content-Type': 'application/json', ...(await authHeader()) },
            body:    JSON.stringify(body),
        });
        const data = await res.json().catch(() => ({})) as any;
        if (!res.ok) return { data: null, error: data?.error ?? `HTTP ${res.status}` };
        return { data, error: null };
    } catch (e: any) {
        return { data: null, error: e?.message ?? '요청 실패' };
    }
}

export const adminGetUserHistory = async (
    userId: string
): Promise<{ league: AdminLeagueHistoryRow[]; tournament: AdminTournamentHistoryRow[]; error: string | null }> => {
    try {
        const res = await fetch(`${FLY_SERVER}/admin/users/history?userId=${encodeURIComponent(userId)}`, {
            headers: await authHeader(),
        });
        const data = await res.json().catch(() => ({})) as any;
        if (!res.ok) return { league: [], tournament: [], error: data?.error ?? `HTTP ${res.status}` };
        return { league: data.league ?? [], tournament: data.tournament ?? [], error: null };
    } catch (e: any) {
        return { league: [], tournament: [], error: e?.message ?? '전적 조회 실패' };
    }
};

export const adminUpdateLeagueHistory = async (
    groupId: string, userId: string, seasonNumber: number, fields: AdminLeagueHistoryEditable
): Promise<{ error: string | null }> => {
    const { error } = await postJson('/admin/users/history/update', { kind: 'league', groupId, userId, seasonNumber, ...fields });
    return { error };
};

export const adminUpdateTournamentHistory = async (
    id: string, fields: AdminTournamentHistoryEditable
): Promise<{ error: string | null }> => {
    const { error } = await postJson('/admin/users/history/update', { kind: 'tournament', id, ...fields });
    return { error };
};

export const adminDeleteLeagueHistory = async (
    groupId: string, userId: string, seasonNumber: number
): Promise<{ error: string | null }> => {
    const { error } = await postJson('/admin/users/history/delete', { kind: 'league', groupId, userId, seasonNumber });
    return { error };
};

export const adminDeleteTournamentHistory = async (id: string): Promise<{ error: string | null }> => {
    const { error } = await postJson('/admin/users/history/delete', { kind: 'tournament', id });
    return { error };
};

export const adminResetUserHistory = async (userId: string): Promise<{ error: string | null }> => {
    const { error } = await postJson('/admin/users/history/reset', { userId });
    return { error };
};
