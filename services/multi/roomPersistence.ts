
import { supabase } from '../supabaseClient';
import type { GameTactics, DepthChart, SavedPlayerState, ReplaySnapshot } from '../../types';
import type { SimSettings } from '../../types/simSettings';
import type { SavedTeamFinances } from '../../types/finance';
import type { LeaguePickAssets } from '../../types/draftAssets';
import type { LeagueTradeBlocks, LeagueTradeOffers } from '../../types/trade';
import type { LeagueGMProfiles } from '../../types/gm';
import type { OffseasonPhase } from '../../types/app';
import type { LeagueFAPool } from '../../types/generatedPlayer';
import type { LeagueFAMarket } from '../../types/fa';
import type { LeagueTrainingConfigs } from '../../types/training';
import type { CoachFAPool } from '../../types/coaching';
import { withCleanPlayerInstructions } from '../../utils/playerInstructions';

// ─── 방(Room) 수준 상태 저장 ──────────────────────────────────────────────────
// 싱글의 saveCheckpoint 패턴을 따름. 방은 반드시 먼저 존재해야 한다 (update only).

export interface RoomSavePayload {
    simDate?:              string;
    offseasonPhase?:       OffseasonPhase;
    season?:               string;
    seasonNumber?:         number;
    rosterState?:          Record<string, SavedPlayerState | number> | null;
    draftState?:           any | null;
    tendencySeed?:         string | null;
    replaySnapshot?:       ReplaySnapshot | null;
    simSettings?:          SimSettings | null;
    coachingStaff?:        Record<string, any> | null;
    teamFinances?:         SavedTeamFinances | null;
    leaguePickAssets?:     LeaguePickAssets | null;
    leagueCapHistory?:     Record<number, number> | null;
    leagueTradeBlocks?:    LeagueTradeBlocks | null;
    leagueTradeOffers?:    LeagueTradeOffers | null;
    leagueGMProfiles?:     LeagueGMProfiles | null;
    leagueFAPool?:         LeagueFAPool | null;
    leagueFAMarket?:       LeagueFAMarket | null;
    leagueTrainingConfigs?: LeagueTrainingConfigs | null;
    coachFAPool?:          CoachFAPool | null;
    retiredPlayerIds?:     string[] | null;
    lotteryResult?:        any | null;
    status?:               'active' | 'finished';
}

export const saveRoom = async (
    roomId: string,
    fields: RoomSavePayload
): Promise<{ error: string | null }> => {
    if (!roomId) return { error: 'roomId required' };

    const payload: Record<string, unknown> = {
        id: roomId,
        updated_at: new Date().toISOString(),
    };

    if (fields.simDate             !== undefined) payload.sim_date               = fields.simDate;
    if (fields.offseasonPhase      !== undefined) payload.offseason_phase         = fields.offseasonPhase;
    if (fields.season              !== undefined) payload.season                  = fields.season;
    if (fields.seasonNumber        !== undefined) payload.season_number           = fields.seasonNumber;
    if (fields.rosterState         !== undefined) payload.roster_state            = fields.rosterState;
    if (fields.draftState          !== undefined) payload.draft_state             = fields.draftState;
    if (fields.tendencySeed        !== undefined) payload.tendency_seed           = fields.tendencySeed;
    if (fields.replaySnapshot      !== undefined) payload.replay_snapshot         = fields.replaySnapshot;
    if (fields.simSettings         !== undefined) payload.sim_settings            = fields.simSettings;
    if (fields.coachingStaff       !== undefined) payload.coaching_staff          = fields.coachingStaff;
    if (fields.teamFinances        !== undefined) payload.team_finances           = fields.teamFinances;
    if (fields.leaguePickAssets    !== undefined) payload.league_pick_assets      = fields.leaguePickAssets;
    if (fields.leagueCapHistory    !== undefined) payload.league_cap_history      = fields.leagueCapHistory;
    if (fields.leagueTradeBlocks   !== undefined) payload.league_trade_blocks     = fields.leagueTradeBlocks;
    if (fields.leagueTradeOffers   !== undefined) payload.league_trade_offers     = fields.leagueTradeOffers;
    if (fields.leagueGMProfiles    !== undefined) payload.league_gm_profiles      = fields.leagueGMProfiles;
    if (fields.leagueFAPool        !== undefined) payload.league_fa_pool          = fields.leagueFAPool;
    if (fields.leagueFAMarket      !== undefined) payload.league_fa_market        = fields.leagueFAMarket;
    if (fields.leagueTrainingConfigs !== undefined) payload.league_training_configs = fields.leagueTrainingConfigs;
    if (fields.coachFAPool         !== undefined) payload.coach_fa_pool           = fields.coachFAPool;
    if (fields.retiredPlayerIds    !== undefined) payload.retired_player_ids      = fields.retiredPlayerIds;
    if (fields.lotteryResult       !== undefined) payload.lottery_result          = fields.lotteryResult;
    if (fields.status              !== undefined) payload.status                  = fields.status;

    const { error } = await supabase
        .from('rooms')
        .update(payload)
        .eq('id', roomId);

    return { error: error?.message ?? null };
};

