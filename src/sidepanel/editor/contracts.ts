/**
 * The types the editor and its `\` finder share with the host: the trigger
 * store the host passes in and the callback for a finder insert. They sit
 * apart from both modules so neither imports the other for its types.
 */

/** A library formula or shortcut, as every insertion route sees it. */
export interface UserEntry {
  id: string;
  /** Announced as "Inserted <name>"; the finder's row label. */
  name: string;
  /** The LaTeX to insert, placeholders selected. */
  body: string;
  /** '; '-separated synonyms the finder matches by description. */
  keywords?: string;
}

/** A shortcut or library formula reached by typing its `\`-trigger. */
export interface TriggerEntry extends UserEntry {
  /** The letters typed after the `\`. */
  trigger: string;
}

/** The host's `\`-trigger store, resolved by name as the user types. */
export interface EditorTriggers {
  /** Is `prefix` the start of at least one trigger? Keeps the buffer alive. */
  isPrefix(prefix: string): boolean;
  /** The entry for a fully typed trigger, or null when none matches. */
  lookup(name: string): TriggerEntry | null;
  /** Every trigger, for the finder's suggestions. */
  list(): readonly TriggerEntry[];
  /**
   * Called once an entry has been inserted, `wrapped` when it took the
   * selection: the host records the use and announces it.
   */
  inserted(entry: Pick<UserEntry, 'id' | 'name'>, wrapped: boolean): void;
}

/** A symbol the finder has just inserted; the host keeps the recent list. */
export type FinderInsertListener = (symbol: { glyph: string; label: string; latex: string }) => void;
