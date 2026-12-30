/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The conversation's Media / Files / Links browser, opened from the chat header (as on the Mac).
 * A modal sheet with three tabs: Media is a grid of square thumbnails, Files and Links are lists.
 * Everything comes from the conversation's locally stored events (buildMediaBrowserEntries).
 * An image opens the media viewer, stepping through the grid; a file opens the way its chip in the
 * chat does (viewer, Markdown preview, or download); a link opens in a new tab.
 */

import React, { useCallback, useContext, useEffect, useId, useMemo, useRef, useState } from "react";

import { ChatsLookContext } from "./chats-look";
import { getLook, lookAttribute } from "./look";
import type { MatronJournalClient } from "./client";
import { ImageFileIcon, InactiveIcon, LinkIcon, MediaBrowserIcon, FileIcon } from "./icons";
import { buildMediaBrowserEntries, type MediaBrowserEntries } from "./media-browser-model";
import {
    MediaViewer,
    MediaViewerContext,
    useNearMedia,
    useObjectUrl,
    type MediaItem,
    type MediaViewerContextValue,
} from "./media-viewer";
import { MarkdownPreviewContext, type MarkdownPreviewContextValue, useMarkdownPreview } from "./markdown-preview";
import { formatRelativeTime } from "./tracker/format";
import { ChatDocsContext } from "./new/docs/context";
import "./media-browser.pcss";

export type MediaBrowserTab = "media" | "files" | "links" | "docs";
const TABS: readonly { id: MediaBrowserTab; label: string }[] = [
    { id: "media", label: "Media" },
    { id: "files", label: "Files" },
    { id: "links", label: "Links" },
];

function MediaThumb({
    client,
    item,
    onOpen,
}: {
    client: MatronJournalClient;
    item: MediaItem;
    onOpen: (opener: HTMLElement) => void;
}): React.ReactElement {
    const preview = Boolean(useContext(ChatsLookContext)) || getLook("chats") === "new";
    const expired = item.expired || client.isMediaExpired(item.mediaId);
    const { ref: thumbRef, near } = useNearMedia<HTMLButtonElement>(!!expired, false, undefined, "200px");
    const { url, expired: reaped } = useObjectUrl(client, near && !expired ? item.mediaId : undefined, preview);
    const label = item.caption || item.filename || "Image";
    if (expired || reaped) {
        return (
            <div
                className="mj_MediaBrowser_thumb mj_MediaBrowser_thumb_expired"
                role="img"
                aria-label={`${label}, expired`}
            >
                <InactiveIcon aria-hidden />
            </div>
        );
    }
    return (
        <button
            ref={thumbRef}
            type="button"
            className="mj_MediaBrowser_thumb"
            aria-label={`Open image, ${label}`}
            onClick={(event) => onOpen(event.currentTarget)}
        >
            {url ? (
                <img src={url} alt="" />
            ) : (
                <span className="mj_MediaBrowser_thumbLoading" aria-hidden="true">
                    <ImageFileIcon />
                </span>
            )}
        </button>
    );
}

function EmptyTab({
    icon,
    title,
    retry,
}: {
    icon: React.ReactNode;
    title: string;
    retry?: () => void;
}): React.ReactElement {
    return (
        <div className="mj_MediaBrowser_empty" role="status">
            {icon}
            <p>{title}</p>
            {retry && (
                <button type="button" className="mj_FilesRetry" onClick={retry}>
                    Retry
                </button>
            )}
        </div>
    );
}

