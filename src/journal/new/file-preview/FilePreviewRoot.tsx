/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The new-look file preview's runtime, mounted while `look.files` is on (host.tsx). It takes a tap
 * on any file chip (an element carrying open.ts's data attributes) and on a link to a file on a
 * box, and shows the file in the panel; Open hands the tap back to the chip, which then does what
 * it does with the look off. Under 1000 wide and on a phone it takes nothing.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject, type RefObject } from "react";

import type { MatronJournalClient } from "../../client";
import { makeFilePreviewPanel } from "./FilePreviewPanel";
import type { FileLinkIntercept, FilePreviewRequest } from "./open";
import type { PreviewParts } from "./parts";
import { chipFor, opensDirectly } from "./place";

export interface FilePreviewRootProps {
    client: MatronJournalClient;
    parts: PreviewParts;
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
}

/** Where a chip is not part of the view beside the panel. */
const OUTSIDE_THE_VIEW = '[role="dialog"], [aria-modal="true"], [inert], [class*="scrim"], [class*="Scrim"]';

type Open = { request: FilePreviewRequest; opener: HTMLElement };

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
    parts,
    row,
    host,
    split,
    intercept,
    othersOpen,
    closeOthers,
    viewKey,
    tasks = false,
}: FilePreviewRootProps): React.ReactElement | null {
    const Panel = useMemo(() => makeFilePreviewPanel(parts), [parts]);
    const [open, setOpen] = useState<Open>();
    const close = useCallback(() => setOpen(undefined), []);
    const closeOthersRef = useRef(closeOthers);
    closeOthersRef.current = closeOthers;
    const show = useCallback((request: FilePreviewRequest, opener: HTMLElement) => {
        closeOthersRef.current();
        setOpen({ request, opener });
    }, []);

    const tasksRef = useRef(tasks);
    tasksRef.current = tasks;

    // File chips: a capture listener ahead of the chip's own handler. Open replays the tap on the
    // chip with the listener stood aside, so the chip does exactly what it does with the look off.
    useEffect(() => {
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
