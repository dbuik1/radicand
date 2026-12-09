/**
 * The one `\`-trigger namespace the field sees, composed from the two
 * stores that own triggers: the user's shortcuts and the library. A shortcut is
 * asked first – it exists for nothing else – then a library entry with the
 * same trigger. The authoring forms validate against the whole namespace
 * (triggerProblem), so a clash can only arrive by import, and then the
 * shortcut wins predictably.
 */
import { validateLatex } from 'mathlive';
import { announce } from './a11y';
import type { EditorController, EditorTriggers, TriggerEntry, UserEntry } from './editor';
import {
  findLibraryTrigger,
  getLibraryEntries,
  isLibraryTriggerPrefix,
  onLibraryChange,
  recordLibraryUse,
} from './library';
import type { LibraryEntry } from './library';
import { spokenName } from './name-maths';
import {
  findShortcut,
  getShortcuts,
  isShortcutPrefix,
  onShortcutsChange,
  recordShortcutUse,
  shortcutLabel,
  TRIGGER_PATTERN,
} from './shortcuts';
import type { Shortcut } from './shortcuts';

/** A shortcut as every insertion route sees it. */
export function fromShortcut(shortcut: Shortcut): TriggerEntry {
  return {
    id: shortcut.id,
    trigger: shortcut.trigger,
    name: shortcutLabel(shortcut),
    body: shortcut.latex,
    ...(shortcut.keywords !== undefined ? { keywords: shortcut.keywords } : {}),
  };
}

/** A library formula as every insertion route sees it; `trigger` only when it has one. */
export function fromLibrary(entry: LibraryEntry): UserEntry & { trigger?: string } {
  return {
    id: entry.id,
    name: spokenName(entry.name),
    body: entry.body,
    ...(entry.trigger !== undefined ? { trigger: entry.trigger } : {}),
    ...(entry.keywords !== undefined ? { keywords: entry.keywords } : {}),
  };
}

const withTrigger = (entry: UserEntry & { trigger?: string }): entry is TriggerEntry =>
  entry.trigger !== undefined;

// Ids are UUIDs, so the store that knows the id is the one that owns it.
function recordUse(id: string): void {
  if (getShortcuts().some((shortcut) => shortcut.id === id)) recordShortcutUse(id);
  else recordLibraryUse(id);
}

function inserted(entry: Pick<UserEntry, 'id' | 'name'>, wrapped: boolean): void {
  recordUse(entry.id);
  announce(`Inserted ${entry.name}${wrapped ? ' around the selection' : ''}`);
}

/**
 * Insert a library formula or shortcut picked from a list – its tab or the
 * quick search – exactly as typing its trigger would: a selection goes into
 * the first empty slot, the use is recorded and the insert announced.
 */
export function insertUserEntry(editor: EditorController, entry: UserEntry, focus: boolean): void {
  inserted(entry, editor.insertEntry(entry.body, { focus }));
}

function lookup(name: string): TriggerEntry | null {
  const shortcut = findShortcut(name);
  if (shortcut) return fromShortcut(shortcut);
  const entry = findLibraryTrigger(name);
  if (!entry) return null;
  const own = fromLibrary(entry);
  return withTrigger(own) ? own : null;
}

// The finder reads the whole list on every keystroke, so it is built once
// per change to either store rather than once per query.
let listed: TriggerEntry[] | null = null;
const invalidate = (): void => {
  listed = null;
};
onShortcutsChange(invalidate);
onLibraryChange(invalidate);

function list(): readonly TriggerEntry[] {
  if (listed === null) {
    listed = [
      ...getShortcuts().map(fromShortcut),
      ...getLibraryEntries().map(fromLibrary).filter(withTrigger),
    ];
  }
  return listed;
}

/** The composed trigger store the editor is created with. */
export const editorTriggers: EditorTriggers = {
  isPrefix: (prefix) => isShortcutPrefix(prefix) || isLibraryTriggerPrefix(prefix),
  lookup,
  list,
  inserted,
};

/** What is wrong with a trigger; callers branch on `kind`, never on the words. */
export type TriggerProblemKind =
  | 'not-letters'
  | 'too-short'
  | 'latex-command'
  | 'shortcut'
  | 'formula';

export interface TriggerProblem {
  kind: TriggerProblemKind;
  /** One sentence for the person typing, naming their fix. */
  message: string;
}

/**
 * Why a trigger string is unacceptable, or null when it is fine. A strict
 * prefix of a real command is deliberately allowed – triggers never
 * auto-accept, so a prefix cannot interfere with typing the command.
 * `excludeId` is the entry being edited, so its own trigger does not
 * self-collide.
 */
export function triggerProblem(trigger: string, excludeId?: string): TriggerProblem | null {
  if (trigger === '') return null;
  if (!/^[a-zA-Z]+$/.test(trigger)) {
    return { kind: 'not-letters', message: 'Use letters only, with no spaces or digits.' };
  }
  if (!TRIGGER_PATTERN.test(trigger)) {
    return { kind: 'too-short', message: 'Use two or more letters.' };
  }
  if (validateLatex(`\\${trigger}`).length === 0) {
    return {
      kind: 'latex-command',
      message: `\\${trigger} is already a LaTeX command. Choose another trigger.`,
    };
  }
  if (getShortcuts().some((s) => s.trigger === trigger && s.id !== excludeId)) {
    return {
      kind: 'shortcut',
      message: `A shortcut already uses \\${trigger}. Choose another trigger.`,
    };
  }
  if (getLibraryEntries().some((e) => e.trigger === trigger && e.id !== excludeId)) {
    return {
      kind: 'formula',
      message: `A formula already uses \\${trigger}. Choose another trigger.`,
    };
  }
  return null;
}
