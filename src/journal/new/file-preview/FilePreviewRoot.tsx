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
import { FILE_VIEWER_OPEN } from "../../files-link";
import { isPreviewableMarkdown, useMarkdownPreview } from "../../markdown-preview";
import { sidePanelMemory, type SidePanelFile } from "../side-panel/side-panel";
import {
    setSidePanelClient,
    setSidePanelRestorer,
    sidePanelActed,
    takeSidePanelArrival,
} from "../side-panel/use-chat-side-panel";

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
     * The chat's task sidebar is open in the same slot: the preview takes the files in it too, and
     * replaces it (one panel at a time, side-panel.ts). The sidebar opening closes the preview.
     */
    tasks?: boolean;
    /** Take tracker item links only while a new-look chat is on screen. */
    items?: boolean;
    /**
     * The chat on screen, if any. Its preview is remembered (side-panel.ts) and shown again when
     * the chat comes back; its panel width is the chat's.
     */
    convoId?: string;
    /** What the chat's own slot holds: "tasks", "subagent:<child id>" or nothing. Remembered per chat. */
    side?: string;
}

/** Where a chip is not part of the view beside the panel. */
const OUTSIDE_THE_VIEW = '[role="dialog"], [aria-modal="true"], [inert], [class*="scrim"], [class*="Scrim"]';

