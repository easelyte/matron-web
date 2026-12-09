/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Back and Forward for the new app frame's installed window (design shell spec SH-8). A browser
 * tab has the browser's own buttons, so these show only in the installed app window, where
 * there are none; they walk the same browser history.
 */

import React, { createContext, useCallback, useContext, useLayoutEffect, useMemo, useState } from "react";

import { ChevronLeftIcon, ChevronRightIcon } from "../../icons";
import type { ApplyFailure } from "./routes";

export interface HistoryArrowControls {
    canBack: boolean;
    canForward: boolean;
    back(): void;
    forward(): void;
}

export function HistoryArrows({ controls }: { controls: HistoryArrowControls }): React.ReactElement {
    return (
        <span className="mn_ShellHistory" role="group" aria-label="History">
            <button
                type="button"
                className="mn_ShellHistory_button"
                aria-label="Back"
                disabled={!controls.canBack}
                onClick={controls.back}
            >
                <ChevronLeftIcon aria-hidden="true" />
            </button>
            <button
                type="button"
                className="mn_ShellHistory_button"
                aria-label="Forward"
                disabled={!controls.canForward}
                onClick={controls.forward}
            >
                <ChevronRightIcon aria-hidden="true" />
            </button>
        </span>
    );
}

/**
 * Where the one set of arrows goes (SH-8: the top right of the list column's header; with no
 * list column on screen, the page's header):
 *
 *   list      the Chats list header, on Chats (the only destination that shows that list)
 *   chat      the chat's header, when stacked above phone width (the list is hidden)
 *   coordinator  the left end of the Coordinator's header above phone width: it has no list column
 *   subchat   the subagent pane's header, when it covers a chat shown stacked
 *   tasks     the Tasks pane's header, when it covers a chat shown stacked
 *   tracker   the tracker's top bar (For you, Projects, Memories, Search), at any width; on a
 *             phone, a detail page's own head carries them instead (TrackerHeadArrows)
 *   ops       the Ops top bar, at any width
 *   notFound  the not-found page, at any width: it stands in for the destination's page
 */
export type HistorySlot = "list" | "chat" | "coordinator" | "subchat" | "tasks" | "tracker" | "ops" | "notFound";

export function historySlot(
    state: {
        trackerOpen: boolean;
        opsOpen: boolean;
        chatOpen: boolean;
        notFound: boolean;
        /** The Coordinator is on screen: it takes the full width, with no Chats list beside it. */
        coordinator?: boolean;
        /** A pane over the chat, hiding its header, when one is open on top of it. */
        chatCover?: "subchat" | "tasks";
    },
    stacked: boolean,
): HistorySlot {
    if (state.notFound) return "notFound";
    if (state.trackerOpen) return "tracker";
    if (state.opsOpen) return "ops";
    if (state.coordinator) {
        if (state.chatCover === "subchat" || (stacked && state.chatCover)) return state.chatCover;
        return "coordinator";
    }
    if (!stacked || !state.chatOpen) return "list";
    return state.chatCover ?? "chat";
}

/** The installed window's arrows and where they go; undefined in a browser tab or the current frame. */
export const ShellHistoryContext = createContext<
    { controls: HistoryArrowControls; slot: HistorySlot; phone: boolean } | undefined
>(undefined);

/** A tracker detail page's head claims the arrows from the top bar above it while it is mounted. */
const TrackerHeadContext = createContext<{ claimed: boolean; claim(on: boolean): void } | undefined>(undefined);

/** Back and Forward, rendered only when this header is the one that carries them. */
export function ShellHistoryArrows({ at }: { at: HistorySlot }): React.ReactElement | null {
    const history = useContext(ShellHistoryContext);
    const head = useContext(TrackerHeadContext);
    // On a phone the tracker's top bar yields to a detail page's own head.
    if (at === "tracker" && head?.claimed) return null;
    // Option B: the phone Back chevron owns navigation and its hold opens recent history.
    if (history?.phone && (at === "chat" || at === "coordinator")) return null;
    return history?.slot === at ? <HistoryArrows controls={history.controls} /> : null;
}

/**
 * Around the tracker pane, so a detail page's head (TrackerHeadArrows) can take the arrows from
 * the top bar: on a phone that bar holds nothing else, so the page keeps one header, not two.
 */
export function TrackerHeadHost({ children }: { children: React.ReactNode }): React.ReactElement {
    const [heads, setHeads] = useState(0);
    const claim = useCallback((on: boolean) => setHeads((count) => count + (on ? 1 : -1)), []);
    const value = useMemo(() => ({ claimed: heads > 0, claim }), [heads, claim]);
    return <TrackerHeadContext.Provider value={value}>{children}</TrackerHeadContext.Provider>;
}

/**
 * True around a header that owns the arrows at any width: a list header such as Memories, or a
 * stacked detail (For you or Memories) that has taken the list's place.
 */
export const TrackerHeadStacked = createContext(false);

/** In a tracker detail page's head: Back and Forward, on a phone, in place of the top bar's. */
export function TrackerHeadArrows(): React.ReactElement | null {
    const history = useContext(ShellHistoryContext);
    const claim = useContext(TrackerHeadContext)?.claim;
    const stacked = useContext(TrackerHeadStacked);
    const here = history?.slot === "tracker" && (history.phone || stacked) && claim !== undefined;
    useLayoutEffect(() => {
        if (!here || !claim) return undefined;
        claim(true);
        return () => claim(false);
    }, [here, claim]);
    return here ? <HistoryArrows controls={history.controls} /> : null;
}

/** The page shown when an address names something that cannot be shown here (SH-14). */
export function AddressNotFound({
    onHome,
    reason,
    num,
}: {
    onHome: () => void;
    reason?: ApplyFailure;
    num?: number;
}): React.ReactElement {
    const failed = reason === "failed" || reason === "server";
    return (
        <div className="mn_ShellNotFound" role="main" aria-labelledby="mn-shell-not-found">
            <ShellHistoryArrows at="notFound" />
            <h1 id="mn-shell-not-found" className="mn_ShellNotFound_title">
                {failed
                    ? "Couldn't open this link"
                    : num != null && reason === "none"
                      ? "Not found"
                      : "Nothing to show at this address"}
            </h1>
            <p className="mn_ShellNotFound_text">
                {reason === "failed"
                    ? "Check your connection and try again."
                    : reason === "server"
                      ? "Try again."
                      : num != null && reason === "none"
                        ? `#${num} isn't an item, mission or project you can see.`
                        : "It may have been removed, or it belongs to someone else."}
            </p>
            <button type="button" className="mn_ShellNotFound_home" onClick={onHome}>
                Go to For you
            </button>
        </div>
    );
}
