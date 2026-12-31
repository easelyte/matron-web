/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { useLayoutEffect } from "react";
import { createPortal } from "react-dom";
import { FileIcon, MediaBrowserIcon, TextFileIcon } from "../../icons";
import { SHELL_PHONE_MAX } from "../shell/shell-layout";
import { onMenuKeyDown } from "../../ChatHeaderRooms";

export function PhoneAttachMenu({
    attachMenu,
    attachTrigger,
    closeAttach,
    chooseAttachment,
    onDocument,
}: {
    attachMenu: React.RefObject<HTMLDivElement | null>;
    attachTrigger: React.RefObject<HTMLButtonElement | null>;
    closeAttach: () => void;
    chooseAttachment: (photo: boolean) => void;
    /** Picks a Matron document, where the chat takes them. */
    onDocument?: () => void;
}) {
    useLayoutEffect(() => {
        attachMenu.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    }, [attachMenu]);
    const trigger = attachTrigger.current?.getBoundingClientRect();
    const item = (label: string, icon: React.ReactNode, pick: () => void) => (
        <button type="button" role="menuitem" className="mj_ConversationMenu_item" onClick={pick}>
            {icon}
            {label}
        </button>
    );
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
            {item("Photo", <MediaBrowserIcon />, () => chooseAttachment(true))}
            {item("File", <FileIcon />, () => chooseAttachment(false))}
            {onDocument &&
                item("Document…", <TextFileIcon />, () => {
                    closeAttach();
                    attachTrigger.current?.focus();
                    onDocument();
                })}
        </div>,
        document.body,
    );
}