/** `quiet`: shown again for a chat coming back, so it leaves the focus where it is. */
type OpenFile = { request: FilePreviewRequest; opener: HTMLElement; quiet?: boolean };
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
    convoId,
    side,
}: FilePreviewRootProps): React.ReactElement | null {
    setSidePanelClient(client);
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
    const convoRef = useRef(convoId);
    convoRef.current = convoId;
    /** The chat no longer has a panel to bring back (closed, or handed on to a viewer). */
    const forget = useCallback(() => {
        sidePanelActed();
        if (convoRef.current && !opensDirectly()) sidePanelMemory.setOpen(convoRef.current, undefined);
    }, []);
    /** Closed by the reader (X, Esc, Open, a hand-off). */
    const dismiss = useCallback(() => {
        close();
        forget();
    }, [close, forget]);
    const closeOthersRef = useRef(closeOthers);
    closeOthersRef.current = closeOthers;
    const show = useCallback(
        (request: FilePreviewRequest, opener: HTMLElement, file: SidePanelFile, quiet = false) => {
            releaseItem();
            closeOthersRef.current();
            sidePanelActed();
            setOpen({ request, opener, quiet });
            // Phones show files as pages and sheets: nothing to bring back on a desktop.
            if (convoRef.current && !opensDirectly())
                sidePanelMemory.setOpen(convoRef.current, { panel: "file", file });
        },
        [releaseItem],
    );

    // Open replays the tap on the chip with the capture listener stood aside, so the chip does
    // exactly its own action; a box file goes on to the file viewer with the preview stood aside.
    const replaying = useRef(false);
    const bypass = useRef(false);
    const markdown = useMarkdownPreview();
    const markdownRef = useRef(markdown);
    markdownRef.current = markdown;
    const requestFor = useCallback(
        (file: SidePanelFile, chip?: HTMLElement): FilePreviewRequest => {
            if (file.kind === "path") {
                return {
                    source: file,
                    open: (opener) => {
                        dismiss();
                        bypass.current = true;
                        try {
                            window.dispatchEvent(
                                new CustomEvent(FILE_VIEWER_OPEN, { detail: { path: file.path, opener } }),
                            );
                        } finally {
                            bypass.current = false;
                        }
                    },
                };
            }
            const { blobRef, name, mime, size, download, card } = file;
            return {
                source: { kind: "blob", blobRef, name, mime, size },
                openLabel: download || card ? "Download" : undefined,
                narrow: card,
                open: () => {
                    if (download || card) {
                        void saveAttachment(client, blobRef, name).catch(() => undefined);
                        return;
                    }
                    forget();
                    const target = chip?.isConnected ? chip : chipFor(blobRef);
                    if (!target) {
                        // Its chip is gone (it was in Tasks, which the preview replaced): open the file itself.
                        const viewer = markdownRef.current;
                        if (viewer && isPreviewableMarkdown({ mime, name, size }))
                            viewer.openMarkdownPreview({ blobRef, name, size });
                        else void saveAttachment(client, blobRef, name).catch(() => undefined);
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
        [client, dismiss, forget],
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
            // Only the view, the tasks sidebar, and explicit card previews in the item panel/sheet.
            // Other dialogs (including ones within the item) keep their own actions.
            const inView = host.current?.contains(chip) || (tasksRef.current && chip.closest(".mj_ChatTasks"));
            if ((!inView && !itemPanel) || (outside && outside !== itemPanel)) return;
            if (opensDirectly() && !cardOpen) return;
            event.preventDefault();
            event.stopPropagation();
            const { fileRef = "", fileName, fileType = "", fileSize, fileAction } = chip.dataset;
            const file: SidePanelFile = {
                kind: "blob",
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
            } else show(request, chip, file);
        };
        document.addEventListener("click", onClick, true);
        return () => document.removeEventListener("click", onClick, true);
    }, [host, show, requestFor]);

    // Links to a file on a box: Open goes on to today's file viewer.
    useEffect(() => {
        const take: FileLinkIntercept = (target, showViewer) => {
            if (bypass.current || opensDirectly()) return false;
            show(
                {
                    source: { kind: "path", path: target.path },
                    open: (opener) => {
                        dismiss();
                        showViewer({ ...target, opener });
                    },
                },
                target.opener,
                { kind: "path", path: target.path },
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
            // An item is not brought back (its number is looked up again, and may lead elsewhere):
            // only its width is kept. It replaced whatever the chat had open.
            forget();
        },
        [client, host, close, forget],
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
            if (!anchor || !host.current?.contains(anchor) || anchor.closest(OUTSIDE_THE_VIEW)) return;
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
    useEffect(() => {
        if (othersOpen) close();
    }, [othersOpen, close]);

    // The task sidebar opening takes the slot.
    const hadTasks = useRef(tasks);
    useEffect(() => {
        if (tasks && !hadTasks.current) close();
        hadTasks.current = tasks;
    }, [tasks, close]);

    // It belongs to the view it was opened from.
    const shownKey = useRef(viewKey);
    useEffect(() => {
        if (viewKey === shownKey.current) return;
        shownKey.current = viewKey;
        close();
    }, [viewKey, close]);

    // The chat's own slot (Tasks, a subagent), remembered per chat on a desktop.
    const seen = useRef({ convoId, side });
    useEffect(() => {
        const previous = seen.current;
        seen.current = { convoId, side };
        if (!convoId || previous.side === side || opensDirectly()) return;
        // Another chat: only a panel opened together with it (a chat row's helper count) is new.
        if (previous.convoId !== convoId && side === undefined) return;
        if (side === "tasks") sidePanelMemory.setOpen(convoId, { panel: "tasks" });
        else if (side) sidePanelMemory.setOpen(convoId, { panel: "subagent", childId: side.slice("subagent:".length) });
        else {
            // Closed, or replaced by a preview that has written its own record.
            const open = sidePanelMemory.get(convoId)?.open;
            if (open?.panel === "tasks" || open?.panel === "subagent") sidePanelMemory.setOpen(convoId, undefined);
        }
    }, [convoId, side]);

    // A chat arriving on a desktop brings back its panel, once, unless anything happened since
    // (use-chat-side-panel.ts), and only what is still there: a subagent of this chat, a file.
    const restored = useRef(false);
    const restore = useRef<(id: string) => void>(() => undefined);
    restore.current = (id) => {
        if (id !== convoRef.current || !takeSidePanelArrival(id) || opensDirectly()) return;
        const first = !restored.current;
        restored.current = true;
        const again = sidePanelMemory.get(id)?.open;
        const state = client.getSnapshot();
        const tasksOpen = Boolean(state.chatTasks?.open);
        if (again?.panel === "tasks") {
            if (!tasksOpen) client.toggleChatTasks(true);
            return;
        }
        // Tasks follows the chat on screen: it closes for a chat that had none, except at load.
        if (tasksOpen && (again || !first)) client.toggleChatTasks(false);
        if (again?.panel === "subagent") {
            const child = state.conversations.find(
                (conversation) => conversation.id === again.childId && conversation.parent_convo_id === id,
            );
            if (child && state.selectedConversationId === id) client.openSubChat(child.id);
        } else if (again?.panel === "file") {
            show(requestFor(again.file), host.current ?? document.body, again.file, true);
        }
    };
    useEffect(() => {
        setSidePanelRestorer((id) => restore.current(id));
        return () => setSidePanelRestorer(undefined);
    }, []);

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
        <Panel
            client={client}
            request={open.request}
            opener={open.opener}
            onClose={dismiss}
            row={row.current}
            host={host.current}
            split={split}
            convoId={convoId}
            quiet={open.quiet}
        />
    );
}
