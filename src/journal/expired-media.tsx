/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React from "react";
import {
    ArchiveFileIcon,
    AudioFileIcon,
    FileIcon,
    ImageFileIcon,
    PdfFileIcon,
    TextFileIcon,
    VideoFileIcon,
} from "./icons";
import { fileKindFromMime, type FileKind } from "./types";

export const FILE_KIND_ICON: Record<FileKind, (props: React.SVGProps<SVGSVGElement>) => React.ReactElement> = {
    image: ImageFileIcon,
    pdf: PdfFileIcon,
    text: TextFileIcon,
    audio: AudioFileIcon,
    video: VideoFileIcon,
    archive: ArchiveFileIcon,
    generic: FileIcon,
};

// An image the server's media reaper has deleted: say so instead of a forever-loading frame or
// a fetch error. Reached from the payload tombstone (`expired: true`) or a 404 on fetch.
export function ExpiredImage({ caption }: { caption?: string }): React.ReactElement {
    return (
        <figure className="mj_Image">
            <div
                className="mj_MediaExpired"
                role="img"
                aria-label={caption ? `Image attachment, expired. ${caption}` : "Image attachment, expired"}
            >
                <ImageFileIcon className="mj_FileIcon" aria-hidden />
                <span>Image expired</span>
            </div>
            {caption && <figcaption>{caption}</figcaption>}
        </figure>
    );
}

// The file counterpart: the name stays readable, the size gives way to "Expired", and there is
// no click target — there is nothing left to download.
export function ExpiredFile({
    filename,
    contentType,
}: {
    filename?: string;
    contentType?: string;
}): React.ReactElement {
    const KindIcon = FILE_KIND_ICON[fileKindFromMime(contentType)];
    const name = filename || "attachment";
    return (
        <span className="mj_File mj_File_expired" role="group" aria-label={`File attachment: ${name}, expired`}>
            <KindIcon className="mj_FileIcon" aria-hidden />
            <span className="mj_FileName">{name}</span>
            <span className="mj_Expired">Expired</span>
        </span>
    );
}
