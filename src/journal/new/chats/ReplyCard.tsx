/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { StructuredChatEvents } from "../../chats-look";
import type { MatronJournalClient } from "../../client";
import {
    asNumber,
    asString,
    isObject,
    type JournalEvent,
    type TrackerCommentWrite,
    type TrackerItemKind,
    type TrackerResolution,
} from "../../types";
import { formatClockTime } from "../../date-format";
import { buildTrackerMediaCorpus, InlineBody } from "../../tracker/ItemAttachments";
import { DetailVariantContext } from "../../tracker/detail-variant";
import { useMediaViewerState, MediaViewerContext } from "../../media-viewer";
import { closedStatusLabel, keepsAnswersAfterReply, needsApprovalKey, newestActionSet } from "../../tracker/format";
import { ApprovalKeySheet } from "../../tracker/ApprovalKeySheet";
import { MediaTile } from "./ChatMedia";
import { TrackerGlyph } from "../../tracker/glyphs";
import { personWrote } from "./quiet-cuts";
import "./reply-cards.pcss";

import {
    answeredLabel,
    CardDetailsContext,
    liveReplyActions,
    readCardItem,
    type ItemDetail,
} from "../../tracker/card-detail";

export { answeredLabel } from "../../tracker/card-detail";

export function ReplyCard({ client, event }: { client: MatronJournalClient; event: JournalEvent }): React.ReactElement {
    const { payload } = event;
    const num = asNumber(payload.num);
    const marker = isObject(payload.comment) ? payload.comment : {};
    const id = asString(marker.id);
    const kind = (
        ["task", "question", "decision", "notice"].includes(asString(payload.kind)) ? payload.kind : "task"
    ) as TrackerItemKind;
    const revision = useSyncExternalStore(client.subscribe, () => client.trackerItemRevision(num));
    const [localDetail, setLocalDetail] = useState<ItemDetail>(null);
    const details = useContext(CardDetailsContext);
    const managed = details?.items.has(num) === true;
    const detail = managed ? (details?.items.get(num) ?? null) : localDetail;
    const [showMore, setShowMore] = useState(false);
    const batchQuiet = useContext(StructuredChatEvents);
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
        if (managed) return;
        let active = true;
        void readCardItem(client, num, revision).then(
            (value) => {
                if (active && client.trackerItemRevision(num) === revision) setLocalDetail(value);
            },
            () => {
                if (active && client.trackerItemRevision(num) === revision) setLocalDetail(null);
            },
        );
        return () => {
            active = false;
        };
    }, [client, num, revision, managed]);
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
    const showOwnReply = batchQuiet && (comment?.author === "user" || personWrote(event, payload));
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
            ? answeredLabel(comment, detail?.comments ?? [], detail?.item)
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
    const live = liveReplyActions(detail, comment);
    const actions = live && !live.multiSelect ? live.actions : [];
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
            if (mounted.current) {
                if (managed) details?.update(num, revision, fresh);
                else setLocalDetail(fresh);
            }
            if (fresh.item.state === "closed") return;
            const target = fresh.comments.find((entry) => entry.id === id);
            if (target && answeredLabel(target, fresh.comments, fresh.item)) return;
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
                if (!label && target?.actions?.length && keepsAnswersAfterReply(fresh.item, target)) {
                    // The question went; the request itself still waits for a tap.
                    setDraft("");
                    setReply(false);
                } else setSent(label ?? "Replied");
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
            {(!answered || inQuietDisclosure || showOwnReply) && (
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
                    {!answered && !closed && detail && (
                        <div className="mj_ReplyCard_actions">
                            {live?.multiSelect && (
                                <button type="button" onClick={() => client.openTrackerItem(num)}>
                                    Choose answers
                                </button>
                            )}
                            {actions.map((label) => (
                                <button
                                    key={label}
                                    className={`mj_ReplyCard_option${
                                        kind === "notice" && label === "Seen"
                                            ? " mj_ReplyCard_primary"
                                            : label === live?.recommended
                                              ? " mj_ReplyCard_recommended"
                                              : ""
                                    }`}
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
                    {!answered && !closed && reply && (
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
                    {!answered && !closed && approval && (
                        <ApprovalKeySheet title="Approval requested" body={body} onBack={() => setApproval(false)} />
                    )}
                </MediaViewerContext.Provider>
            )}
            {/* Portalled to the body so the chat lane's stacking context never caps the lightbox. */}
            {viewer && createPortal(viewer, document.body)}
        </div>
    );
}
