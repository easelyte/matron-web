/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React from "react";

import type { MatronJournalClient } from "../../client";
import { mediaRenderKind, useMediaViewerState, type MediaItem } from "../../media-viewer";
import type { ProjectFileRow } from "../../types";
import { FileTile } from "./FileTile";

function fileRowKeys(files: ProjectFileRow[]): string[] {
    const occurrences = new Map<string, number>();
    return files.map((file) => {
        if (!("item_num" in file.source)) return `chat:${file.source.convo_id}:${file.source.seq}`;
        // Item rows don't expose the server's comment-and-attachment key.
        const base = `item:${file.source.item_num}:${file.blob_id}:${file.posted_at ?? ""}`;
        const occurrence = (occurrences.get(base) ?? 0) + 1;
        occurrences.set(base, occurrence);
        return `${base}:${occurrence}`;
    });
}

function fileMedia(file: ProjectFileRow): MediaItem | undefined {
    const contentType = file.content_type ?? undefined;
    const filename = file.name ?? undefined;
    const kind = mediaRenderKind(false, contentType, filename, true);
    if (kind !== "raster" && kind !== "svg" && kind !== "video") return;
    return {
        mediaId: file.blob_id,
        kind,
        fileKind: kind === "video" ? "video" : "image",
        isImageEvent: false,
        contentType,
        filename,
        caption: file.caption ?? undefined,
        size: file.size ?? undefined,
    };
}

export function FilesGrid({
    client,
    rows,
    now,
    thumbUrl,
    onOpenItem,
}: {
    client: MatronJournalClient;
    rows: ProjectFileRow[];
    now: number;
    thumbUrl: (id: string) => Promise<string>;
    onOpenItem: (num: number) => void;
}): React.ReactElement {
    const keys = fileRowKeys(rows);
    const media = new Map(
        rows.flatMap((file) => {
            const item = fileMedia(file);
            return item ? [[item.mediaId, item] as const] : [];
        }),
    );
    const { value, viewer } = useMediaViewerState(client, [...media.values()]);
    const open = (file: ProjectFileRow, opener: HTMLButtonElement): void => {
        if (media.has(file.blob_id)) value.openViewer(file.blob_id, opener);
        else if ("item_num" in file.source) onOpenItem(file.source.item_num);
        else void client.focusMessage(file.source.convo_id, file.source.seq);
    };
    return (
        <>
            {rows.length ? (
                <div className="mn_PjFiles">
                    {rows.map((file, index) => (
                        <FileTile
                            key={keys[index]}
                            file={file}
                            kind={media.get(file.blob_id)?.kind}
                            now={now}
                            thumbUrl={thumbUrl}
                            onOpen={open}
                        />
                    ))}
                </div>
            ) : null}
            {viewer}
        </>
    );
}
