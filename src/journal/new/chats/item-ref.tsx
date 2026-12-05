/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React from "react";

/** The inline item chip, in place of the link's original text. */
export function ItemRef({ num, title }: { num: number; title?: string }): React.ReactElement {
    return (
        <span className="mn_ItemRef" title={title}>
            <span className="mn_ItemRef_number">#{num}</span>
            {title && <span className="mn_ItemRef_title"> {title}</span>}
        </span>
    );
}
