/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import type { ReactNode } from "react";
import { copyText } from "../../../clipboard";
import { useFeedback } from "../../../feedback";
import { usePage } from "./save-state";

const words = {
    saving: "Saving",
    saved: "Saved",
    failed: "Not saved",
    markdown: "Not saved",
    // A line that two people changed waits for the reader's choice; the rest is saved.
    asked: "Not all saved",
};

/** On an owner's version button, which opens the older versions whatever it says. */
export function SaveWords({ path, children }: { path: string; children: ReactNode }) {
    const { save } = usePage(path);
    return save ? words[save] : children;
}

/** Who last changed the page and when; while the reader types, whether their words are saved. */
export function SaveLine({ path, children }: { path: string; children: ReactNode }) {
    const { save, flush } = usePage(path);
    if (!save) return <span>{children}</span>;
    if (save !== "failed") return <span role="status">{words[save]}</span>;
    return (
        <span role="alert">
            Not saved,{" "}
            <button type="button" className="mn_DocsRoute" onClick={() => void flush?.()}>
                retry
            </button>
        </span>
    );
}

/**
 * Why the page's words can't be saved as they are. Without a connection the save line says enough, unless this
 * device can't keep them either.
 */
export function SaveError({ path }: { path: string }) {
    const { error, full, save, text, copied, flush } = usePage(path);
    const feedback = useFeedback();
    const only = full && !!save && save !== "saving" && save !== "saved";
    if (!error && !only) return null;
    return (
        <div className="mn_DocSaveError" role="alert">
            <div>
                {error && <p>{error}</p>}
                {only && (
                    <p>
                        Your words aren’t saved, and this device’s storage is full. Keep this page open, or copy them.
                    </p>
                )}
            </div>
            {error && save === "failed" && (
                <button type="button" className="mn_DocsAction" onClick={() => void flush?.()}>
                    Retry
                </button>
            )}
            {only && (
                <button
                    type="button"
                    className="mn_DocsAction"
                    onClick={() => {
                        const words = text?.() ?? "";
                        void copyText(words).then((copyOk) => {
                            // The reader may have typed on meanwhile.
                            if (copyOk) copied?.(words);
                            feedback?.({ copyOk });
                        });
                    }}
                >
                    Copy
                </button>
            )}
        </div>
    );
}
