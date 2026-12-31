/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { PlusCircleIcon } from "./icons";
import { PhoneAttachMenu } from "./new/chats/PhoneAttachMenu";
import { SHELL_PHONE_MAX, useWindowAtMost } from "./new/shell/shell-layout";
import { useDismissablePopover } from "./use-dismissable-popover";

export function ComposerAttach({
    onFiles,
    onDocument,
    glyph,
    className = "",
    inputClassName,
    label = "Attach a file",
    disabled,
    phoneMenu,
    contextKey,
}: {
    /** Absent where no files can be sent. */
    onFiles?: (files: File[]) => void;
    /** Offers a Matron document next to the files, in a menu at any width. */
    onDocument?: () => void;
    glyph?: React.ReactNode;
    className?: string;
    inputClassName?: string;
    label?: string;
    disabled?: boolean;
    phoneMenu?: boolean;
    contextKey?: string | number;
}): React.ReactElement {
    const input = useRef<HTMLInputElement>(null);
    const attachTrigger = useRef<HTMLButtonElement>(null);
    const attachMenu = useRef<HTMLDivElement>(null);
    const narrow = useWindowAtMost(SHELL_PHONE_MAX);
    const hasMenu = !!onDocument || (phoneMenu && narrow && window.innerWidth <= SHELL_PHONE_MAX);
    const [open, setOpen] = useState(false);
    const expanded = hasMenu && !disabled && open;
    const closeAttach = useCallback(() => setOpen(false), []);
    useEffect(closeAttach, [closeAttach, contextKey, hasMenu, disabled]);
    useDismissablePopover(Boolean(expanded), closeAttach, { openerRef: attachTrigger, panelRef: attachMenu });
    useLayoutEffect(() => {
        if (expanded) attachMenu.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    }, [expanded]);

    const chooseAttachment = (photo: boolean): void => {
        closeAttach();
        attachTrigger.current?.focus();
        if (!input.current) return;
        // Set accept before opening the platform picker, retaining the same staging path.
        input.current.accept = photo ? "image/*" : "";
        input.current.click();
    };
    return (
        <>
            <button
                type="button"
                className={`mj_ComposerControl mj_ComposerAttach ${className}`.trim()}
                title={label}
                aria-label={label}
                disabled={disabled}
                ref={attachTrigger}
                aria-haspopup={hasMenu ? "menu" : undefined}
                aria-expanded={hasMenu ? expanded : undefined}
                onClick={() => {
                    if (hasMenu) setOpen(!open);
                    else if (input.current) {
                        input.current.accept = "";
                        input.current.click();
                    }
                }}
            >
                {glyph ?? <PlusCircleIcon />}
            </button>
            {expanded && (
                <PhoneAttachMenu
                    {...{ attachMenu, attachTrigger, closeAttach }}
                    chooseAttachment={onFiles && chooseAttachment}
                    onDocument={
                        onDocument &&
                        (() => {
                            closeAttach();
                            attachTrigger.current?.focus();
                            onDocument();
                        })
                    }
                />
            )}
            <input
                ref={input}
                className={inputClassName}
                type="file"
                multiple
                hidden
                onChange={(event) => {
                    if (event.target.files) onFiles?.([...event.target.files]);
                    event.target.value = "";
                }}
            />
        </>
    );
}

/** Shared file-only drop handling. Prevent navigation even when the target is temporarily locked. */
export function useFileDrop(allowed: boolean, onFiles: (files: File[]) => void, target?: string) {
    const [active, setActive] = useState(false);
    useEffect(() => setActive(false), [allowed, target]);
    const isFileDrag = (event: React.DragEvent): boolean => Array.from(event.dataTransfer.types).includes("Files");
    const acceptFileDrag = (event: React.DragEvent): void => {
        if (!isFileDrag(event)) return;
        event.preventDefault();
        if (allowed) setActive(true);
    };
    return {
        active: active && allowed,
        handlers: {
            onDragEnter: acceptFileDrag,
            onDragOver: acceptFileDrag,
            onDrop(event: React.DragEvent) {
                if (!isFileDrag(event)) return;
                event.preventDefault();
                setActive(false);
                if (allowed && event.dataTransfer.files.length) onFiles([...event.dataTransfer.files]);
            },
            onDragLeave(event: React.DragEvent) {
                const next = event.relatedTarget;
                if (next instanceof Node && event.currentTarget.contains(next)) return;
                setActive(false);
            },
            onDragEnd() {
                setActive(false);
            },
        },
    };
}
