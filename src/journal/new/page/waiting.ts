/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { MatronJournalClient } from "../../client";
import { snippetText } from "../../plain-text";
import {
    needsApprovalKey,
    needsUser,
    newestActionSet,
    offeredItemActions,
    recommendedReason,
} from "../../tracker/format";
import type { MissionItemRef, TrackerComment, TrackerItem } from "../../types";
import { rowOffersItemAnswers } from "../for-you/model";
import { agentKindName } from "../../agent-name";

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
    /** Who recommends, where the item's own chat says which agent it is. */
    by?: string;
    /** The answer the agent recommends (one of `options`) and why, each only when given. */
    recommended: string | null;
    reason: string | null;
}

/**
 * What the Waiting card offers for an item: the same live set of answers For you offers (the
 * newest set, the item's own or a follow-up's), with the agent's pick and its reason. No buttons while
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
    if (!item || thread === null || !needsUser(item)) return ask;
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
 * the live set of answers (a follow-up's, not the item's older own) and the agent's pick. Read again
 * whenever the item changes (`updated_at`); an item whose read fails shows its title alone and is
 * read again on its next change.
 */
function useWaitingAsks(
    client: MatronJournalClient,
    waiting: readonly MissionItemRef[],
): ReadonlyMap<number, WaitingAsk> {
    const account = client.sessionGeneration;
    const [read, setRead] = useState<ReadonlyMap<number, { key: string; ask: WaitingAsk }>>(() => new Map());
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
            const key = `${account}:${ref.id}:${ref.updated_at}`;
            if (requested.current.get(ref.num) === key) continue;
            requested.current.set(ref.num, key);
            client.readItem(ref.num).then(
                (detail) => {
                    if (!mounted.current || !detail || requested.current.get(ref.num) !== key) return;
                    const ask = waitingAsk(ref, detail.item, detail.comments);
                    // A follow-up's writer isn't named, and may not be the chat the item came from.
                    const origin = client
                        .getSnapshot()
                        .conversations.find(({ id }) => id === detail.item.origin_convo_id)?.agent_kind;
                    if (!ask.replyTo && detail.item.created_by === "agent" && origin) ask.by = agentKindName(origin);
                    setRead((current) => new Map(current).set(ref.num, { key, ask }));
                },
                () => {
                    if (requested.current.get(ref.num) === key) requested.current.delete(ref.num);
                },
            );
        }
    }, [account, client, waiting]);
    return useMemo(() => {
        const asks = new Map<number, WaitingAsk>();
        for (const ref of waiting) {
            const entry = read.get(ref.num);
            // A read from before the item's last change is not offered: its answers may be gone.
            if (entry?.key === `${account}:${ref.id}:${ref.updated_at}`) asks.set(ref.num, entry.ask);
        }
        return asks;
    }, [account, waiting, read]);
}

function answerSet(replyTo: string | null | undefined, options: string[]): string {
    return JSON.stringify([replyTo ?? null, [...options].sort()]);
}

interface WaitingAnswer {
    ref: MissionItemRef;
    set: string;
    keys: Map<string, string>;
    state: "sending" | "sent" | "retry";
}

/** Owned by the client for one account, shared by every mounted Waiting card. */
export class WaitingAnswers {
    private readonly entries = new Map<number, WaitingAnswer>();
    private readonly listeners = new Set<() => void>();
    private revision = 0;

    readonly snapshot = () => this.revision;
    readonly subscribe = (listener: () => void) => {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    };

    private changed(): void {
        this.revision++;
        for (const listener of this.listeners) listener();
    }

    get(num: number): WaitingAnswer | undefined {
        return this.entries.get(num);
    }

    clear(): void {
        this.entries.clear();
        this.changed();
    }

    refresh(client: MatronJournalClient, num: number): void {
        if (num && this.get(num)?.keys.size) void client.readItem(num).catch(() => undefined);
    }

    observe(item: TrackerItem, comments?: TrackerComment[]): void {
        const entry = this.get(item.num);
        if (!entry || entry.ref.id !== item.id || item.updated_at < entry.ref.updated_at) return;
        const live =
            comments && item.kind !== "notice" ? newestActionSet(item, offeredItemActions(item), comments) : undefined;
        if (!needsUser(item) || live === null || live?.answered) {
            this.finish(entry, true);
        } else if (live && answerSet(live.commentId, live.actions) !== entry.set) {
            this.entries.delete(item.num);
            this.changed();
        }
    }

    private finish(entry: WaitingAnswer, sent: boolean): void {
        entry.state = sent || entry.state === "sent" ? "sent" : "retry";
        if (entry.state === "sent") entry.keys.clear();
        this.changed();
    }

    async submit(client: MatronJournalClient, ref: MissionItemRef, ask: WaitingAsk, label: string): Promise<void> {
        const previous = this.get(ref.num);
        const set = answerSet(ask.replyTo, ask.options);
        const same = previous?.ref.id === ref.id && previous.set === set;
        if (
            same &&
            (previous.state === "sending" || (previous.state === "sent" && previous.ref.updated_at === ref.updated_at))
        )
            return;
        const keys = same ? previous.keys : new Map<string, string>();
        const key = keys.get(label) ?? crypto.randomUUID();
        keys.set(label, key);
        const entry: WaitingAnswer = { ref, set, keys, state: "sending" };
        this.entries.set(ref.num, entry);
        this.changed();
        const sent = await (
            ask.notice ? client.markItemSeen(ref.num, key) : client.answerConsentItem(ref.num, label, key, ask.replyTo)
        ).catch(() => false);
        if (this.get(ref.num) === entry) this.finish(entry, sent);
    }
}

export function useWaitingCard(client: MatronJournalClient, waiting: readonly MissionItemRef[], reload: () => void) {
    const read = useWaitingAsks(client, waiting);
    const store = (client.waitingAnswers ??= new WaitingAnswers());
    const revision = useSyncExternalStore(store.subscribe, store.snapshot);
    const { asks, answering } = useMemo(() => {
        const asks = new Map(read);
        const answering = new Set<number>();
        for (const ref of waiting) {
            const entry = store.get(ref.num);
            if (entry?.ref.id !== ref.id) continue;
            const ask = asks.get(ref.num);
            if (ask?.options.length && entry.set !== answerSet(ask.replyTo, ask.options)) continue;
            if (entry.state === "sending") answering.add(ref.num);
            if (ask && entry.state === "sent" && entry.ref.updated_at === ref.updated_at)
                asks.set(ref.num, { ...ask, options: [] });
        }
        return { asks, answering };
    }, [store, revision, read, waiting]);

    const onAnswer = (ask: WaitingAsk, label: string): void => {
        const ref = waiting.find((entry) => entry.num === ask.num);
        if (!ref) return;
        const account = client.sessionGeneration;
        void store.submit(client, ref, ask, label).then(() => {
            if (client.sessionGeneration === account) reload();
        });
    };
    return { asks, answering, onAnswer };
}
