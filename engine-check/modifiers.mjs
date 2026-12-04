#!/usr/bin/env node
// Writes docs/engine/shot-modifiers.md from the registry in services/game/engine/pbp/hitRateLedger.ts.
//   node engine-check/modifiers.mjs           write the document
//   node engine-check/modifiers.mjs --check   exit 1 when the document is out of date
// Plain Node, no dependencies. The registry is the source — never edit the document by hand.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = 'services/game/engine/pbp/hitRateLedger.ts';
const OUT = 'docs/engine/shot-modifiers.md';

const text = fs.readFileSync(path.join(ROOT, SRC), 'utf8');
const body = text.slice(text.indexOf('export const SHOT_MODIFIERS = {'), text.indexOf('} as const satisfies'));
const rows = [];
let section = '';
for (const line of body.split('\n')) {
    const sec = line.match(/^\s*\/\/ ── (.+?) ──/);
    if (sec) { section = sec[1]; continue; }
    const m = line.match(/^\s*(\w+):\s*\{ group: '([^']*)',\s*label: '([^']*)',\s*applies: '([^']*)',\s*size: '([^']*)' \},/);
    if (m) rows.push({ section, id: m[1], group: m[2], label: m[3], applies: m[4], size: m[5] });
}
if (rows.length < 30) { console.error(`parsed only ${rows.length} modifiers from ${SRC} — the registry format changed`); process.exit(2); }

const groups = {};
for (const r of rows) (groups[r.group] ??= []).push(r);
let md = `# 슛 성공률 보정 목록\n\n> 이 문서는 \`${SRC}\`의 등록부에서 만든다. 직접 고치지 말고 등록부를 고친 뒤 \`node engine-check/modifiers.mjs\`를 실행한다.\n\n`;
md += `슛 하나의 성공률에 관여하는 항목 ${rows.length}개. 계산 순서대로 적었다. 묶음은 이름표이고 계산에는 쓰이지 않는다.\n\n`;
md += `- 슛 하나의 내역 보기: \`npx tsx engine-check/src/cli.mts explain --case reg-01 --player 이름 --rng seed\`\n`;
md += `- 항목별 적용 빈도와 평균 크기: \`npx tsx engine-check/src/cli.mts ledger --rng seed\`\n`;
md += `- 항목을 끄고 돌려 보기(실험용): 명령 뒤에 \`--off 항목id,항목id\`\n\n`;
md += `## 묶음별 개수\n\n| 묶음 | 개수 | 항목 |\n|---|---|---|\n`;
for (const g of ['기준', '슈터 능력', '슛의 질', '수비', '상황', '전술', '보정용', '꺼짐']) if (groups[g]) md += `| ${g} | ${groups[g].length} | ${groups[g].map(r => r.label).join(', ')} |\n`;
let cur = '';
for (const r of rows) {
    if (r.section !== cur) { cur = r.section; md += `\n## ${cur}\n\n| id | 묶음 | 항목 | 크기 | 붙는 슛 |\n|---|---|---|---|---|\n`; }
    md += `| \`${r.id}\` | ${r.group} | ${r.label} | ${r.size} | ${r.applies} |\n`;
}
const file = path.join(ROOT, OUT);
if (process.argv.includes('--check')) {
    if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== md) { console.error(`error: ${OUT} is out of date. Run: node engine-check/modifiers.mjs`); process.exit(1); }
    console.log(`${OUT}: up to date (${rows.length} modifiers)`);
} else {
    fs.writeFileSync(file, md);
    console.log(`${OUT}: written (${rows.length} modifiers)`);
}
