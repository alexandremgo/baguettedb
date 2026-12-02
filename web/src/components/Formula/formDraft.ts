/**
 * The local draft of a form holding long text: its unsaved input is mirrored to the browser's storage, so a
 * reload or a close loses nothing, and the form reopens on it. A draft remembers the values the form was seeded
 * with when it was written, which tells a draft still current from one written against values that have since
 * changed.
 */

import { useEffect } from "react";
import type { FormulaParam } from "../../api/formulas";
import { clearDraft, readDraft, writeDraft } from "../../utils/drafts";
import { isLongTextParam, type ParamFieldValue } from "./params";

export type FormFields = Record<string, ParamFieldValue>;

interface StoredDraft {
  baseline: string;
  fields: FormFields;
}

export interface FormDraft {
  key: string;
  /** The values the form starts from when it has no draft: what "unchanged" means. */
  seeded: FormFields;
  baseline: string;
  /** The form opened on input left by an earlier session. */
  restored: boolean;
  /** The seeded values differ from the ones the restored draft was written against. */
  stale: boolean;
}

/** Opens the draft kept under `key` for a form seeded with `seeded`, and returns the fields the form starts
 *  from: the stored draft's when there is one, the seeded ones otherwise. */
export function openFormDraft(key: string, seeded: FormFields): { draft: FormDraft; initial: FormFields } {
  const baseline = JSON.stringify(seeded);
  const stored = readDraft<StoredDraft>(key);
  return {
    draft: {
      key,
      seeded,
      baseline,
      restored: stored !== null,
      stale: stored !== null && stored.baseline !== baseline,
    },
    initial: stored?.fields ?? seeded,
  };
}

/** Makes `seeded` the values the draft counts as unchanged: input equal to them is no longer a draft. */
export function rebaseFormDraft(draft: FormDraft, seeded: FormFields): FormDraft {
  return { ...draft, seeded, baseline: JSON.stringify(seeded), restored: false, stale: false };
}

/** Mirrors a form's input into its draft while it differs from what the form started from, and drops the draft
 *  once it does not. Returns whether the input differs. A form without a draft is never dirty. */
export function useFormDraftSync(draft: FormDraft | null, fields: FormFields): boolean {
  const dirty = draft !== null && JSON.stringify(fields) !== draft.baseline;
  useEffect(() => {
    if (!draft) return;
    if (dirty) {
      writeDraft(draft.key, { baseline: draft.baseline, fields } satisfies StoredDraft);
    } else {
      clearDraft(draft.key);
    }
  }, [draft, dirty, fields]);
  return dirty;
}

/** The long text a form holds, its fields one after the other: what is worth keeping when the rest is given up. */
export function longTextOf(params: FormulaParam[], fields: FormFields): string {
  return params
    .filter(isLongTextParam)
    .map((p) => fields[p.name]?.raw ?? "")
    .filter((text) => text.trim() !== "")
    .join("\n\n");
}
