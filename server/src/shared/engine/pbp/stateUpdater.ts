// AUTO-GENERATED from services/game/engine/pbp/stateUpdater.ts — do not edit. Change the client file, then run: node engine-check/mirror.mjs --write

import { rnd } from '../../utils/engineRng.ts';
import { defIntensityOf } from './playerInstructions.ts';
import { GameState, TeamState } from './pbpTypes.ts';
import { calculateIncrementalFatigue, calculateRecovery } from '../fatigueSystem.ts';
import { formatTime } from './timeEngine.ts';
import { SIM_CONFIG } from '../../game/config/constants.ts';
import { pickWeighted, pickInjuryGrade } from '../injuryGrades.ts';
import { getInjuryCommentary } from '../commentary/textGenerator.ts';

/**
 * Updates fatigue, injury checks, and minutes played for all players on court.
 * Also recovers stamina for players on the bench.
 */
export function updateOnCourtStates(state: GameState, timeTaken: number) {
    const teams = [state.home, state.away];
    const C = SIM_CONFIG.FATIGUE;
    
    // [2026-10-23] 프레스 체력 소모는 프레스를 거는 수비팀에만(공격 포세션·프레스 미적용 포세션은 1단계로), C·PF 슬롯은 절반 강도
    const pressingTeam = state.pressActiveThisPossession ? (state.possession === 'home' ? state.away : state.home) : null;
    const pressCfg = SIM_CONFIG.FULL_COURT_PRESS;

    teams.forEach(team => {
        const isB2B = team.id === state.home.id ? state.isHomeB2B : state.isAwayB2B;
        
        // 1. Process On-Court Players (Drain Fatigue & Update MP)
        team.onCourt.forEach(p => {
            // Update MP
            p.mp += timeTaken / 60;

            // Fatigue Calculation
            // Check if Ace Stopper
            const isStopper = team.tactics.stopperId === p.playerId;

            const __lvl = team.tactics.sliders.fullCourtPress;
            const __effLvl = team !== pressingTeam ? 1
                : (p.position === 'C' || p.position === 'PF') ? 1 + (__lvl - 1) * pressCfg.DRAIN_BIG_SHARE : __lvl;
            // [2026-12-02] 압박 지침 — 체력 소모도 그 선수의 수비 강도로 계산한다
            const __effInt = defIntensityOf(team, p);
            const __fatigueSliders = (__effLvl === __lvl && __effInt === team.tactics.sliders.defIntensity) ? team.tactics.sliders
                : { ...team.tactics.sliders, fullCourtPress: __effLvl, defIntensity: __effInt };
            const fatigueRes = calculateIncrementalFatigue(
                p,
                timeTaken,
                __fatigueSliders,
                isB2B,
                isStopper,
                state.simSettings.injuryFrequency,
                state.simSettings.fatigueB2BMultiplier ?? 1.5,
                state.simSettings.fatigueDrainMultiplier ?? 1.0
            );

            // Apply Drain
            p.currentCondition = Math.max(0, p.currentCondition - fatigueRes.drain);

            // Injury Check — state.simSettings.injuriesEnabled로 제어
            if (state.simSettings.injuriesEnabled && fatigueRes.injuryOccurred && p.health === 'Healthy') {
                // durability 기반 부상 등급 결정 — majorInjuryFrequency 필드가 없는(신규 배포 전
                // 저장된) 리그는 1.0으로 폴백.
                const dur = p.attr?.durability ?? 70;
                const majorFreq = state.simSettings.majorInjuryFrequency ?? 1.0;
                const grade = pickInjuryGrade(dur, majorFreq);

                const severity = grade.severity;
                const type = grade.injuries[Math.floor(rnd() * grade.injuries.length)];
                const duration = pickWeighted(grade.durations, dur);

                p.health = 'Injured';
                p.injuryType = type;
                p.returnDate = duration;
                p.injuredThisGame = true;

                // Add Log
                const timeStr = formatTime(state.gameClock);
                state.logs.push({
                    quarter: state.quarter,
                    timeRemaining: timeStr,
                    teamId: team.id,
                    text: getInjuryCommentary(p.playerName, type, severity),   // [2026-11-05] 진단명 대신 부위 + 중증도 암시 (liveEngine이 플레이 줄 뒤로 옮김)
                    type: 'injury'
                });

                // Record Structural Injury Event
                state.injuries.push({
                    playerId: p.playerId,
                    playerName: p.playerName,
                    teamId: team.id,
                    injuryType: type,
                    durationDesc: duration,
                    severity,
                    quarter: state.quarter,
                    timeRemaining: timeStr
                });
            }
        });

        // 2. Process Bench Players (Recover Fatigue)
        // Stamina + Durability 기반 개인별 회복 속도 적용
        if (team.bench.length > 0) {
            const baseAmount = (timeTaken / 60) * C.BENCH_RECOVERY_RATE;

            team.bench.forEach(p => {
                if (p.currentCondition < 100) {
                    const recovery = calculateRecovery(p, baseAmount);
                    p.currentCondition = Math.min(100, p.currentCondition + recovery);

                    if (p.isShutdown && p.currentCondition > 70) {
                        p.isShutdown = false;
                    }
                }
            });
        }
    });
}
