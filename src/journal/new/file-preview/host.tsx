/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The app's host for file and chat item previews: it loads FilePreviewRoot in its own chunk (opt-in,
 * so never at idle).
 *
 * The root takes taps on file chips and chat item links. Until its chunk is here, and if it cannot be
 * fetched (offline, or a deploy removed it), nothing takes the tap: every chip does its own action
 * (the lightbox, the markdown panel, the file viewer, download or For you).
 */

import type React from "react";

import { deferred } from "../../lazy";
import type { FilePreviewRootProps } from "./FilePreviewRoot";

export type FilePreviewHostProps = Omit<FilePreviewRootProps, "parts">;

/** The host for a given loader; the app's loads FilePreviewRoot's chunk. */
export function makeFilePreviewHost(
    load: () => Promise<React.ComponentType<FilePreviewHostProps>>,
): (props: FilePreviewHostProps) => React.ReactElement {
    return deferred<FilePreviewHostProps>(load, () => null, false);
}

export const FilePreviewHost = makeFilePreviewHost(() =>
    import("./FilePreviewRoot").then((module) => module.FilePreviewRoot),
);
