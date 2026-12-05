/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React from "react";

export function JumpToBottom({
    children,
    onClick,
}: {
    children: React.ReactNode;
    onClick: () => void;
}): React.ReactElement {
    return (
        <button
            type="button"
            className="mj_JumpToBottom"
            aria-label="Jump to bottom"
            title="Jump to latest"
            onClick={onClick}
        >
            {children}
        </button>
    );
}
