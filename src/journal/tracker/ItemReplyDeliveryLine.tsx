/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { useEffect, useMemo, useState } from "react";

import type { MatronJournalClient } from "../client";
import { isQueueEvent, QUEUE_HISTORY_PAGE_SIZE, type QueueChoice } from "../queue-command";
import { editAction, QueuedReplyButtons, QueuedReplyPending } from "../QueuedReplyControls";
import { foldReleasedActions, readQueueCard, type QueueCard, type ReleasedAction } from "../queued-release";
import type { JournalEvent, TrackerComment } from "../types";

export function isOwnReply(comment: TrackerComment): boolean {
    return comment.author === "user" && comment.kind === "comment" && !comment.contributor && !comment.attribution;
}

export function useItemQueue(client: MatronJournalClient, convoId: string, itemId: string, oldestReplyAt: number) {
    const generation = client.sessionGeneration;
    const scope = JSON.stringify([generation, convoId, itemId, oldestReplyAt]);
    const [feed, setFeed] = useState<{ scope: string; events: JournalEvent[]; live: boolean }>();
    useEffect(() => {
        if (!convoId || !Number.isFinite(oldestReplyAt)) return;
        const events = new Map<number, JournalEvent>();
        let active = true;
        let online: boolean | undefined;
        let history: AbortController | undefined;
        let live = false;
        const owned = (): boolean => active && generation === client.sessionGeneration;
        const merge = (rows: JournalEvent[]): void => {
            for (const row of rows) {
                if (row.convo_id === convoId && isQueueEvent(row)) events.set(row.seq, row);
            }
        };
        const publish = (): void => {
            if (owned()) setFeed({ scope, events: [...events.values()].sort((a, b) => a.seq - b.seq), live });
        };
        const unsubscribeEvents = client.addLiveListener({
            queuedRelease(event) {
                if (!owned() || event.convo_id !== convoId) return;
                merge([event]);
                publish();
            },
        });
        void client.readQueueEvents(convoId).then(
            (rows) => {
                if (!owned()) return;
                merge(rows);
                publish();
            },
            () => undefined,
        );
        const checkConnection = (): void => {
            if (!owned()) return;
            const connected = client.canReplyToQueue(convoId);
            if (connected === online) return;
            online = connected;
            history?.abort();
            live = false;
            publish();
            if (!connected) return;
            const { signal } = (history = new AbortController());
            // The HTTP tail also covers the interval before the socket replays. Page back as far
            // as cards for this thread could have been posted.
            void (async () => {
                let before: number | undefined;
                for (;;) {
                    const page = await client.readQueueEvents(convoId, { before, signal });
                    if (!owned() || signal.aborted) return;
                    merge(page);
                    const first = page.reduce<JournalEvent | undefined>(
                        (oldest, row) => (!oldest || row.seq < oldest.seq ? row : oldest),
                        undefined,
                    );
                    if (page.length < QUEUE_HISTORY_PAGE_SIZE || !first || first.ts < oldestReplyAt) break;
                    if (before !== undefined && first.seq >= before) return;
                    before = first.seq;
                }
                live = true;
                publish();
            })().catch(() => undefined);
        };
        const unsubscribeState = client.subscribe(checkConnection);
        checkConnection();
        return () => {
            active = false;
            history?.abort();
            unsubscribeEvents();
            unsubscribeState();
        };
    }, [client, convoId, generation, oldestReplyAt, scope]);

    return useMemo(() => {
        const events = feed?.scope === scope ? feed.events : [];
        const cards = new Map<string, QueueCard>();
        for (const event of events) {
            const card = readQueueCard(event);
            if (card?.promptId && card.item?.itemId === itemId) cards.set(card.item.commentId, card);
        }
        return { cards, resolve: foldReleasedActions(events), live: feed?.scope === scope && feed.live };
    }, [feed, itemId, scope]);
}

export function ItemReplyDeliveryLine({
    card,
    resolution,
    pending,
    failure,
    editing,
    holdExpired,
    writable,
    editable,
    onAction,
}: {
    card?: QueueCard;
    resolution?: ReleasedAction;
    pending?: QueueChoice;
    failure?: string;
    editing: boolean;
    holdExpired: boolean;
    writable: boolean;
    editable: boolean;
    onAction: (choice: QueueChoice) => void;
}): React.ReactElement | null {
    if (!editing && (resolution === "send" || resolution === "edited" || (!card && !resolution))) return null;
    const batch =
        !!card &&
        (card.items.length > 1 ||
            card.actions.some(
                ({ id, label }) => id === "send_one" || (id === "send" && label.endsWith("Send all now")),
            ));
    const actions = (card?.actions ?? []).map((action) => ({
        ...action,
        label: action.id === "cancel" ? "Cancel" : action.id === "send" && batch ? "Send all now" : "Send now",
    }));
    const holding = editing && !holdExpired && !resolution;
    const status =
        resolution === "cancel"
            ? "Cancelled: not sent to the agent"
            : resolution === "expired"
              ? "Not delivered: the session ended before the agent got it"
              : editing && resolution === "send"
                ? "The original was sent. Your edit is still in the reply box."
                : editing && holdExpired
                  ? "The hold ended. Your edit is still in the reply box."
                  : holding
                    ? `Editing: held until you send the edited reply or cancel the edit (up to ${Math.ceil((card?.edit?.holdSeconds ?? 0) / 60)} min)`
                    : failure
                      ? `Still queued. ${failure}`
                      : "Queued: the agent is mid-turn and hasn't seen this yet";
    const buttons = editing
        ? [{ ...editAction, id: "edit_cancel" as const, label: "Cancel edit" }]
        : resolution
          ? editable
              ? [{ ...editAction, label: "Edit and resend" }]
              : []
          : writable
            ? [...actions, ...(editable ? [editAction] : [])]
            : [];
    return (
        <div className="mj_ItemReplyDelivery">
            {pending && !resolution ? <QueuedReplyPending choice={pending} /> : <div role="status">{status}</div>}
            {(!pending || resolution) && buttons.length > 0 && (
                <QueuedReplyButtons actions={buttons} onAction={onAction} />
            )}
        </div>
    );
}
