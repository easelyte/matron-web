/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { useId, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { copyText } from "../../clipboard";
import { useFocusTrap } from "../../use-focus-trap";

/** The destination is display/copy data only; it never becomes a live href. */
export function BlockedLink({ url, children }: { url: string; children: React.ReactNode }): React.ReactElement {
    const [open, setOpen] = useState(false);
    return (
        <>
            <button
                type="button"
                className="mn_BlockedLink"
                onClick={(event) => {
                    event.stopPropagation();
                    setOpen(true);
                }}
            >
                {children}
            </button>
            {open && <BlockedLinkDialog url={url} onClose={() => setOpen(false)} />}
        </>
    );
}

function BlockedLinkDialog({ url, onClose }: { url: string; onClose: () => void }): React.ReactElement {
    const root = useRef<HTMLDivElement>(null);
    const heading = useId();
    const destination = useId();
    const [failed, setFailed] = useState(false);
    useFocusTrap(root);
    return createPortal(
        <div
            data-look="new"
            className="mn_BlockedLinkScrim"
            ref={root}
            role="dialog"
            aria-modal="true"
            aria-labelledby={heading}
            aria-describedby={destination}
            onClick={(event) => event.stopPropagation()}
            onKeyDown={(event) => {
                if (event.key === "Escape") {
                    event.stopPropagation();
                    onClose();
                }
            }}
        >
            <div className="mn_BlockedLinkDialog">
                <b id={heading}>This link can't be opened from Matron</b>
                <div id={destination} className="mn_BlockedLinkUrl">
                    {url}
                </div>
                <div className="mn_BlockedLinkActions">
                    <button
                        type="button"
                        onClick={async () => {
                            if (await copyText(url)) onClose();
                            else setFailed(true);
                        }}
                    >
                        Copy Link
                    </button>
                    <button type="button" onClick={onClose}>
                        Cancel
                    </button>
                </div>
                {failed && <span role="status">Couldn't copy link.</span>}
            </div>
        </div>,
        document.body,
    );
}
