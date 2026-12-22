/**
 * Copy runtime assets out of node_modules into `public/` so they are bundled
 * with the extension and served locally.
 *
 * Why: several dependencies load data at runtime from a configurable directory.
 * For an offline extension that must make **no network requests** we bundle
 * them and point each library at the packaged copies:
 * - MathLive's KaTeX fonts and optional keypress sounds
 *   (`fontsDirectory` / `soundsDirectory`).
 * - Speech Rule Engine's locale "mathmaps". We ship only English
 *   (`base.json` + `en.json`) to keep the bundle lean – the UI is en-GB –
 *   plus `nemeth.json` for Nemeth braille, fetched only when the source
 *   view shows braille.
 *
 * The same run writes `public/THIRD-PARTY-NOTICES.txt`: every third-party
 * component that reaches `dist/` (MathLive, the KaTeX fonts, STIX Two Math, Inter,
 * Speech Rule Engine, MiniSearch, and the three data sets behind symbol
 * search and draw-to-find) is redistributed under a licence that
 * requires its copyright notice and licence text to travel with each copy.
 * The file is assembled from the packages' own licence files so a dependency
 * bump can never ship a stale text; `scripts/check-no-network.mjs` fails the
 * build if it is missing from `dist/`.
 *
 * `public/` is git-ignored: these are vendored files regenerated from the
 * pinned dependencies on every install/build, so there is no need to commit
 * them.
 */
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const mathlive = resolve(root, 'node_modules', 'mathlive');
const sre = resolve(root, 'node_modules', 'speech-rule-engine');
const minisearch = resolve(root, 'node_modules', 'minisearch');

/** Whole-directory copies. */
const dirJobs = [
  { from: resolve(mathlive, 'fonts'), to: resolve(root, 'public', 'fonts') },
  { from: resolve(mathlive, 'sounds'), to: resolve(root, 'public', 'sounds') },
];

for (const { from, to } of dirJobs) {
  await rm(to, { recursive: true, force: true });
  await mkdir(to, { recursive: true });
  await cp(from, to, { recursive: true });
  console.log(`copied ${from} -> ${to}`);
}

/** Selected SRE locale maps: English speech and Nemeth braille. */
const sreMaps = resolve(root, 'public', 'sre', 'mathmaps');
await rm(sreMaps, { recursive: true, force: true });
await mkdir(sreMaps, { recursive: true });
for (const file of ['base.json', 'en.json', 'nemeth.json']) {
  const from = resolve(sre, 'lib', 'mathmaps', file);
  await cp(from, resolve(sreMaps, file));
  console.log(`copied ${from} -> ${resolve(sreMaps, file)}`);
}

/**
 * Third-party notices. Each entry names the component as the user sees it,
 * where it lives in the package, and the licence text it ships under.
 */
const version = async (pkg) =>
  JSON.parse(await readFile(resolve(root, 'node_modules', pkg, 'package.json'), 'utf8')).version;

// The STIX licence file opens with the STIX copyright header, then the full
// OFL 1.1 text from its first rule line; the KaTeX faces are under the same
// licence, so one copy of the text serves both font sets.
const stixLicence = await readFile(resolve(root, 'src', 'assets', 'fonts', 'OFL.txt'), 'utf8');
const oflStart = stixLicence.indexOf('-----');
if (oflStart < 0) throw new Error('src/assets/fonts/OFL.txt: OFL text not found after the STIX header');
const stixHeader = stixLicence.slice(0, oflStart).trim();
const oflText = stixLicence.slice(oflStart).trim();

// The KaTeX faces carry their copyright only inside the font binaries; this
// is that statement, with every face's name reserved as the OFL requires.
const katexHeader = [
  'Copyright (c) 2009-2010 Design Science, Inc.',
  'Copyright (c) 2014-2018 Khan Academy',
  'with Reserved Font Names "KaTeX_AMS", "KaTeX_Caligraphic", "KaTeX_Fraktur",',
  '"KaTeX_Main", "KaTeX_Math", "KaTeX_SansSerif", "KaTeX_Script", "KaTeX_Size1",',
  '"KaTeX_Size2", "KaTeX_Size3", "KaTeX_Size4" and "KaTeX_Typewriter".',
  '',
  'This Font Software is licensed under the SIL Open Font License, Version 1.1.',
].join('\n');

const rule = (title) => `${'='.repeat(72)}\n${title}\n${'='.repeat(72)}`;

// The copyright statement held in the Inter font files' name table.
const interHeader = 'Copyright 2016 The Inter Project Authors (https://github.com/rsms/inter)';

