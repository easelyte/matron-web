/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The routine editor's draft: what its fields hold, how a routine fills them, and what saving
 * sends. Shared by the editor in both looks (CoordinatorSheets.tsx and the new look's sheets), so
 * both send the journal the same thing.
 */

import {
    type Routine,
    type RoutineDraft,
    routineDefaultZone,
    type RoutineTrigger,
    type RoutineTriggerKind,
    type AllowanceTier,
} from "./routines";

export const CRON_LABELS = ["Minute", "Hour", "Day", "Month", "Weekday"];
const DEFAULT_CRON = ["0", "9", "*", "*", "1-5"];

export type Mode = "schedule" | "trigger";

export interface EditorDraft {
    name: string;
    title: string;
    prompt: string;
    tz: string;
    mode: Mode;
    cron: string[];
    triggerKind: RoutineTriggerKind;
    threshold: number;
    /** An allowance_expiring routine's reset window, kept as it is: the editor changes the percent. */
    window: Pick<RoutineTrigger, "fromHours" | "toHours">;
    /** An allowance_expiring routine's tiers; absent on one saved with a single threshold. */
    tiers?: AllowanceTier[];
    enabled: boolean;
}

export function draftTrigger(draft: EditorDraft): RoutineTrigger {
    if (draft.triggerKind !== "allowance_expiring") return { kind: draft.triggerKind, threshold: draft.threshold };
    return draft.tiers
        ? { kind: draft.triggerKind, threshold: draft.tiers[0]?.unusedPct ?? 0, tiers: draft.tiers }
        : { kind: draft.triggerKind, threshold: draft.threshold, ...draft.window };
}

export function initialDraft(routine: Routine | undefined, zone = routineDefaultZone()): EditorDraft {
    if (!routine) {
        return {
            name: "",
            title: "",
            prompt: "",
            tz: zone,
            mode: "schedule",
            cron: DEFAULT_CRON,
            triggerKind: "context_over",
            threshold: 40,
            window: {},
            enabled: true,
        };
    }
    const cron = (routine.schedule ?? "").trim().split(/\s+/);
    return {
        name: routine.name,
        title: routine.title,
        prompt: routine.prompt,
        tz: routine.tz,
        mode: routine.trigger ? "trigger" : "schedule",
        cron: cron.length === 5 ? cron : DEFAULT_CRON,
        triggerKind: routine.trigger?.kind ?? "context_over",
        threshold: routine.trigger?.threshold ?? 40,
        window: { fromHours: routine.trigger?.fromHours, toHours: routine.trigger?.toHours },
        tiers: routine.trigger?.tiers,
        enabled: routine.enabled,
    };
}

/** What saving sends. `enabled` rides only on a create: on an edit the list's switch owns it. */
export function editorRoutineDraft(draft: EditorDraft, isNew: boolean): RoutineDraft {
    const out: RoutineDraft = { title: draft.title, prompt: draft.prompt, tz: draft.tz };
    if (draft.mode === "schedule") out.schedule = draft.cron.map((field) => field.trim()).join(" ");
    else out.trigger = draftTrigger(draft);
    if (isNew) out.enabled = draft.enabled;
    return out;
}
