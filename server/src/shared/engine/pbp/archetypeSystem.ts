// AUTO-GENERATED from services/game/engine/pbp/archetypeSystem.ts — do not edit. Change the client file, then run: node engine-check/mirror.mjs --write

import { LivePlayer } from './pbpTypes.ts';

// ==========================================================================================
//  ARCHETYPE SYSTEM
//  Calculates Role Suitability Scores (0-100+) based on attributes & CURRENT CONDITION.
// ==========================================================================================

// 아키타입 기본 비활성화 — SimSettings.archetypesEnabled로 오버라이드 가능
let ARCHETYPES_DISABLED = true;

export interface ArchetypeRatings {
    // Basic
    handler: number;    
    spacer: number;     
    driver: number;     
    screener: number;   
    roller: number;
    popper: number;

    // Advanced (Requested)
    postScorer: number; // Low post scoring (Strength + Post Moves)
    isoScorer: number;  // 1-on-1 creation (Handling + Agility + Shooting)
    connector: number;  // High IQ, Hustle, Passing (Glue guy)
    perimLock: number;  // Lockdown Perimeter Defense
    rimProtector: number; // Anchor Defense
}

/**
 * [2026-10-24] 스크리너 체격 점수(근력·키·몸무게, 피로 미반영) — screener 아키타입의 원본 값이자
 * 스크린 자격 판정(SIM_CONFIG.SCREEN.ELIGIBLE_PHYSIQUE_MIN, playTypes.ts) 공용 소스.
 */
export function calculateScreenerPhysique(attr: Pick<LivePlayer['attr'], 'strength' | 'height' | 'weight'>): number {
    return (attr.strength * 0.40)
        + (Math.max(0, (attr.height - 185) * 3) * 0.30)
        + (Math.max(0, (attr.weight - 80) * 1.6) * 0.30);
}

/** 체력 배율 — 능력 × (0.5 + 컨디션 ÷ 200), 하한 0.5. 아키타입 점수에 쓰던 식을 밖으로 뺐다([2026-11-17] 수비 일관성의 체력 반영도 이 식을 쓴다). */
export function conditionSkillFactor(condition: number): number {
    return Math.max(0.5, 0.5 + (condition * 0.005));
}

/**
 * Calculates all archetype scores for a given player based on attributes AND fatigue.
 * 
 * @param attr - The player's attribute object
 * @param condition - Current stamina condition (0-100). Fatigue reduces effectiveness.
 */
