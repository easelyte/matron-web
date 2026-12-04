/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/* The update prompt in the new look (update-check.tsx decides when): a glass toast with Reload. */

import React from "react";

import { Toast } from "../primitives/primitives";

export function UpdateToast({
    onReload,
    onDismiss,
}: {
    onReload: () => void;
    onDismiss: () => void;
}): React.ReactElement {
    return (
        <Toast tone="done" action={{ label: "Reload", onSelect: onReload }} onDismiss={onDismiss}>
            New version available
        </Toast>
    );
}
