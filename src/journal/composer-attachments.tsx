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
}: {
    onFiles: (files: File[]) => void;
    glyph?: React.ReactNode;
    className?: string;
    inputClassName?: string;
    label?: string;
    disabled?: boolean;
}): React.ReactElement {
    const input = useRef<HTMLInputElement>(null);
    return (
        <>
            <button
                type="button"
                className={`mj_ComposerControl mj_ComposerAttach ${className}`.trim()}
                title={label}
                aria-label={label}
                disabled={disabled}
                onClick={() => input.current?.click()}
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
    return {
        active: active && allowed,
        handlers: {
            onDragOver(event: React.DragEvent) {
                if (!isFileDrag(event)) return;
                event.preventDefault();
                if (allowed) setActive(true);
            },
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
