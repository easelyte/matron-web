/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The app's hook for the new-look file preview: rendered only while `look.files` is on, it loads
 * FilePreviewRoot in its own chunk and hands it the Files viewer's parts (parts.ts) from the
 * startup bundle. With the look off nothing here renders and no chunk is fetched.
 */

import React, { Suspense } from "react";

import type { FilePreviewRootProps } from "./FilePreviewRoot";
import { previewParts } from "./parts";

// Offline and the chunk not fetched: no preview, and every chip does what it does with the look off.
const LazyRoot = React.lazy(() =>
    import("./FilePreviewRoot").then(
        (module) => ({ default: module.FilePreviewRoot }),
        () => ({ default: () => null }),
    ),
);

export function FilePreviewHost(props: Omit<FilePreviewRootProps, "parts">): React.ReactElement {
    return (
        <Suspense fallback={null}>
            <LazyRoot {...props} parts={previewParts} />
        </Suspense>
    );
}
