/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { useLayoutEffect, useState } from "react";
import { SIDE_BY_SIDE_MIN_WIDTH } from "./subtask";

/** Where the chat area is on screen: from the chat's left edge to the app's right edge. */
export interface ChatArea {
    left: number;
    top: number;
    bottom: number;
    width: number;
    /** `width` less a Markdown preview open at the right edge: the room the chat and the pane
     *  share beside it. Only the pane's width is limited by it; whether the pane covers the chat
     *  is decided from `width`, so opening a preview never flips the pane over the preview. */
    room: number;
}

/**
 * Measures the chat area while `active`, following window and layout resizes. The pane decides
 * from it whether it fits beside the chat or covers it.
 */
export function useChatArea(
    app: React.RefObject<HTMLElement | null>,
    chat: React.RefObject<HTMLElement | null>,
    active: boolean,
): ChatArea | undefined {
    const [area, setArea] = useState<ChatArea>();
    useLayoutEffect(() => {
        if (!active) {
            setArea(undefined);
            return undefined;
        }
        const measure = (): void => {
            const appNode = app.current;
            const chatNode = chat.current;
            if (!appNode || !chatNode) return;
            const appRect = appNode.getBoundingClientRect();
            const chatRect = chatNode.getBoundingClientRect();
            // A Markdown preview open beside them takes its own room from the chat and the pane.
            const preview = appNode.querySelector(".mj_MdPreview");
            const previewWidth = preview ? preview.getBoundingClientRect().width : 0;
            const rtl = getComputedStyle(appNode).direction === "rtl";
            const width = Math.round(rtl ? chatRect.right - appRect.left : appRect.right - chatRect.left);
            const next = {
                left: Math.round(chatRect.left),
                top: Math.round(chatRect.top),
                bottom: Math.round(chatRect.bottom),
                width,
                room: Math.round(width - previewWidth),
            };
            setArea((previous) =>
                previous &&
                previous.left === next.left &&
                previous.top === next.top &&
                previous.bottom === next.bottom &&
                previous.width === next.width &&
                previous.room === next.room
                    ? previous
                    : next,
            );
        };
        measure();
        window.addEventListener("resize", measure);
        const observer = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : undefined;
        if (app.current) observer?.observe(app.current);
        if (chat.current) observer?.observe(chat.current);
        return () => {
            window.removeEventListener("resize", measure);
            observer?.disconnect();
        };
    }, [app, chat, active]);
    return area;
}

/** Whether the pane covers the chat rather than sitting beside it. Unmeasured counts as wide. */
export function paneCoversChat(area: ChatArea | undefined, newLook = false): boolean {
    return (
        area !== undefined &&
        (newLook ? window.innerWidth < 778 || area.width < 600 : area.width < SIDE_BY_SIDE_MIN_WIDTH)
    );
}
