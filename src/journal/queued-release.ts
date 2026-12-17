/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { isQueueEvent, type QueueChoice } from "./queue-command";
import { type EventPayload, type JournalEvent } from "./types";

export type ReleasedAction = "send" | "cancel" | "expired" | "edited";

export interface QueueAction {
    id: QueueChoice;
    label: string;
    intent: string;
}

const text = (value: unknown): string => (typeof value === "string" ? value : "");
const record = (value: unknown): EventPayload =>
    value && typeof value === "object" && !Array.isArray(value) ? (value as EventPayload) : {};
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

export function readQueueCard(event: JournalEvent) {
    if (event.type !== "prompt" || !isQueueEvent(event)) return undefined;
    const { payload } = event;
    const items = list(payload.items).flatMap((value) => {
        const item = record(value);
        return text(item.id) ? [{ id: text(item.id), text: text(item.text) }] : [];
    });
    const choices = new Set<string>();
    const actions = list(payload.actions).flatMap((value): QueueAction[] => {
        const { id, label, intent } = record(value);
        if ((id !== "send" && id !== "send_one" && id !== "cancel") || choices.has(id)) return [];
        choices.add(id);
        return [{ id, label: text(label) || id, intent: text(intent) || "neutral" }];
    });
    const { item_id, comment_id } = record(payload.item);
    const item = text(item_id) && text(comment_id) ? { itemId: text(item_id), commentId: text(comment_id) } : undefined;
    const { mode, hold_seconds } = record(payload.edit);
    const holdSeconds =
        typeof hold_seconds === "number" && Number.isFinite(hold_seconds) && hold_seconds > 0 ? hold_seconds : 0;
    const edit =
        holdSeconds &&
        ((mode === "resend" && item) ||
            (mode === "replace" &&
                payload.item == null &&
                list(payload.items).length === 1 &&
                items.length === 1 &&
                items[0].text.trim()))
            ? { mode: mode as "resend" | "replace", holdSeconds }
            : undefined;
    return { event, items, actions, item, edit, promptId: text(payload.prompt_id) };
}

export type QueueCard = NonNullable<ReturnType<typeof readQueueCard>>;
export type QueueResolution = (card: QueueCard) => ReleasedAction | undefined;

function queueEventKey(event: JournalEvent, id: string | number): string {
    return JSON.stringify([event.convo_id, event.sender, id]);
}

export function queueKey(card: QueueCard): string {
    return queueEventKey(card.event, card.promptId || card.event.seq);
}

const resolutions = new WeakMap<readonly JournalEvent[], QueueResolution>();

/**
 * A batch release can also settle sibling cards by their released entry IDs. Only apply an
 * entry-level decision to cards older than that release. A replace-mode edit can reuse the ID.
 */
export function foldReleasedActions(events: readonly JournalEvent[]): QueueResolution {
    const cached = resolutions.get(events);
    if (cached) return cached;
    type Release = { action: ReleasedAction; seq: number; prompt: string };
    const byPrompt = new Map<string, Release>();
    const byEntry = new Map<string, Release[]>();
    const preferred = (previous: Release | undefined, entry: Release): Release => {
        if (!previous) return entry;
        if (previous.action === "expired" && entry.action !== "expired") return entry;
        if (entry.seq < previous.seq && (entry.action !== "expired" || previous.action === "expired")) return entry;
        return previous;
    };
    for (const event of events) {
        if (event.type !== "prompt_reply" || !isQueueEvent(event)) continue;
        const { action, prompt_id, released } = event.payload;
        if (action !== "send" && action !== "cancel" && action !== "expired" && action !== "edited") continue;
        const ids = list(released).filter((id): id is string => !!text(id));
        if (!ids.length) continue;
        const entry: Release = { action, seq: event.seq, prompt: text(prompt_id) };
        if (entry.prompt) {
            const key = queueEventKey(event, entry.prompt);
            byPrompt.set(key, preferred(byPrompt.get(key), entry));
        }
        for (const id of ids) {
            const key = queueEventKey(event, id);
            const previous = byEntry.get(key);
            if (previous) previous.push(entry);
            else byEntry.set(key, [entry]);
        }
    }
    const resolve: QueueResolution = (card) => {
        let match = byPrompt.get(queueKey(card));
        if (match && match.action !== "expired") return match.action;
        for (const { id } of card.items) {
            for (const entry of byEntry.get(queueEventKey(card.event, id)) ?? []) {
                if (entry.seq <= card.event.seq) continue;
                // A batch send can include a sibling card's entry. An item card that
                // previews multiple entries needs its own prompt's release instead.
                if (entry.prompt && card.promptId && (entry.action !== "send" || (card.item && card.items.length > 1)))
                    continue;
                match = preferred(match, entry);
            }
        }
        return match?.action;
    };
    resolutions.set(events, resolve);
    return resolve;
}
