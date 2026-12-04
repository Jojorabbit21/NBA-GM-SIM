# engine-check

경기 엔진을 고친 뒤 결과가 그대로인지 확인하는 도구. 계획: `docs/plan/engine-refactor-plan.md`.

고정된 86경기(로스터·전술·시드 고정)를 돌려 경기마다 지문을 만들고, 저장해 둔 기준과 비교한다. DB에 접속하지 않는다.

## 쓰는 법

저장소 루트에서 Node 20으로 실행한다.

```
npx tsx engine-check/src/cli.mts check  --engine client --rng seed --name client   # 기준과 대조 (다르면 종료 코드 1)
npx tsx engine-check/src/cli.mts check  --engine server --rng seed --name server
npx tsx engine-check/src/cli.mts parity                                       # 클라이언트 엔진 대 서버 미러
npx tsx engine-check/src/cli.mts repeat --engine client                       # 같은 엔진 두 번 (비결정 요소 찾기)
npx tsx engine-check/src/cli.mts diff sp-blitz --rng seed --name client      # 갈라진 지점 앞뒤 줄
npx tsx engine-check/src/cli.mts run --case reg-01                            # 한 경기만
npx tsx engine-check/src/cli.mts speed  --engine client                       # 초당 경기 수
npx tsx engine-check/src/cli.mts baseline --engine client --name <이름>        # 기준 다시 저장
```

공통 옵션: `--engine client|server`, `--rng global|seed`, `--set base|long`, `--name <기준 이름>`, `--only id,id`.

긴 대조(1,000경기, 약 75초): 구조를 크게 바꾼 뒤에 돌린다. 기준은 지문과 점수만 저장하므로 다르면 경기 번호만 알려 준다.

```
npx tsx engine-check/src/cli.mts check --engine client --rng seed --set long --name client-long
npx tsx engine-check/src/cli.mts check --engine server --rng seed --set long --name client-long
```

- `--rng global`(기본): 도구가 전역 `Math.random`을 시드 난수로 바꿔 끼운 채 돌린다. 엔진에 시드 기능이 없어도 재현된다.
- `--rng seed`: `simSettings.rngSeed`로 시드를 넘긴다(`utils/engineRng.ts`). **평소에는 이 방식과 기준 `client`·`server`를 쓴다.**
- 기준 `head-client`·`head-server`는 난수 통로를 넣기 전 엔진을 `--rng global`로 뜬 것이다. 난수 치환이 결과를 바꾸지 않았다는 증명용으로 남겨 둔다.

## 슛 성공률 내역

슛 성공률에 붙는 보정은 `services/game/engine/pbp/hitRateLedger.ts`의 등록부에 있다(45개). 표 문서는 `docs/engine/shot-modifiers.md`(생성물, `node engine-check/modifiers.mjs`).

```
npx tsx engine-check/src/cli.mts explain --case reg-01 --player 커리 --zone 3PT --n 3 --rng seed   # 슛 하나의 내역
npx tsx engine-check/src/cli.mts ledger --rng seed                                               # 기록의 합 = 실제 성공률 검사, 항목별 빈도·평균
npx tsx engine-check/src/cli.mts speed --rng seed --off matchupGap,defIntensity                  # 항목을 끄고 돌리기(실험용, 결과가 달라진다)
```

새 보정을 넣을 때: 등록부에 한 줄 추가 → 계산하는 자리에서 `term('id', 값)`(빼는 항목은 `term('id', 값, -1)`, 곱하는 항목은 `factor`) → `modifiers.mjs` → `mirror.mjs --write` → 대조.

## 서버 엔진 미러

서버 엔진은 클라이언트 엔진에서 만들어 내는 생성물이다. 직접 고치지 않는다. 대상은 `server/src/shared/engine/**`(← `services/game/engine/**`), `server/src/shared/game/config/**`(← `services/game/config/**`), `server/src/shared/utils/`의 `engineRng.ts`·`courtCoordinates.ts`·`hiddenTendencies.ts`(← `utils/`)로 43개 파일이다. `utils/constants.ts`·`ovrEngine.ts`·`ovrUtils.ts`, `types/**`, `dataMapper.ts`, `tactics/**`, `coachingStaff/**`는 양쪽이 실제로 달라 손으로 맞춘다.

```
node engine-check/mirror.mjs            # 무엇이 달라지는지 보고
node engine-check/mirror.mjs --write    # 서버 미러 다시 생성 (엔진을 고친 뒤 항상)
node engine-check/mirror.mjs --check    # 다르면 종료 코드 1 (배포 스크립트가 실행)
```

엔진을 고친 뒤의 순서: 클라이언트 엔진 수정 → `mirror.mjs --write` → `check`(클라이언트, 서버).

