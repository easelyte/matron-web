/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { useRef } from "react";

import type { MediaItem } from "../../media-viewer";
import type { ProjectFileRow } from "../../types";
import { fileName } from "../../tracker/projectActivity";
import { fileBadge } from "../file-preview/place";
import { useLazyMediaUrl } from "../page/lazy-media";
import { relativeAge } from "../chats/model";
import { PrototypeIcon } from "../prototype-icon";

export function FileTile({
    file,
    kind,
    now,
    caption,
    subline,
    thumbUrl,
    onOpen,
}: {
    file: ProjectFileRow;
    kind?: MediaItem["kind"];
    now: number;
    caption?: string;
    subline?: string;
    thumbUrl: (blobId: string) => Promise<string>;
    onOpen: (file: ProjectFileRow, opener: HTMLButtonElement) => void;
}): React.ReactElement {
    const tile = useRef<HTMLButtonElement>(null);
    const src = useLazyMediaUrl(tile, kind === "raster" || kind === "svg" ? file.blob_id : null, thumbUrl);
    const name = fileName(file);
    const origin = file.mission_num != null ? `#${file.mission_num}` : "chat";
    const age = file.posted_at ? relativeAge(now - file.posted_at) : "";
    return (
        <button type="button" ref={tile} title={name} onClick={(event) => onOpen(file, event.currentTarget)}>
            <span className="mn_PjFilePicture" aria-hidden="true">
                {kind === "video" ? (
                    <span className="mn_PjFileVideo">
                        <PrototypeIcon name="play" />
                    </span>
                ) : src ? (
                    <img src={src} alt="" decoding="async" />
                ) : (
                    <span className="mn_PjFileKind">{fileBadge(name)}</span>
                )}
            </span>
            <span className="mn_PjFileName">{caption ?? name}</span>
            <small>{subline ?? (age ? `${origin} · ${age}` : origin)}</small>
        </button>
    );
}
