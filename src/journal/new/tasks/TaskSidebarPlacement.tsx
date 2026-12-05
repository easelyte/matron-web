/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Where the chat's task sidebar goes, by window width: a full-height sheet at the phone step
 * (or when covering the current frame), the chat's main pane otherwise below 1000,
 * over its right edge from 1000 to 1099, and beside it from 1100 up.
 *
 * Drawn inside the sidebar, it measures the row the sidebar sits in and the chat beside it, and
 * marks the sidebar with `data-mode` and its width: measured, never polled, at most once a frame.
 */

import React, { useLayoutEffect, useRef, useState } from "react";

import { hostMinimum, PREVIEW_DEFAULT, PREVIEW_MAX, previewRoom } from "../file-preview/place";
import { SPLIT_LIST_MIN } from "../shell/split";
import { usePersistedSplit } from "../../use-persisted-split";

import { getLook } from "../../look";
import { SHELL_PHONE_MAX, windowAtMost } from "../shell/shell-layout";

export type SidebarMode = "beside" | "over" | "cover" | "sheet";

/** Where the sidebar covers the chat: a full-height sheet at the phone step, else a cover. */
export function coverMode(): SidebarMode {
    if (getLook("shell") !== "new") return "sheet";
    return windowAtMost(SHELL_PHONE_MAX, false) ? "sheet" : "cover";
}

/** The task panel's own width steps, independent of the file preview's. */
export const TASK_PANE_BELOW = 1000;
export const TASK_SIDEBAR_BESIDE_FROM = 1100;

export function placeTaskSidebar(
    windowWidth: number,
    room: number,
    hostMin: number,
    preferred = PREVIEW_DEFAULT,
): { mode: SidebarMode; width: number } {
    if (windowWidth < TASK_PANE_BELOW) return { mode: coverMode(), width: 0 };
    const max = Math.floor(room - hostMin);
    if (windowWidth < TASK_SIDEBAR_BESIDE_FROM) {
        return { mode: "over", width: Math.max(0, Math.min(PREVIEW_DEFAULT, room)) };
    }
    return { mode: "beside", width: Math.max(SPLIT_LIST_MIN, Math.min(preferred, PREVIEW_MAX, max)) };
}

export function TaskSidebarPlacement({
    onModeChange,
}: {
    onModeChange: (mode: SidebarMode) => void;
}): React.ReactElement {
    const ref = useRef<HTMLSpanElement>(null);
    const [layout, setLayout] = useState<{ mode: SidebarMode; width: number; max: number }>();
    const max = layout?.max ?? PREVIEW_MAX;
    const split = usePersistedSplit(
        "matron-list-width.tasks-sidebar",
        PREVIEW_DEFAULT,
        (width) => Math.max(SPLIT_LIST_MIN, Math.min(max, Math.round(width))),
        -1,
    );
    useLayoutEffect(() => {
        const pane = ref.current?.closest<HTMLElement>(".mj_ChatTasks");
        const row = pane?.parentElement;
        const host = row?.querySelector<HTMLElement>(":scope > .mj_ChatView_wrapper");
        if (!pane || !row || !host) return undefined;
        const measure = (): void => {
            // In cover mode the chat is hidden; the pane now occupies its slot in the row.
            const room = previewRoom(
                row,
                pane.dataset.mode === "cover" && !host.getClientRects().length ? pane : host,
                pane,
            );
            const hostMin = hostMinimum(host, false);
            // Measure the largest possible beside width; the hook clamps the preference to it.
            const placed = placeTaskSidebar(window.innerWidth, room, hostMin, PREVIEW_MAX);
            setLayout({ ...placed, max: placed.mode === "beside" ? placed.width : PREVIEW_MAX });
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
    useLayoutEffect(() => {
        const pane = ref.current?.closest<HTMLElement>(".mj_ChatTasks");
        if (!pane || !layout) return;
        pane.dataset.mode = layout.mode;
        onModeChange(layout.mode);
        if (layout.mode === "cover" || layout.mode === "sheet") pane.style.removeProperty("width");
        else pane.style.width = `${layout.mode === "beside" ? split.width : layout.width}px`;
    }, [layout, split.width, onModeChange]);

    return (
        <>
            <span ref={ref} hidden />
            {layout?.mode === "beside" && (
                <div
                    className="mn_TaskSidebar_grip"
                    role="separator"
                    aria-orientation="vertical"
                    aria-label="Resize Tasks sidebar"
                    aria-valuemin={SPLIT_LIST_MIN}
                    aria-valuemax={max}
                    aria-valuenow={split.width}
                    tabIndex={0}
                    onKeyDown={(event) => {
                        const step = event.shiftKey ? 40 : 10;
                        if (event.key === "ArrowLeft") split.resize(split.width + step);
                        else if (event.key === "ArrowRight") split.resize(split.width - step);
                        else if (event.key === "Home") split.resize(max);
                        else if (event.key === "End") split.resize(SPLIT_LIST_MIN);
                        else return;
                        event.preventDefault();
                    }}
                    {...split.handle}
                />
            )}
        </>
    );
}