export function calculatePlayerArchetypes(attr: LivePlayer['attr'], condition: number = 100, archetypesEnabled?: boolean): ArchetypeRatings {

    // archetypesEnabled가 명시적으로 전달되면 그 값 사용, 아니면 모듈 기본값
    const disabled = archetypesEnabled !== undefined ? !archetypesEnabled : ARCHETYPES_DISABLED;

    // Fatigue Multiplier:
    // 100-90 condition = 1.0 (No penalty)
    // 50 condition = 0.8 (20% penalty to ratings)
    // 0 condition = 0.5 (50% penalty)
    const fatigueFactor = conditionSkillFactor(condition);

    // Helper to apply fatigue
    const getVal = (val: number) => val * fatigueFactor;

    // Helper for 3PT average (Approximation from 'out' if specifics missing,
    // but typically we want specific stats. Assuming 'out' maps roughly to shooting ability in simplified attr)
    // Note: LivePlayer.attr is simplified. For deep calculation, we map specific stats in main.ts

    const threeAvg = attr.threeVal; // Mapped in main.ts

    // Normalize Height/Weight for internal calc (approximate 0-100 scale)
    const normHeight = Math.max(0, (attr.height - 185) * 3);
    const normWeight = Math.max(0, (attr.weight - 80) * 1.6);

    // 아래 11개는 archetypesEnabled 토글과 무관하게 항상 실계산한다 — playTypes.ts의
    // 액터/패서 선택뿐 아니라 미스매치 판정(flowEngine.ts의 offSkill/defSkill)과 헬프 디펜스 블락
    // 보너스(possessionHandler.ts의 rimProtector 임계값 체크)가 이 값들에 의존하는데, disabled 시
    // 전부 50으로 뭉개지면 이 기능들이 사실상 죽어있는 상태가 된다(2026-07-28 확인). rebounder는
    // 엔진 어디서도 소비되지 않는 dead code라 삭제함(2026-07-28) — 실제 리바운드 선정은
    // reboundLogic.ts가 raw 능력치를 직접 사용.

    // 1. Handler (Handling + Pass IQ + Pass Vision + Pass Accuracy)
    const handler = getVal(
        (attr.handling  * 0.30) +
        (attr.passIq    * 0.25) +
        (attr.passVision * 0.25) +
        (attr.passAcc   * 0.20)
    );

    // 2. Spacer (3PT + Shot IQ + Off Consist)
    const spacer = getVal(
        (threeAvg * 0.60) +
        (attr.shotIq * 0.25) +
        (attr.offConsist * 0.15)
    );

    // 3. Driver (Speed + Agility + Vertical + Finishing)
    const driver = getVal(
        (attr.speed * 0.20) +
        (attr.agility * 0.15) +
        (attr.vertical * 0.10) +
        (attr.ins * 0.35) + // Inside scoring composite
        (attr.mid * 0.20)
    );

    // 4. Screener (Strength + Height + Weight) - Less affected by fatigue
    const screenerRaw = calculateScreenerPhysique(attr);
    const screener = getVal(screenerRaw);

    // 5. Roller (Finishing + Vertical + Speed)
    const roller = getVal(
        (attr.ins * 0.40) +
        (attr.vertical * 0.30) +
        (attr.speed * 0.30)
    );

    // 6. Popper (Screener + 45도/탑 3점 — 코너 3점은 픽앤팝 상황에서 나오지 않아 제외)
    // [2026-07-29] 기존 threeAvg*0.7+shotIq*0.3 공식은 순수 슈팅력만 봐서 PG/SG가 1위로 나옴(픽앤팝은
    // 스크린을 세운 빅맨이 팝아웃하는 액션인데 거꾸로였음). screenerRaw(신체 스탯 기반)를 0.6 비중으로
    // 반영해 "스크린을 설 수 있는 스트레치 빅"만 후보가 되도록 함 — playTypes.ts의 PnR_Pop에서 이
    // 값에 C/PF 전용 자격 필터까지 추가로 걸어 SF 이하는 완전히 배제한다.
    // [2026-09-10] screenerRaw*0.6 → *0.3, 슈팅*0.4 → *0.7로 재조정 — 피지컬(힘/키/몸무게)이 슈팅보다
    // 크게 반영돼서, 3점 스킬이 20점대인 순수 림러너(고베어/아담스급)도 피지컬만으로 popper 점수가
    // 높게 나와 PnR_Pop에서 3점을 강제로 던지는 문제 확인(docs/history/dev-log.md 참고). 스크린을 설
    // 최소한의 피지컬은 유지하되(0.3), "팝은 결국 슈팅이 돼야 한다"는 걸 지배 요인으로 되돌림.
    const popper = getVal(
        screenerRaw * 0.3 +
        ((attr.three45 + attr.threeTop) / 2) * 0.7
    );

    // 8. Post Scorer (Post Play 중심 + 인사이드 피니시 + 핸즈)
    // [2026-07-29] 기존 ins*0.5+strength*0.3+hands*0.2 공식은 'ins'(layup+dunk+postPlay+drawFoul+hands
    // 평균)에서 postPlay 지분이 1/5뿐이라, 진짜 로우포스트 기술보다 범용 림 피니시(layup/dunk)가 더
    // 크게 반영됐다 — 32 TEST 실측: C/PF 평균 postScorer가 74.4/74.1로 사실상 동률이라 순수 스킬
    // 경쟁으론 센터가 밀리는 원인 중 하나였음. postPlay를 직접 50% 반영하고 (closeShot+layup+dunk)
    // 평균은 30%로 낮춰 일반 인사이드 피니시 비중을 줄임. [2026-09-15] playTypes.ts 'PostUp'은 이제
    // 이 값 그대로(포지션 가중치 없이) 액터를 정함 — 포지션 대신 순수 실력으로 경쟁.
    const postScorer = getVal(
        (attr.postPlay * 0.50) +
        (((attr.closeShot + attr.layup + attr.dunk) / 3) * 0.30) +
        (attr.hands * 0.20)
    );

    // 9. Iso Creator (Handling + 종합 스코어링 — peak/secondary 구조)
    // [2026-07-29] 기존 handling+mid+speed+agility(피지컬 50%) 공식은 3점을 아예 반영 안 하고
    // 운동능력 비중이 너무 커서, 하든/릴라드처럼 폭발적이진 않지만 핸들+슈팅으로 아이소를 지배하는
    // 유형이 부당하게 낮게 나왔다(실측: 하든 83.0으로 이 그룹 최하위). 1차로 mid/three/CLD를
    // 고정 비율(0.20/0.60/0.20)로 선형 블렌드했으나, 이러면 골밑 피니시가 압도적인 파워 드라이버형
    // (야니스 97.7, 자이언 93.3)이 3점이 약하다는 이유로 부당하게 낮게 나옴(실측: 야니스 81.4로
    // 르브론 87.3보다 낮음) — 3점 슈팅형과 골밑 파워형 둘 다 "각자의 강점 경로"로 정당하게 평가받도록
    // usageSystem.ts의 calculateScoringGravity와 동일한 peak/secondary 구조로 교체.
    const isoInsideScore = (attr.closeShot + attr.layup + attr.dunk) / 3;
    const isoOutsideScore = (attr.mid * 0.4) + (threeAvg * 0.6);
    const isoPeak = Math.max(isoInsideScore, isoOutsideScore);
    const isoSecondary = Math.min(isoInsideScore, isoOutsideScore);
    const scoringComposite = (isoPeak * 0.7) + (isoSecondary * 0.3);
    const isoScorer = getVal(
        (attr.handling * 0.40) +
        (scoringComposite * 0.60)
    );

    // 10. Connector (Pass IQ + Help Def + Hustle)
    const connector = getVal(
        (attr.passIq * 0.30) +
        (attr.helpDefIq * 0.20) +
        (attr.hustle * 0.30) +
        (attr.hands * 0.20)
    );

    // 11. Perimeter Lock (Per Def + Agility + Steal)
    const perimLock = getVal(
        (attr.perDef * 0.50) +
        (attr.agility * 0.25) +
        (attr.stl * 0.25)
    );

    // 12. Rim Protector (Block + Int Def + Vertical + Height)
    const rimProtector = getVal(
        (attr.blk * 0.35) +
        (attr.intDef * 0.35) +
        (attr.vertical * 0.15) +
        (normHeight * 0.15)
    );

    return {
        handler, spacer, driver, screener, roller, popper,
        postScorer, isoScorer, connector, perimLock, rimProtector,
    };
}
