import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

/**
 * One name per concept, and no claim the code does not keep. Each entry
 * pairs a retired or false wording with the one to use instead, so a hit
 * says what to write. The user-facing documents are scanned whole; source
 * files only for the interface strings that once carried another name.
 */
const ROOT = join(__dirname, '..');

// PRIVACY.md is the store listing's privacy page, so it describes the
// published version and keeps that version's names. Add it here again when
// the page is updated for 1.3.0.
const DOCS = [
  'README.md',
  'PRODUCT.md',
  'docs/user-guide.md',
  'docs/store/listing.md',
  'docs/presentation-options.md',
  'docs/releasing.md',
];

const DOC_TERMS: Array<{ pattern: RegExp; instead: string }> = [
  { pattern: /nothing leaves your browser/i, instead: 'no network requests' },
  {
    pattern: /settings (stay|are stored) in your browser/i,
    instead: 'settings sync through your Chrome profile when Chrome sync is on',
  },
  { pattern: /being worked on|changes quickly/i, instead: 'a checkable fact, not a promise or a pace' },
  { pattern: /Show or hide the symbols|show the symbols\b/i, instead: 'Show or hide the tabs (Ctrl+Shift+Y)' },
  { pattern: /no longer command/i, instead: 'not the start of a longer command' },
  { pattern: /starter pack/i, instead: 'starter formulae' },
  { pattern: /\bsource view\b|\bLaTeX source\b/, instead: 'Equation source' },
  { pattern: /\b(Recent|Matrix) tab\b/, instead: 'the Recent or Matrix category' },
  { pattern: /\bfont size\b/i, instead: 'text size' },
];

const SOURCE_DIRS = ['src'];
const SOURCE_FILE = /\.(ts|html)$/;
const SKIPPED = /\.test\.ts$/;

const SOURCE_TERMS: Array<{ pattern: RegExp; instead: string }> = [
  { pattern: /'Font size'/, instead: "'Text size'" },
  { pattern: /'Tools'/, instead: "'Tabs' for the tab area" },
  { pattern: /'Matching commands'/, instead: "'Command list'" },
  { pattern: /'Symbol search box'/, instead: "'Find a symbol box'" },
  { pattern: /'Show or hide the symbols/, instead: "'Show or hide the tabs'" },
  { pattern: /\d \{?%/, instead: 'no space before % (80%)' },
];

function listFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) listFiles(full, out);
    else if (SOURCE_FILE.test(name) && !SKIPPED.test(name)) out.push(full);
  }
  return out;
}

function scan(file: string, terms: Array<{ pattern: RegExp; instead: string }>, out: string[]): void {
  readFileSync(file, 'utf8')
    .split('\n')
    .forEach((line, index) => {
      for (const { pattern, instead } of terms) {
        if (pattern.test(line)) out.push(`${relative(ROOT, file)}:${index + 1} [use ${instead}] ${line.trim()}`);
      }
    });
}

describe('copy terms', () => {
  it('the user documents use one name per concept and claim only what holds', () => {
    const offences: string[] = [];
    for (const doc of DOCS) scan(join(ROOT, doc), DOC_TERMS, offences);
    expect(offences).toEqual([]);
  });

  it('interface strings use the same names as the documents', () => {
    const offences: string[] = [];
    for (const dir of SOURCE_DIRS) {
      for (const file of listFiles(join(ROOT, dir))) scan(file, SOURCE_TERMS, offences);
    }
    expect(offences).toEqual([]);
  });
});
