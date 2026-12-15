/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { useEffect, useRef, useState } from "react";
import { PlusCircleIcon } from "./icons";

export function ComposerAttach({
    onFiles,
    glyph,
    className = "",
    inputClassName,
    label = "Attach a file",
    disabled,
    buttonRef,
    inputRef,
    onActivate,
    menuExpanded,
}: {
    onFiles: (files: File[]) => void;
    glyph?: React.ReactNode;
    className?: string;
    inputClassName?: string;
    label?: string;
    disabled?: boolean;
    /** The chat composer anchors its phone Photo/File menu on the button and opens the input itself. */
    buttonRef?: React.Ref<HTMLButtonElement>;
    inputRef?: React.RefObject<HTMLInputElement | null>;
    /** Replaces the default "open the file picker" click. */
    onActivate?: () => void;
    /** Set when the button opens a menu: its open state. */
    menuExpanded?: boolean;
}): React.ReactElement {
    const ownInput = useRef<HTMLInputElement>(null);
    const input = inputRef ?? ownInput;
    return (
        <>
            <button
                type="button"
                className={`mj_ComposerControl mj_ComposerAttach ${className}`.trim()}
                title={label}
                aria-label={label}
                disabled={disabled}
                ref={buttonRef}
                aria-haspopup={menuExpanded === undefined ? undefined : "menu"}
                aria-expanded={menuExpanded}
                onClick={() => (onActivate ? onActivate() : input.current?.click())}
            >
                {glyph ?? <PlusCircleIcon />}
            </button>
            <input
                ref={input}
                className={inputClassName}
                type="file"
                multiple
                hidden
                onChange={(event) => {
                    if (event.target.files) onFiles([...event.target.files]);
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
