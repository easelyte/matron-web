/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Where the chat's task sidebar goes (SH-15's side panel rule, the same one the file preview
 * follows, through its helpers in ../file-preview/place.ts and ../shell/split.ts):
 *
 * - beside the chat only where the chat keeps its 416 minimum (about 1100 wide and up);
 * - narrower, it lies over the chat's right edge, with a shadow;
 * - at the frame's stacked step (chatOverlayQuery) it covers the chat, as the stylesheets already
 *   have it;
 * - at the phone step (the new frame's SHELL_PHONE_MAX, or the current frame's phone layout, which
 *   is where that frame's panes cover the chat) it is a full-height sheet: up to the status bar's
 *   inset only, with one grabber (SH-17, tasks.pcss).
 *
 * Drawn inside the sidebar, it measures the row the sidebar sits in and the chat beside it, and
 * marks the sidebar with `data-mode` and its width: measured, never polled, at most once a frame.
 */

import React, { useLayoutEffect, useRef } from "react";

import { hostMinimum, placePreview, PREVIEW_DEFAULT, previewRoom } from "../file-preview/place";
import { getLook } from "../../look";
import { chatOverlayQuery, SHELL_PHONE_MAX, windowAtMost } from "../shell/shell-layout";

export type SidebarMode = "beside" | "over" | "cover" | "sheet";

/** Where the sidebar covers the chat: a full-height sheet at the phone step, else a cover. */
export function coverMode(): SidebarMode {
    if (getLook("shell") !== "new") return "sheet";
    return windowAtMost(SHELL_PHONE_MAX, false) ? "sheet" : "cover";
}

/** The sidebar's place for a window and the room beside the chat: the file preview's rule. */
export function placeTaskSidebar(
    windowWidth: number,
    room: number,
    hostMin: number,
): { mode: SidebarMode; width: number } {
    const placed = placePreview({ windowWidth, room, hostMin, preferred: PREVIEW_DEFAULT });
    return { mode: placed.mode === "squeeze" ? "beside" : "over", width: placed.width };
}

export function TaskSidebarPlacement(): React.ReactElement {
    const ref = useRef<HTMLSpanElement>(null);
    useLayoutEffect(() => {
        const pane = ref.current?.closest<HTMLElement>(".mj_ChatTasks");
        const row = pane?.parentElement;
        const host = row?.querySelector<HTMLElement>(":scope > .mj_ChatView_wrapper");
        if (!pane || !row || !host) return undefined;
        const measure = (): void => {
            if (window.matchMedia?.(chatOverlayQuery()).matches) {
                pane.dataset.mode = coverMode();
                pane.style.removeProperty("width");
                return;
            }
            const placed = placeTaskSidebar(window.innerWidth, previewRoom(row, host, pane), hostMinimum(host, false));
            pane.dataset.mode = placed.mode;
            pane.style.width = `${placed.width}px`;
        };
        let frame = 0;
        const schedule = (): void => {
            if (frame) return;
            frame = requestAnimationFrame(() => {
                frame = 0;
                measure();
            });
        };
        measure();
        const observer = typeof ResizeObserver === "function" ? new ResizeObserver(schedule) : undefined;
        observer?.observe(row);
        observer?.observe(host);
        window.addEventListener("resize", schedule);
        return () => {
            if (frame) cancelAnimationFrame(frame);
            observer?.disconnect();
            window.removeEventListener("resize", schedule);
            delete pane.dataset.mode;
            pane.style.removeProperty("width");
        };
    }, []);
    return <span ref={ref} hidden />;
}
