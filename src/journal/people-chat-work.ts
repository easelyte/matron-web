/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * A people chat linked to a mission: what its lines say. The journal writes a line for each step of
 * the work the reader's agent does from the chat (`chat.work`), for the reader alone; the other
 * person gets one post when it is finished (`chat_work`). Both are used only where the journal
 * offers `people_chat_work`: otherwise their `body` shows, as any line of the journal's does.
 */

import { JournalApiError } from "./api";
import { foldKind } from "./people-chat-to";
import { noticeKind } from "./people-chat-model";
import type { JournalEvent, PeopleChatLink } from "./types";

export interface WorkItem {
    id: string;
    num: number;
    title: string;
    /** The other person can open it too. */
    shared?: boolean;
    /** The newest file added to it since the request. */
    file?: { name: string; mime?: string; size?: number; blob_ref: string };
}

export interface WorkLine {
    id: string;
    state: string;
    body: string;
    /** The work session's own words, which only the reader sees. */
    text?: string;
    /** The chat the work is done in. */
    convoId?: string;
    item?: WorkItem;
}

/** Words that stay when newer lines of the same work arrive. */
const LASTING = new Set(["question", "done", "failed"]);
const WORK_CONSENT = "people_chat_work";
const DAY = 86_400_000;

const record = (value: unknown): Record<string, unknown> | undefined =>
    value && typeof value === "object" ? (value as Record<string, unknown>) : undefined;
const words = (value: unknown): string | undefined => (typeof value === "string" && value ? value : undefined);

function itemOf(value: unknown): WorkItem | undefined {
    const item = record(value);
    if (!item || typeof item.id !== "string" || typeof item.num !== "number") return;
    const file = record(item.file);
    return {
        id: item.id,
        num: item.num,
        title: words(item.title) ?? `#${item.num}`,
        shared: item.shared === true,
        ...(file &&
            typeof file.blob_ref === "string" && {
                file: { ...file, name: words(file.name) ?? "File", blob_ref: file.blob_ref },
            }),
    };
}

/** A line about work the reader's agent does from this chat. */
export function workLine(event: JournalEvent): WorkLine | undefined {
    const { payload, type } = event;
    if (type !== "text" || noticeKind(event) !== "chat.work" || typeof payload.work_id !== "string") return;
    const work = record(payload.work);
    return {
        id: payload.work_id,
        state: String(payload.work_state),
        body: String(payload.body ?? ""),
        text: words(work?.text),
        convoId: words(work?.convo_id),
        item: itemOf(work?.item),
    };
}

/** The post that says an agent finished: the reader's own is hidden, as they have the answer itself. */
export function finishedWork(event: JournalEvent): { item?: WorkItem; file: boolean } | undefined {
    const done = event.type === "text" && event.sender !== "journal" && record(event.payload.chat_work);
    if (done) return { item: itemOf(done.item), file: done.file === true };
}

export const isWorkCard = (event: JournalEvent): boolean =>
    event.type === "item" && event.sender === "journal" && event.payload.consent === WORK_CONSENT;

/** The card that asks whether the agent may work from this chat, and names the chat it would use. */
export const isAllowCard = (event: JournalEvent): boolean => record(event.payload.chat_work)?.card === "allow";

/** Folded lines, except the one that says the other person's agent finished. */
export const workFolds: typeof foldKind = (event) => (finishedWork(event) ? undefined : foldKind(event));

export interface WorkView {
    /** Lines not shown: an older step of the same work, an answered card, the reader's agent's own post. */
    hidden: ReadonlySet<number>;
    /** Answers the reader sent on to the other person. */
    shown: ReadonlySet<number>;
    /** The last change of each card's item. */
    cards: ReadonlyMap<unknown, number>;
    /** The newest of these lines, for what follows from them. */
    last: number;
}

export function workView(events: readonly JournalEvent[]): WorkView {
    const hidden = new Set<number>();
    const shown = new Set<number>();
    const cards = new Map<unknown, number>();
    const newer = new Set<string>();
    const answered = new Set<unknown>();
    let last = 0;
    for (let index = events.length - 1; index >= 0; index--) {
        const event = events[index];
        const { payload, seq } = event;
        const line = workLine(event);
        if (line) {
            last ||= seq;
            if (newer.has(line.id) && !(line.text && LASTING.has(line.state))) hidden.add(seq);
            newer.add(line.id);
        } else if (isWorkCard(event)) {
            const item = payload.item_id;
            if (!cards.has(item)) cards.set(item, seq);
            if (payload.action === "closed") answered.add(item);
            if (payload.action !== "created" || answered.has(item)) hidden.add(seq);
        } else if (finishedWork(event)) {
            last ||= seq;
            if (event.sender.startsWith("agent:")) hidden.add(seq);
        } else if (typeof payload.work_shown === "number") shown.add(payload.work_shown);
    }
    return { hidden, shown, cards, last };
}

/** Items a finished line of the last day put a file on, until the reader opened them. */
export function newFiles(events: readonly JournalEvent[], now: number, opened: ReadonlySet<string>): Set<string> {
    const items = new Set<string>();
    for (const event of events) {
        if (now - event.ts > DAY) continue;
        const line = workLine(event);
        const done = finishedWork(event);
        const item = line?.item?.file ? line.item : done?.file ? done.item : undefined;
        if (item && !opened.has(item.id)) items.add(item.id);
    }
    return items;
}

export const workPlace = ({ agent, work_chat: chat }: PeopleChatLink): string =>
    `${agent} works in: ${chat ? chat.title : "a new work chat"}`;

/** Why a tap on the link, the work chat or "Show" did not go through. */
export function workError(error: unknown, peer: string): string {
    const body = error instanceof JournalApiError ? error.body : undefined;
    switch (body?.detail) {
        case "not_shared":
            return `You and ${peer} don't share this mission any more.`;
        case "not_linked":
            return "This chat is not linked any more.";
        case "not_open":
            return "This chat is not open.";
        case "cannot_report":
            return "This work chat can't report back. Pick another.";
    }
    return "That didn’t go through. Try again.";
}
