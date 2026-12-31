/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The preview slot (host.tsx). It takes a tap on any file chip (an element carrying open.ts's data
 * attributes) and on a link to a file on a box, and shows the file in the panel; Open hands the tap
 * back to the chip, which then does its own action. Files open directly below 1000; item links use
 * a sheet instead.
 */

import React, {
    useCallback,
    useEffect,
    useLayoutEffect,
    useMemo,
    useRef,
    useState,
    type MutableRefObject,
    type RefObject,
} from "react";
import { createPortal } from "react-dom";

import type { MatronJournalClient } from "../../client";
import { makeFilePreviewPanel } from "./FilePreviewPanel";
import type { FileLinkIntercept, FilePreviewRequest } from "./open";
import { previewParts, type PreviewParts } from "./parts";
import { sharedAttachmentScope } from "./shared-scope";
import { chipFor, opensDirectly, saveAttachment } from "./place";
import { parseMatronHref } from "../../markdown";
import { parseOwnTrackerUrl } from "../../link-path";
import { deferred } from "../../lazy";
import { isPreviewableMarkdown, useMarkdownPreview } from "../../markdown-preview";
import { isRenderableInViewer, mediaRenderKind, useMediaViewerState, type MediaItem } from "../../media-viewer";
import { fileKindFromMime } from "../../types";

const ItemPreviewPanel = deferred(
    () => import("./ItemPreviewPanel").then((module) => module.ItemPreviewPanel),
    ({ onClose }, failed) => (
        <button type="button" onClick={onClose}>
            {failed ? "Could not load item — Close" : "Loading item… — Close"}
        </button>
    ),
    false,
);

export interface FilePreviewRootProps {
    client: MatronJournalClient;
    parts?: PreviewParts;
    /** The row the panel sits in, and the pane beside it. */
    row: RefObject<HTMLElement | null>;
    host: RefObject<HTMLElement | null>;
    /** Whether the pane is a list and its detail rather than a detail alone. */
    split: boolean;
    /** Where the app's file-link handler asks first. */
    intercept: MutableRefObject<FileLinkIntercept | undefined>;
    /** Another panel in the same slot is open (the markdown preview or the file viewer). */
    othersOpen: boolean;
    /** Docs takes the slot in the same render. */
    docsOpen?: boolean;
    /** Closes the other panels; `keepTasks`: all but the task sidebar, which the preview covers. */
    closeOthers: (keepTasks?: boolean) => void;
    /** Names the view on screen; the preview closes when it changes. */
    viewKey: string;
    /**
     * The chat's task sidebar is open in the same slot: the preview takes the files in it too, and
     * replaces it (one panel at a time, side-panel.ts). The sidebar opening closes the preview.
     */
    tasks?: boolean;
    /** Take tracker item links only while a new-look chat is on screen. */
    items?: boolean;
    /** The chat on screen, if any: its panel width is the chat's (side-panel.ts). */
    convoId?: string;
}

/** Where a chip is not part of the view beside the panel. */
const OUTSIDE_THE_VIEW = '[role="dialog"], [aria-modal="true"], [inert], [class*="scrim"], [class*="Scrim"]';
const HELPER_PANE = '.mj_SubChatPane[data-look="new"]';

/** A file shown in the preview. */
type PreviewFile = { blobRef: string; name: string; mime: string; size: number; download?: boolean; card?: boolean };
type OpenFile = { request: FilePreviewRequest; opener: HTMLElement };
type Open = OpenFile | { num: number; opener: HTMLElement; ticket: number; signal: AbortSignal; file?: OpenFile };

