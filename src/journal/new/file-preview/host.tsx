/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The app's host for new-look file and chat item previews: with either look on, it loads
 * FilePreviewRoot in its own chunk (opt-in, so never at idle) and hands it the Files viewer's
 * parts (parts.ts) from the startup bundle. With the look off nothing here renders and no chunk is
 * fetched.
 *
 * The root takes taps on file chips and chat item links. Until its chunk is here, and if it cannot be
 * fetched (offline, or a deploy removed it), nothing takes the tap: every chip does what it does
 * with the look off (the lightbox, the markdown panel, the file viewer, download or For you).
 */

import type React from "react";

import { deferred } from "../../lazy";
import type { FilePreviewRootProps } from "./FilePreviewRoot";
import { previewParts } from "./parts";

export type FilePreviewHostProps = Omit<FilePreviewRootProps, "parts">;

/** The host for a given loader; the app's loads FilePreviewRoot's chunk. */
export function makeFilePreviewHost(
    load: () => Promise<React.ComponentType<FilePreviewRootProps>>,
): (props: FilePreviewHostProps) => React.ReactElement {
    const Root = deferred<FilePreviewRootProps>(load, () => null, false);
    return function FilePreviewHost(props: FilePreviewHostProps): React.ReactElement {
        return <Root {...props} parts={previewParts} />;
    };
}

export const FilePreviewHost = makeFilePreviewHost(() =>
    import("./FilePreviewRoot").then((module) => module.FilePreviewRoot),
);
