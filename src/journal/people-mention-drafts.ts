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

/** Who this very text was saved for. Another tab may have saved its own draft's recipient since, or removed it. */
export function readDraftRecipient(session: Session, convoId: string, body: string): DraftRecipient | undefined {
    const entry = readEntry(session, convoId);
    return entry?.base && entry.body === body ? { base: entry.base, pick: entry.pick } : undefined;
}

export function writePeopleMentions(
    session: Session,
    convoId: string,
    body: string,
    mentions: PeopleMention[],
    recipient?: DraftRecipient,
): void {
    const key = draftKey(session, convoId);
    const entry = body && (mentions.length || recipient) ? { body, mentions, ...recipient } : null;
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

// What storage couldn't keep of the answers below.
const unsaved = new Map<string, string>();

function lastTo(session: Session): string | null {
    const key = accountKey("to", session);
    try {
        return unsaved.get(key) ?? localStorage.getItem(key);
    } catch {
        return null;
    }
}

/** What this account's journal last said about taking `to`, for the time before this page's welcome. */
export const rememberedTo = (session: Session): boolean => lastTo(session) === "1";

/** Whether this account's journal ever took `to`: until then every draft is for the other person. */
export const everTookTo = (session: Session): boolean => lastTo(session) !== null;

/** `drafts` are the people chats' unsent texts, by conversation. */
export function rememberTo(session: Session, takesTo: boolean, drafts: () => (readonly [string, string])[]): void {
    const last = lastTo(session);
    const next = takesTo ? "1" : "0";
    if (last === next || (last === null && !takesTo)) return;
    // The first time only: what was written before then was for the other person.
    if (last === null)
        for (const [convoId, text] of drafts())
            if (text && !readDraftRecipient(session, convoId, text))
                writePeopleMentions(session, convoId, text, readPeopleMentions(session, convoId, text), {
                    base: "peer",
                });
    const key = accountKey("to", session);
    try {
        localStorage.setItem(key, next);
        unsaved.delete(key);
    } catch {
        unsaved.set(key, next);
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
