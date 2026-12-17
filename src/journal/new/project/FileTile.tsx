/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { useRef } from "react";

import { FileIcon } from "../../icons";
import type { ProjectFileRow } from "../../types";
import { fileName, isImage } from "../../tracker/projectActivity";
import { useLazyMediaUrl } from "../page/lazy-media";
import { shortAge } from "../page/parts";
import { fileBadge } from "./model";

export function FileTile({
    file,
    now,
    thumbUrl,
    onOpen,
}: {
    file: ProjectFileRow;
    now: number;
    thumbUrl?: (blobId: string) => Promise<string>;
    onOpen?: (file: ProjectFileRow, opener: HTMLButtonElement) => void;
}): React.ReactElement {
    const tile = useRef<HTMLButtonElement>(null);
    const src = useLazyMediaUrl(tile, isImage(file) ? file.blob_id : null, thumbUrl);
    const origin = [file.mission_num != null ? `#${file.mission_num}` : "chat", shortAge(file.posted_at, now)]
        .filter(Boolean)
        .join(" · ");
    return (
        <button
            type="button"
            ref={tile}
            className="mn_PjFile"
            disabled={!onOpen}
            title={fileName(file)}
            onClick={(event) => onOpen?.(file, event.currentTarget)}
        >
            <span className="mn_PjFile_thumb">
                {src ? <img src={src} alt="" loading="lazy" decoding="async" /> : <FileIcon aria-hidden="true" />}
            </span>
            <span className="mn_PjFile_caption">
                <span className="mn_PjFile_meta">
                    <span className="mn_PjFile_badge">{fileBadge(file)}</span>
                    <span className="mn_PjFile_origin">{origin}</span>
                </span>
                <span className="mn_PjFile_name">{fileName(file)}</span>
            </span>
        </button>
    );
}
