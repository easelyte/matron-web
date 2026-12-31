/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import type { ReactNode } from "react";
import { usePage } from "./save-state";

const words = { saving: "Saving", saved: "Saved", failed: "Not saved", markdown: "Not saved" };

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

/** Why the page's words can't be saved as they are. Without a connection the save line says enough. */
export function SaveError({ path }: { path: string }) {
    const { error } = usePage(path);
    return error ? (
        <p className="mn_DocSaveError" role="alert">
            {error}
        </p>
    ) : null;
}
