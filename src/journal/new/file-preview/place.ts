/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import type { MatronJournalClient } from "../../client";

/* Where the file preview panel goes, and the words in its header. Loaded with the panel only. */

import { fileKindFromMime } from "../../types";
import { belowSidePanelWidth, SIDE_PANEL_DEFAULT, SIDE_PANEL_MAX, SIDE_PANEL_MIN } from "../side-panel/side-panel";
import { SPLIT_DETAIL_MIN, SPLIT_LIST_MIN, splitMinimum } from "../shell/split";

export const PREVIEW_MIN = SIDE_PANEL_MIN;
export const PREVIEW_MAX = SIDE_PANEL_MAX;
export const PREVIEW_DEFAULT = SIDE_PANEL_DEFAULT;
/** A PDF larger than this is not read for a preview; Open has it in full. */
export const PDF_BYTES_MAX = 20 * 1024 * 1024;
/** Under this window width the task sidebar always lies over the detail. */
export const OVERLAY_BELOW = 900;
const PREVIEW_OVERLAY_BELOW = 1100;
export type PreviewPlacement = { mode: "squeeze" | "over"; width: number };

/**
 * Where the panel goes. `room` is the width the detail's host and the panel share; `hostMin` the
 * least the host needs (the list at its minimum, the divider and the detail at 416, or the detail
 * alone); `preferred` the width the user last chose.
 */
export function placePreview({
    windowWidth,
    room,
    hostMin,
    preferred,
}: {
    windowWidth: number;
    room: number;
    hostMin: number;
    preferred: number;
}): PreviewPlacement {
    const wanted = clampWidth(preferred);
    const spare = room - hostMin;
    if (windowWidth < PREVIEW_OVERLAY_BELOW || spare < PREVIEW_MIN) {
        return { mode: "over", width: Math.max(0, Math.min(wanted, room)) };
    }
    return { mode: "squeeze", width: Math.min(wanted, spare) };
}

/**
 * The least width the pane beside the panel needs: a list at 280, its divider and the detail at
 * 416 where the pane is a list and its detail, else the detail alone.
 */
export function hostMinimum(host: HTMLElement, split: boolean): number {
    const divider = host.querySelector(".mn_FyDivider");
    if (divider) return splitMinimum(divider.getBoundingClientRect().width);
    return split ? splitMinimum(0) : SPLIT_DETAIL_MIN;
}

export function clampWidth(width: number): number {
    return Math.min(PREVIEW_MAX, Math.max(PREVIEW_MIN, Math.round(width)));
}

const MARKDOWN = new Set(["md", "markdown", "mdx"]);
const TABLES = new Set(["csv", "tsv"]);

/** CSV and TSV share the same table excerpt on chat and item attachments. */
export function isTableFile(name: string, mime = ""): boolean {
    const type = mime.toLowerCase().split(";")[0].trim();
    return TABLES.has(extensionOf(name)) || /^(text\/csv|text\/tab-separated-values)$/.test(type);
}

/** The kind word in the header's "kind · size" line. */
export function fileKindLabel(name: string, mime: string): string {
    const extension = extensionOf(name);
    const type = mime.trim().toLowerCase();
    if (MARKDOWN.has(extension) || type === "text/markdown") return "Markdown";
    if (TABLES.has(extension) || type === "text/csv") return "Table";
    if (type === "text/html" || extension === "html" || extension === "htm") return "HTML page";
    if (extension === "log") return "Log";
    switch (fileKindFromMime(type)) {
        case "image":
            return "Image";
        case "pdf":
            return "PDF";
        case "audio":
            return "Audio";
        case "video":
            return "Video";
        case "archive":
            return "Archive";
        case "text":
            return "Text";
        default:
            return isTextName(name) ? "Code" : "File";
    }
}

const TEXT_EXTENSIONS = new Set([
    "md",
    "markdown",
    "mdx",
    "txt",
    "log",
    "csv",
    "tsv",
    "json",
    "jsonl",
    "yaml",
    "yml",
    "toml",
    "ini",
    "xml",
    "html",
    "htm",
    "css",
    "js",
    "mjs",
    "cjs",
    "ts",
    "tsx",
    "jsx",
    "py",
    "rb",
    "go",
    "rs",
    "java",
    "kt",
    "swift",
    "c",
    "h",
    "cpp",
    "hpp",
    "cs",
    "php",
    "sh",
    "bash",
    "zsh",
    "sql",
    "diff",
    "patch",
]);

/** Whether a file by this name reads as text (an attachment has no server-side text sniff). */
export function isTextName(name: string, mime = ""): boolean {
    const type = mime.trim().toLowerCase();
    if (type.startsWith("text/")) return true;
    if (/^application\/(json|xml|yaml|x-yaml|javascript|x-sh|sql)\b/.test(type)) return true;
    return TEXT_EXTENSIONS.has(extensionOf(name));
}

// Media types by extension, for attachments uploaded without a usable type. The bridge stores
// video and most audio as application/octet-stream, and an <audio>/<video> cannot play a blob of
// that type (Safari refuses it outright).
const MEDIA_EXTENSION_MIME: Record<string, string> = {
    mp4: "video/mp4",
    m4v: "video/mp4",
    mov: "video/quicktime",
    webm: "video/webm",
    ogv: "video/ogg",
    mp3: "audio/mpeg",
    m4a: "audio/mp4",
    aac: "audio/aac",
    wav: "audio/wav",
    ogg: "audio/ogg",
    opus: "audio/ogg",
    flac: "audio/flac",
};

