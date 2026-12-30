/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React from "react";

import { PreviewStatus } from "../../files/preview/PreviewChrome";
import { CloseIcon } from "../../icons";
import { lookAttribute } from "../../look";

/** The new-look viewer's loading/error chrome, already available when the viewer chunk loads. */
export function MediaViewerFrameNew({
    failed,
    onClose,
    closeRef,
    retry,
    retryRef,
}: {
    failed: boolean;
    onClose: () => void;
    closeRef: React.Ref<HTMLButtonElement>;
    retry?: () => void;
    retryRef?: React.Ref<HTMLButtonElement>;
}): React.ReactElement {
    return (
        <div
            className="mj_MediaViewer_scrim mn_MediaViewer"
            {...lookAttribute("new")}
            role="dialog"
            aria-label="Media viewer"
            aria-busy={!failed}
        >
            <div className="mj_MediaViewer">
                <header className="mj_MediaViewer_header">
                    <span className="mj_MediaViewer_name">Media viewer</span>
                    <span className="mj_MediaViewer_headerSpacer" />
                    <button
                        ref={closeRef}
                        type="button"
                        className="mj_MediaViewer_close"
                        aria-label="Close"
                        onClick={onClose}
                    >
                        <CloseIcon aria-hidden />
                    </button>
                </header>
                <div className="mj_MediaViewer_main">
                    <PreviewStatus variant={failed ? "error" : "loading"} onRetry={retry} retryRef={retryRef}>
                        {failed ? "Couldn't load the viewer. Check your connection and try again." : "Loading…"}
                    </PreviewStatus>
                </div>
            </div>
        </div>
    );
}
