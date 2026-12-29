/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

// What the tracker keeps in this browser so a reload, a Back, or a lost connection loses nothing:
// the reply being typed on each item, and the wording for a list or thread shown from a kept copy.

import type { Session } from "../types";
import { utf8Length } from "../types";

/** The longest reply draft that is kept; a longer one stays in the box but is not saved. */
export const MAX_ITEM_DRAFT_BYTES = 64 * 1024;
/** How many items can have a kept draft; the one least recently typed in goes first. */
export const MAX_ITEM_DRAFTS = 50;
/** A kept draft nobody has typed in for this long is forgotten. */
export const ITEM_DRAFT_TTL_MS = 14 * 24 * 60 * 60 * 1000;

interface StoredDraft {
    text: string;
    at: number;
    /** The id a send of exactly this text went out under, while its outcome is not known. */
    key?: string;
}

/** Where an account's drafts are kept: its server and user. */
export function draftPrefix(session: Session): string {
    return `matron:item-draft:v1:${encodeURIComponent(session.serverUrl)}:${session.userId}:`;
}

/** Drafts storage would not take (full, unavailable, or too long): kept until the page goes. */
const unstored = new Map<string, StoredDraft>();
const movedOld = new Set<string>();
/** Old keys whose draft storage would not take under its new key: left in place until it is changed. */
const heldOld = new Map<string, string>();

const expired = (draft: StoredDraft): boolean => draft.at <= Date.now() - ITEM_DRAFT_TTL_MS;

/** Moves an account's drafts from where the chat draft store used to keep them, once per page. */
function moveOldDrafts(session: Session): void {
    const prefix = draftPrefix(session);
    if (movedOld.has(prefix)) return;
    movedOld.add(prefix);
    const old = `matron:draft:v2:${encodeURIComponent(session.serverUrl)}:${session.userId}:`;
    const found: string[] = [];
    for (let index = 0; index < localStorage.length; index += 1) {
        const key = localStorage.key(index);
        if (key?.startsWith(`${old}item:`) || key?.startsWith(`${old}item%3A`)) found.push(key);
    }
    for (const key of found) {
        const raw = localStorage.getItem(key) ?? "";
        const timed = key.startsWith(`${old}item:`);
        const itemId = decodeURIComponent(key.slice(old.length + (timed ? "item:" : "item%3A").length));
        // "<when>\n<text>"; the oldest ones are the text alone, and get their full time from now.
        const split = raw.indexOf("\n");
        const draft = timed
            ? { text: raw.slice(split + 1), at: Number(raw.slice(0, split)) }
            : { text: raw, at: Date.now() };
        localStorage.removeItem(key);
        if (!draft.text.trim() || !Number.isFinite(draft.at) || expired(draft)) continue;
        if (unstored.has(prefix + itemId) || localStorage.getItem(prefix + itemId) !== null) continue;
        saveItemDraft(session, itemId, draft.text, { now: draft.at });
        if (!unstored.has(prefix + itemId)) continue;
        try {
            localStorage.setItem(key, raw);
            heldOld.set(prefix + itemId, key);
        } catch {
            // Kept until the page goes.
        }
    }
}

function parseDraft(raw: string | null): StoredDraft | undefined {
    if (raw === null) return undefined;
    try {
        const parsed: unknown = JSON.parse(raw);
        if (typeof parsed !== "object" || parsed === null) return undefined;
        const { text, at, key } = parsed as Partial<StoredDraft>;
        if (typeof text !== "string" || typeof at !== "number") return undefined;
        return typeof key === "string" ? { text, at, key } : { text, at };
    } catch {
        return undefined;
    }
}

/**
 * The reply last typed on an item and not sent ("" for none, or with storage unavailable), with
 * the id it was sent under if a send of it was started and never seen to finish: sending that
 * same text again must reuse the id, so a reply that did arrive is not posted twice. `at` is when
 * it was typed.
 */
export function readItemDraftEntry(
    session: Session | undefined,
    itemId: string,
): { text: string; key?: string; at?: number } {
    if (!session) return { text: "" };
    const key = draftPrefix(session) + itemId;
    try {
        moveOldDrafts(session);
        const kept = unstored.get(key) ?? parseDraft(localStorage.getItem(key));
        if (!kept || !expired(kept)) return kept ?? { text: "" };
        unstored.delete(key);
        localStorage.removeItem(key);
    } catch {
        return unstored.get(key) ?? { text: "" };
    }
    return { text: "" };
}

