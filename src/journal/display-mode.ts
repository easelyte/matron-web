/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The per-person display mode (the journal's `display_mode` setting): Quiet shows answers only,
 * Standard adds a short line for what the agent did, Developer shows everything. A journal that
 * has no such setting yet, or sends a value this client does not know, reads as Quiet.
 */

import { createContext, useSyncExternalStore } from "react";

import type { MatronJournalClient } from "./client";
import type { DisplayMode } from "./types";

export const DISPLAY_MODES: readonly { value: DisplayMode; label: string; help: string }[] = [
    { value: "quiet", label: "Quiet", help: "Answers only. Tool steps and system lines stay folded away." },
    { value: "standard", label: "Standard", help: "Answers, with a short line for what the agent did." },
    { value: "developer", label: "Developer", help: "Everything: tool steps, system events and raw details." },
];

export function parseDisplayMode(raw: unknown): DisplayMode {
    return raw === "standard" || raw === "developer" ? raw : "quiet";
}

const noSubscription = (): (() => void) => () => undefined;

/** The signed-in person's display mode; re-renders when the journal changes it. */
export function useDisplayMode(client: MatronJournalClient): DisplayMode {
    return useSyncExternalStore(
        // A bare test double has no subscribe.
        client.subscribe ?? noSubscription,
        () => parseDisplayMode(client.getSnapshot().userSettings?.display_mode),
        () => "quiet",
    );
}

/**
 * Whether the timeline below folds the cards Quiet folds to one line (an approved ask, a reminder,
 * a decision nobody waits on). On only in Quiet on the new look, and off under the Coordinator's
 * Everything switch; anywhere else the cards show whole, as in Standard.
 */
export const QuietFolds = createContext(false);

/** The old "Show the work" / Developer view switch, now derived from the mode. */
export const showsTheWork = (mode: DisplayMode): boolean => mode === "developer";

/**
 * The chat header's second line keeps the box name only, except in Developer mode, which also
 * shows the agent, model, effort and folder there. Set this to false to drop them in Developer too.
 */
export const HEADER_MODEL_IN_DEVELOPER = true;
