/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { useEffect, useState } from "react";

import type { MatronJournalClient } from "../client";
import { useNearMedia } from "../media-viewer";
import type { MissionItemRef } from "../types";
import { ImagePlaceholderGlyph } from "./glyphs";

export type ThumbnailSource = Pick<MatronJournalClient, "itemThumbnail">;

export type RenderItemThumbnail = (item: Pick<MissionItemRef, "id" | "has_image" | "attachments">) => React.ReactNode;

/** Decorative and never a separate drag target inside the item button. */
export function ItemThumbnail({ client, blobRef }: { client?: ThumbnailSource; blobRef?: string | null }) {
    const { ref, near } = useNearMedia<HTMLSpanElement>(!client || !blobRef);
    const [url, setUrl] = useState<string>();
    useEffect(() => {
        setUrl(undefined);
        if (!near || !blobRef || !client) return;
        const request = new AbortController();
        let ownedUrl: string | undefined;
        void client
            .itemThumbnail(blobRef, request.signal)
            .then((blob) => {
                if (!request.signal.aborted) setUrl((ownedUrl = URL.createObjectURL(blob)));
            })
            .catch(() => undefined);
        return () => {
            request.abort();
            if (ownedUrl) URL.revokeObjectURL(ownedUrl);
        };
    }, [blobRef, client, near]);
    return (
        <span ref={ref} className="mj_TrackerItemRow_thumb mn_ItemThumbnail" aria-hidden="true">
            {url ? (
                <img
                    src={url}
                    alt=""
                    draggable={false}
                    loading="lazy"
                    decoding="async"
                    onError={() => setUrl(undefined)}
                />
            ) : (
                <ImagePlaceholderGlyph />
            )}
        </span>
    );
}
