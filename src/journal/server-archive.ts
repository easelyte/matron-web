/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Journal-synced conversation sets: the archive (journal protocol "Archived conversations") and
 * marked unread (journal protocol "Marked unread"). The browser-local set stays the sidebar's
 * source; on a journal that syncs it, it becomes a cache of the journal's set, kept current by
 * hello_ok (`archive`, `unread_marks`) and live frames of the same kind, and every change the user
 * makes is also sent to the journal. A journal that does not sync a set never answers its `_since`
 * hello field, and that set stays browser-local as before.
 *
 * Each set's cursor (`since`) is stored per (server, user). No stored cursor means this browser
 * has not synced that set with the journal yet: the hello asks for the whole set, and the
 * browser-local ids the journal does not have are carried over once.
 */

import { isObject, type Session } from "./types";

/** A synced set, named as its hello_ok field, live frame kind and `<name>_since` hello field. */
export type SyncedSetName = "archive" | "unread_marks";

/** One conversation entering (`on`) or leaving a synced set. */
export interface IdChange {
    convo_id: string;
    on: boolean;
}

export interface IdDelta {
    changes: IdChange[];
    /** The value to send as `<name>_since` next time. */
    at: number;
}

/** The journal accepts at most this many ids per POST /archive or /unread-marks. */
export const ID_BATCH_MAX = 500;

/** `{changes, at}` from hello_ok, a live frame or a GET; undefined when `raw` does not have that
 *  shape. A change's state is `archived_at` (ms, null = unarchived) or `marked_unread` (bool):
 *  null and false are off, any other value on. Changes without an id or a state are dropped. */
export function parseIdDelta(raw: unknown): IdDelta | undefined {
    if (!isObject(raw) || !Array.isArray(raw.changes)) return undefined;
    const at = typeof raw.at === "number" && Number.isFinite(raw.at) && raw.at >= 0 ? raw.at : 0;
    const changes: IdChange[] = [];
    for (const change of raw.changes) {
        if (!isObject(change) || typeof change.convo_id !== "string" || !change.convo_id) continue;
        const state = "marked_unread" in change ? change.marked_unread : change.archived_at;
        if (state !== undefined) changes.push({ convo_id: change.convo_id, on: state !== null && state !== false });
    }
    return { changes, at };
}

/** `ids` with `changes` applied in order; the same Set when nothing changed. */
export function applyIdChanges(ids: Set<string>, changes: readonly IdChange[]): Set<string> {
    let next: Set<string> | undefined;
    for (const { convo_id: id, on } of changes) {
        if (on === (next ?? ids).has(id)) continue;
        next ??= new Set(ids);
        if (on) next.add(id);
        else next.delete(id);
    }
    return next ?? ids;
}

/** `ids` in batches the journal accepts. */
export function idBatches(ids: Iterable<string>): string[][] {
    const all = [...ids];
    const out: string[][] = [];
    for (let i = 0; i < all.length; i += ID_BATCH_MAX) out.push(all.slice(i, i + ID_BATCH_MAX));
    return out;
}

export function sinceStorageKey(name: SyncedSetName, session: Session): string {
    return `matron_journal_${name}_since_v1:${encodeURIComponent(session.serverUrl)}:${session.userId}`;
}

/** The stored cursor, or undefined when this browser has not synced the set yet (or the storage
 *  cannot be read: asking for the whole set again is always safe). */
export function readSince(name: SyncedSetName, session: Session): number | undefined {
    let raw: string | null;
    try {
        raw = localStorage.getItem(sinceStorageKey(name, session));
    } catch {
        return undefined;
    }
    if (raw === null) return undefined;
    const value = Number(raw);
    return Number.isInteger(value) && value >= 0 ? value : undefined;
}

export function writeSince(name: SyncedSetName, session: Session, at: number): void {
    try {
        localStorage.setItem(sinceStorageKey(name, session), String(at));
    } catch {
        // A lost cursor only means the next hello asks for the whole set again.
    }
}
