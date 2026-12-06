/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { useRef } from "react";
import { createPortal } from "react-dom";
import { useFocusTrap } from "../use-focus-trap";
import { PrototypeIcon } from "../new/prototype-icon";
import { approvalKeyNote } from "./format";
import "./approval-key.pcss";
import "../new/primitives/primitives.pcss";

export function ApprovalKeySheet({
    title,
    body,
    onBack,
    onDecline,
}: {
    title: string;
    body: string;
    onBack: () => void;
    onDecline?: () => void;
}): React.ReactElement {
    const ref = useRef<HTMLDivElement>(null);
    useFocusTrap(ref);
    return createPortal(
        <div
            className="mn_ApprovalScrim"
            data-look="new"
            ref={ref}
            onKeyDown={(event) => {
                if (event.key === "Escape") {
                    event.stopPropagation();
                    onBack();
                }
            }}
        >
            <section className="mn_ApprovalSheet" role="dialog" aria-modal="true" aria-label="Approval key">
                <PrototypeIcon name="file" width={28} height={28} aria-hidden="true" />
                <h2>Approve on your iPhone or Mac</h2>
                <div className="mn_ApprovalSummary">
                    <strong>{title}</strong>
                    <p>{body}</p>
                </div>
                <p>{approvalKeyNote(!onDecline)}</p>
                <div className="mn_ApprovalActions">
                    <button type="button" onClick={onBack}>
                        Back
                    </button>
                    {onDecline && (
                        <button type="button" onClick={onDecline}>
                            Decline
                        </button>
                    )}
                </div>
            </section>
        </div>,
        document.body,
    );
}