/**
 * The type to preview an attachment as: its own type when that says something, else the audio or
 * video type its extension names. A typed file is never re-typed.
 */
export function attachmentPreviewMime(name: string, mime: string): string {
    const type = mime.trim().toLowerCase();
    if (type && type !== "application/octet-stream") return mime;
    return MEDIA_EXTENSION_MIME[extensionOf(name)] ?? mime;
}

/** The lower-case extension without its dot, or "" (as the Files viewer reads it). */
export function extensionOf(name: string): string {
    const dot = name.lastIndexOf(".");
    return dot <= 0 || dot === name.length - 1 ? "" : name.slice(dot + 1).toLowerCase();
}

/** The type badge: the extension in capitals (PNG, CSV, PDF …), or FILE. */
export function fileBadge(name: string): string {
    const extension = extensionOf(name);
    return extension && extension.length <= 5 ? extension.toUpperCase() : "FILE";
}

/** A phone: a coarse pointer on a small screen, in either orientation. */
export function isPhone(): boolean {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
    return window.matchMedia("(pointer: coarse) and (max-width: 932px) and (max-height: 932px)")?.matches ?? false;
}

/**
 * True where a tap goes straight to the full viewer: below the side-panel breakpoint.
 */
export function opensDirectly(): boolean {
    return belowSidePanelWidth();
}

/**
 * The width the pane beside the panel and the panel share: from the pane's left edge to the row's
 * right edge, less whatever else sits beside the pane in the row (a side pane, another panel).
 */
export function previewRoom(row: HTMLElement, host: HTMLElement, panel: Element | null): number {
    const frame = row.getBoundingClientRect();
    const detail = host.getBoundingClientRect();
    const rtl = getComputedStyle(row).direction === "rtl";
    let room = rtl ? detail.right - frame.left : frame.right - detail.left;
    for (let next = host.nextElementSibling; next; next = next.nextElementSibling) {
        if (next === panel) continue;
        const position = getComputedStyle(next).position;
        if (position === "absolute" || position === "fixed") continue;
        room -= next.getBoundingClientRect().width;
    }
    return room;
}

/**
 * The new Chats list gives way down to its minimum before the preview squeezes the conversation.
 * Other frames and the task sidebar keep their existing room calculation.
 */
export function filePreviewRoom(row: HTMLElement, host: HTMLElement, panel: Element | null): number {
    const room = previewRoom(row, host, panel);
    if (!row.closest('[data-shell="new"]:not([data-chat-list="hidden"])')) return room;
    const list = row.querySelector(".mj_ConversationListPanel");
    return room + Math.max(0, (list?.getBoundingClientRect().width ?? 0) - SPLIT_LIST_MIN);
}

/** The chip on screen for an attachment, if any (the one that opened it may have re-rendered). */
/**
 * Gives the focus back when a panel closes with it: to `target` (the opener, or its chip after a
 * re-render), else to the composer beside the panel, so it never falls to the page.
 */
export function focusAfterPanel(target: HTMLElement | null | undefined, host: HTMLElement | null | undefined): void {
    const field = host?.querySelector<HTMLElement>(".mj_Composer textarea, .mj_Composer [contenteditable='true']");
    for (const element of [target, field]) {
        if (!element?.isConnected) continue;
        element.focus({ preventScroll: true });
        if (document.activeElement === element) return;
    }
}

export function chipFor(ref: string): HTMLElement | null {
    for (const chip of document.querySelectorAll<HTMLElement>("[data-file-ref]")) {
        if (chip.dataset.fileRef === ref) return chip;
    }
    return null;
}

// Shared with the chat file cards; kept here so the preview and the cards share one chunk.
/** Splits delimited text into rows of cells: quoted cells may hold the delimiter, quotes and line breaks. */
export function parseTable(text: string, delimiter: string, maxRows: number): string[][] {
    const rows: string[][] = [];
    let row: string[] = [];
    let cell = "";
    let quoted = false;
    for (let index = 0; index < text.length && rows.length < maxRows; index += 1) {
        const char = text[index];
        if (quoted) {
            if (char === '"' && text[index + 1] === '"') {
                cell += '"';
                index += 1;
            } else if (char === '"') quoted = false;
            else cell += char;
        } else if (char === '"' && cell === "") quoted = true;
        else if (char === delimiter) {
            row.push(cell);
            cell = "";
        } else if (char === "\n" || char === "\r") {
            if (char === "\r" && text[index + 1] === "\n") index += 1;
            row.push(cell);
            rows.push(row);
            row = [];
            cell = "";
        } else cell += char;
    }
    if ((cell !== "" || row.length > 0) && rows.length < maxRows) rows.push([...row, cell]);
    return rows;
}

/** Saves an attachment now, through a link of its own. */
export async function saveAttachment(client: MatronJournalClient, ref: string, name: string): Promise<void> {
    const link = document.createElement("a");
    link.href = await client.mediaUrl(ref);
    link.download = name;
    link.rel = "noopener";
    document.body.appendChild(link);
    link.click();
    link.remove();
}
