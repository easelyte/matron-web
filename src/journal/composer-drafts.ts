/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import type { Session } from "./types";
import { utf8Length } from "./types";

export const MAX_DRAFT_BYTES = 64 * 1024;
export const MAX_DRAFT_ENTRIES = 50;

export type DraftDurability = "ok" | "non-durable" | "quota";

function storageFailure(error: unknown): DraftDurability {
    return error instanceof DOMException && error.name === "QuotaExceededError" ? "quota" : "non-durable";
}

export interface DraftStore {
    read(convoId: string): { text: string; ok: boolean };
    setDraft(convoId: string, text: string): void;
    persist(convoId: string): void;
    /** With sent text, clear only copies that still match the submitted draft. */
    clear(convoId: string, sentText?: string): void;
    durability(convoId: string): DraftDurability;
    /** Check after persisting pending edits. */
    hasMemoryOnlyDrafts(): boolean;
}

const NOOP: DraftStore = {
    read: () => ({ text: "", ok: true }),
    setDraft: () => undefined,
    persist: () => undefined,
    clear: () => undefined,
    durability: () => "ok",
    hasMemoryOnlyDrafts: () => false,
};

function parseMap(raw: string): Record<string, string> | undefined {
    let parsed: unknown;
    try {
        parsed = JSON.parse(raw);
    } catch {
        return undefined;
    }
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return undefined;
    const out: Record<string, string> = {};
    // Parse-don't-validate per entry: drop a non-string value but keep valid string siblings, so one
    // corrupt/legacy-drifted entry can't hide every other valid draft. Only unparseable JSON or a
    // non-object top level resets the whole map (returns undefined above).
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
        if (typeof value === "string") out[key] = value;
    }
    return out;
}

export const peopleDraftStores = new WeakMap<Session, DraftStore>();