/** The reply last typed on an item and not sent, or "" (none, or storage is unavailable). */
export function readItemDraft(session: Session | undefined, itemId: string): string {
    return readItemDraftEntry(session, itemId).text;
}

/**
 * Forgets an item's kept reply once it has been sent, but only if it is still the text that was
 * sent: a send that finishes late must not take away something typed since, even the same words
 * (`at` is when the text that was sent was typed).
 */
export function clearItemDraftIfSent(session: Session | undefined, itemId: string, sent: string, at?: number): void {
    if (!session) return;
    const kept = readItemDraftEntry(session, itemId);
    if (kept.text.trim() === sent.trim()) {
        if (at !== undefined && kept.at !== at) return;
        saveItemDraft(session, itemId, "");
    }
    // A reply box opened since (on the same item, showing the text that went) is told, so it does not
    // go on offering a reply that has already gone; even when another tab has kept something newer.
    window.dispatchEvent(
        new CustomEvent<ItemDraftSent>(ITEM_DRAFT_SENT, {
            detail: { scope: draftPrefix(session), itemId, text: sent.trim() },
        }),
    );
}

/** Fired on the window when an item's reply has been sent. */
export const ITEM_DRAFT_SENT = "matron:item-draft-sent";
export interface ItemDraftSent {
    /** The account it was typed under (draftPrefix): another one can have the same shared item open. */
    scope: string;
    itemId: string;
    text: string;
}

/**
 * Keeps the reply being typed on an item; an empty one (sent, or cleared) is forgotten. With
 * storage full or unavailable, or a text too long for it, the text is kept until the page goes.
 */
export function saveItemDraft(
    session: Session | undefined,
    itemId: string,
    text: string,
    extra: { now?: number; key?: string } = {},
): void {
    const { now = Date.now(), key } = extra;
    if (!session) return;
    const prefix = draftPrefix(session);
    const stored: StoredDraft = key ? { text, at: now, key } : { text, at: now };
    unstored.delete(prefix + itemId);
    try {
        const old = heldOld.get(prefix + itemId);
        if (old !== undefined) {
            localStorage.removeItem(old);
            heldOld.delete(prefix + itemId);
        }
        if (text.trim() === "" || utf8Length(text) > MAX_ITEM_DRAFT_BYTES) {
            if (text.trim()) unstored.set(prefix + itemId, stored);
            localStorage.removeItem(prefix + itemId);
            return;
        }
        try {
            localStorage.setItem(prefix + itemId, JSON.stringify(stored));
        } catch {
            unstored.set(prefix + itemId, stored);
            // What is stored is older than what was typed: it must not come back after a reload.
            localStorage.removeItem(prefix + itemId);
            return;
        }
        const kept: { key: string; at: number }[] = [];
        for (let index = 0; index < localStorage.length; index += 1) {
            const key = localStorage.key(index);
            if (key?.startsWith(prefix)) kept.push({ key, at: parseDraft(localStorage.getItem(key))?.at ?? 0 });
        }
        if (kept.length <= MAX_ITEM_DRAFTS) return;
        kept.sort((a, b) => a.at - b.at);
        for (const { key } of kept.slice(0, kept.length - MAX_ITEM_DRAFTS)) localStorage.removeItem(key);
    } catch {
        // Storage unavailable. An empty draft is held too: the stored one could not be removed.
        unstored.set(prefix + itemId, stored);
    }
}

/** How long ago something was loaded, for "Showing what was loaded <this> ago". */
export function loadedAgo(loadedAt: number, now = Date.now()): string {
    const minutes = Math.floor(Math.max(0, now - loadedAt) / 60_000);
    if (minutes < 1) return "less than a minute";
    if (minutes < 60) return minutes === 1 ? "1 minute" : `${minutes} minutes`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return hours === 1 ? "1 hour" : `${hours} hours`;
    const days = Math.floor(hours / 24);
    return days === 1 ? "1 day" : `${days} days`;
}