const sections = [
  {
    title: `MathLive ${await version('mathlive')} – MIT License`,
    body: (await readFile(resolve(mathlive, 'LICENSE.txt'), 'utf8')).trim(),
  },
  {
    title: 'KaTeX fonts (dist/fonts/), STIX Two Math and Inter (dist/assets/) – SIL Open Font License 1.1',
    body: `${katexHeader}\n\n${stixHeader}\n\n${interHeader}\n\n${oflText}`,
  },
  {
    title: `Speech Rule Engine ${await version('speech-rule-engine')} – Apache License 2.0`,
    body: (await readFile(resolve(sre, 'LICENSE'), 'utf8')).trim(),
  },
  {
    title: `MiniSearch ${await version('minisearch')} – MIT License`,
    body: (await readFile(resolve(minisearch, 'LICENSE.txt'), 'utf8')).trim(),
  },
  // The three data sets below ship as derived data inside the bundles, so
  // their notices have to be readable in the package itself.
  {
    title: 'Draw-to-find stroke prototypes – Open Database License (ODbL) 1.0',
    body: [
      'Derived from the Detexify training data by Daniel Kirsch and the Detexify',
      'contributors: https://github.com/kirel/detexify-data',
      '',
      'The prototypes are a derivative database: drawings were mapped to symbols,',
      'filtered, clustered and quantised. They are made available under the Open',
      'Database License 1.0: https://opendatacommons.org/licenses/odbl/1-0/',
      'The derived data is published at https://github.com/dbuik1/radicand',
      '(src/assets/draw-prototypes.json).',
    ].join('\n'),
  },
  {
    title: 'Symbol search aliases from unicode.xml – W3C Software Notice and License',
    body: [
      'Copyright David Carlisle 1999-2025',
      '',
      'Use and distribution of this code are permitted under the terms of the',
      'W3C Software Notice and License.',
      'http://www.w3.org/Consortium/Legal/2002/copyright-software-20021231.html',
      '',
      'Source: https://github.com/w3c/xml-entities (unicode.xml at commit',
      'ea3b5d3bce7e79601ced3ec124df8bbbd1ac3298). Changes, made on 2026-09-29: the',
      'data was filtered to the characters this extension renders, cleaned and',
      'reformatted; nothing of the original file ships verbatim.',
      '',
      // The licence asks for its full text wherever users of the work can see
      // it, and the extension runs offline, so the text travels in the package.
      'W3C SOFTWARE NOTICE AND LICENSE',
      '',
      'This work (and included software, documentation such as READMEs, or other',
      'related items) is being provided by the copyright holders under the',
      'following license.',
      '',
      'License',
      '',
      'By obtaining, using and/or copying this work, you (the licensee) agree that',
      'you have read, understood, and will comply with the following terms and',
      'conditions.',
      '',
      'Permission to copy, modify, and distribute this software and its',
      'documentation, with or without modification, for any purpose and without fee',
      'or royalty is hereby granted, provided that you include the following on ALL',
      'copies of the software and documentation or portions thereof, including',
      'modifications:',
      '',
      '1. The full text of this NOTICE in a location viewable to users of the',
      '   redistributed or derivative work.',
      '2. Any pre-existing intellectual property disclaimers, notices, or terms and',
      '   conditions. If none exist, the W3C Software Short Notice should be',
      '   included (hypertext is preferred, text is permitted) within the body of',
      '   any redistributed or derivative code.',
      '3. Notice of any changes or modifications to the files, including the date',
      '   changes were made. (We recommend you provide URIs to the location from',
      '   which the code is derived.)',
      '',
      'Disclaimers',
      '',
      'THIS SOFTWARE AND DOCUMENTATION IS PROVIDED "AS IS," AND COPYRIGHT HOLDERS',
      'MAKE NO REPRESENTATIONS OR WARRANTIES, EXPRESS OR IMPLIED, INCLUDING BUT NOT',
      'LIMITED TO, WARRANTIES OF MERCHANTABILITY OR FITNESS FOR ANY PARTICULAR',
      'PURPOSE OR THAT THE USE OF THE SOFTWARE OR DOCUMENTATION WILL NOT INFRINGE',
      'ANY THIRD PARTY PATENTS, COPYRIGHTS, TRADEMARKS OR OTHER RIGHTS.',
      '',
      'COPYRIGHT HOLDERS WILL NOT BE LIABLE FOR ANY DIRECT, INDIRECT, SPECIAL OR',
      'CONSEQUENTIAL DAMAGES ARISING OUT OF ANY USE OF THE SOFTWARE OR',
      'DOCUMENTATION.',
      '',
      'The name and trademarks of copyright holders may NOT be used in advertising',
      'or publicity pertaining to the software without specific, written prior',
      'permission. Title to copyright in this software and any associated',
      'documentation will at all times remain with copyright holders.',
    ].join('\n'),
  },
  {
    title: 'Symbol names from unimathsymbols.txt – LaTeX Project Public Licence 1.3',
    body: [
      'unimathsymbols.txt by Günter Milde, taken from',
      'https://github.com/kawabata/math-symbols and licensed under the LaTeX',
      'Project Public Licence 1.3 or later: https://www.latex-project.org/lppl/',
      '',
      'The symbol index is a modified, renamed derivative: LaTeX commands and',
      'descriptions were extracted, filtered and reformatted. The original file is',
      'not included.',
    ].join('\n'),
  },
];

const notices =
  'THIRD-PARTY NOTICES\n\n' +
  'This extension bundles the following components. Each is the property of\n' +
  'its copyright holders and is redistributed under the licence reproduced\n' +
  'beneath its name.\n\n' +
  sections.map(({ title, body }) => `${rule(title)}\n\n${body}\n`).join('\n') +
  '\n';

const noticesPath = resolve(root, 'public', 'THIRD-PARTY-NOTICES.txt');
await writeFile(noticesPath, notices);
console.log(`wrote ${noticesPath}`);
