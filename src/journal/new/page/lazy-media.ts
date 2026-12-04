/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { useEffect, useState, type RefObject } from "react";

const THUMBNAIL_CONCURRENCY = 3;
const thumbnailQueue: (() => Promise<void>)[] = [];
let activeThumbnails = 0;

function drainThumbnails(): void {
    while (activeThumbnails < THUMBNAIL_CONCURRENCY && thumbnailQueue.length) {
        const fetch = thumbnailQueue.shift()!;
        activeThumbnails++;
        void fetch().finally(() => {
            activeThumbnails--;
            drainThumbnails();
        });
    }
}

/** Load media only near the viewport, sharing the fetch limit across all tiles. */
export function useLazyMediaUrl(
    ref: RefObject<HTMLElement | null>,
    blobId: string | null,
    mediaUrl?: (blobId: string) => Promise<string>,
): string | null {
    const [loaded, setLoaded] = useState<{ blobId: string; url: string } | null>(null);
    useEffect(() => {
        setLoaded(null);
        if (!blobId || !mediaUrl) return;
        let live = true;
        let observer: IntersectionObserver | undefined;
        let queued = false;
        const load = (): void => {
            if (!live || queued) return;
            queued = true;
            observer?.disconnect();
            thumbnailQueue.push(async () => {
                if (!live) return;
                try {
                    const url = await mediaUrl(blobId);
                    if (live) setLoaded({ blobId, url });
                } catch {
                    // Keep the file icon if the thumbnail cannot load.
                }
            });
            drainThumbnails();
        };
        if (typeof IntersectionObserver === "undefined") load();
        else if (ref.current) {
            observer = new IntersectionObserver(
                (entries) => {
                    if (entries.some((entry) => entry.isIntersecting)) load();
                },
                { rootMargin: "200px" },
            );
            observer.observe(ref.current);
        }
        return () => {
            live = false;
            observer?.disconnect();
        };
    }, [blobId, mediaUrl, ref]);
    return loaded?.blobId === blobId ? loaded.url : null;
}
