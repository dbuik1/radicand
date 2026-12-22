import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

/**
 * Code comments state constraints that hold today. A plan-stage label, a
 * pointer to a design document or a "this replaced X" aside carries nothing
 * once the plan is archived or the earlier code is gone, so none of them
 * may appear in a comment. The scan covers every source, test and script
 * file, HTML included; generated data and build output are skipped.
 */
const ROOT = join(__dirname, '..');
const SCANNED_DIRS = ['src', 'tests', 'scripts'];
const SKIPPED_DIRS = new Set(['node_modules', 'dist', 'data']);
const SCANNED_EXTENSIONS = /\.(ts|mjs|css|html)$/;

const RETIRED_NAMES = /\bstyle toolbar\b|\bStyle (▾ )?menu\b|\bMore (▾ )?menu\b|\bMy library\b|\bCompact view\b/i;

/** The title of an `it`, `test` or `describe` call opening on this line. */
const TEST_TITLE = /\b(?:it|test|describe)(?:\.\w+)?\(\s*(['"`])(.*?)\1/;

const FORBIDDEN: Array<{ pattern: RegExp; reason: string }> = [
  {
    pattern: /\b(L[1-5]|R[1-4][abc]?|S[0-3]|C[0-3])\b/,
    reason: 'plan-stage label – state the constraint the stage delivered',
  },
  {
    pattern: /\b(as|per) the plan\b|\bas (discussed|agreed|requested|instructed)\b|\bper (CLAUDE|AGENTS)\.md\b|\bper the spec\b/i,
    reason: 'provenance – state the constraint, not where it came from',
  },
  {
    pattern: /\bhandoff\b|\bartboards?\b|\bredesign\b|\bused to be\b|\bsame as before\b|\bpreviously\b/i,
    reason: 'point-in-time reference – state what holds now',
  },
  {
    pattern: RETIRED_NAMES,
    reason: 'retired control name – the Styles category, the Settings button, the Library tab',
  },
];

function listFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      if (!SKIPPED_DIRS.has(name)) listFiles(full, out);
    } else if (SCANNED_EXTENSIONS.test(name)) {
      out.push(full);
    }
  }
  return out;
}

/** The comment text of each line of an HTML file, or null for a line that holds none. */
function htmlCommentLines(source: string): Array<string | null> {
  let inComment = false;
  return source.split('\n').map((line) => {
    let text = '';
    let rest = line;
    for (;;) {
      if (inComment) {
        const end = rest.indexOf('-->');
        text += ` ${end === -1 ? rest : rest.slice(0, end)}`;
        if (end === -1) break;
        inComment = false;
        rest = rest.slice(end + 3);
      } else {
        const start = rest.indexOf('<!--');
        if (start === -1) break;
        inComment = true;
        rest = rest.slice(start + 4);
      }
    }
    return text === '' ? null : text.trim();
  });
}

/** The comment text of each line, or null for a line that holds none. */
function commentLines(source: string, file = ''): Array<string | null> {
  if (file.endsWith('.html')) return htmlCommentLines(source);
  let inBlock = false;
  return source.split('\n').map((line) => {
    const trimmed = line.trim();
    if (inBlock) {
      if (trimmed.includes('*/')) inBlock = false;
      return trimmed;
    }
    if (trimmed.startsWith('/*')) {
      inBlock = !trimmed.includes('*/');
      return trimmed;
    }
    if (trimmed.startsWith('//')) return trimmed;
    return null;
  });
}

describe('code comments', () => {
  it('state constraints, never plan stages, design documents or retired names', () => {
    const offences: string[] = [];
    for (const dir of SCANNED_DIRS) {
      for (const file of listFiles(join(ROOT, dir))) {
        const lines = commentLines(readFileSync(file, 'utf8'), file);
        lines.forEach((text, index) => {
          if (text === null) return;
          for (const { pattern, reason } of FORBIDDEN) {
            if (pattern.test(text)) {
              offences.push(`${relative(ROOT, file)}:${index + 1} [${reason}] ${text}`);
            }
          }
        });
      }
    }
    expect(offences).toEqual([]);
  });
});

describe('test titles', () => {
  it('never name a retired control: a title names what the user can find', () => {
    const offences: string[] = [];
    for (const dir of SCANNED_DIRS) {
      for (const file of listFiles(join(ROOT, dir))) {
        readFileSync(file, 'utf8')
          .split('\n')
          .forEach((line, index) => {
            const title = TEST_TITLE.exec(line)?.[2];
            if (title !== undefined && RETIRED_NAMES.test(title)) {
              offences.push(`${relative(ROOT, file)}:${index + 1} ${title}`);
            }
          });
      }
    }
    expect(offences).toEqual([]);
  });
});