export function FilePreviewRoot({
    client,
    parts = previewParts,
    row,
    host,
    split,
    intercept,
    othersOpen,
    docsOpen,
    closeOthers,
    viewKey,
    tasks = false,
    items = false,
    convoId,
}: FilePreviewRootProps): React.ReactElement | null {
    const Panel = useMemo(() => makeFilePreviewPanel(parts), [parts]);
    const [open, setOpen] = useState<Open>();
    const ticket = useRef(0);
    const itemIntent = useRef<AbortController | undefined>(undefined);
    const releaseItem = useCallback(() => {
        const intent = itemIntent.current;
        itemIntent.current = undefined;
        intent?.abort();
    }, []);
    // A file opened from the task sidebar covers it rather than closing it, so its draft reply and
    // staged files survive: hidden and inert until the preview closes. One panel shows at a time.
    const coveredTasks = useRef<HTMLElement | null>(null);
    const uncoverTasks = useCallback(() => {
        const pane = coveredTasks.current;
        coveredTasks.current = null;
        if (pane) {
            pane.inert = false;
            pane.style.display = "";
        }
    }, []);
    const close = useCallback(() => {
        releaseItem();
        uncoverTasks();
        setOpen(undefined);
    }, [releaseItem, uncoverTasks]);
    useEffect(
        () => () => {
            releaseItem();
            uncoverTasks();
        },
        [releaseItem, uncoverTasks],
    );
    /** Closed by the reader (X, Esc, Open, a hand-off). */
    const dismiss = close;
    const closeOthersRef = useRef(closeOthers);
    closeOthersRef.current = closeOthers;
    const show = useCallback(
        (request: FilePreviewRequest, opener: HTMLElement, overTasks = false) => {
            releaseItem();
            uncoverTasks();
            closeOthersRef.current(overTasks);
            const pane = overTasks ? opener.closest<HTMLElement>(".mj_ChatTasks") : null;
            if (pane) {
                pane.inert = true;
                pane.style.display = "none";
                coveredTasks.current = pane;
            }
            setOpen({ request, opener });
        },
        [releaseItem, uncoverTasks],
    );

    // Open replays the tap on the chip with the capture listener stood aside, so the chip does
    // exactly its own action; a box file goes on to the file viewer with the preview stood aside.
    const replaying = useRef(false);
    const markdown = useMarkdownPreview();
    const markdownRef = useRef(markdown);
    markdownRef.current = markdown;
    // The lightbox for a file whose chip has gone, as its chip would have opened it.
    const [lightbox, setLightbox] = useState<MediaItem[]>([]);
    const media = useMediaViewerState(client, lightbox);
    const closeLightbox = media.close;
    const requestFor = useCallback(
        (file: PreviewFile, chip?: HTMLElement): FilePreviewRequest => {
            const { blobRef, name, mime, size, download, card } = file;
            const scope = sharedAttachmentScope(chip);
            return {
                source: { kind: "blob", blobRef, name, mime, size },
                scope,
                openLabel: download || card ? "Download" : undefined,
                narrow: card,
                open: () => {
                    if (scope && (scope.aborted || !chip?.isConnected)) return;
                    if (download || card) {
                        void saveAttachment(client, blobRef, name).catch(() => undefined);
                        return;
                    }
                    const target = chip?.isConnected ? chip : chipFor(blobRef);
                    if (!target) {
                        // Its chip is gone (it was in Tasks, which the preview replaced): open the file
                        // where the chip would have, the inspector or the lightbox, else save it.
                        const inspector = markdownRef.current;
                        if (inspector && isPreviewableMarkdown({ mime, name, size })) {
                            inspector.openMarkdownPreview({ blobRef, name, size, scope });
                        } else if (isRenderableInViewer(mime, name)) {
                            const image = mime.startsWith("image/");
                            setLightbox([
                                {
                                    mediaId: blobRef,
                                    kind: mediaRenderKind(image, mime, name),
                                    fileKind: fileKindFromMime(mime),
                                    isImageEvent: image,
                                    contentType: mime,
                                    filename: name,
                                    size,
                                },
                            ]);
                            media.value.openViewer(blobRef, document.activeElement as HTMLElement | null);
                        } else void saveAttachment(client, blobRef, name).catch(() => undefined);
                        return;
                    }
                    replaying.current = true;
                    try {
                        target.click();
                    } finally {
                        replaying.current = false;
                    }
                },
            };
        },
        [client, dismiss, media.value],
    );

    // Opening a table from an item keeps the item (and its scroll position and draft) mounted.
    const closeItemFile = useCallback(() => {
        setOpen((current) => (current && "num" in current ? { ...current, file: undefined } : current));
    }, []);

    const tasksRef = useRef(tasks);
    tasksRef.current = tasks;

    // File chips: a capture listener ahead of the chip's own handler.
    useEffect(() => {
        const onClick = (event: MouseEvent): void => {
            if (replaying.current || event.defaultPrevented || event.button !== 0) return;
            if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
            const chip = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-file-ref]") : null;
            if (!chip || (event.target as Element).closest(".mn_MediaDownload")) return;
            const cardOpen = chip.hasAttribute("data-file-card-open") && chip.dataset.fileType !== "application/pdf";
            const itemPanel = cardOpen ? chip.closest(".mn_ItemPreview") : null;
            const outside = chip.closest(OUTSIDE_THE_VIEW);
            // The view, Tasks, a desktop helper and explicit card previews in the item panel.
            // Dialogs keep their own file actions.
            const inView =
                host.current?.contains(chip) ||
                chip.closest(HELPER_PANE) ||
                (tasksRef.current && chip.closest(".mj_ChatTasks"));
            if ((!inView && !itemPanel) || (outside && outside !== itemPanel)) return;
            if (opensDirectly() && !cardOpen) return;
            event.preventDefault();
            event.stopPropagation();
            const { fileRef = "", fileName, fileType = "", fileSize, fileAction } = chip.dataset;
            const file: PreviewFile = {
                blobRef: fileRef,
                name: fileName || "attachment",
                mime: fileType,
                size: Number(fileSize) || 0,
                ...(fileAction === "download" ? { download: true } : {}),
                ...(cardOpen ? { card: true } : {}),
            };
            const request = requestFor(file, chip);
            if (itemPanel) {
                setOpen((current) =>
                    current && "num" in current ? { ...current, file: { request, opener: chip } } : current,
                );
            } else show(request, chip, Boolean(tasksRef.current && chip.closest(".mj_ChatTasks")));
        };
        document.addEventListener("click", onClick, true);
        return () => document.removeEventListener("click", onClick, true);
    }, [host, show, requestFor]);

    // Links to a file on a box: Open goes on to today's file viewer.
    useEffect(() => {
        const take: FileLinkIntercept = (target, showViewer) => {
            if (opensDirectly()) return false;
            show(
                {
                    source: { kind: "path", path: target.path },
                    open: (opener) => {
                        dismiss();
                        showViewer({ ...target, opener });
                    },
                },
                target.opener,
            );
            return true;
        };
        intercept.current = take;
        return () => {
            if (intercept.current === take) intercept.current = undefined;
        };
    }, [intercept, show, dismiss]);

    // An item in the preview slot. The panel resolves the number and hands non-items off to their
    // pages, since all four kinds share the number space.
    const showItem = useCallback(
        (num: number, opener: HTMLElement): void => {
            if (!opensDirectly() && window.innerWidth >= 1100) {
                host.current?.querySelector(".mj_ChatView_messagePanel")?.dispatchEvent(new Event("item-preview"));
            }
            closeOthersRef.current();
            const key = ++ticket.current;
            const intent = client.beginLinkedNumber();
            itemIntent.current = intent;
            intent.signal.addEventListener(
                "abort",
                () => {
                    // Even a navigation to the same chat revokes this preview's lifetime.
                    if (itemIntent.current === intent) close();
                },
                { once: true },
            );
            setOpen({ num, opener, ticket: key, signal: intent.signal });
        },
        [client, host, close],
    );

    // Chat tracker anchors share the file preview slot.
    useEffect(() => {
        if (!items) return;
        const onClick = (event: MouseEvent): void => {
            if (
                event.defaultPrevented ||
                event.button !== 0 ||
                event.metaKey ||
                event.ctrlKey ||
                event.shiftKey ||
                event.altKey
            )
                return;
            const anchor = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[href]") : null;
            if (!anchor) return;
            const helper = anchor.closest(HELPER_PANE);
            const outside = anchor.closest(OUTSIDE_THE_VIEW);
            if ((!helper && !host.current?.contains(anchor)) || (outside && outside !== helper)) return;
            const link = parseMatronHref(anchor.getAttribute("href") ?? "");
            if (!link) return;
            if (link.kind === "item") {
                event.preventDefault();
                event.stopPropagation();
                showItem(Number(link.target), anchor);
            } else if (link.kind === "link" && anchor.classList.contains("mj_TrackerLink")) {
                const own = parseOwnTrackerUrl(String(link.target));
                if (!own || own.user !== client.getSnapshot().session?.username) {
                    close();
                    return;
                }
                event.preventDefault();
                event.stopPropagation();
                showItem(own.num, anchor);
            } else close();
        };
        document.addEventListener("click", onClick, true);
        return () => {
            document.removeEventListener("click", onClick, true);
        };
    }, [client, host, items, viewKey, close, showItem]);

    useEffect(() => {
        if (open && "num" in open && !items) close();
    }, [open, items, close]);

    // One panel in the slot: another opening closes this one.
    const docsTookSlot = docsOpen === true;
    useEffect(() => {
        if (othersOpen || docsTookSlot) close();
    }, [othersOpen, docsTookSlot, close]);

    // The task sidebar opening takes the slot.
    const hadTasks = useRef(tasks);
    useEffect(() => {
        if (tasks && !hadTasks.current) close();
        hadTasks.current = tasks;
    }, [tasks, close]);

    const scope = open && !("num" in open) ? open.request.scope : undefined;
    useLayoutEffect(() => {
        if (!scope) return;
        if (scope.aborted) close();
        else scope.addEventListener("abort", close, { once: true });
        return () => scope.removeEventListener("abort", close);
    }, [scope, close]);

    // It belongs to the view it was opened from.
    const shownKey = useRef(viewKey);
    useEffect(() => {
        if (viewKey === shownKey.current) return;
        shownKey.current = viewKey;
        close();
        // A lightbox opened from the preview belongs to the view too.
        closeLightbox();
    }, [viewKey, close, closeLightbox]);

    // Portalled to the body, like the item's own lightbox, so no pane's stacking context caps it.
    const lightboxView = media.viewer ? createPortal(media.viewer, document.body) : null;
    if (!open || docsTookSlot) return lightboxView;
    if ("num" in open)
        return (
            <>
                {lightboxView}
                <ItemPreviewPanel
                    key={open.ticket}
                    client={client}
                    num={open.num}
                    signal={open.signal}
                    opener={open.opener}
                    row={row.current}
                    host={host.current}
                    onClose={dismiss}
                    hidden={Boolean(open.file)}
                    convoId={convoId}
                />
                {open.file && (
                    <Panel
                        client={client}
                        request={open.file.request}
                        opener={open.file.opener}
                        onClose={closeItemFile}
                        row={row.current}
                        host={host.current}
                        split={split}
                        convoId={convoId}
                    />
                )}
            </>
        );
    return (
        <>
            {lightboxView}
            <Panel
                client={client}
                request={open.request}
                opener={open.opener}
                onClose={dismiss}
                row={row.current}
                host={host.current}
                split={split}
                convoId={convoId}
            />
        </>
    );
}
