/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/** Drops every line break at the end; scans back once, so a long run of blank lines stays cheap. */
export function stripTrailingLineBreaks(text: string): string {
    let end = text.length;
    while (end > 0 && (text[end - 1] === "\n" || text[end - 1] === "\r")) end--;
    return text.slice(0, end);
}

export async function copyText(text: string, html?: string): Promise<boolean> {
    try {
        if (navigator.clipboard?.writeText) {
            await navigator.clipboard.writeText(text);
            return true;
        }
    } catch {
        /* Fall through to execCommand. */
    }
    const textarea = document.createElement("textarea");
    const copyFormats = (event: ClipboardEvent): void => {
        if (!event.clipboardData || html === undefined) return;
        event.clipboardData.setData("text/html", html);
        event.clipboardData.setData("text/plain", text);
        event.preventDefault();
    };
    try {
        textarea.value = text;
        textarea.style.position = "fixed";
        textarea.style.opacity = "0";
        document.body.appendChild(textarea);
        textarea.select();
        if (html !== undefined) document.addEventListener("copy", copyFormats);
        return document.execCommand("copy");
    } catch {
        return false;
    } finally {
        document.removeEventListener("copy", copyFormats);
        textarea.remove();
    }
}
