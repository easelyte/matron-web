/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { useEffect, useMemo, useRef, useState } from "react";

import type { MatronJournalClient } from "../client";
import { PrototypeIcon } from "../new/prototype-icon";
import { isQueueEvent, QUEUE_HISTORY_PAGE_SIZE, type QueueChoice } from "../queue-command";
import { editAction, QueuedReplyButtons, QueuedReplyCard, queuedPendingText } from "../QueuedReplyControls";
import { foldReleasedActions, readQueueCard, type QueueCard, type ReleasedAction } from "../queued-release";
import type { ClientState, JournalEvent, TrackerComment } from "../types";

export function isOwnReply(comment: TrackerComment): boolean {
    return comment.author === "user" && comment.kind === "comment" && !comment.contributor && !comment.attribution;
}

export function useItemQueue(client: MatronJournalClient, convoId: string, itemId: string, oldestReplyAt: number) {
    const generation = client.sessionGeneration;
    const scope = JSON.stringify([generation, convoId, itemId, oldestReplyAt]);
    const [feed, setFeed] = useState<{
        scope: string;
        events: JournalEvent[];
        live: boolean;
        complete: boolean;
        owner?: string;
        signal?: AbortSignal;
    }>();
    const published = useRef<typeof feed>(undefined);
    useEffect(() => {
        if (!convoId || !Number.isFinite(oldestReplyAt)) return;
        const events = new Map<number, JournalEvent>();
        let active = true;
        let online: boolean | undefined;
        let history: AbortController | undefined;
        let live = false;
        let complete = false;
        let owner: string | undefined;
        const owned = (): boolean => active && generation === client.sessionGeneration;
        const merge = (rows: JournalEvent[]): void => {
            for (const row of rows) {
                if (row.convo_id === convoId && isQueueEvent(row)) events.set(row.seq, row);
            }
        };
        const publish = (): void => {
            if (!owned()) return;
            published.current = {
                scope,
                events: [...events.values()].sort((a, b) => a.seq - b.seq),
                live,
                complete,
                owner,
                signal: history?.signal,
            };
            setFeed(published.current);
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
            const { conversations, agents } = client.getSnapshot();
            const origin = conversations.find(({ id }) => id === convoId);
            const name =
                origin?.agent_device_id == null
                    ? undefined
                    : agents.find(({ device_id }) => device_id === origin.agent_device_id)?.name;
            const sender = name ? `agent:${name}` : undefined;
            const ownerChanged = sender !== owner;
            owner = sender;
            const connected = client.canReplyToQueue(convoId);
            if (connected === online && !ownerChanged) return;
            online = connected;
            history?.abort();
            live = false;
            complete = false;
            publish();
            if (!connected) return;
            const { signal } = (history = new AbortController());
            // The HTTP tail also covers the interval before the socket replays. Page back as far
            // as cards for this thread could have been posted.
            void (async () => {
                let before: number | undefined;
                for (;;) {
                    const read = () => client.readQueueEvents(convoId, { before, signal });
                    const page = await read().catch((error: unknown) => {
                        if (!owned() || signal.aborted) throw error;
                        return read();
                    });
                    if (!owned() || signal.aborted) return;
                    merge(page);
                    const first = page.reduce<JournalEvent | undefined>(
                        (oldest, row) => (!oldest || row.seq < oldest.seq ? row : oldest),
                        undefined,
                    );
                    complete = page.length < QUEUE_HISTORY_PAGE_SIZE;
                    if (complete || !first || first.ts < oldestReplyAt) break;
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
        const current = feed?.scope === scope ? feed : undefined;
        const events = current?.events ?? [];
        const resolve = foldReleasedActions(events);
        const cards = new Map<string, QueueCard>();
        const entries = new Set<string>();
        let latest: QueueCard | undefined;
        let batch = false;
        let uncertain = false;
        for (const event of events) {
            if (event.sender !== current?.owner) continue;
            const card = readQueueCard(event);
            if (!card) continue;
            latest = card;
            if (card.promptId && card.item?.itemId === itemId) cards.set(card.item.commentId, card);
            if (resolve(card)) continue;
            uncertain ||= !card.items.length;
            for (const { id } of card.items) entries.add(id);
            batch ||= card.actions.some(
                ({ id, label }) => id === "send_one" || (id === "send" && label.endsWith("Send all now")),
            );
        }
        // A single-item label is evidence about the queue at publication. An earlier card
        // cannot establish that scope when we only loaded part of the conversation history.
        const sendLabel = (card: QueueCard): string | undefined => {
            if (uncertain || !card.items.length) return undefined;
            if (entries.size > 1 || batch) return "Send all now";
            if (
                entries.size === 1 &&
                (current?.complete || card === latest) &&
                card.actions.some(({ id, label }) => id === "send" && label.endsWith("Send now"))
            )
                return "Send now";
        };
        // A click can arrive before React commits a newer feed or a connection change.
        const isLive = (): boolean => !!current?.live && current === published.current && !current.signal?.aborted;
        return { cards, resolve, sendLabel, isLive, live: isLive() };
    }, [feed, itemId, scope]);
}

// The release is fanned out before the journal applies the withdrawal and rolls back the answer.
export async function readQueuedWithdrawal(
    client: MatronJournalClient,
    itemNum: number,
    commentId: string,
    signal: AbortSignal,
): Promise<ClientState["trackerItem"]> {
    while (!signal.aborted) {
        const detail = await client.readItem(itemNum, signal).catch(() => undefined);
        if (detail === null || signal.aborted) return;
        if (detail?.comments.some((row) => row.id === commentId && row.withdrawn_at != null)) return detail;
        await new Promise((resolve) => setTimeout(resolve, 250));
    }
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
    sendLabel,
    editFailure,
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
    sendLabel?: string;
    editFailure?: string;
    onAction: (choice: QueueChoice) => void;
}): React.ReactElement | null {
    const line = useRef<HTMLDivElement>(null);
    if (!editing && (resolution === "send" || resolution === "edited" || (!card && !resolution))) return null;
    const actions = (["send", "send_one", "cancel"] as const).flatMap((id) => {
        const action = card?.actions.find((action) => action.id === id);
        const label = id === "cancel" ? "Cancel" : id === "send_one" ? "Send now" : sendLabel;
        return action && label ? [{ ...action, label }] : [];
    });
    const holding = editing && !holdExpired && !resolution;
    const status =
        (holding ? editFailure : undefined) ??
        (resolution === "cancel"
            ? "Cancelled: not sent to the agent"
            : resolution === "expired"
              ? "Not delivered: the session ended before the agent got it"
              : editing && resolution === "send"
                ? "The original was sent. Your edit is still in the reply box."
                : editing && holdExpired
                  ? "The hold ended. Your edit is still in the reply box."
                  : !holding && failure
                    ? `Still queued. ${failure}`
                    : "Queued: the agent is mid-turn and hasn't seen this yet");
    const buttons = editing
        ? [{ ...editAction, id: "edit_cancel" as const, label: "Cancel" }]
        : resolution
          ? editable
              ? [resolution === "expired" ? { ...editAction, label: "Edit and resend" } : editAction]
              : []
          : writable
            ? [...(editable ? [editAction] : []), ...actions]
            : [];
    const active = !resolution && pending;
    return (
        <QueuedReplyCard
            className="mj_ItemReplyDelivery"
            leading={<PrototypeIcon name="clock" />}
            trailing={active && <span className="mj_AttachmentChip_spinner" aria-hidden="true" />}
        >
            <div className="mj_ItemReplyDelivery_body">
                <div role="status" ref={line} tabIndex={-1}>
                    {active ? queuedPendingText(active) : status}
                </div>
                {!active && buttons.length > 0 && (
                    <QueuedReplyButtons
                        actions={buttons}
                        onAction={(choice) => {
                            if (
                                (choice === "send" || choice === "send_one" || choice === "cancel") &&
                                line.current?.parentElement?.contains(document.activeElement)
                            )
                                line.current.focus({ preventScroll: true });
                            onAction(choice);
                        }}
                    />
                )}
            </div>
        </QueuedReplyCard>
    );
}
