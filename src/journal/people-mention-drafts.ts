/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { messageMentions } from "./people-mentions";
import type { PeopleMention, Session } from "./types";

type Entry = { body: string; mentions: PeopleMention[] };
const memory = new Map<string, Entry | null>();
const history = new WeakMap<Session, Map<string, Entry[]>>();

function draftKey(session: Session, convoId: string): string {
    return `matron:people-mentions:${encodeURIComponent(session.serverUrl)}:${session.userId}:${encodeURIComponent(convoId)}`;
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
    const key = draftKey(session, convoId);
    let entry = memory.get(key);
    if (entry === undefined) {
        try {
            entry = JSON.parse(localStorage.getItem(key) ?? "null") as Entry | null;
        } catch {
            return [];
        }
    }
    return entry?.body === body ? messageMentions(body, entry.mentions) : [];
}

export function writePeopleMentions(session: Session, convoId: string, body: string, mentions: PeopleMention[]): void {
    const key = draftKey(session, convoId);
    const entry = mentions.length ? { body, mentions } : null;
    if (entry === null && memory.get(key) === null) return;
    memory.set(key, entry);
    try {
        if (entry) localStorage.setItem(key, JSON.stringify(entry));
        else localStorage.removeItem(key);
        memory.delete(key);
    } catch {
        // Keep the sidecar in memory if the draft's storage is unavailable.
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
