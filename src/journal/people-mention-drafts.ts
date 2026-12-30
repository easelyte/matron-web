/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { messageMentions } from "./people-mentions";
import type { MessageTo, PeopleMention, Session } from "./types";

/** Who a half-written message is for. */
export interface DraftRecipient {
    /** Who it was for when it was begun: a chat or an agent coming or going never changes it. */
    base: MessageTo;
    /** Chosen by a tap or from the @ list, which the typed text then doesn't change. */
    pick?: MessageTo;
}

type Mentions = { body: string; mentions: PeopleMention[] };
type Entry = Mentions & Partial<DraftRecipient>;
const memory = new Map<string, Entry | null>();
const history = new WeakMap<Session, Map<string, Mentions[]>>();

function accountKey(kind: string, session: Session): string {
    return `matron:people-${kind}:${encodeURIComponent(session.serverUrl)}:${session.userId}`;
}

function draftKey(session: Session, convoId: string): string {
    return `${accountKey("mentions", session)}:${encodeURIComponent(convoId)}`;
}

function readEntry(session: Session, convoId: string): Entry | null {
    const key = draftKey(session, convoId);
    const entry = memory.get(key);
    if (entry !== undefined) return entry;
    try {
        return JSON.parse(localStorage.getItem(key) ?? "null") as Entry | null;
    } catch {
        return null;
    }
}

export function readPeopleMentions(session: Session, convoId: string, body: string, recalled = false): PeopleMention[] {
    if (!body) return [];
    if (recalled)
        return (
            history
                .get(session)
                ?.get(convoId)
                ?.find((entry) => entry.body === body)?.mentions ?? []
        );
    const entry = readEntry(session, convoId);
    return entry?.body === body ? messageMentions(body, entry.mentions) : [];
}

/** A saved draft that doesn't say was written when every message was for the other person. */
export function readDraftRecipient(session: Session, convoId: string): DraftRecipient {
    const { base = "peer", pick } = readEntry(session, convoId) ?? {};
    return { base, pick };
}

export function writePeopleMentions(
    session: Session,
    convoId: string,
    body: string,
    mentions: PeopleMention[],
    recipient?: DraftRecipient,
): void {
    const key = draftKey(session, convoId);
    const keep = mentions.length > 0 || !!(body && recipient);
    // The recipient holds for whatever the draft goes on to say, so typing doesn't store it again.
    const entry = keep ? { body: mentions.length ? body : "", mentions, ...recipient } : null;
    const raw = entry && JSON.stringify(entry);
    memory.set(key, entry);
    try {
        if (raw === null) localStorage.removeItem(key);
        else if (localStorage.getItem(key) !== raw) localStorage.setItem(key, raw);
        memory.delete(key);
    } catch {
        // Keep the sidecar in memory if the draft's storage is unavailable.
    }
}

/** What this account's journal last said about taking `to`, for the time before this page's welcome. */
export function rememberedTo(session: Session): boolean {
    try {
        return localStorage.getItem(accountKey("to", session)) !== null;
    } catch {
        return false;
    }
}

export function rememberTo(session: Session, takesTo: boolean): void {
    if (rememberedTo(session) === takesTo) return;
    try {
        if (takesTo) localStorage.setItem(accountKey("to", session), "1");
        else localStorage.removeItem(accountKey("to", session));
    } catch {
        // Only the first moments of the next visit depend on it.
    }
}

export function rememberPeopleMentions(
    session: Session,
    convoId: string,
    body: string,
    mentions: PeopleMention[],
): void {
    let byChat = history.get(session);
    if (!byChat) history.set(session, (byChat = new Map()));
    const entries = byChat.get(convoId) ?? [];
    byChat.set(convoId, [...entries.filter((entry) => entry.body !== body).slice(-49), { body, mentions }]);
}
