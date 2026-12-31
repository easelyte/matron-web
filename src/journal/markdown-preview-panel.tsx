/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

// The Markdown preview's side panel (see ./markdown-preview for what previews and how it loads).
// Loaded in its own chunk: import MarkdownPreviewPanel from ./deferred-ui.

import React, { useCallback, useEffect, useRef, useState } from "react";

import { sharedAttachmentReturnTarget } from "./new/file-preview/shared-scope";
import { PREVIEW_ESCAPE_OWNERS } from "./new/side-panel/escape-owners";
import { copyFeedback, useFeedback } from "./feedback";
import { copyText } from "./clipboard";
import type { MatronJournalClient } from "./client";
import { CloseIcon, CodeBracketsIcon, DownloadIcon } from "./icons";
import { exceedsMarkdownRenderLimit, MarkdownBody, OwnerLocalFilesContext } from "./markdown";
import { loadMarkdownText, type MarkdownPreviewTarget } from "./markdown-preview";
import "./markdown-preview-panel.pcss";

type LoadState =
    | { phase: "loading" }
    | { phase: "error"; message: string }
    | { phase: "tooLarge" }
    | { phase: "ready"; text: string };

function useMarkdownText(client: MatronJournalClient, blobRef: string): LoadState & { retry: () => void } {
    const [state, setState] = useState<{ ref: string; load: LoadState }>({ ref: blobRef, load: { phase: "loading" } });
    const [nonce, setNonce] = useState(0);
    useEffect(() => {
        let live = true;
        setState({ ref: blobRef, load: { phase: "loading" } });
        loadMarkdownText(client, blobRef).then(
            (result) => {
                if (!live) return;
                setState({
                    ref: blobRef,
                    load: result.kind === "text" ? { phase: "ready", text: result.text } : { phase: "tooLarge" },
                });
            },
            (error: unknown) => {
                if (!live) return;
                const message = error instanceof Error && error.message ? error.message : "Couldn't load the file";
                setState({ ref: blobRef, load: { phase: "error", message } });
            },
        );
        return () => {
            live = false;
        };
    }, [client, blobRef, nonce]);
    const retry = useCallback(() => setNonce((value) => value + 1), []);
    // Never show the previous file's text while a new one loads.
    const load: LoadState = state.ref === blobRef ? state.load : { phase: "loading" };
    return { ...load, retry };
}

// ---------------------------------------------------------------------------------------
// The panel.
// ---------------------------------------------------------------------------------------

function DownloadButton({
    client,
    target,
    primary = false,
}: {
    client: MatronJournalClient;
    target: MarkdownPreviewTarget;
    primary?: boolean;
}): React.ReactElement {
    const [busy, setBusy] = useState(false);
    const download = async (): Promise<void> => {
        setBusy(true);
        try {
            // Always the cached blob: URL from the authenticated media path, never /media/:id.
            const url = await client.mediaUrl(target.blobRef);
            const anchor = document.createElement("a");
            anchor.href = url;
            anchor.download = target.name || "attachment.md";
            document.body.append(anchor);
            anchor.click();
            anchor.remove();
        } catch {
            /* The body shows load errors; a failed download just leaves the button as it was. */
        } finally {
            setBusy(false);
        }
    };
    return (
        <button
            type="button"
            className={primary ? "mj_MdPreview_primary" : "mj_MdPreview_action"}
            onClick={() => void download()}
            disabled={busy}
            aria-label={`Download ${target.name}`}
            title="Download"
        >
            <DownloadIcon aria-hidden />
            <span>Download</span>
        </button>
    );
}

function canShareFiles(): boolean {
    return typeof navigator !== "undefined" && typeof navigator.share === "function";
}

