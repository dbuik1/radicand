/**
 * Benchmark draw-to-find against the committed held-out fixture
 * (scripts/data/detexify-heldout.json.gz – real human drawings from the
 * Detexify data, extracted by scripts/extract-draw-benchmark.mjs).
 *
 * Every drawing goes through the panel's own matcher (draw/matcher.ts), so
 * the figures describe what a user sees: a drawing counts as found at rank
 * k only when the candidate list shows it there, and a drawing the matcher
 * rejects as "no close match" counts as missed.
 *
 *   npm run draw:benchmark                         # committed prototypes
 *   npm run draw:benchmark -- /path/to/protos.json # candidate prototypes
 *   npm run draw:benchmark -- --check              # fail below CLAIMED
 *
 * Env knobs: BENCH_N caps drawings per class (default 4 – the protocol the
 * claimed figures use; the fixture holds up to 12).
 */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createMatcher } from '../src/sidepanel/draw/matcher.ts';
import { SHORTLIST } from '../src/sidepanel/draw/matching-policy.ts';
import { TWIN_CLASSES } from './prune-draw-prototypes.mjs';

/**
 * The accuracy the code and docs claim for the committed prototypes at
 * BENCH_N=4, as percentages. `--check` fails when a measured figure falls
 * below its claim, so a claim is only ever a floor the matcher still meets.
 */
const CLAIMED = {
  'top-1': 56.0,
  'top-3': 79.6,
  'top-5': 84.4,
  'coarse recall at the shortlist': 92.8,
  'confident verdicts that are right': 84.4,
  'drawings given a confident verdict': 27.4,
};

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const FIXTURE = path.join(ROOT, 'scripts', 'data', 'detexify-heldout.json.gz');
const args = process.argv.slice(2);
const check = args.includes('--check');
const PROTO_FILE =
  args.find((arg) => !arg.startsWith('--')) ?? path.join(ROOT, 'src', 'assets', 'draw-prototypes.json');
const BENCH_N = Number(process.env.BENCH_N ?? 4);

const protoData = JSON.parse(readFileSync(PROTO_FILE, 'utf8'));
const fixture = JSON.parse(gunzipSync(readFileSync(FIXTURE)).toString('utf8'));
console.log(
  `prototypes: ${path.basename(PROTO_FILE)} – ${protoData.entries.length} classes, ` +
    `${(readFileSync(PROTO_FILE).length / 1024).toFixed(0)} KB`,
);

const matcher = createMatcher(protoData.entries);
matcher.warmUp();
const classes = new Set(protoData.entries.map((entry) => entry.c));

const drawings = [];
for (const cls of fixture.classes) {
  // A fixture drawing of a pruned glyph twin counts for the kept twin –
  // the two render the same glyph, so the kept class winning IS correct.
  const latex = classes.has(cls.c) ? cls.c : (TWIN_CLASSES.get(cls.c) ?? cls.c);
  if (!classes.has(latex)) continue;
  for (const strokes of cls.test.slice(0, BENCH_N)) drawings.push({ latex, strokes });
}
console.log(
  `benchmarking ${drawings.length} held-out drawings ` +
    `(BENCH_N=${BENCH_N}) over ${classes.size} classes…`,
);

const RECALL_K = [16, 24, 32, 48, 64, 96];
const recallHits = new Map(RECALL_K.map((k) => [k, 0]));
let top1 = 0;
let top3 = 0;
let top5 = 0;
let noMatch = 0;
let confident = 0;
let confidentRight = 0;
const correctScores = [];
const confusion = new Map();
const perClass = new Map();
let coarseMs = 0;
let recogniseMs = 0;