## 파일

| 경로 | 내용 |
|---|---|
| `fixtures/league.json` | 변환을 끝낸 런타임 선수 300명, 30팀, 방 설정. 고정 사본 |
| `fixtures/cases.json` | 경기 86개(일반 60 + 특수 상황 26). 양 팀 전술·뎁스가 미리 계산돼 들어 있다 |
| `baseline/<이름>.json` | 경기별 지문, 점수, 중계 줄 단위 누적 지문 |
| `baseline/<이름>.lines.json.gz` | 기준의 중계 줄 원문(갈라진 지점을 보여 주는 용도) |
| `src/` | `cli.mts`(명령), `engine.mts`(엔진 불러오기·경기 실행), `digest.mts`(지문), `fixture.mts`(자료 고정) |

## 지문에 들어가는 것

엔진이 돌려주는 결과 전체(점수, 박스스코어, 중계, 슛 기록, 로테이션, 플레이타입 기록, 부상 등). 슛 기록의 `id`만 뺀다(시각과 무작위로 만드는 값).

## 기준을 다시 뜨는 때

- **뜨면 안 되는 때**: 결과가 바뀌지 않아야 하는 작업(R1~R4) 도중에 대조가 실패했을 때. 실패는 실수를 뜻한다.
- **떠야 하는 때**: 결과를 의도적으로 바꾼 뒤(R5), 사용자가 승인한 다음.

`fixture` 명령은 DB에서 자료를 새로 받아 고정 사본을 덮어쓴다(`.env`의 서비스 키 필요). 선수 능력치가 바뀌어도 고정 사본은 그대로이므로, 일부러 갱신할 때만 실행한다. 실행하면 모든 기준을 다시 떠야 한다.

## 주의

- 완전 일치 대조는 Node에서만 한다. `Math.tanh`·`Math.pow` 같은 계산은 실행 환경마다 끝자리가 다를 수 있다.
- 클라이언트 엔진을 불러올 때 Supabase 환경 변수 경고가 찍히지만 무시해도 된다. 고정 자료의 선수는 모두 고정 OVR을 갖고 있어 DB 설정을 읽지 않는다.

## 측정 — 결과가 바뀌는 변경을 판단할 때

`check`·`parity`는 "결과가 같아야 하는" 변경을 판정한다. 결과를 바꾸려는 변경(R5 이후의 설계 변경)은 아래 명령으로 통계를 비교한다.

| 명령 | 하는 일 |
|---|---|
| `season --bed active\|legend --rounds 4 [--save 이름] [--vs 이름]` | 30팀이 서로 한 번씩(라운드당 870경기) 치른 리그 표. 득점·TS·구역별 성공률, 3점의 슛 종류·플레이·오픈 단계·수비수별 분해, 3점에 붙은 보정 평균, 플레이타입 PPP, 슈터 능력치와 성공률의 상관 |
| `sweep --sliders defIntensity,helpDef --values 1,5,10 --rounds 4 [--save 이름]` | 한 팀(홈·원정 번갈아)의 슬라이더 하나만 바꿔 득실 마진·허용 기록·파울·체력 비교. 칸당 3,480경기(마진 표준오차 약 0.35점) |
| `--cfg '{"THREE_OPENNESS.ENABLED":true}'` | 그 실행에서만 `SIM_CONFIG` 값을 덮어쓴다(점으로 이은 경로). 켜기/끄기 비교용 |

- **시험대 두 개.** `active` = 현역 로스터(`meta_players.base_team_id`, 474명) + 현역 리그 방 설정(정규화 없음, 2020s) — 실제 NBA 수치와 비교할 때 쓴다. `legend` = 대조용 `league.json`(레전드 시험 리그, 정규화 켬, 1990s). 현역 시험대는 `fixture --bed active`로 다시 만든다(의도할 때만).
- 전술은 전 팀 AI 감독 계획(라인업·로테이션은 팀 고정, 공격 슬라이더는 상대별).
- 저장한 측정값은 `measure/`, 실제 NBA 목표값은 `targets/`에 둔다(출처를 파일 안에 적는다).
- 한 라운드 870경기는 8개 프로세스로 약 40초.

- **결과를 바꾸는 변경을 확정한 뒤**에는 기준선을 새로 저장한다(`baseline --name client`, `--engine server --name server`, `--set long --name client-long`). 그 전에 ① 바꾸기 직전 상태가 옛 기준과 같은지(스위치가 있으면 `--cfg`로 끄고 `check`), ② 켠 상태에서 `parity`가 86/86인지 확인한다. 옛 기준은 `baseline/pre-r5-*`처럼 이름을 붙여 남긴다.
