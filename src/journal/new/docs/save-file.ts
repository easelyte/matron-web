/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/** Hands a file to the browser to keep. Returns how to let go of it early. */
export function saveFile(file: Blob, name: string) {
    const url = URL.createObjectURL(file);
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    link.rel = "noopener";
    document.body.appendChild(link);
    link.click();
    link.remove();
    // Safari consumes the object URL asynchronously.
    const timer = setTimeout(() => URL.revokeObjectURL(url), 60000);
    return () => {
        clearTimeout(timer);
        URL.revokeObjectURL(url);
    };
}
