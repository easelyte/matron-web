/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { useState } from "react";

import type { MatronJournalClient } from "../client";
import { useNearMedia, useObjectUrl } from "../media-viewer";
import type { MissionItemRef } from "../types";
import { ImagePlaceholderGlyph } from "./glyphs";

export type ThumbnailSource = Pick<MatronJournalClient, "mediaUrl" | "mediaPreviewUrl">;

export type RenderItemThumbnail = (item: Pick<MissionItemRef, "id" | "has_image" | "attachments">) => React.ReactNode;

/** Decorative and never a separate drag target inside the item button. */
export function ItemThumbnail({ client, blobRef }: { client?: ThumbnailSource; blobRef?: string | null }) {
    const { ref, near } = useNearMedia<HTMLSpanElement>(!client || !blobRef);
    const { url } = useObjectUrl(client, near ? (blobRef ?? undefined) : undefined, true);
    const [brokenUrl, setBrokenUrl] = useState<string>();
    return (
        <span ref={ref} className="mj_TrackerItemRow_thumb mn_ItemThumbnail" aria-hidden="true">
            {url?.startsWith("blob:") && brokenUrl !== url ? (
                <img
                    src={url}
                    alt=""
                    draggable={false}
                    loading="lazy"
                    decoding="async"
                    onError={() => setBrokenUrl(url)}
                />
            ) : (
                <ImagePlaceholderGlyph />
            )}
        </span>
    );
}
