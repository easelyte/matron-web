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

import React, { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject, type RefObject } from "react";

import type { MatronJournalClient } from "../../client";
import { makeFilePreviewPanel } from "./FilePreviewPanel";
import type { FileLinkIntercept, FilePreviewRequest } from "./open";
import { previewParts, type PreviewParts } from "./parts";
import { chipFor, opensDirectly, saveAttachment } from "./place";
import { parseMatronHref } from "../../markdown";
import { parseOwnTrackerUrl } from "../../link-path";
import { deferred } from "../../lazy";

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
    closeOthers: () => void;
    /** Names the view on screen; the preview closes when it changes. */
    viewKey: string;
    /**
     * The chat's task sidebar is open in the same slot (the new tasks look, SH-16 option C): the
     * preview opens on top of it, takes the files in it too, and its header starts with "‹ Tasks",
     * which closes it. The sidebar opening while a preview shows closes the preview.
     */
    tasks?: boolean;
    /** Take tracker item links only while a new-look chat is on screen. */
    items?: boolean;
}

/** Where a chip is not part of the view beside the panel. */
const OUTSIDE_THE_VIEW = '[role="dialog"], [aria-modal="true"], [inert], [class*="scrim"], [class*="Scrim"]';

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
    closeOthers,
    viewKey,
    tasks = false,
    items = false,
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
    const close = useCallback(() => {
        releaseItem();
        setOpen(undefined);
    }, [releaseItem]);
    useEffect(() => releaseItem, [releaseItem]);
    const closeOthersRef = useRef(closeOthers);
    closeOthersRef.current = closeOthers;
    const show = useCallback(
        (request: FilePreviewRequest, opener: HTMLElement) => {
            releaseItem();
            closeOthersRef.current();
            setOpen({ request, opener });
        },
        [releaseItem],
    );

    // Opening a table from an item keeps the item (and its scroll position and draft) mounted.
    const closeItemFile = useCallback(() => {
        setOpen((current) => (current && "num" in current ? { ...current, file: undefined } : current));
    }, []);

    const tasksRef = useRef(tasks);
    tasksRef.current = tasks;

    // File chips: a capture listener ahead of the chip's own handler. Open replays the tap on the
    // chip with the listener stood aside, so the chip does exactly its own action.
    useEffect(() => {
        let replaying = false;
        const onClick = (event: MouseEvent): void => {
            if (replaying || event.defaultPrevented || event.button !== 0) return;
            if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
            const chip = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-file-ref]") : null;
            if (!chip || (event.target as Element).closest(".mn_MediaDownload")) return;
            const cardOpen = chip.hasAttribute("data-file-card-open") && chip.dataset.fileType !== "application/pdf";
            const itemPanel = cardOpen ? chip.closest(".mn_ItemPreview") : null;
            const outside = chip.closest(OUTSIDE_THE_VIEW);
            // Only the view, the tasks sidebar, and explicit card previews in the item panel/sheet.
            // Other dialogs (including ones within the item) keep their own actions.
            const inView = host.current?.contains(chip) || (tasksRef.current && chip.closest(".mj_ChatTasks"));
            if ((!inView && !itemPanel) || (outside && outside !== itemPanel)) return;
            if (opensDirectly() && !cardOpen) return;
            event.preventDefault();
            event.stopPropagation();
            const { fileRef = "", fileName, fileType = "", fileSize, fileAction } = chip.dataset;
            const name = fileName || "attachment";
            const download = fileAction === "download";
            const request: FilePreviewRequest = {
                source: { kind: "blob", blobRef: fileRef, name, mime: fileType, size: Number(fileSize) || 0 },
                openLabel: download || cardOpen ? "Download" : undefined,
                narrow: cardOpen,
                open: () => {
                    if (download || cardOpen) {
                        void saveAttachment(client, fileRef, name).catch(() => undefined);
                        return;
                    }
                    const target = chip.isConnected ? chip : chipFor(fileRef);
                    if (!target) return;
                    replaying = true;
                    try {
                        target.click();
                    } finally {
                        replaying = false;
                    }
                },
            };
            if (itemPanel) {
                setOpen((current) =>
                    current && "num" in current ? { ...current, file: { request, opener: chip } } : current,
                );
            } else show(request, chip);
        };
        document.addEventListener("click", onClick, true);
        return () => document.removeEventListener("click", onClick, true);
    }, [client, host, show]);

    // Links to a file on a box: Open goes on to today's file viewer.
    useEffect(() => {
        const take: FileLinkIntercept = (target, showViewer) => {
            if (opensDirectly()) return false;
            show(
                {
                    source: { kind: "path", path: target.path },
                    open: (opener) => {
                        setOpen(undefined);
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
    }, [intercept, show]);

    // Chat tracker anchors share the file preview slot. The panel resolves the number and
    // hands non-items off to their pages, since all four kinds share the number space.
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
            if (!anchor || !host.current?.contains(anchor) || anchor.closest(OUTSIDE_THE_VIEW)) return;
            const link = parseMatronHref(anchor.getAttribute("href") ?? "");
            if (!link) return;
            const showItem = (num: number): void => {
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
                setOpen({ num, opener: anchor, ticket: key, signal: intent.signal });
            };
            if (link.kind === "item") {
                event.preventDefault();
                event.stopPropagation();
                showItem(Number(link.target));
            } else if (link.kind === "link" && anchor.classList.contains("mj_TrackerLink")) {
                const own = parseOwnTrackerUrl(String(link.target));
                if (!own || own.user !== client.getSnapshot().session?.username) {
                    close();
                    return;
                }
                event.preventDefault();
                event.stopPropagation();
                showItem(own.num);
            } else close();
        };
        document.addEventListener("click", onClick, true);
        return () => {
            document.removeEventListener("click", onClick, true);
        };
    }, [client, host, items, viewKey, close]);

    useEffect(() => {
        if (open && "num" in open && !items) close();
    }, [open, items, close]);

    // One panel in the slot: another opening closes this one.
    useEffect(() => {
        if (othersOpen) close();
    }, [othersOpen, close]);

    // The task sidebar opening takes the slot back; a preview opened over it stays.
    const hadTasks = useRef(tasks);
    useEffect(() => {
        if (tasks && !hadTasks.current) close();
        hadTasks.current = tasks;
    }, [tasks, close]);

    // Over the task sidebar, the chat header's tasks button gives the sidebar back: it closes the
    // preview instead of the sidebar under it. With the sidebar showing, it closes it as before.
    const shown = open !== undefined;
    useEffect(() => {
        if (!shown || !tasks) return;
        const onClick = (event: MouseEvent): void => {
            if (!(event.target instanceof Element) || !event.target.closest(".mj_ChatTasksToggle")) return;
            event.preventDefault();
            event.stopPropagation();
            close();
        };
        // Capture on the document runs before React's own listeners on its root.
        document.addEventListener("click", onClick, true);
        return () => document.removeEventListener("click", onClick, true);
    }, [shown, tasks, close]);

    // It belongs to the view it was opened from.
    const shownKey = useRef(viewKey);
    useEffect(() => {
        if (viewKey === shownKey.current) return;
        shownKey.current = viewKey;
        close();
    }, [viewKey, close]);

    if (!open) return null;
    if ("num" in open)
        return (
            <>
                <ItemPreviewPanel
                    key={open.ticket}
                    client={client}
                    num={open.num}
                    signal={open.signal}
                    opener={open.opener}
                    row={row.current}
                    host={host.current}
                    onClose={close}
                    hidden={Boolean(open.file)}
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
                    />
                )}
            </>
        );
    return (
        <Panel
            client={client}
            request={open.request}
            opener={open.opener}
            onClose={close}
            row={row.current}
            host={host.current}
            split={split}
            onTasks={tasks ? close : undefined}
        />
    );
}