export function MediaBrowserSheet({
    client,
    convoId,
    opener,
    renderFile,
    onClose,
}: {
    client: MatronJournalClient;
    convoId: string;
    /** The persistent trigger when the sheet opens from a menu that closes. */
    opener?: HTMLElement | null;
    /** A file row, drawn as the chat draws a file chip (so it opens the same way). */
    renderFile: (item: MediaItem) => React.ReactNode;
    onClose: () => void;
}): React.ReactElement {
    const chatsSkin = useContext(ChatsLookContext);
    const docs = useContext(ChatDocsContext);
    const showDocsTab = !!chatsSkin && docs?.conversationId === convoId && !!docs.documents.length;
    const tabs = showDocsTab ? [...TABS, { id: "docs" as const, label: "Docs" }] : TABS;
    const [selectedTab, setTab] = useState<MediaBrowserTab>("media");
    const tab = selectedTab === "docs" && !showDocsTab ? "media" : selectedTab;
    const [attempt, setAttempt] = useState(0);
    const [entries, setEntries] = useState<MediaBrowserEntries | "failed">();
    const [viewer, setViewer] = useState<{ items: MediaItem[]; mediaId: string; opener: HTMLElement | null }>();
    const sheetRef = useRef<HTMLDivElement>(null);
    const doneRef = useRef<HTMLButtonElement>(null);
    const tabRefs = useRef<Partial<Record<MediaBrowserTab, HTMLButtonElement | null>>>({});
    const titleId = useId();
    const panelId = useId();

    useEffect(() => {
        if (selectedTab !== "docs" || showDocsTab) return;
        setTab("media");
        if (document.activeElement === document.body) tabRefs.current.media?.focus({ preventScroll: true });
    }, [selectedTab, showDocsTab]);

    const onDocsTab = tab === "docs";
    useEffect(() => {
        let cancelled = false;
        client.conversationEvents(convoId).then(
            (events) => {
                if (!cancelled) setEntries(buildMediaBrowserEntries(events, !!chatsSkin));
            },
            () => {
                if (!cancelled) setEntries("failed");
            },
        );
        return () => {
            cancelled = true;
        };
    }, [client, convoId, chatsSkin, attempt]);

    const returnFocus = useRef<HTMLElement | null>(null);
    const handingOffToDoc = useRef(false);
    // Focus moves into the sheet and back to whatever opened it.
    useEffect(() => {
        const returnTarget = opener ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
        returnFocus.current = returnTarget;
        tabRefs.current.media?.focus();
        return () => {
            if (handingOffToDoc.current) return;
            if (returnTarget?.isConnected) returnTarget.focus({ preventScroll: true });
        };
    }, [opener]);

    // Escape closes the sheet, unless the media viewer on top of it is open (it closes first).
    const viewerOpen = useRef(false);
    viewerOpen.current = viewer !== undefined;
    useEffect(() => {
        const onKey = (event: KeyboardEvent): void => {
            if (event.key !== "Escape" || event.defaultPrevented) return;
            if (viewerOpen.current) return;
            event.preventDefault();
            onClose();
        };
        document.addEventListener("keydown", onKey);
        return () => document.removeEventListener("keydown", onKey);
    }, [onClose]);

    // Files: the viewer steps through the renderable files, and a Markdown file closes the sheet so
    // its preview, beside the chat, is not hidden behind it.
    const files = entries && entries !== "failed" ? entries.files : [];
    const openFileViewer = useCallback(
        (mediaId: string, opener: HTMLElement | null) => setViewer({ items: files, mediaId, opener }),
        [files],
    );
    const fileViewerValue = useMemo<MediaViewerContextValue>(() => ({ openViewer: openFileViewer }), [openFileViewer]);
    const markdownPreview = useMarkdownPreview();
    const fileMarkdownValue = useMemo<MarkdownPreviewContextValue | undefined>(
        () =>
            markdownPreview && {
                openMarkdownPreview: (target) => {
                    onClose();
                    markdownPreview.openMarkdownPreview(target);
                },
            },
        [markdownPreview, onClose],
    );

    const onTabKey = (event: React.KeyboardEvent): void => {
        const index = tabs.findIndex((candidate) => candidate.id === tab);
        let next: MediaBrowserTab;
        if (event.key === "ArrowRight") next = tabs[(index + 1) % tabs.length].id;
        else if (event.key === "ArrowLeft") next = tabs[(index + tabs.length - 1) % tabs.length].id;
        else if (event.key === "Home") next = tabs[0].id;
        else if (event.key === "End") next = tabs[tabs.length - 1].id;
        else return;
        event.preventDefault();
        setTab(next);
        tabRefs.current[next]?.focus();
    };

    // Tab cycles inside the sheet while it is open.
    const onSheetKey = (event: React.KeyboardEvent): void => {
        if (event.key !== "Tab" || !sheetRef.current) return;
        const focusable = [
            ...sheetRef.current.querySelectorAll<HTMLElement>(
                'button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])',
            ),
        ];
        if (focusable.length === 0) return;
        // The control Tab would leave from, and the one it wraps to (reversed for Shift+Tab).
        const [from, to] = event.shiftKey
            ? [focusable[0], focusable[focusable.length - 1]]
            : [focusable[focusable.length - 1], focusable[0]];
        if (document.activeElement === from) {
            event.preventDefault();
            to.focus();
        }
    };

    let body: React.ReactNode;
    if (onDocsTab && docs && chatsSkin && docs.conversationId === convoId) {
        body = docs.documents.length ? (
            <ul className="mj_MediaBrowser_list" aria-label="Documents">
                {docs.documents.map((doc) => (
                    <li key={doc.id} className="mj_MediaBrowser_file">
                        <docs.ui.DocRow
                            agent={docs.agent}
                            doc={doc}
                            onOpen={() => {
                                handingOffToDoc.current = true;
                                onClose();
                                docs.open(doc.id, returnFocus.current);
                            }}
                        />
                    </li>
                ))}
            </ul>
        ) : (
            <chatsSkin.EmptyState icon="file">No docs yet</chatsSkin.EmptyState>
        );
    } else if (entries === undefined) {
        body = (
            <p className="mj_MediaBrowser_loading" role="status">
                Loading…
            </p>
        );
    } else if (entries === "failed") {
        body = (
            <EmptyTab
                icon={<InactiveIcon aria-hidden />}
                title="Couldn't load"
                retry={() => {
                    setEntries(undefined);
                    setAttempt((previous) => previous + 1);
                }}
            />
        );
    } else if (tab === "media") {
        body =
            entries.media.length === 0 ? (
                chatsSkin ? (
                    <chatsSkin.EmptyState icon="image">No media yet</chatsSkin.EmptyState>
                ) : (
                    <EmptyTab icon={<MediaBrowserIcon aria-hidden />} title="No media yet" />
                )
            ) : (
                <div className="mj_MediaBrowser_grid">
                    {entries.media.map((item, index) => (
                        <MediaThumb
                            // The same blob can be posted twice; its position keeps the key unique.
                            key={`${index}:${item.mediaId}`}
                            client={client}
                            item={item}
                            onOpen={(opener) =>
                                setViewer({
                                    items: entries.media.filter((candidate) => !candidate.expired),
                                    mediaId: item.mediaId,
                                    opener,
                                })
                            }
                        />
                    ))}
                </div>
            );
    } else if (tab === "files") {
        body =
            files.length === 0 ? (
                chatsSkin ? (
                    <chatsSkin.EmptyState icon="file">No files yet</chatsSkin.EmptyState>
                ) : (
                    <EmptyTab icon={<FileIcon aria-hidden />} title="No files yet" />
                )
            ) : (
                <MediaViewerContext.Provider value={fileViewerValue}>
                    <MarkdownPreviewContext.Provider value={fileMarkdownValue}>
                        <ul className="mj_MediaBrowser_list mj_MediaBrowser_files">
                            {files.map((item, index) => (
                                <li key={`${index}:${item.mediaId}`} className="mj_MediaBrowser_file">
                                    {chatsSkin ? (
                                        <chatsSkin.AttachmentRow
                                            client={client}
                                            item={item}
                                            renderFile={renderFile}
                                            onOpen={openFileViewer}
                                        />
                                    ) : (
                                        renderFile(item)
                                    )}
                                </li>
                            ))}
                        </ul>
                    </MarkdownPreviewContext.Provider>
                </MediaViewerContext.Provider>
            );
    } else {
        body =
            entries.links.length === 0 ? (
                chatsSkin ? (
                    <chatsSkin.EmptyState icon="link">No links yet</chatsSkin.EmptyState>
                ) : (
                    <EmptyTab icon={<LinkIcon aria-hidden />} title="No links yet" />
                )
            ) : (
                <ul className="mj_MediaBrowser_list mj_MediaBrowser_links">
                    {entries.links.map((link) => (
                        <li key={link.url}>
                            <a
                                className="mj_MediaBrowser_link"
                                href={link.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                aria-label={`Link, ${link.url}`}
                            >
                                <span className="mj_MediaBrowser_linkUrl">{link.url}</span>
                                {link.context && <span className="mj_MediaBrowser_linkContext">{link.context}</span>}
                                <time className="mj_MediaBrowser_linkTime" dateTime={new Date(link.ts).toISOString()}>
                                    {formatRelativeTime(link.ts)}
                                </time>
                            </a>
                        </li>
                    ))}
                </ul>
            );
    }

    return (
        <div
            className="mj_MediaBrowser_scrim"
            {...(chatsSkin ? lookAttribute("new") : {})}
            onMouseDown={(event) => {
                if (event.target === event.currentTarget) onClose();
            }}
        >
            <div
                ref={sheetRef}
                className="mj_MediaBrowser"
                role="dialog"
                aria-modal="true"
                aria-labelledby={titleId}
                onKeyDown={onSheetKey}
            >
                <h2 id={titleId} className="mj_SrOnly">
                    {tabs.length > TABS.length ? "Media, files, links and docs" : "Media, files and links"}
                </h2>
                <div className="mj_MediaBrowser_head">
                    <div className="mj_MediaBrowser_tabs" role="tablist" aria-label="Show" onKeyDown={onTabKey}>
                        {tabs.map((candidate) => (
                            <button
                                key={candidate.id}
                                id={`${panelId}-${candidate.id}`}
                                ref={(node) => {
                                    tabRefs.current[candidate.id] = node;
                                }}
                                type="button"
                                role="tab"
                                className="mj_MediaBrowser_tab"
                                aria-selected={tab === candidate.id}
                                aria-controls={panelId}
                                tabIndex={tab === candidate.id ? 0 : -1}
                                onClick={() => setTab(candidate.id)}
                            >
                                {candidate.label}
                            </button>
                        ))}
                    </div>
                    <button ref={doneRef} type="button" className="mj_MediaBrowser_done" onClick={onClose}>
                        Done
                    </button>
                </div>
                <div
                    id={panelId}
                    className="mj_MediaBrowser_body"
                    role="tabpanel"
                    aria-labelledby={`${panelId}-${tab}`}
                >
                    {body}
                </div>
            </div>
            {viewer && viewer.items.length > 0 && (
                <MediaViewer
                    client={client}
                    items={viewer.items}
                    initialMediaId={viewer.mediaId}
                    opener={viewer.opener}
                    onClose={() => setViewer(undefined)}
                />
            )}
        </div>
    );
}