for (const { latex, strokes } of drawings) {
  let t = performance.now();
  const coarsePos = matcher.coarseOrder(strokes).indexOf(latex);
  coarseMs += performance.now() - t;
  for (const k of RECALL_K) {
    if (coarsePos >= 0 && coarsePos < k) recallHits.set(k, recallHits.get(k) + 1);
  }

  t = performance.now();
  const recognition = matcher.recognise(strokes);
  recogniseMs += performance.now() - t;
  const { candidates } = recognition;
  const rank = candidates.findIndex((candidate) => candidate.latex === latex);
  if (rank === 0) top1++;
  if (rank >= 0 && rank < 3) top3++;
  if (rank >= 0 && rank < 5) top5++;
  if (candidates.length === 0) noMatch++;
  if (recognition.confident) {
    confident++;
    if (rank === 0) confidentRight++;
  }
  if (rank === 0) {
    correctScores.push(candidates[0].score);
  } else if (candidates[0]) {
    const pair = `${latex} -> ${candidates[0].latex}`;
    confusion.set(pair, (confusion.get(pair) ?? 0) + 1);
  }

  const stats = perClass.get(latex) ?? { n: 0, hit: 0 };
  stats.n++;
  if (rank === 0) stats.hit++;
  perClass.set(latex, stats);
}

const total = drawings.length;
const percent = (a, b) => (100 * a) / b;
const pc = (a, b) => `${percent(a, b).toFixed(1)}%`;
const quantile = (values, q) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]?.toFixed(2);
};

console.log(`\n=== accuracy (SHORTLIST=${SHORTLIST}) ===`);
console.log(`top-1 ${pc(top1, total)}  top-3 ${pc(top3, total)}  top-5 ${pc(top5, total)}  (n=${total})`);
console.log(`no close match: ${pc(noMatch, total)}`);
console.log(
  `confident: ${pc(confident, total)} of drawings, ${pc(confidentRight, confident)} of those right`,
);
console.log(`\n=== coarse prefilter recall (the fine stage's ceiling) ===`);
for (const k of RECALL_K) console.log(`  recall@${String(k).padStart(3)}  ${pc(recallHits.get(k), total)}`);
console.log(`\n=== winning scores (for threshold calibration) ===`);
console.log(`correct winner score  p50 ${quantile(correctScores, 0.5)}  p90 ${quantile(correctScores, 0.9)}`);
console.log(`\n=== timing (Node, this machine) ===`);
console.log(
  `coarse ${(coarseMs / total).toFixed(1)} ms/drawing, recognise ${(recogniseMs / total).toFixed(1)} ms/drawing`,
);
console.log(`\n=== top confusions ===`);
[...confusion.entries()]
  .sort((a, b) => b[1] - a[1])
  .slice(0, 20)
  .forEach(([pair, n]) => console.log(`  ${n}x  ${pair}`));
const zero = [...perClass.entries()].filter(([, s]) => s.hit === 0);
console.log(`\nclasses with 0 top-1 hits: ${zero.length} of ${perClass.size}`);
console.log(zero.slice(0, 40).map(([latex, s]) => `${latex}(0/${s.n})`).join('  '));

if (check) {
  const measured = {
    'top-1': percent(top1, total),
    'top-3': percent(top3, total),
    'top-5': percent(top5, total),
    'coarse recall at the shortlist': percent(recallHits.get(SHORTLIST) ?? 0, total),
    'confident verdicts that are right': percent(confidentRight, confident),
    'drawings given a confident verdict': percent(confident, total),
  };
  if (!RECALL_K.includes(SHORTLIST)) throw new Error(`recall is not measured at SHORTLIST=${SHORTLIST}`);
  if (BENCH_N !== 4) throw new Error('the claimed figures are measured at BENCH_N=4');
  // Claims are quoted to one decimal place, so they are compared at it.
  const falls = (name) => Number(measured[name].toFixed(1)) < CLAIMED[name];
  const below = Object.keys(CLAIMED).filter(falls);
  console.log('\n=== check against the claimed figures ===');
  for (const [name, claim] of Object.entries(CLAIMED)) {
    console.log(`  ${falls(name) ? 'FAIL' : 'ok  '}  ${name}: ${measured[name].toFixed(1)}% (claimed ${claim.toFixed(1)}%)`);
  }
  if (below.length > 0) process.exit(1);
}
