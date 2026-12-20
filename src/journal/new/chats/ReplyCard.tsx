/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import type { MatronJournalClient } from "../../client";
import {
    asNumber,
    asString,
    isObject,
    type JournalEvent,
    type TrackerComment,
    type TrackerCommentWrite,
    type TrackerItemKind,
    type TrackerResolution,
} from "../../types";
import { formatClockTime } from "../../date-format";
import { buildTrackerMediaCorpus, InlineBody } from "../../tracker/ItemAttachments";
import { DetailVariantContext } from "../../tracker/detail-variant";
import { useMediaViewerState, MediaViewerContext } from "../../media-viewer";
import { closedStatusLabel, needsApprovalKey, newestActionSet } from "../../tracker/format";
import { ApprovalKeySheet } from "../../tracker/ApprovalKeySheet";
import { MediaTile } from "./ChatMedia";
import { TrackerGlyph } from "../../tracker/glyphs";
import "./reply-cards.pcss";

type ItemDetail = Awaited<ReturnType<MatronJournalClient["readItem"]>>;
type CachedRead = { revision: string; promise: Promise<ItemDetail>; fetchedAt?: number };

// Weak keys isolate clients; the revision includes the session generation. Pending reads
// stay shared even under cache pressure; only completed reads count toward the LRU.
const itemReads = new WeakMap<MatronJournalClient, Map<number, CachedRead>>();
const CACHE_TTL_MS = 30_000;
const CACHE_LIMIT = 100;

function readCardItem(client: MatronJournalClient, num: number, revision: string): Promise<ItemDetail> {
    let reads = itemReads.get(client);
    if (!reads) {
        reads = new Map();
        itemReads.set(client, reads);
    }
    const cached = reads.get(num);
    if (
        cached?.revision === revision &&
        (cached.fetchedAt === undefined || Date.now() - cached.fetchedAt < CACHE_TTL_MS)
    ) {
        reads.delete(num);
        reads.set(num, cached);
        return cached.promise;
    }
    const entry: CachedRead = { revision, promise: client.readItem(num) };
    reads.set(num, entry);
    const cache = reads;
    void entry.promise.then(
        (value) => {
            if (cache.get(num) !== entry) return;
            if (!value || client.trackerItemRevision(num) !== revision) {
                cache.delete(num);
                return;
            }
            entry.fetchedAt = Date.now();
            const completed = [...cache].filter(([, read]) => read.fetchedAt !== undefined);
            for (const [key] of completed.slice(0, Math.max(0, completed.length - CACHE_LIMIT))) cache.delete(key);
        },
        () => {
            if (cache.get(num) === entry) cache.delete(num);
        },
    );
    return entry.promise;
}

export function answeredLabel(comment: TrackerComment, thread: readonly TrackerComment[]): string | undefined {
    if (comment.chosen_actions?.length) return comment.chosen_actions.join(", ");
    if (comment.chosen_action) return comment.chosen_action;
    if (comment.retired) return "Replied";
    if (comment.author === "user" && !comment.contributor && !comment.attribution) return comment.action || "Replied";
    const index = thread.findIndex((entry) => entry.id === comment.id);
    if (index < 0) return undefined;
    const later = thread.slice(index + 1);
    const tap = [...later]
        .reverse()
        .find(
            (entry) =>
                entry.reply_to === comment.id && entry.author === "user" && !entry.contributor && !entry.attribution,
        );
    if (tap) return tap.selected?.join(", ") || tap.action || "Replied";
    if (
        later.some(
            (entry) =>
                entry.author === "user" &&
                !entry.contributor &&
                !entry.attribution &&
                entry.kind === "comment" &&
                !entry.reply_to &&
                !entry.action,
        )
    )
        return "Replied";
    return undefined;
}

