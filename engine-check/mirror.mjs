#!/usr/bin/env node
// Generates the server engine mirror from the client engine.
//   node engine-check/mirror.mjs            report what would change
//   node engine-check/mirror.mjs --write    rewrite server/src/shared/engine and the extra files listed in EXTRA
//   node engine-check/mirror.mjs --check    exit 1 when the server mirror is not what the client engine generates
// Plain Node, no dependencies — the deploy script runs it in a clean checkout.
// The client engine (services/game/engine) is the source. Never edit the generated server files by hand.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = 'services/game/engine';
const OUT = 'server/src/shared/engine';

// Client-only files: court choreography for the game screen and the physics lab. The server never runs them.
const CLIENT_ONLY = new Set([
    'types.ts',
    'pbp/choreographyTypes.ts',
    'pbp/handlers/choreographyContinuity.ts',
    'pbp/handlers/choreographyGenerator.ts',
    'pbp/handlers/sandboxBuilder.ts',
    'pbp/handlers/virtualShotPoints.ts',
]);
const CLIENT_ONLY_DIRS = ['physics/'];

// Files outside the engine folder that the engine depends on and that are identical on both sides: [client path, server path].
// Only files verified to carry no server-specific logic belong here. Still hand-mirrored (they differ on purpose or have not
// been reconciled): utils/constants.ts, utils/ovrEngine.ts, utils/ovrUtils.ts, types/**, services/dataMapper.ts,
// services/game/tactics/**, services/coachingStaff/**.
const EXTRA = [
    ['utils/engineRng.ts', 'server/src/shared/utils/engineRng.ts'],
    ['utils/courtCoordinates.ts', 'server/src/shared/utils/courtCoordinates.ts'],
    ['utils/hiddenTendencies.ts', 'server/src/shared/utils/hiddenTendencies.ts'],
    ['services/game/config/constants.ts', 'server/src/shared/game/config/constants.ts'],
    ['services/game/config/playTypeProfiles.ts', 'server/src/shared/game/config/playTypeProfiles.ts'],
    ['services/game/config/sliderSteps.ts', 'server/src/shared/game/config/sliderSteps.ts'],
    ['services/game/config/tacticPresets.ts', 'server/src/shared/game/config/tacticPresets.ts'],
    ['services/game/config/usageWeights.ts', 'server/src/shared/game/config/usageWeights.ts'],
];

// Where a client module lives in the server tree (first matching prefix wins). Paths are repo-relative, no extension.
const MODULE_MAP = [
    ['services/game/engine/', 'server/src/shared/engine/'],
    ['services/game/config/', 'server/src/shared/game/config/'],
    ['services/game/tactics/', 'server/src/shared/game/tactics/'],
    ['types/', 'server/src/shared/types/'],
    ['utils/', 'server/src/shared/utils/'],
    ['services/coachingStaff/', 'server/src/shared/coachingStaff/'],
    ['services/', 'server/src/shared/services/'],
];
const MODULE_EXACT = { 'types': 'server/src/shared/types' };

// Names that live in a different module on the server. { 'client module': { name: 'server module' } }
// calculatePlayerOvr: the server version (ovrUtils) always prefers the fixed OVR column; the client one lives in utils/constants.
const RELOCATED = { 'utils/constants': { calculatePlayerOvr: 'server/src/shared/utils/ovrUtils' } };

const HEADER = (clientPath) =>
    `// AUTO-GENERATED from ${clientPath} — do not edit. Change the client file, then run: node engine-check/mirror.mjs --write\n`;

function walk(dir) {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e =>
        e.isDirectory() ? walk(path.join(dir, e.name)) : e.name.endsWith('.ts') ? [path.join(dir, e.name)] : []);
}

function serverModule(clientModule) {
    if (MODULE_EXACT[clientModule]) return MODULE_EXACT[clientModule];
    for (const [from, to] of MODULE_MAP) if (clientModule.startsWith(from)) return to + clientModule.slice(from.length);
    return null;
}

