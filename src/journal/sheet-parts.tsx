/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The head and the Escape handling every sheet shares. They live apart from the sheets themselves
 * so code in the first download can use them without pulling a whole sheet in with them. The slash
 * palette is in that download and needs only the Escape handling, so it imports sheet-lifecycle.
 */

import React from "react";

import { CloseIcon } from "./icons";

export { useSheetLifecycle } from "./sheet-lifecycle";

export function SheetHead({
    id,
    title,
    onClose,
    action,
    showClose = true,
}: {
    id: string;
    title: string;
    onClose: () => void;
    /** A button between the title and the close button (the new look's Pin / Save). */
    action?: React.ReactNode;
    showClose?: boolean;
}): React.ReactElement {
    return (
        <div className="mj_NewSessionSheet_head">
            <h2 className="mj_UploadConfirm_title" id={id}>
                {title}
            </h2>
            {action}
            {showClose && (
                <button type="button" className="mj_NewSessionSheet_close" aria-label="Close" onClick={onClose}>
                    <CloseIcon width="16" height="16" strokeWidth="2" />
                </button>
            )}
        </div>
    );
}