export function ReplyCard({ client, event }: { client: MatronJournalClient; event: JournalEvent }): React.ReactElement {
    const { payload } = event;
    const num = asNumber(payload.num);
    const marker = isObject(payload.comment) ? payload.comment : {};
    const id = asString(marker.id);
    const kind = (
        ["task", "question", "decision", "notice"].includes(asString(payload.kind)) ? payload.kind : "task"
    ) as TrackerItemKind;
    const revision = useSyncExternalStore(client.subscribe, () => client.trackerItemRevision(num));
    const [detail, setDetail] = useState<ItemDetail>(null);
    const [showMore, setShowMore] = useState(false);
    const inQuietDisclosure = payload.quietDone === true;
    const expanded = inQuietDisclosure || showMore;
    const [overflow, setOverflow] = useState(false);
    const [reply, setReply] = useState(false);
    const [draft, setDraft] = useState("");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const [approval, setApproval] = useState(false);
    const [sent, setSent] = useState<string>();
    const content = useRef<HTMLDivElement>(null);
    const retry = useRef<{ body: string; key: string }>(undefined);
    const mounted = useRef(false);
    useEffect(() => {
        mounted.current = true;
        return () => {
            mounted.current = false;
        };
    }, []);
    useEffect(() => {
        let active = true;
        void readCardItem(client, num, revision).then(
            (value) => {
                if (active && client.trackerItemRevision(num) === revision) setDetail(value);
            },
            () => {
                if (active && client.trackerItemRevision(num) === revision) setDetail(null);
            },
        );
        return () => {
            active = false;
        };
    }, [client, num, revision]);
    const closed = detail ? detail.item.state === "closed" : payload.action === "closed" || Boolean(payload.resolution);
    const awaiting = detail ? detail.item.awaiting : payload.awaiting;
    const status = closed
        ? closedStatusLabel(
              detail?.item ?? { kind, resolution: payload.resolution as TrackerResolution | null, chosen_action: null },
          ) || "Closed"
        : awaiting === "user"
          ? "Needs you"
          : awaiting === "agent"
            ? "With the agent"
            : "Open";
    // The card's images open the lightbox on this item's own media, at the image tapped. The chat's
    // viewer only knows the conversation's media, so a card image opened there landed on whatever
    // media the chat had first.
    const mediaCorpus = useMemo(() => (detail ? buildTrackerMediaCorpus(detail.item, detail.comments) : []), [detail]);
    const { value: mediaViewerValue, viewer } = useMediaViewerState(client, mediaCorpus);
    const comment = detail?.comments.find((entry) => entry.id === id);
    const body = comment?.body ?? asString(marker.body);
    const visual = mediaCorpus.filter(
        (item) =>
            (item.kind === "raster" || item.kind === "video") &&
            comment?.attachments?.some((a) => a.blob_ref === item.mediaId),
    );
    const firstImage = visual.findIndex((item) => item.kind !== "video");
    if (firstImage > 0) visual.unshift(...visual.splice(firstImage, 1));
    const showPicture = firstImage >= 0 && payload.by !== "user";
    const attachments = showPicture
        ? comment?.attachments?.filter((a) => !visual.some((item) => item.mediaId === a.blob_ref))
        : comment?.attachments;
    const hasBody = Boolean(body || comment?.attachments?.length);
    const answered =
        sent ??
        (comment
            ? answeredLabel(comment, detail?.comments ?? [])
            : (Array.isArray(marker.chosen_actions) ? marker.chosen_actions.join(", ") : "") ||
              asString(marker.chosen_action) ||
              (payload.by === "user" && !payload.person && payload.action !== "reopened"
                  ? asString(marker.action) || "Replied"
                  : detail?.comments.some(
                          (entry) =>
                              entry.created_at > event.ts &&
                              entry.author === "user" &&
                              entry.kind === "comment" &&
                              !entry.contributor &&
                              !entry.attribution &&
                              !entry.action &&
                              !entry.reply_to,
                      )
                    ? "Replied"
                    : undefined));
    const live =
        detail &&
        comment &&
        detail.item.state === "open" &&
        newestActionSet(detail.item, [], detail.comments)?.commentId === id;
    const actions = live && !comment.retired && !comment.multi_select ? (comment.actions ?? []) : [];
    useEffect(() => {
        const node = content.current;
        if (!node || expanded) return;
        const measure = (): void => {
            const prose = node.querySelector(
                ".mj_TrackerProse:has(> :is(h1,h2,h3,h4,h5,h6,ul,ol)), .mj_TrackerProse:only-child > p:only-child",
            );
            setOverflow(
                node.scrollHeight > node.clientHeight + 1 ||
                    Boolean(prose && prose.scrollHeight > prose.clientHeight + 1),
            );
        };
        measure();
        if (typeof ResizeObserver === "undefined") return;
        const observer = new ResizeObserver(measure);
        observer.observe(node);
        return () => observer.disconnect();
    }, [body, expanded, answered]);
    async function write(label?: string): Promise<void> {
        if (busy) return;
        setBusy(true);
        setError("");
        try {
            const fresh = await client.readItem(num);
            if (!fresh) {
                if (mounted.current) setError("Item unavailable");
                return;
            }
            if (mounted.current) setDetail(fresh);
            if (fresh.item.state === "closed") return;
            const target = fresh.comments.find((entry) => entry.id === id);
            if (target && answeredLabel(target, fresh.comments)) return;
            if (label) {
                if (
                    !target ||
                    newestActionSet(fresh.item, [], fresh.comments)?.commentId !== id ||
                    !target.actions?.includes(label) ||
                    target.multi_select
                )
                    return;
                if (needsApprovalKey(fresh.item, label, target)) {
                    if (mounted.current) setApproval(true);
                    return;
                }
            }
            const write: TrackerCommentWrite = label ? { action: label, reply_to: id } : { body: draft.trim() };
            const keyBody = JSON.stringify(write);
            if (retry.current?.body !== keyBody) retry.current = { body: keyBody, key: crypto.randomUUID() };
            const outcome = label
                ? { ok: await client.commentItem(num, write, retry.current.key) }
                : await client.postTrackerComment(num, write, retry.current.key);
            if (!mounted.current) return;
            if (outcome.ok) {
                setSent(label ?? "Replied");
                retry.current = undefined;
            } else setError("Could not send. Try again.");
        } catch {
            if (mounted.current) setError("Could not send. Try again.");
        } finally {
            if (mounted.current) setBusy(false);
        }
    }
    const link = (
        <a
            href={`matron://item/${num}`}
            title={asString(payload.title)}
            onClick={(e) => {
                e.preventDefault();
                client.openTrackerItem(num);
            }}
        >
            #{num}
        </a>
    );
    return (
        <div className={`mj_PromptCard mj_ReplyCard${answered ? " mj_ReplyCard_answered" : ""}`}>
            {!answered && (
                <div className="mj_ReplyCard_event">
                    <b>
                        {payload.action === "reopened"
                            ? "Reopened"
                            : payload.by === "user"
                              ? "User replied"
                              : "Agent replied"}
                    </b>
                    <time dateTime={new Date(event.ts).toISOString()}>{formatClockTime(event.ts)}</time>
                </div>
            )}
            <div className="mj_ReplyCard_head">
                {answered ? (
                    <>
                        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
                            <path d="m3 8 3 3 7-7" strokeLinecap="round" strokeLinejoin="round" />
                        </svg>
                        <span>Replied</span>
                    </>
                ) : (
                    <span aria-hidden="true">
                        <TrackerGlyph kind={kind} />
                    </span>
                )}
                {link}
                {!answered && <b>{asString(payload.title)}</b>}
                <span
                    className={`mj_TrackerStatusPill ${status === "Needs you" ? "mj_TrackerStatusPill_needsyou" : "mj_TrackerStatusPill_muted"}`}
                >
                    {status}
                </span>
            </div>
            {!answered && (
                <MediaViewerContext.Provider value={mediaViewerValue}>
                    {showPicture && (
                        <div className="mn_ReplyImage">
                            <MediaTile
                                key={visual[0].mediaId}
                                item={visual[0]}
                                client={client}
                                event={event}
                                anchorSeq={event.seq}
                                more={visual.length - 1}
                                moreId={visual[1]?.mediaId}
                            />
                        </div>
                    )}
                    {hasBody && (
                        <div ref={content} className={`mj_ReplyCard_body${expanded ? " mj_ReplyCard_expanded" : ""}`}>
                            <DetailVariantContext.Provider value="new">
                                <InlineBody
                                    client={client}
                                    body={body}
                                    attachments={attachments ?? []}
                                    label={`reply-${event.seq}`}
                                    onTrackerLink={(kind, target) => client.openTrackerLink(kind, target)}
                                />
                            </DetailVariantContext.Provider>
                        </div>
                    )}
                    {!hasBody && payload.action === "reopened" && <span>Reopened</span>}
                    {!inQuietDisclosure && (overflow || expanded) && (
                        <button
                            type="button"
                            className="mj_ReplyCard_text"
                            aria-expanded={expanded}
                            onClick={() => setShowMore(!showMore)}
                        >
                            {expanded ? "less" : "more"}
                        </button>
                    )}
                    {!closed && detail && (
                        <div className="mj_ReplyCard_actions">
                            {live && comment.multi_select && (
                                <button type="button" onClick={() => client.openTrackerItem(num)}>
                                    Choose answers
                                </button>
                            )}
                            {actions.map((label, index) => (
                                <button
                                    key={label}
                                    className={index === 0 ? "mj_ReplyCard_primary" : undefined}
                                    type="button"
                                    disabled={busy}
                                    onClick={() => void write(label)}
                                >
                                    {label}
                                </button>
                            ))}
                            <button
                                type="button"
                                className="mj_ReplyCard_text"
                                aria-expanded={reply}
                                onClick={() => setReply(!reply)}
                            >
                                Reply
                            </button>
                        </div>
                    )}
                    {!closed && reply && (
                        <form
                            className="mj_ReplyCard_actions mj_ReplyCard_form"
                            onSubmit={(e) => {
                                e.preventDefault();
                                if (draft.trim()) void write();
                            }}
                            onKeyDown={(e) => {
                                if (e.key === "Escape") setReply(false);
                            }}
                        >
                            <input
                                autoFocus
                                aria-label="Reply"
                                placeholder="Reply…"
                                value={draft}
                                onChange={(e) => setDraft(e.target.value)}
                            />
                            <button type="submit" disabled={busy || !draft.trim()}>
                                Send
                            </button>
                            <button type="button" className="mj_ReplyCard_text" onClick={() => setReply(false)}>
                                Cancel
                            </button>
                        </form>
                    )}
                    {error && <span role="alert">{error}</span>}
                    {!closed && approval && (
                        <ApprovalKeySheet title="Approval requested" body={body} onBack={() => setApproval(false)} />
                    )}
                </MediaViewerContext.Provider>
            )}
            {/* Portalled to the body so the chat lane's stacking context never caps the lightbox. */}
            {viewer && createPortal(viewer, document.body)}
        </div>
    );
}
