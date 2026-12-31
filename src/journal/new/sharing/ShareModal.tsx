/*
Copyright 2026 Matron Contributors.
SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
*/
import React, { useId, useRef } from "react";
import { createPortal } from "react-dom";

import { CloseIcon } from "../../icons";
import { useFocusTrap } from "../../use-focus-trap";
import "./share-sheet.pcss";

export function ShareModal({
    title,
    close,
    busy,
    children,
    footer,
}: {
    title: string;
    close: () => void;
    busy: boolean;
    children: React.ReactNode;
    footer?: React.ReactNode;
}): React.ReactElement {
    const ref = useRef<HTMLDivElement>(null);
    const id = useId();
    useFocusTrap(ref);
    return createPortal(
        <div
            ref={ref}
            data-look="new"
            className="mn_ShareScrim"
            role="dialog"
            aria-modal="true"
            aria-labelledby={id}
            onMouseDown={(e) => {
                if (!busy && e.target === e.currentTarget) close();
            }}
            onKeyDown={(e) => {
                if (e.key === "Escape" && !busy) {
                    e.stopPropagation();
                    close();
                }
            }}
        >
            <div className="mn_ShareSheet">
                <header className="mn_ShareHead">
                    <h2 id={id}>{title}</h2>
                    <button
                        type="button"
                        className="mn_ShareIcon mn_ShareClose"
                        aria-label="Close"
                        disabled={busy}
                        onClick={close}
                    >
                        <CloseIcon />
                    </button>
                </header>
                <div className="mn_ShareContent">{children}</div>
                {footer && <footer className="mn_ShareFoot">{footer}</footer>}
            </div>
        </div>,
        document.body,
    );
}
