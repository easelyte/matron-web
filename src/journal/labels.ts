/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The user's own name and icon for a chat (journal protocol "Chat names and icons"): one of each
 * per chat, synced to every app of theirs. The chat's `title` stays as the agent wrote it. The
 * name and icon are laid over the conversation rows as `own_name` and `own_icon`, so every surface
 * that names a chat to its owner reads them from the row it already has.
 */

import { isObject, type ChatLabel, type Conversation, type Session } from "./types";

export type ChatLabels = ReadonlyMap<string, ChatLabel>;

/** Every label, and the version to send as `labels_since` next time. */
export interface StoredLabels {
    labels: ChatLabels;
    at: number;
}

const text = (value: unknown): string => (typeof value === "string" ? value : "");

/**
 * `current` with a `{changes, at}` from hello_ok, the snapshot or a live frame applied; undefined
 * when `raw` does not have that shape. A change is the chat's whole label; with both parts empty
 * the chat has none.
 */
export function applyLabels(current: ChatLabels, raw: unknown): StoredLabels | undefined {
    if (!isObject(raw) || !Array.isArray(raw.changes)) return undefined;
    const labels = new Map(current);
    for (const change of raw.changes) {
        if (!isObject(change) || !text(change.convo_id)) continue;
        const label = { label: text(change.label), emoji: text(change.emoji) };
        if (label.label || label.emoji) labels.set(change.convo_id as string, label);
        else labels.delete(change.convo_id as string);
    }
    return { labels, at: Number.isSafeInteger(raw.at) ? (raw.at as number) : 0 };
}

/** The rows with the user's names and icons on them (without any when `labels` is null). Unchanged
 *  rows, and the array when no row changed, are the same objects. */
export function withLabels(rows: Conversation[], labels: ChatLabels | null): Conversation[] {
    let same = true;
    const next = rows.map((row) => {
        const own = labels?.get(row.id);
        const own_name = labels ? (own?.label ?? "") : undefined;
        const own_icon = labels ? (own?.emoji ?? "") : undefined;
        if (row.own_name === own_name && row.own_icon === own_icon) return row;
        same = false;
        return { ...row, own_name, own_icon };
    });
    return same ? rows : next;
}

// The labels this browser last had, so a reload or an offline start draws the names at once.
const cacheKey = (session: Session): string =>
    `matron_journal_labels_v1:${encodeURIComponent(session.serverUrl)}:${session.userId}`;

export function readStoredLabels(session: Session): StoredLabels | undefined {
    try {
        return applyLabels(new Map(), JSON.parse(localStorage.getItem(cacheKey(session)) ?? "null"));
    } catch {
        return undefined;
    }
}

/** Undefined (a journal without chat names) drops the entry. */
export function writeStoredLabels(session: Session, stored?: StoredLabels): void {
    try {
        if (stored) {
            const changes = Array.from(stored.labels, ([convo_id, label]) => ({ convo_id, ...label }));
            localStorage.setItem(cacheKey(session), JSON.stringify({ changes, at: stored.at }));
        } else localStorage.removeItem(cacheKey(session));
    } catch {
        // Only costs the names until the next hello, which then asks from the last stored version.
    }
}
