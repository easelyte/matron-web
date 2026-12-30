/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { MatronJournalClient } from "../../client";
import { snippetText } from "../../plain-text";
import { needsApprovalKey, newestActionSet, offeredItemActions, recommendedReason } from "../../tracker/format";
import type { MissionItemRef, TrackerComment, TrackerItem } from "../../types";
import { rowOffersItemAnswers } from "../for-you/model";

/** One open item that waits on the user, as the Waiting card asks it. */
export interface WaitingAsk {
    num: number;
    /** The question the answers answer: the item's title, or the follow-up comment that asks them. */
    title: string;
    /** The item's title above a follow-up's question, so the answers are read against the right one. */
    from?: string;
    /** The one-tap answers of the item's live set, in order; empty when it is answered in the item. */
    options: string[];
    /** The follow-up comment that asks `options`; absent when they are the item's own. */
    replyTo?: string;
    /** A notice: its one tap is Seen, which closes it. */
    notice: boolean;
    /** The answer Claude recommends (one of `options`) and why, each only when given. */
    recommended: string | null;
    reason: string | null;
}

/**
 * What the Waiting card offers for an item: the same live set of answers For you offers (the
 * newest set, the item's own or a follow-up's), with Claude's pick and its reason. No buttons while
 * the item's thread is unread (`thread` null: a newer question may have replaced the item's own
 * set), once the set is answered, for a ticked set, an approval, or an answer that must be signed
 * on a device: those are answered in the item.
 */
export function waitingAsk(
    ref: Pick<MissionItemRef, "num" | "title">,
    item: TrackerItem | null,
    thread: readonly TrackerComment[] | null,
): WaitingAsk {
    const ask: WaitingAsk = {
        num: ref.num,
        title: item?.title || ref.title,
        options: [],
        notice: false,
        recommended: null,
        reason: null,
    };
    if (!item || thread === null || item.state !== "open" || item.awaiting !== "user") return ask;
    if (item.kind === "notice") return { ...ask, notice: true, options: ["Seen"] };
    if (!rowOffersItemAnswers(item)) return ask;
    const set = newestActionSet(item, offeredItemActions(item), thread);
    if (!set || set.answered || set.multiSelect || set.actions.length === 0) return ask;
    const comment = set.commentId ? (thread.find((entry) => entry.id === set.commentId) ?? null) : null;
    if (set.commentId && !comment) return ask;
    if (set.actions.some((label) => needsApprovalKey(item, label, comment))) return ask;
    const recommended = set.recommended;
    const question = comment ? snippetText(comment.body) : "";
    return {
        ...ask,
        ...(comment ? { title: question || ask.title, from: ask.title } : {}),
        options: set.actions,
        replyTo: set.commentId ?? undefined,
        recommended,
        reason: recommended ? recommendedReason(comment ?? item, set.actions) : null,
    };
}

/**
 * The Waiting card's asks: each item that waits on the user read with its thread, so the card offers
 * the live set of answers (a follow-up's, not the item's older own) and Claude's pick. Read again
 * whenever the item changes (`updated_at`); an item whose read fails shows its title alone and is
 * read again on its next change.
 */
function useWaitingAsks(
    client: MatronJournalClient,
    waiting: readonly MissionItemRef[],
): ReadonlyMap<number, WaitingAsk> {
    const [read, setRead] = useState<
        ReadonlyMap<number, { key: string; item: TrackerItem; comments: TrackerComment[] }>
    >(() => new Map());
    const requested = useRef(new Map<number, string>());
    const mounted = useRef(true);
    useEffect(() => {
        mounted.current = true;
        return () => {
            mounted.current = false;
        };
    }, []);
    useEffect(() => {
        for (const ref of waiting) {
            const key = `${ref.id}:${ref.updated_at}`;
            if (requested.current.get(ref.num) === key) continue;
            requested.current.set(ref.num, key);
            client.readItem(ref.num).then(
                (detail) => {
                    if (!mounted.current || !detail || requested.current.get(ref.num) !== key) return;
                    setRead((current) =>
                        new Map(current).set(ref.num, { key, item: detail.item, comments: detail.comments }),
                    );
                },
                () => {
                    if (requested.current.get(ref.num) === key) requested.current.delete(ref.num);
                },
            );
        }
    }, [client, waiting]);
    return useMemo(() => {
        const asks = new Map<number, WaitingAsk>();
        for (const ref of waiting) {
            const entry = read.get(ref.num);
            // A read from before the item's last change is not offered: its answers may be gone.
            if (entry && entry.key === `${ref.id}:${ref.updated_at}`)
                asks.set(ref.num, waitingAsk(ref, entry.item, entry.comments));
        }
        return asks;
    }, [waiting, read]);
}

export function useWaitingCard(client: MatronJournalClient, waiting: readonly MissionItemRef[], reload: () => void) {
    const read = useWaitingAsks(client, waiting);
    // An answered item keeps no buttons until the page's next read moves it on (or back).
    const [sent, setSent] = useState<ReadonlyMap<number, number>>(() => new Map());
    const asks = useMemo(() => {
        const out = new Map(read);
        for (const ref of waiting) {
            const ask = out.get(ref.num);
            if (ask && sent.get(ref.num) === ref.updated_at) out.set(ref.num, { ...ask, options: [] });
        }
        return out;
    }, [read, sent, waiting]);
    const updatedAt = useRef(new Map<number, number>());
    updatedAt.current = new Map(waiting.map((ref) => [ref.num, ref.updated_at]));
    // One idempotency key per answer slot until it lands, so a retried tap is not a second answer.
    const keys = useRef(new Map<string, string>());
    const [answering, setAnswering] = useState<ReadonlySet<number>>(() => new Set());
    const answeringRef = useRef(answering);
    answeringRef.current = answering;
    const onAnswer = useCallback(
        (ask: WaitingAsk, label: string): void => {
            if (answeringRef.current.has(ask.num)) return;
            const slot = `${ask.num}\n${ask.replyTo ?? ""}\n${label}`;
            const key = keys.current.get(slot) ?? crypto.randomUUID();
            keys.current.set(slot, key);
            setAnswering((current) => new Set(current).add(ask.num));
            // The item as tapped: a read that has already moved on is not hidden.
            const at = updatedAt.current.get(ask.num);
            const sent = ask.notice
                ? client.markItemSeen(ask.num)
                : client.answerConsentItem(ask.num, label, key, ask.replyTo);
            void sent
                .then((ok) => {
                    reload();
                    if (!ok) return;
                    keys.current.delete(slot);
                    if (at !== undefined) setSent((current) => new Map(current).set(ask.num, at));
                })
                .finally(() =>
                    setAnswering((current) => {
                        const next = new Set(current);
                        next.delete(ask.num);
                        return next;
                    }),
                );
        },
        [client, reload],
    );
    return { asks, answering, onAnswer };
}
