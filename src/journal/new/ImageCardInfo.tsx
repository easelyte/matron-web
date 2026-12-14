/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { fileBadge } from "./file-preview/place";
import { splitFilenameForMiddleTruncation } from "../tracker/format";
import "./image-card-info.pcss";

export function ImageCardInfo({ name = "", mime, size }: { name?: string; mime?: string; size?: string }) {
    const extension = fileBadge(name);
    const subtype = mime?.split(/[\/;+]/)[1];
    const format = extension === "FILE" ? fileBadge(`image.${subtype ?? ""}`) : extension;
    const { head, tail } = splitFilenameForMiddleTruncation(name);
    return (
        <span className="mn_ImageCardInfo" title={[name, size].filter(Boolean).join(" · ") || undefined}>
            <span className="mn_ImageCardInfo_meta">
                <span className="mn_ImageCardInfo_badge">{format === "FILE" ? "IMAGE" : format}</span>
                {size && <span>{size}</span>}
            </span>
            {name && (
                <span className="mj_TrackerImageName_name">
                    <span className="mj_TrackerImageName_head">{head}</span>
                    <span className="mj_TrackerImageName_tail">{tail}</span>
                </span>
            )}
        </span>
    );
}
