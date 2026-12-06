/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React from "react";

/** The inline item, mission or conversation chip, in place of the link's original text. */
export function ItemRef({
    num,
    title,
    kind = "item",
}: {
    num?: number;
    title?: string;
    kind?: "item" | "mission" | "convo";
}): React.ReactElement {
    return (
        <span className="mn_ItemRef" data-kind={kind} title={title}>
            <span className="mn_ItemRef_number">
                {kind === "mission" ? "Mission " : kind === "convo" ? "Chat" : ""}
                {num !== undefined && `#${num}`}
            </span>
            {title && <span className="mn_ItemRef_title"> {title}</span>}
        </span>
    );
}
