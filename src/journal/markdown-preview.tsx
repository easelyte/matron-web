/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

// Markdown attachment preview.
//
// A markdown file attached to a chat message or a tracker item opens in a side panel on the right
// of the current view (full screen on a phone-width window) instead of downloading. The bytes come
// through the client's authenticated media cache (`client.mediaUrl` → GET /media/:blob_ref with
// Bearer auth), are decoded as UTF-8 (invalid bytes replaced), cached per blob_ref for the session,
// and rendered by the app's own markdown renderer in its "document" variant: images never load and
// only http(s)/mailto links are live.

import React, { useCallback, useEffect, useMemo, useReducer } from "react";

import type { MatronJournalClient } from "./client";

// ---------------------------------------------------------------------------------------
// Which attachments preview.
// ---------------------------------------------------------------------------------------

/** Markdown files above this size keep the plain download behaviour. */
export const MARKDOWN_PREVIEW_MAX_BYTES = 2 * 1024 * 1024;

const MARKDOWN_MIMES = new Set(["text/markdown", "text/x-markdown"]);
const GENERIC_MIMES = new Set(["", "text/plain", "application/octet-stream"]);
const MARKDOWN_EXTENSION = /\.(?:md|markdown|mdown)$/i;

export interface MarkdownAttachmentLike {
    /** The attachment's MIME (a tracker attachment's `mime`, a file event's `content_type`). */
    mime?: string;
    name?: string;
    /** Bytes; undefined when unknown — the preview then checks the size after fetching. */
    size?: number;
}

function baseMime(mime: string | undefined): string {
    // Drop parameters (`text/markdown; charset=utf-8`) and normalise case.
    return (mime ?? "").split(";", 1)[0].trim().toLowerCase();
}

/**
 * True when an attachment opens in the markdown preview: a markdown MIME, or a `.md` / `.markdown`
 * / `.mdown` name with an empty, text/plain or octet-stream MIME — and no more than 2 MB. An
 * unknown size counts as previewable; the panel falls back to download if the bytes run past 2 MB.
 */
export function isPreviewableMarkdown(attachment: MarkdownAttachmentLike): boolean {
    const mime = baseMime(attachment.mime);
    const byMime = MARKDOWN_MIMES.has(mime);
    const byName = GENERIC_MIMES.has(mime) && MARKDOWN_EXTENSION.test((attachment.name ?? "").trim());
    if (!byMime && !byName) return false;
    const { size } = attachment;
    if (typeof size === "number" && Number.isFinite(size)) return size >= 0 && size <= MARKDOWN_PREVIEW_MAX_BYTES;
    return true;
}

// ---------------------------------------------------------------------------------------
// Panel state.
// ---------------------------------------------------------------------------------------

export interface MarkdownPreviewTarget {
    scope?: AbortSignal;
    blobRef: string;
    name: string;
    size?: number;
}

export interface MarkdownPreviewState {
    target?: MarkdownPreviewTarget;
}

export type MarkdownPreviewAction = { type: "open"; target: MarkdownPreviewTarget } | { type: "close" };

/** Open shows a file (replacing whatever was open); close empties the panel. */
export function markdownPreviewReducer(
    state: MarkdownPreviewState,
    action: MarkdownPreviewAction,
): MarkdownPreviewState {
    switch (action.type) {
        case "open":
            if (
                state.target?.blobRef === action.target.blobRef &&
                state.target.name === action.target.name &&
                state.target.scope === action.target.scope
            ) {
                return state;
            }
            return { target: action.target };
        case "close":
            return state.target ? {} : state;
        default:
            return state;
    }
}

export interface MarkdownPreviewContextValue {
    openMarkdownPreview: (target: MarkdownPreviewTarget) => void;
}

export const MarkdownPreviewContext = React.createContext<MarkdownPreviewContextValue | undefined>(undefined);

export function useMarkdownPreview(): MarkdownPreviewContextValue | undefined {
    return React.useContext(MarkdownPreviewContext);
}

/** The panel's state plus the context value that opens it. */
export function useMarkdownPreviewPanel(): {
    target?: MarkdownPreviewTarget;
    context: MarkdownPreviewContextValue;
    close: () => void;
} {
    const [state, dispatch] = useReducer(markdownPreviewReducer, {});
    const openMarkdownPreview = useCallback((target: MarkdownPreviewTarget) => dispatch({ type: "open", target }), []);
    const close = useCallback(() => dispatch({ type: "close" }), []);
    const context = useMemo(() => ({ openMarkdownPreview }), [openMarkdownPreview]);
    const scope = state.target?.scope;
    useEffect(() => {
        if (!scope) return;
        if (scope.aborted) close();
        else scope.addEventListener("abort", close, { once: true });
        return () => scope.removeEventListener("abort", close);
    }, [scope, close]);
    return { target: scope?.aborted ? undefined : state.target, context, close };
}

// ---------------------------------------------------------------------------------------
// Loading.
// ---------------------------------------------------------------------------------------

export type MarkdownLoadResult = { kind: "text"; text: string } | { kind: "tooLarge"; size: number };

type PreviewClient = Pick<MatronJournalClient, "mediaUrl" | "sessionGeneration">;

// Decoded text per blob_ref for the session. The client instance survives a sign-out, so the cache
// is tied to its session generation as well: a new session starts with an empty cache and never
// sees the previous user's text.
const textCache = new WeakMap<object, { generation: number; texts: Map<string, string> }>();

function cacheFor(client: PreviewClient): Map<string, string> {
    const entry = textCache.get(client);
    if (entry && entry.generation === client.sessionGeneration) return entry.texts;
    const texts = new Map<string, string>();
    textCache.set(client, { generation: client.sessionGeneration, texts });
    return texts;
}

/** Decode bytes as UTF-8, replacing invalid sequences (a leading BOM is dropped). */
export function decodeMarkdownBytes(bytes: ArrayBuffer | Uint8Array): string {
    return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
}

/**
 * Fetch an attachment's bytes through the authenticated media cache and decode them. Bytes past
 * the 2 MB cap are not decoded: the caller offers the download instead.
 */
export async function loadMarkdownText(client: PreviewClient, blobRef: string): Promise<MarkdownLoadResult> {
    const generation = client.sessionGeneration;
    const cached = cacheFor(client).get(blobRef);
    if (cached !== undefined) return { kind: "text", text: cached };
    const url = await client.mediaUrl(blobRef);
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Couldn't load the file (${response.status})`);
    const bytes = await response.arrayBuffer();
    if (bytes.byteLength > MARKDOWN_PREVIEW_MAX_BYTES) return { kind: "tooLarge", size: bytes.byteLength };
    const text = decodeMarkdownBytes(bytes);
    // Signed out mid-fetch: don't seed the next session's cache.
    if (client.sessionGeneration !== generation) throw new Error("Not signed in");
    cacheFor(client).set(blobRef, text);
    return { kind: "text", text };
}