export function makeDraftStore(session: Session | undefined, shareWithPeopleChat = false): DraftStore {
    if (!session) return NOOP;
    const namespace = `${encodeURIComponent(session.serverUrl)}:${session.userId}`;
    const legacyKey = `matron:draft:v1:${namespace}`;
    const prefix = `matron:draft:v2:${namespace}:`;
    const perKey = (convoId: string): string => `${prefix}${encodeURIComponent(convoId)}`;
    const mem = new Map<string, string>();
    const durabilityByConvo = new Map<string, DraftDurability>();

    const setDurability = (convoId: string, value: DraftDurability): void => {
        durabilityByConvo.set(convoId, value);
    };

    // Item reply drafts used to be kept here too, and are not counted: tracker/offline.ts moves them.
    const isOldItemKey = (key: string): boolean => /^item(:|%3A)/.test(key.slice(prefix.length));

    const makeRoom = (target: string): boolean => {
        if (localStorage.getItem(target) !== null) return true;
        let chats = 0;
        for (let index = 0; index < localStorage.length; index += 1) {
            const key = localStorage.key(index);
            if (key?.startsWith(prefix) && !isOldItemKey(key)) chats += 1;
        }
        return chats < MAX_DRAFT_ENTRIES;
    };

    const purgeLegacyEntry = (convoId: string, sentText?: string): void => {
        const raw = localStorage.getItem(legacyKey);
        if (raw === null) return;
        const legacy = parseMap(raw);
        if (legacy === undefined || !(convoId in legacy) || (sentText !== undefined && legacy[convoId] !== sentText)) {
            return;
        }
        delete legacy[convoId];
        if (Object.keys(legacy).length === 0) {
            localStorage.removeItem(legacyKey);
        } else {
            localStorage.setItem(legacyKey, JSON.stringify(legacy));
        }
    };

    const clear = (convoId: string, sentText?: string): void => {
        if (sentText === undefined || mem.get(convoId) === sentText) mem.delete(convoId);
        try {
            // Purge v1 first to minimize stale fallback after a partial failure.
            purgeLegacyEntry(convoId, sentText);
            const key = perKey(convoId);
            if (sentText === undefined || localStorage.getItem(key) === sentText) localStorage.removeItem(key);
            setDurability(convoId, "ok");
        } catch (error) {
            // Storage removal failed: keep an in-memory empty tombstone so read() returns "" (mem-first)
            // instead of resurrecting the stale durable copy in-session (e.g. reloadDraft after a send).
            // The reload-after-tab-death resurrect remains the documented accepted edge (needs storage).
            if (sentText === undefined) mem.set(convoId, "");
            console.warn("matron: draft clear failed");
            setDurability(convoId, storageFailure(error));
        }
    };

    const migrateLegacy = (): void => {
        let raw: string | null;
        try {
            raw = localStorage.getItem(legacyKey);
        } catch {
            console.warn("matron: draft migration failed (storage unavailable)");
            return;
        }
        if (raw === null) return;

        const legacy = parseMap(raw);
        if (legacy === undefined) {
            console.warn("matron: malformed legacy draft store, skipping migration");
            return;
        }

        const entries = Object.entries(legacy);
        let allDurable = true;
        for (const [convoId, text] of entries) {
            try {
                const target = perKey(convoId);
                // v2-precedence: never overwrite an existing v2 value with the stale v1 copy.
                // ACCEPTED ultra-rare edge: the getItem check and the setItem below are not atomic, so a
                // concurrent tab that writes a NEWER v2 value for this convo in the gap could be overwritten.
                // This requires two tabs both active during the ONE-TIME v1->v2 migration window — the same
                // cross-tab-non-atomic class documented for clear/eviction; a per-namespace lock is
                // disproportionate for a one-time migration of unsent drafts.
                if (localStorage.getItem(target) !== null) continue;
                if (utf8Length(text) > MAX_DRAFT_BYTES || !makeRoom(target)) {
                    allDurable = false;
                    setDurability(convoId, "non-durable");
                    continue;
                }
                localStorage.setItem(target, text);
                if (localStorage.getItem(target) === null) {
                    allDurable = false;
                    setDurability(convoId, "non-durable");
                    continue;
                }
            } catch (error) {
                allDurable = false;
                setDurability(convoId, storageFailure(error));
            }
        }

        if (!allDurable) return;
        try {
            localStorage.removeItem(legacyKey);
        } catch (error) {
            for (const [convoId] of entries) setDurability(convoId, storageFailure(error));
            console.warn("matron: draft migration cleanup failed (storage unavailable)");
        }
    };

    migrateLegacy();

    const store: DraftStore = {
        read(convoId) {
            if (mem.has(convoId)) return { text: mem.get(convoId)!, ok: true };
            try {
                const current = localStorage.getItem(perKey(convoId));
                if (current !== null) return { text: current, ok: true };
                const raw = localStorage.getItem(legacyKey);
                const legacy = raw === null ? undefined : parseMap(raw);
                return { text: legacy?.[convoId] ?? "", ok: true };
            } catch {
                console.warn("matron: draft read failed (storage unavailable)");
                return { text: "", ok: false };
            }
        },
        setDraft(convoId, text) {
            mem.set(convoId, text);
        },
        persist(convoId) {
            // Only persist a conversation that was actually edited this session. A restored-but-
            // untouched draft is NOT in `mem` (read() is lazy and does not hydrate it), so treating
            // an absent entry as "" would silently delete the saved draft on any flush (blur/navigate/
            // pagehide/unmount) without an edit. No mem entry => nothing to write, and nothing to delete.
            if (!mem.has(convoId)) return;
            const text = mem.get(convoId) ?? "";
            if (text.trim() === "") {
                clear(convoId);
                return;
            }
            if (utf8Length(text) > MAX_DRAFT_BYTES) {
                setDurability(convoId, "non-durable");
                return;
            }
            try {
                const target = perKey(convoId);
                if (!makeRoom(target)) {
                    setDurability(convoId, "non-durable");
                    return;
                }
                localStorage.setItem(target, text);
                setDurability(convoId, "ok");
            } catch (error) {
                console.warn("matron: draft persist failed");
                setDurability(convoId, storageFailure(error));
            }
        },
        clear,
        durability(convoId) {
            return durabilityByConvo.get(convoId) ?? "ok";
        },
        hasMemoryOnlyDrafts() {
            for (const [convoId, text] of mem) {
                const durability = durabilityByConvo.get(convoId);
                if (durability && durability !== "ok" && text.trim()) return true;
            }
            return false;
        },
    };
    if (shareWithPeopleChat) peopleDraftStores.set(session, store);
    return store;
}
