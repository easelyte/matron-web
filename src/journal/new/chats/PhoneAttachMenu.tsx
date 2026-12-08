/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React from "react";
import { createPortal } from "react-dom";
import { FileIcon, MediaBrowserIcon } from "../../icons";
import { onMenuKeyDown } from "../../ChatHeaderRooms";

export function PhoneAttachMenu({
    attachMenu,
    attachTrigger,
    closeAttach,
    chooseAttachment,
}: {
    attachMenu: React.RefObject<HTMLDivElement | null>;
    attachTrigger: React.RefObject<HTMLButtonElement | null>;
    closeAttach: () => void;
    chooseAttachment: (photo: boolean) => void;
}) {
    return createPortal(
        <div
            ref={attachMenu}
            className="mj_HeaderMenu mj_ConversationMenu"
            data-look="new"
            role="menu"
            aria-label="Attach"
            style={{
                position: "fixed",
                left: 8,
                right: "auto",
                top: "auto",
                bottom: Math.max(
                    8,
                    window.innerHeight - (attachTrigger.current?.getBoundingClientRect().top ?? window.innerHeight) + 8,
                ),
            }}
            onKeyDown={(event) => onMenuKeyDown(event, closeAttach, attachTrigger)}
        >
            <button
                type="button"
                role="menuitem"
                className="mj_ConversationMenu_item"
                onClick={() => chooseAttachment(true)}
            >
                <MediaBrowserIcon />
                Photo
            </button>
            <button
                type="button"
                role="menuitem"
                className="mj_ConversationMenu_item"
                onClick={() => chooseAttachment(false)}
            >
                <FileIcon />
                File
            </button>
        </div>,
        document.body,
    );
}
