/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The new-look preview slot, mounted for new Chats or Files (host.tsx). It takes a tap
 * on any file chip (an element carrying open.ts's data attributes) and on a link to a file on a
 * box, and shows the file in the panel; Open hands the tap back to the chip, which then does what
 * it does with the look off. Files open directly below 1000; item links use a sheet instead.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject, type RefObject } from "react";

import type { MatronJournalClient } from "../../client";
import { makeFilePreviewPanel } from "./FilePreviewPanel";
import type { FileLinkIntercept, FilePreviewRequest } from "./open";
import { previewParts, type PreviewParts } from "./parts";
import { chipFor, opensDirectly } from "./place";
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
    /** Take file links only with the new Files look. */
    files?: boolean;
}

/** Where a chip is not part of the view beside the panel. */
const OUTSIDE_THE_VIEW = '[role="dialog"], [aria-modal="true"], [inert], [class*="scrim"], [class*="Scrim"]';

type Open = { request: FilePreviewRequest; opener: HTMLElement } | { num: number; opener: HTMLElement };

/** Saves an attachment now, through a link of its own. */
async function save(client: MatronJournalClient, ref: string, name: string): Promise<void> {
    const link = document.createElement("a");
    link.href = await client.mediaUrl(ref);
    link.download = name;
    link.rel = "noopener";
    document.body.appendChild(link);
    link.click();
    link.remove();
}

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
    files = true,
}: FilePreviewRootProps): React.ReactElement | null {
    const Panel = useMemo(() => makeFilePreviewPanel(parts), [parts]);
    const [open, setOpen] = useState<Open>();
    const generation = useRef(0);
    const close = useCallback(() => {
        generation.current++;
        setOpen(undefined);
    }, []);
    const closeOthersRef = useRef(closeOthers);
    closeOthersRef.current = closeOthers;
    const show = useCallback((request: FilePreviewRequest, opener: HTMLElement) => {
        generation.current++;
        closeOthersRef.current();
        setOpen({ request, opener });
    }, []);

    const tasksRef = useRef(tasks);
    tasksRef.current = tasks;

    // File chips: a capture listener ahead of the chip's own handler. Open replays the tap on the
    // chip with the listener stood aside, so the chip does exactly what it does with the look off.
    useEffect(() => {
        if (!files) return;
        let replaying = false;
        const onClick = (event: MouseEvent): void => {
            if (replaying || event.defaultPrevented || event.button !== 0) return;
            if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
            const chip = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-file-ref]") : null;
            // Only a chip in the view beside the panel: one in a sheet, a dialog or under a scrim
            // (the media browser's rows) keeps its own action.
            const inView =
                chip && (host.current?.contains(chip) || (tasksRef.current && chip.closest(".mj_ChatTasks")));
            if (!chip || !inView || chip.closest(OUTSIDE_THE_VIEW) || opensDirectly()) return;
            event.preventDefault();
            event.stopPropagation();
            const { fileRef = "", fileName, fileType = "", fileSize, fileAction } = chip.dataset;
            const name = fileName || "attachment";
            const download = fileAction === "download";
            show(
                {
                    source: { kind: "blob", blobRef: fileRef, name, mime: fileType, size: Number(fileSize) || 0 },
                    openLabel: download ? "Download" : undefined,
                    open: () => {
                        if (download) {
                            void save(client, fileRef, name).catch(() => undefined);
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
                },
                chip,
            );
        };
        document.addEventListener("click", onClick, true);
        return () => document.removeEventListener("click", onClick, true);
    }, [client, host, show, files]);

    // Links to a file on a box: Open goes on to today's file viewer.
    useEffect(() => {
        if (!files) return;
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
    }, [intercept, show, files]);

    // Chat tracker anchors share the file preview slot. Resolve own-number links before
    // choosing the panel, since projects, missions and milestones share the number space.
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
                setOpen({ num, opener: anchor });
            };
            if (link.kind === "item") {
                event.preventDefault();
                event.stopPropagation();
                generation.current++;
                showItem(Number(link.target));
            } else if (link.kind === "link" && anchor.classList.contains("mj_TrackerLink")) {
                const own = parseOwnTrackerUrl(String(link.target));
                if (!own || own.user.toLowerCase() !== client.getSnapshot().session?.username.toLowerCase()) return;
                event.preventDefault();
                event.stopPropagation();
                const ticket = ++generation.current;
                void client.trackerLinkInfo(own.user, own.num).then((outcome) => {
                    if (ticket !== generation.current) return;
                    if (outcome.status === "found" && outcome.hit.kind === "item") showItem(outcome.hit.num ?? own.num);
                    else client.openTrackerLink("link", link.target);
                });
            } else generation.current++;
        };
        document.addEventListener("click", onClick, true);
        return () => {
            generation.current++;
            document.removeEventListener("click", onClick, true);
        };
    }, [client, host, items, viewKey]);

    useEffect(() => {
        if (open && ("num" in open ? !items : !files)) close();
    }, [open, items, files, close]);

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
            <ItemPreviewPanel
                key={open.num}
                client={client}
                num={open.num}
                opener={open.opener}
                row={row.current}
                host={host.current}
                onClose={close}
            />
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
