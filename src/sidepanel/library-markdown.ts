/**
 * The library as a Markdown document: a formula sheet to read, print or
 * paste into notes, beside the JSON file that is the backup. Each formula is
 * its name as a heading over its LaTeX as `$$ … $$` display maths; with any
 * categories, the formulae sit under a heading per category, A–Z, and those
 * with none come last under "Uncategorised". Not an import format.
 */
import type { LibraryEntry } from './library';
import { categoriesOf, categoryKey } from './library-filter';
import { stripRedundantFences } from './latex-clean';
import { splitName } from './name-maths';

/** Characters Markdown would read as formatting, or as maths, in plain text. */
const MARKDOWN_SPECIAL = /[\\`*_[\]<>#|~$]/g;

function escapeText(text: string): string {
  return text.replace(MARKDOWN_SPECIAL, (char) => `\\${char}`);
}

/** A formula name as heading text: plain parts escaped, maths as `$ … $`. */
function headingText(name: string): string {
  const text = splitName(name.trim())
    .map((part) => ('latex' in part ? `$${part.latex}$` : escapeText(part.text)))
    .join('');
  return text === '' ? 'Untitled formula' : text;
}

/**
 * The body as display maths. An empty slot has no LaTeX outside MathLive,
 * so it becomes a box; a blank line would end the maths block in Markdown.
 */
function displayMaths(body: string, tidy: boolean): string {
  const latex = body
    .replace(/\\placeholder(?:\[[^\]]*\])?\{\}/g, '\\square ')
    .replace(/\n\s*\n/g, '\n')
    .trim();
  return `$$\n${tidy ? stripRedundantFences(latex) : latex}\n$$`;
}

function section(entries: readonly LibraryEntry[], level: string, tidy: boolean): string[] {
  return [...entries]
    .sort((a, b) => a.name.localeCompare(b.name, 'en'))
    .flatMap((entry) => [`${level} ${headingText(entry.name)}`, displayMaths(entry.body, tidy)]);
}

export function libraryMarkdown(entries: readonly LibraryEntry[], tidy: boolean): string {
  const blocks = ['# Formulae'];
  const categories = categoriesOf(entries);
  if (categories.length === 0) {
    blocks.push(...section(entries, '##', tidy));
  } else {
    for (const category of categories) {
      blocks.push(`## ${escapeText(category.label)}`);
      blocks.push(...section(entries.filter((e) => categoryKey(e) === category.key), '###', tidy));
    }
    const other = entries.filter((e) => categoryKey(e) === null);
    if (other.length > 0) blocks.push('## Uncategorised', ...section(other, '###', tidy));
  }
  return `${blocks.join('\n\n')}\n`;
}
