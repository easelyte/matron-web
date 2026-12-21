/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { copyText } from "./clipboard";
import { messageClipboardFormats } from "./message-clipboard-formats";

export async function copyMessage(markdown: string): Promise<boolean> {
    const { html, text } = messageClipboardFormats(markdown, document.baseURI);
    try {
        if (navigator.clipboard?.write && typeof ClipboardItem !== "undefined") {
            // Safari requires starting the write synchronously in the click handler.
            await navigator.clipboard.write([
                new ClipboardItem({
                    "text/html": new Blob([html], { type: "text/html" }),
                    "text/plain": new Blob([text], { type: "text/plain" }),
                }),
            ]);
            return true;
        }
    } catch {
        // The plain clipboard or the copy event may still be available.
    }
    return copyText(text, html);
}
