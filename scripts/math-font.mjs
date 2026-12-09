/**
 * The maths face the panel bundles is a subset of STIX Two Math holding only
 * the characters the panel draws in it: the symbol keys and Recent row
 * (palette-categories.ts, recent.ts), the symbol search (symbol-index.json) and the
 * Draw tab's candidates (draw-prototypes.json). The equation field and
 * every rendered preview use MathLive's own fonts.
 *
 *   node scripts/math-font.mjs           check the subset covers them (postbuild)
 *   node scripts/math-font.mjs --write   rebuild the subset (needs pyftsubset,
 *                                        from `pip install fonttools brotli`)
 *
 * The full font stays in scripts/data/, outside the build. --write records
 * the characters it covered in src/assets/fonts/STIXTwoMath-subset.json;
 * the check fails when a key, symbol or candidate needs one that is not
 * there, naming the command that fixes it.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE = path.join(ROOT, 'scripts/data/STIXTwoMath-Regular.woff2');
const SUBSET = path.join(ROOT, 'src/assets/fonts/STIXTwoMath-subset.woff2');
const COVERAGE = path.join(ROOT, 'src/assets/fonts/STIXTwoMath-subset.json');

const read = (file) => readFileSync(path.join(ROOT, file), 'utf8');

/**
 * A table of characters writeGlyph draws as others, read from
 * src/sidepanel/glyph.ts: subscript letters STIX Two Math lacks become
 * their base letters in a <sub>, and small Greek letters become their
 * mathematical italic forms, so a glyph drawn through it needs those.
 */
function glyphTable(name) {
  const table = read('src/sidepanel/glyph.ts').match(new RegExp(`const ${name}[^=]*=\\s*\\{([^}]*)\\}`));
  if (!table) throw new Error(`src/sidepanel/glyph.ts no longer declares ${name}`);
  return Object.fromEntries([...table[1].matchAll(/(\S)\s*:\s*'(.)'/gu)].map((pair) => [pair[1], pair[2]]));
}

/** What writeGlyph draws for each character it changes. */
function glyphChanges() {
  return { ...glyphTable('SUBSCRIPT_LETTERS'), ...glyphTable('ITALIC_LETTERS') };
}

/**
 * Where the panel draws characters in the maths face: the text of each
 * source, and the module that puts it on screen.
 */
const SOURCES = [
  {
    // Symbol keys (palette-categories.ts) and the Recent row, drawn by the
    // palette grid.
    drawnBy: 'src/sidepanel/palette.ts',
    text: () => {
      const text = [];
      for (const file of ['src/sidepanel/palette-categories.ts', 'src/sidepanel/recent.ts']) {
        for (const match of read(file).matchAll(/glyph: '((?:[^'\\]|\\.)*)'/g)) {
          text.push(match[1].replace(/\\\\/g, '\\'));
        }
      }
      // Matrix keys are drawn as rows×columns.
      text.push('0123456789×');
      return text;
    },
  },
  {
    // The symbol search and the \ finder rows.
    drawnBy: 'src/sidepanel/symbol-list.ts',
    text: () => JSON.parse(read('src/assets/symbol-index.json')).entries.map((entry) => entry.u ?? ''),
  },
  {
    // The Draw tab's candidates.
    drawnBy: 'src/sidepanel/draw-find.ts',
    text: () => JSON.parse(read('src/assets/draw-prototypes.json')).entries.map((entry) => entry.g ?? ''),
  },
];

/** Every code point the panel draws in the maths face, sorted. */
export function neededCodepoints() {
  const letters = glyphChanges();
  const points = new Set();
  for (const source of SOURCES) {
    // Only a module that draws through writeGlyph changes characters;
    // anywhere else the face itself must hold them as written.
    const lowers = /\bwriteGlyph\(/.test(read(source.drawnBy));
    for (const char of source.text().join('')) {
      const drawn = (lowers && letters[char]) || char;
      // Spaces other than the plain one draw nothing.
      if (/\p{Zs}/u.test(drawn) && drawn !== ' ') continue;
      points.add(drawn.codePointAt(0));
    }
  }
  return [...points].sort((a, b) => a - b);
}

const hex = (point) => `U+${point.toString(16).toUpperCase().padStart(4, '0')}`;

if (process.argv.includes('--write')) {
  const points = neededCodepoints();
  execFileSync('pyftsubset', [
    SOURCE,
    `--unicodes=${points.map(hex).join(',')}`,
    '--flavor=woff2',
    // Text layout never reads the MATH table, and the panel draws at sizes
    // where hinting changes nothing.
    '--drop-tables+=MATH',
    '--no-hinting',
    '--desubroutinize',
    `--output-file=${SUBSET}`,
  ]);
  // The characters the subset really holds: the source lacks a few.
  const held = JSON.parse(
    execFileSync('python3', [
      '-c',
      'import json,sys; from fontTools.ttLib import TTFont; print(json.dumps(sorted(TTFont(sys.argv[1]).getBestCmap())))',
      SUBSET,
    ]).toString(),
  );
  writeFileSync(COVERAGE, `${JSON.stringify({ source: path.basename(SOURCE), codepoints: held.map(hex) }, null, 1)}\n`);
  const missing = points.filter((point) => !held.includes(point));
  console.log(
    `Wrote ${path.relative(ROOT, SUBSET)}: ${held.length} characters, ` +
      `${statSync(SOURCE).size} → ${statSync(SUBSET).size} bytes.` +
      (missing.length > 0 ? ` STIX Two Math lacks ${missing.map(hex).join(' ')}.` : ''),
  );
} else {
  const held = new Set(JSON.parse(readFileSync(COVERAGE, 'utf8')).codepoints);
  const missing = neededCodepoints().map(hex).filter((point) => !held.has(point));
  if (missing.length > 0) {
    console.error(
      `✗ maths font check failed: the subset lacks ${missing.join(' ')}. ` +
        'Run `node scripts/math-font.mjs --write`, or draw those characters another way.',
    );
    process.exit(1);
  }
  console.log(`✓ maths font check passed: the subset covers the ${neededCodepoints().length} characters the panel draws in it.`);
}
