/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { useRef, useLayoutEffect } from "react";
import { createPortal } from "react-dom";
import { CloseIcon } from "../../icons";
import type { StatusTone } from "./primitives";
import "./toast.pcss";
type Children = { children?: React.ReactNode };
const NEW_LOOK = { "data-look": "new" } as const;
function cx(...names: Array<string | false | null | undefined>): string {
    return names.filter(Boolean).join(" ");
}
/* ---------- Toast ---------- */

/**
 * A glass toast at the top right of the window. It stays until its owner removes it (no timer here):
 * the owner decides when, for instance on the next user action.
 */
export function Toast({
    children,
    tone = "working",
    action,
    onDismiss,
    placement = "top",
}: Children & {
    tone?: StatusTone;
    action?: { label: string; onSelect: () => void };
    onDismiss?: () => void;
    /** "bottom" centres it above the composer and tab bar, for a toast that can stay up a while. */
    placement?: "top" | "bottom";
}): React.ReactElement {
    const region = useRef<HTMLDivElement>(null);
    useLayoutEffect(() => {
        if (placement !== "top") return;
        const place = (): void => {
            const visible = (selector: string): HTMLElement | undefined =>
                [...document.querySelectorAll<HTMLElement>(selector)].find((el) => el.offsetWidth && el.offsetHeight);
            // A sheet is the active content pane while open. Otherwise the timeline starts
            // below the header, Find, summary and any nudge; on the list use its scroll area.
            const sheetHead = visible(
                ".mn_Cs_head,.mn_Sheet_head,.mj_NewSessionSheet_head,.mj_SettingsSheet_head,.mj_EventSource_head",
            );
            const timeline = visible(".mj_ChatView_timeline");
            const contentHeader = visible(".mj_ChatView_wrapper header");
            const list = visible(".mj_ConversationList");
            const anchor = sheetHead ?? timeline ?? contentHeader ?? list;
            const rect = anchor?.getBoundingClientRect();
            const scroll =
                anchor === timeline ? timeline?.querySelector<HTMLElement>(".mj_ChatView_messagePanel") : undefined;
            const scrollbar = scroll ? scroll.offsetWidth - scroll.clientWidth : 0;
            if (!region.current) return;
            region.current.style.setProperty(
                "--mn-toast-top",
                `${anchor === timeline || anchor === list ? (rect?.top ?? 0) : (rect?.bottom ?? 0)}px`,
            );
            region.current.style.setProperty(
                "--mn-toast-right",
                `${rect ? Math.max(0, window.innerWidth - rect.right) + scrollbar : 0}px`,
            );
            region.current.style.setProperty("--mn-toast-left", `${rect?.left ?? 0}px`);
        };
        place();
        const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(place) : undefined;
        const observe = (): void => {
            document
                .querySelectorAll(".mj_ChatView_timeline,.mj_ConversationList,.mj_ChatView_wrapper,.mj_ChatHeader")
                .forEach((el) => observer?.observe(el));
            place();
        };
        observe();
        const mutation = new MutationObserver(observe);
        const app = document.querySelector(".mj_App");
        if (app) mutation.observe(app, { childList: true, subtree: true });
        window.addEventListener("resize", place);
        return () => {
            observer?.disconnect();
            mutation.disconnect();
            window.removeEventListener("resize", place);
        };
    }, [placement]);
    return createPortal(
        <div
            ref={region}
            {...NEW_LOOK}
            className={cx("mn_ToastRegion", placement === "bottom" && "mn_ToastRegion_bottom")}
        >
            <div
                className={cx("mn_Toast mn_Glass mn_Glass_capsule", `mn_Toast_${tone}`)}
                role={tone === "failed" ? "alert" : "status"}
            >
                <span className="mn_Toast_text">{children}</span>
                {action && (
                    <button type="button" className="mn_Toast_action" onClick={action.onSelect}>
                        {action.label}
                    </button>
                )}
                {onDismiss && (
                    <button type="button" className="mn_Toast_dismiss" aria-label="Dismiss" onClick={onDismiss}>
                        <CloseIcon />
                    </button>
                )}
            </div>
        </div>,
        document.body,
    );
}