export function MarkdownPreviewPanel({
    client,
    target,
    onClose,
}: {
    client: MatronJournalClient;
    target: MarkdownPreviewTarget;
    onClose: () => void;
}): React.ReactElement {
    const load = useMarkdownText(client, target.blobRef);
    const [source, setSource] = useState(false);
    const feedback = useFeedback();
    const [copyLabel, setCopyLabel] = useState("Copy");
    const closeRef = useRef<HTMLButtonElement>(null);
    const bodyRef = useRef<HTMLDivElement>(null);
    const copyTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

    // A new file starts rendered, scrolled to the top.
    useEffect(() => {
        setSource(false);
        setCopyLabel("Copy");
        bodyRef.current?.scrollTo?.({ top: 0 });
    }, [target.blobRef]);

    // Focus moves to the panel when a file opens and back to whatever last opened one when it closes.
    const openerRef = useRef<HTMLElement | null>(null);
    const scope = useRef(target.scope);
    scope.current = target.scope;
    const panelRef = useRef<HTMLElement>(null);
    useEffect(() => {
        const active = document.activeElement;
        if (active instanceof HTMLElement && active !== document.body && !panelRef.current?.contains(active)) {
            openerRef.current = active;
        }
        closeRef.current?.focus({ preventScroll: true });
    }, [target.blobRef]);
    useEffect(
        () => () => {
            const fallback = sharedAttachmentReturnTarget(scope.current);
            if (fallback) {
                if (document.activeElement === document.body) fallback.focus({ preventScroll: true });
                return;
            }
            const opener = openerRef.current;
            if (opener?.isConnected) opener.focus({ preventScroll: true });
            // Its opener went away (a file preview that handed it this file): the composer, not the page.
            else if (!document.activeElement || document.activeElement === document.body)
                document.querySelector<HTMLElement>(".mj_Composer textarea")?.focus({ preventScroll: true });
        },
        [],
    );

    useEffect(() => () => clearTimeout(copyTimer.current), []);

    useEffect(() => {
        const onKey = (event: KeyboardEvent): void => {
            if (event.key !== "Escape" || event.defaultPrevented) return;
            if (document.querySelector(PREVIEW_ESCAPE_OWNERS)) return;
            event.preventDefault();
            onClose();
        };
        document.addEventListener("keydown", onKey);
        return () => document.removeEventListener("keydown", onKey);
    }, [onClose]);

    const text = load.phase === "ready" ? load.text : undefined;

    const copy = async (): Promise<void> => {
        if (text === undefined) return;
        const copied = await copyText(text);
        if (feedback) {
            feedback(copyFeedback(copied));
            return;
        }
        setCopyLabel(copied ? "Copied" : "Copy failed");
        clearTimeout(copyTimer.current);
        copyTimer.current = setTimeout(() => setCopyLabel("Copy"), 1_500);
    };

    const share = async (): Promise<void> => {
        if (text === undefined) return;
        const file = new File([text], target.name || "attachment.md", { type: "text/markdown" });
        const data: ShareData = { files: [file], title: target.name };
        try {
            if (navigator.canShare && !navigator.canShare(data)) {
                await navigator.share({ title: target.name, text });
            } else {
                await navigator.share(data);
            }
        } catch {
            /* Cancelled, or the platform refused — nothing to do. */
        }
    };

    let body: React.ReactNode;
    if (load.phase === "loading") {
        body = <div className="mj_MdPreview_note">Loading…</div>;
    } else if (load.phase === "error") {
        body = (
            <div className="mj_MdPreview_state" role="alert">
                <span className="mj_MdPreview_error">{load.message}</span>
                <div className="mj_MdPreview_stateActions">
                    <button type="button" className="mj_MdPreview_primary" onClick={load.retry}>
                        Retry
                    </button>
                    <DownloadButton client={client} target={target} />
                </div>
            </div>
        );
    } else if (load.phase === "tooLarge") {
        body = (
            <div className="mj_MdPreview_state">
                <span className="mj_MdPreview_note">This file is too large to preview.</span>
                <DownloadButton client={client} target={target} primary />
            </div>
        );
    } else if (source) {
        body = <pre className="mj_MdPreview_source">{load.text}</pre>;
    } else {
        body = (
            <>
                {exceedsMarkdownRenderLimit(load.text) ? (
                    <div className="mj_MdPreview_note">This file is too long to format, so it is shown as text.</div>
                ) : null}
                <div className="mj_Markdown mj_MdPreview_doc">
                    <OwnerLocalFilesContext.Provider value={Boolean(target.scope)}>
                        <MarkdownBody text={load.text} label={`md-preview-${target.blobRef}`} variant="document" />
                    </OwnerLocalFilesContext.Provider>
                </div>
            </>
        );
    }

    return (
        <aside ref={panelRef} className="mj_MdPreview" aria-label={`Preview of ${target.name}`}>
            <header className="mj_MdPreview_header">
                <span className="mj_MdPreview_name" title={target.name}>
                    {target.name}
                </span>
                <div className="mj_MdPreview_actions">
                    <button
                        type="button"
                        className="mj_MdPreview_action"
                        aria-pressed={source}
                        disabled={text === undefined}
                        onClick={() => setSource((value) => !value)}
                        title={source ? "Show formatted" : "Show source"}
                    >
                        <CodeBracketsIcon aria-hidden />
                        <span>Source</span>
                    </button>
                    <button
                        type="button"
                        className="mj_MdPreview_action"
                        disabled={text === undefined}
                        onClick={() => void copy()}
                        title="Copy markdown"
                    >
                        <span aria-live="polite">{copyLabel}</span>
                    </button>
                    {canShareFiles() ? (
                        <button
                            type="button"
                            className="mj_MdPreview_action"
                            disabled={text === undefined}
                            onClick={() => void share()}
                        >
                            <span>Share</span>
                        </button>
                    ) : null}
                    <DownloadButton client={client} target={target} />
                    <button
                        ref={closeRef}
                        type="button"
                        className="mj_MdPreview_close"
                        aria-label="Close preview"
                        title="Close"
                        onClick={onClose}
                    >
                        <CloseIcon aria-hidden />
                    </button>
                </div>
            </header>
            <div ref={bodyRef} className="mj_MdPreview_body">
                {body}
            </div>
        </aside>
    );
}
