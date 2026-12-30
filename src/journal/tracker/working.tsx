/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/**
 * The working indicator at the foot of an item's thread: the same three dots a chat shows while
 * its agent is busy, driven by the item's own `working` block (the journal derives it from the
 * conversation that owns the item). "Working" while that session is mid-turn; "Starting" from the
 * moment the user writes on the item until the agent's turn begins; and, when the session is
 * mid-turn on something that started before the user wrote (`behind_turn`), a line that says so,
 * so the item never reads as the agent working on a reply it has not seen.
 */

import React, { useEffect, useState } from "react";

import type { TrackerWorking } from "../types";

/** The label while the user's reply waits behind a turn already running. */
export const BUSY_ELSEWHERE = "Busy with something else. Yours is next";

/** The indicator's label at `now`, or null when there is nothing to show. A queued state lapses at
 *  its `until`; a state this build does not know is not guessed at. */
export function workingLabel(working: TrackerWorking | null | undefined, now: number): string | null {
    if (!working) return null;
    if (working.until != null && now >= working.until) return null;
    if (working.state === "running") return "Working";
    if (working.state === "queued") return working.behind_turn ? BUSY_ELSEWHERE : "Starting";
    return null;
}

// setTimeout takes a 32-bit delay; a longer one fires at once.
const MAX_TIMER_MS = 2 ** 31 - 1;

/** `workingLabel`, kept current: the journal says when a queued state lapses and nothing arrives
 *  to announce it, so the caller re-renders itself then. */
export function useWorkingLabel(working: TrackerWorking | null | undefined, sessionCanStart = true): string | null {
    // A chat consent item is filed on the room. A queued write there can wake a box,
    // but no session starts a turn under the room's conversation ID.
    if (!sessionCanStart && working?.state === "queued") working = null;
    const [, setLapsed] = useState(0);
    const until = working?.until ?? null;
    useEffect(() => {
        if (until == null) return undefined;
        const wait = until - Date.now();
        if (wait <= 0) return undefined;
        const timer = window.setTimeout(() => setLapsed((n) => n + 1), Math.min(wait, MAX_TIMER_MS));
        return () => window.clearTimeout(timer);
    }, [until]);
    return workingLabel(working, Date.now());
}

/** The new look's working pill mark: three dots that bob in a staggered wave (CSS only; static
 *  under reduced motion). Only mounted while the agent works, so nothing animates at rest. */
export function ActivityDots(): React.ReactElement {
    return (
        <span className="mn_ActivityDots" aria-hidden="true">
            <i />
            <i />
            <i />
        </span>
    );
}

export function WorkingIndicator({
    label,
    floating = false,
}: {
    label: string | null;
    floating?: boolean;
}): React.ReactElement | null {
    if (!label) return null;
    if (floating) {
        return (
            <div className="mj_Activity mj_TypingIndicator mj_TrackerWorking" role="status">
                <ActivityDots />
                <span className="mn_ActivityText">{label}</span>
            </div>
        );
    }
    return (
        <div className="mj_Activity mj_TrackerWorking" role="status">
            <span aria-hidden="true" />
            <span aria-hidden="true" />
            <span aria-hidden="true" />
            {label}
        </div>
    );
}
