/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { createContext, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { MatronJournalClient } from "../client";
import type { TrackerComment, TrackerItem } from "../types";
import { keepsAnswersAfterReply, newestActionSet } from "./format";

export type ItemDetail = Awaited<ReturnType<MatronJournalClient["readItem"]>>;
type CachedRead = { revision: string; promise: Promise<ItemDetail>; fetchedAt?: number };

// Weak keys isolate clients; the revision includes the session generation. Pending reads
// stay shared even under cache pressure; only completed reads count toward the LRU.
const itemReads = new WeakMap<MatronJournalClient, Map<number, CachedRead>>();
const CACHE_TTL_MS = 30_000;
const CACHE_LIMIT = 100;

export function readCardItem(client: MatronJournalClient, num: number, revision: string): Promise<ItemDetail> {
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

export function answeredLabel(
    comment: TrackerComment,
    thread: readonly TrackerComment[],
    item?: TrackerItem,
): string | undefined {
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
    if (item && comment.actions?.length && keepsAnswersAfterReply(item, comment)) return undefined;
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

export function liveReplyActions(detail: ItemDetail, comment: TrackerComment | undefined) {
    if (!detail || detail.item.state !== "open" || !comment || answeredLabel(comment, detail.comments, detail.item))
        return;
    const actions = newestActionSet(detail.item, [], detail.comments);
    return actions?.commentId === comment.id ? actions : undefined;
}

interface CardDetails {
    items: ReadonlyMap<number, ItemDetail>;
    update(num: number, revision: string, detail: NonNullable<ItemDetail>): void;
}

export const CardDetailsContext = createContext<CardDetails | undefined>(undefined);

/** Track detail even when the corresponding card is unmounted inside a disclosure. */
export function useCardDetails(client: MatronJournalClient, itemNumbers: readonly number[]) {
    // Every event rebuilds the list, mostly with the same numbers: keep one array until they change.
    const key = itemNumbers.join(",");
    const numbers = useMemo(() => (key ? key.split(",").map(Number) : []), [key]);
    const revisions = useSyncExternalStore(client.subscribe, () =>
        numbers.map((num) => client.trackerItemRevision(num)).join(","),
    );
    const [loaded, setLoaded] = useState<{
        client: MatronJournalClient;
        items: Map<number, { revision: string; detail: ItemDetail; readAt: number }>;
    }>();
    const latest = useRef(loaded);
    useEffect(() => {
        latest.current = loaded;
    }, [loaded]);
    const publish = useCallback(
        (num: number, revision: string, detail: ItemDetail) => {
            if (client.trackerItemRevision(num) !== revision) return;
            setLoaded((previous) => {
                const items = new Map(previous?.client === client ? previous.items : undefined);
                items.set(num, { revision, detail, readAt: Date.now() });
                return { client, items };
            });
        },
        [client],
    );
    // While a read is missing, each event is a chance to try it again.
    const retry = [...(loaded?.items.values() ?? [])].some((entry) => !entry.detail) ? itemNumbers : undefined;
    useEffect(() => {
        let active = true;
        const current = revisions.split(",");
        setLoaded((previous) => {
            if (previous?.client !== client) return undefined;
            const items = new Map(
                numbers.flatMap((num) => {
                    const entry = previous.items.get(num);
                    return entry ? [[num, entry] as const] : [];
                }),
            );
            return items.size === previous.items.size ? previous : { client, items };
        });
        numbers.forEach((num, index) => {
            const revision = current[index];
            // The revision moves when the item changes, so a loaded one is still right.
            const entry = latest.current?.client === client ? latest.current.items.get(num) : undefined;
            if (entry?.revision === revision && (entry.detail || Date.now() - entry.readAt < CACHE_TTL_MS)) return;
            const save = (detail: ItemDetail) => {
                if (active) publish(num, revision, detail);
            };
            void readCardItem(client, num, revision).then(save, () => save(null));
        });
        return () => {
            active = false;
        };
    }, [client, numbers, revisions, publish, retry]);
    return useMemo(() => {
        const current = revisions.split(",");
        const items = new Map(
            numbers.map((num, index) => {
                const entry = loaded?.client === client ? loaded.items.get(num) : undefined;
                return [num, entry && entry.revision === current[index] ? entry.detail : null];
            }),
        );
        return {
            items,
            update(num, revision, detail) {
                if (client.trackerItemRevision(num) !== revision) return;
                itemReads.get(client)?.delete(num);
                publish(num, revision, detail);
            },
        } satisfies CardDetails;
    }, [client, numbers, revisions, loaded, publish]);
}
