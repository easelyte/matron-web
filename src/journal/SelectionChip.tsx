/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { useLayoutEffect, useRef, type ReactNode } from "react";
import { clampToViewport } from "./context-menu";
import { ReplyIcon } from "./reply-icon";
import "./quote-reply.pcss";

export function SelectionChip({
    selection,
    newLook,
    label,
    action,
    onClick,
    extra,
    icon,
}: {
    selection: { left: number; top: number; below: boolean };
    newLook: boolean;
    label: string;
    action: string;
    icon?: ReactNode;
    onClick?: () => void;
    extra?: { label: string; icon: ReactNode; onClick: () => void };
}) {
    const selectionRef = useRef<HTMLDivElement>(null);
    // Keep the button on screen once its width is known.
    useLayoutEffect(() => {
        const button = selectionRef.current;
        if (!button || !selection) return;
        const width = button.offsetWidth;
        const height = button.offsetHeight;
        const { left, top } = clampToViewport(
            selection.left - width / 2,
            selection.below ? selection.top + 6 : selection.top - height - 6,
            width,
            height,
            window.innerWidth,
            window.innerHeight,
        );
        button.style.left = `${left}px`;
        button.style.top = `${top}px`;
    }, [selection]);

    return (
        <div
            ref={selectionRef}
            className="mj_HeaderMenu mj_QuoteReplySelection"
            data-look={newLook ? "new" : undefined}
            role="toolbar"
            aria-label="Selected text"
        >
            {extra && (
                <button
                    type="button"
                    className="mj_ConversationMenu_item"
                    onPointerDown={(event) => event.preventDefault()}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={extra.onClick}
                >
                    {extra.icon}
                    <span>{extra.label}</span>
                </button>
            )}
            {onClick && (
                <button
                    type="button"
                    className="mj_ConversationMenu_item"
                    aria-label={label}
                    onPointerDown={(pointer) => pointer.preventDefault()}
                    onMouseDown={(mouse) => mouse.preventDefault()}
                    onClick={onClick}
                >
                    {icon ?? <ReplyIcon aria-hidden />}
                    <span>{action}</span>
                </button>
            )}
        </div>
    );
}
