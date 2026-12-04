/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The file preview in the new look (`look.files`): tapping a file chip in a chat or on an item
 * opens a preview panel on the right of the detail pane, with Open for the full viewer.
 *
 * This module is the only part on the app's startup path: the data attributes a file chip carries. Everything else (FilePreviewRoot.tsx, which takes the taps,
 * and the panel) loads in its own chunk, and only while the look is on. With it off, no chip
 * changes behaviour: they carry the attributes and nothing reads them.
 *
 * - 900 wide and up, where the detail keeps 416 beside a list at its 280 minimum (../shell/split.ts):
 *   the panel sits beside the detail and squeezes it (the list gives way first, then the panel
 *   narrows to 320). With a list beside the item that takes about 1100 wide.
 * - Narrower, and always from 772 to 899: the panel lies over the detail's right edge.
 * - Under 772, and on a phone: no preview. The tap opens the full viewer, as with the look off.
 */

/** A file to preview: an attachment held as a blob, or a file on a box reached by its path. */
export type FilePreviewSource =
    { kind: "blob"; blobRef: string; name: string; mime: string; size: number } | { kind: "path"; path: string };

export interface FilePreviewRequest {
    source: FilePreviewSource;
    /** What the chip does with the look off: the full viewer, or a download. Open runs it. */
    open: (opener: HTMLElement) => void;
    /** "Download" when the chip's own action is a download, else Open. */
    openLabel?: string;
}

/** A link to a file on a box: true when the preview took it; else the caller shows its viewer. */
export type FileLinkIntercept = (
    target: { path: string; opener: HTMLElement; href?: string },
    showViewer: (target: { path: string; opener: HTMLElement; href?: string }) => void,
) => boolean;

/**
 * The attributes that mark a file chip for the preview: the attachment's blob, name, type and size,
 * and whether the chip's own action is a download.
 */
export function fileChipAttrs(
    ref: string,
    name: string | undefined,
    type: string | undefined,
    size: number | undefined,
    download?: boolean,
): Record<string, string | undefined> {
    return {
        "data-file-ref": ref,
        "data-file-name": name,
        "data-file-type": type,
        "data-file-size": size === undefined ? undefined : String(size),
        "data-file-action": download ? "download" : undefined,
    };
}

/** Names the view the preview belongs to (chat, tracker view and item, Ops); it closes when this changes. */
export function filePreviewViewKey(view: readonly unknown[], opsOpen: boolean | undefined): string {
    return [...view, Boolean(opsOpen)].join("\n");
}
