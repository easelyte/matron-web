/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

// Cached download and optional viewer action. Overlay anchors to a positioned media parent;
// inline fits a card header/row. Supply onExpand for a viewer with its own corpus.
import type { MatronJournalClient } from "../client";
import { type MediaItem, useMediaViewer } from "../media-viewer";
import { saveBlobUrl } from "../tracker/ItemAttachments";
import { PrototypeIcon } from "./prototype-icon";
import "./media-actions.pcss";

export function MediaActionPair({
    client,
    item,
    onExpand,
    expandable = true,
    downloadable = true,
    expandAttrs,
    overlay = false,
}: {
    client: MatronJournalClient;
    item: MediaItem;
    onExpand?: (opener: HTMLElement) => void;
    expandable?: boolean;
    downloadable?: boolean;
    expandAttrs?: Record<string, string | undefined>;
    overlay?: boolean;
}) {
    const viewer = useMediaViewer();
    const label = item.filename || item.caption || (item.isImageEvent ? "image" : item.kind);
    return (
        <div
            className={`mn_MediaActions${overlay ? " mn_MediaActions_overlay" : ""}`}
            onPointerDown={(e) => e.stopPropagation()}
            onContextMenu={(e) => e.stopPropagation()}
        >
            {downloadable && (
                <button
                    type="button"
                    className="mn_MediaDownload"
                    aria-label={`Download ${label}`}
                    onClick={(e) => {
                        e.stopPropagation();
                        void client.mediaUrl(item.mediaId).then(
                            (url) => saveBlobUrl(url, label),
                            () => undefined,
                        );
                    }}
                >
                    <PrototypeIcon name="download" />
                </button>
            )}
            {expandable && (
                <button
                    type="button"
                    {...expandAttrs}
                    className="mn_MediaExpand"
                    aria-label={`Open ${label} full screen`}
                    onClick={(e) => {
                        e.stopPropagation();
                        if (onExpand) onExpand(e.currentTarget);
                        else viewer?.openViewer(item.mediaId, e.currentTarget);
                    }}
                >
                    <PrototypeIcon name="expand" />
                </button>
            )}
        </div>
    );
}