// ─── 방 상태 로드 ─────────────────────────────────────────────────────────────

export const loadRoom = async (roomId: string) => {
    const { data, error } = await supabase
        .from('rooms')
        .select(`
            id, league_id, name, max_players, status,
            season, season_number, sim_date, offseason_phase,
            roster_state, draft_state, tendency_seed, replay_snapshot,
            sim_settings, coaching_staff, team_finances,
            league_pick_assets, league_cap_history, league_trade_blocks,
            league_trade_offers, league_gm_profiles, league_fa_pool,
            league_fa_market, league_training_configs, coach_fa_pool,
            retired_player_ids, lottery_result,
            schema_version, created_at, updated_at
        `)
        .eq('id', roomId)
        .maybeSingle();

    if (error) {
        console.error('[loadRoom] error:', error.message);
        return null;
    }
    return data;
};

// ─── 멤버 전술/뎁스차트 저장 ──────────────────────────────────────────────────

export const saveMemberTactics = async (
    roomId: string,
    userId: string,
    tactics: GameTactics | null | undefined,   // undefined = 컬럼 안 건드림(슬롯만 저장할 때)
    depthChart?: DepthChart | null,
    /** 지정된 키만 저장 — depth → depth_preset_slot, team → team_preset_slot */
    presetSlots?: Partial<Record<'depth' | 'team', number | null>>,
): Promise<{ error: string | null }> => {
    const payload: Record<string, unknown> = {};
    // [2026-12-05] 선수 지침은 보내기 전에 허용 필드·값만 남긴다 — DB 제약(player_instructions_valid)에 걸리면 전술 저장이 통째로 실패한다
    if (tactics    !== undefined) payload.tactics     = withCleanPlayerInstructions(tactics);
    if (depthChart !== undefined) payload.depth_chart = depthChart;
    if (presetSlots?.depth !== undefined) payload.depth_preset_slot = presetSlots.depth;
    if (presetSlots?.team  !== undefined) payload.team_preset_slot  = presetSlots.team;

    const { error } = await supabase
        .from('room_members')
        .update(payload)
        .eq('room_id', roomId)
        .eq('user_id', userId);

    return { error: error?.message ?? null };
};

/** [2026-10-06] 세션 설정 "팀 전술" 탭 전용 — 어드민이 다른 참가자의 전술/뎁스차트를 저장.
 *  saveMemberTactics와 달리 RPC(admin_save_member_tactics)를 거쳐 league_action_logs에
 *  'admin_tactics_update'(변경된 키만 diff)를 남긴다. 변경이 없으면 로그 없이 changed=false. */
export const adminSaveMemberTactics = async (
    roomId: string,
    memberUserId: string,
    tactics: GameTactics,
    depthChart: DepthChart | null,
): Promise<{ error: string | null; changed: boolean }> => {
    const { data, error } = await supabase.rpc('admin_save_member_tactics', {
        p_room_id: roomId, p_member_user_id: memberUserId, p_tactics: withCleanPlayerInstructions(tactics), p_depth_chart: depthChart,
    });
    if (error) return { error: error.message, changed: false };
    return { error: null, changed: !!(data as { changed?: boolean } | null)?.changed };
};

// ─── 멤버 팀 배정 ─────────────────────────────────────────────────────────────

export const assignMemberTeam = async (
    roomId: string,
    userId: string,
    teamId: string
): Promise<{ error: string | null }> => {
    const { error } = await supabase
        .from('room_members')
        .update({ team_id: teamId })
        .eq('room_id', roomId)
        .eq('user_id', userId);

    return { error: error?.message ?? null };
};