function rel(fromFile, toModule) {
    let r = path.relative(path.dirname(fromFile), toModule).split(path.sep).join('/');
    if (!r.startsWith('.')) r = './' + r;
    return r + '.ts';
}

const problems = [];

/** Rewrites every relative import / re-export of one client file so it resolves inside the server tree. */
function transform(clientPath, serverPath, source) {
    const stmt = /^(import|export)\b([^;'"]*?)\bfrom\s*(['"])(\.{1,2}\/[^'"]+|\.{1,2})\3/gm;
    const out = source.replace(stmt, (whole, kw, clause, q, spec) => {
        const clientModule = path.normalize(path.join(path.dirname(clientPath), spec)).split(path.sep).join('/').replace(/\.ts$/, '');
        const target = serverModule(clientModule);
        if (!target) { problems.push(`${clientPath}: no server location for '${spec}' (${clientModule})`); return whole; }
        const moved = RELOCATED[clientModule];
        if (moved && kw === 'import') {
            const m = clause.match(/^\s*(type\s+)?\{([^}]*)\}\s*$/);
            const names = m ? m[2].split(',').map(s => s.trim()).filter(Boolean) : null;
            const hit = names?.filter(n => moved[n.replace(/^type\s+/, '').split(/\s+as\s+/)[0]]);
            if (hit?.length) {
                const stay = names.filter(n => !hit.includes(n));
                const lines = [];
                if (stay.length) lines.push(`import ${m[1] ?? ''}{ ${stay.join(', ')} } from ${q}${rel(serverPath, target)}${q}`);
                for (const n of hit) lines.push(`import ${m[1] ?? ''}{ ${n} } from ${q}${rel(serverPath, moved[n.replace(/^type\s+/, '').split(/\s+as\s+/)[0]])}${q}`);
                return lines.join(';\n');
            }
        }
        if (!target.startsWith(OUT + '/') && !fs.existsSync(path.join(ROOT, target + '.ts'))) {
            problems.push(`${clientPath}: '${spec}' maps to ${target}.ts, which does not exist`);
        }
        return `${kw}${clause}from ${q}${rel(serverPath, target)}${q}`;
    });
    return HEADER(clientPath) + out;
}

const mode = process.argv.includes('--write') ? 'write' : process.argv.includes('--check') ? 'check' : 'report';
const pairs = walk(path.join(ROOT, SRC))
    .map(f => path.relative(path.join(ROOT, SRC), f).split(path.sep).join('/'))
    .filter(f => !CLIENT_ONLY.has(f) && !CLIENT_ONLY_DIRS.some(d => f.startsWith(d)))
    .sort()
    .map(f => [`${SRC}/${f}`, `${OUT}/${f}`])
    .concat(EXTRA);

const changed = [];
for (const [clientPath, serverPath] of pairs) {
    const next = transform(clientPath, serverPath, fs.readFileSync(path.join(ROOT, clientPath), 'utf8'));
    const abs = path.join(ROOT, serverPath);
    const prev = fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : null;
    if (prev === next) continue;
    changed.push(serverPath);
    if (mode === 'write') { fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.writeFileSync(abs, next); }
}
// Files in the server engine folder that no client file generates.
const expected = new Set(pairs.map(p => p[1]));
const stray = walk(path.join(ROOT, OUT)).map(f => path.relative(ROOT, f).split(path.sep).join('/')).filter(f => !expected.has(f));

if (problems.length) { console.error(problems.join('\n')); process.exit(2); }
const verb = mode === 'write' ? 'rewritten' : 'out of date';
console.log(`engine mirror: ${pairs.length} files, ${changed.length} ${verb}${stray.length ? `, ${stray.length} stray` : ''}`);
if (mode !== 'write' || stray.length) for (const f of [...changed.map(f => `  ${verb}: ${f}`), ...stray.map(f => `  stray (no client source): ${f}`)]) console.log(f);
if (mode === 'check' && (changed.length || stray.length)) {
    console.error('error: server engine mirror differs from what the client engine generates. Run: node engine-check/mirror.mjs --write');
    process.exit(1);
}
