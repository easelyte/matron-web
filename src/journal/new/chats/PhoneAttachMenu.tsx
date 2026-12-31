/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { FileIcon, MediaBrowserIcon, TextFileIcon } from "../../icons";
import { useDismissablePopover } from "../../use-dismissable-popover";
import { SHELL_PHONE_MAX } from "../shell/shell-layout";
import { onMenuKeyDown } from "../../ChatHeaderRooms";

export function PhoneAttachMenu({
    attachTrigger,
    closeAttach,
    input,
    onDocument,
}: {
    attachTrigger: React.RefObject<HTMLButtonElement | null>;
    closeAttach: () => void;
    input: React.RefObject<HTMLInputElement | null>;
    /** Picks a Matron document, where the chat takes them. */
    onDocument?: () => void;
}) {
    const attachMenu = useRef<HTMLDivElement>(null);
    useDismissablePopover(true, closeAttach, { openerRef: attachTrigger, panelRef: attachMenu });
    useLayoutEffect(() => {
        attachMenu.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    }, []);
    const trigger = attachTrigger.current?.getBoundingClientRect();
    const item = (label: string, icon: React.ReactNode, pick: () => void) => (
        <button type="button" role="menuitem" className="mj_ConversationMenu_item" onClick={pick}>
            {icon}
            {label}
        </button>
    );
    const leave = (): void => {
        closeAttach();
        attachTrigger.current?.focus();
    };
    const chooseAttachment = (accept: string): void => {
        leave();
        if (!input.current) return;
        // Set accept before opening the platform picker, retaining the same staging path.
        input.current.accept = accept;
        input.current.click();
    };
    return createPortal(
        <div
            ref={attachMenu}
            className="mj_HeaderMenu mj_ConversationMenu"
            data-look="new"
            role="menu"
            aria-label="Attach"
            style={{
                position: "fixed",
                left: onDocument && window.innerWidth > SHELL_PHONE_MAX ? trigger?.left : 8,
                right: "auto",
                top: "auto",
                bottom: Math.max(8, window.innerHeight - (trigger?.top ?? window.innerHeight) + 8),
            }}
            onKeyDown={(event) => onMenuKeyDown(event, closeAttach, attachTrigger)}
        >
            {item("Photo", <MediaBrowserIcon />, () => chooseAttachment("image/*"))}
            {item("File", <FileIcon />, () => chooseAttachment(""))}
            {onDocument &&
                item("Document…", <TextFileIcon />, () => {
                    leave();
                    onDocument();
                })}
        </div>,
        document.body,
    );
}
