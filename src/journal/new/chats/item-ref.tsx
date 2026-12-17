/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React from "react";

import { PrototypeIcon } from "../prototype-icon";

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
    const text = title?.trim().replace(/\s+/gu, " ");
    const label = text && /.{33}/u.test(text) ? (text.match(/^.{1,31}(?= )/u)?.[0] ?? "") + "…" : text;
    const clipped = label !== text;
    return (
        <span className="mn_ItemRef" data-kind={kind} title={title}>
            <span className="mn_ItemRef_glyph">
                <PrototypeIcon name={kind === "convo" ? "convos" : kind === "mission" ? "projects" : "kind_t"} />
            </span>
            {num !== undefined && <span className="mn_ItemRef_number">#{num}</span>}
            {label && (
                <>
                    {num !== undefined && " "}
                    <span className="mn_ItemRef_title" aria-hidden={clipped || undefined}>
                        {label}
                    </span>
                    {clipped && <span className="mj_ScreenReaderOnly">{title}</span>}
                </>
            )}
        </span>
    );
}
