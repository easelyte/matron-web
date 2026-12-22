/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import type { Session } from "./types";
import { utf8Length } from "./types";

export const MAX_DRAFT_BYTES = 64 * 1024;
export const MAX_DRAFT_ENTRIES = 50;
const ITEM_DRAFT_TTL = 14 * 24 * 60 * 60 * 1000;

export interface DraftStore {
    read(convoId: string): { text: string; ok: boolean };
    setDraft(convoId: string, text: string): void;
    persist(convoId: string): void;
    clear(convoId: string): void;
    clearSent(convoId: string, text: string): void;
    subscribeToClear(convoId: string, listener: (sentText?: string) => void): () => void;
    durability(convoId: string): "ok" | "non-durable";
}

const NOOP: DraftStore = {
    read: () => ({ text: "", ok: true }),
    setDraft: () => undefined,
    persist: () => undefined,
    clear: () => undefined,
    clearSent: () => undefined,
    subscribeToClear: () => () => undefined,
    durability: () => "ok",
};

const stores = new WeakMap<Session, DraftStore>();

export function composerDraftStore(session: Session | undefined): DraftStore {
    if (!session) return NOOP;
    let store = stores.get(session);
    if (!store) {
        store = makeDraftStore(session);
        stores.set(session, store);
    }
    return store;
}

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

export function makeDraftStore(session: Session | undefined): DraftStore {
    if (!session) return NOOP;
    const namespace = `${encodeURIComponent(session.serverUrl)}:${session.userId}`;
    const legacyKey = `matron:draft:v1:${namespace}`;
    const prefix = `matron:draft:v2:${namespace}:`;
    const itemPrefix = `${prefix}item:`;
    const oldItemPrefix = `${prefix}${encodeURIComponent("item:")}`;
    const isItem = (convoId: string): boolean => convoId.startsWith("item:");
    const textKey = (convoId: string): string => `${prefix}${encodeURIComponent(convoId)}`;
    const perKey = (convoId: string): string =>
        isItem(convoId) ? `${itemPrefix}${encodeURIComponent(convoId.slice("item:".length))}` : textKey(convoId);
    const mem = new Map<string, string>();
    const itemEditedAt = new Map<string, number>();
    const clearListeners = new Map<string, Set<(sentText?: string) => void>>();
    const durabilityByConvo = new Map<string, "ok" | "non-durable">();

    const setDurability = (convoId: string, value: "ok" | "non-durable"): void => {
        durabilityByConvo.set(convoId, value);
    };

    const parseItem = (raw: string | null): { text: string; updatedAt: number } | undefined => {
        if (raw === null) return undefined;
        const split = raw.indexOf("\n");
        const updatedAt = Number(raw.slice(0, split));
        if (split > 0 && Number.isFinite(updatedAt)) return { text: raw.slice(split + 1), updatedAt };
    };

    const readItem = (key: string): ReturnType<typeof parseItem> => {
        const raw = localStorage.getItem(key);
        const item = parseItem(raw);
        if (item && item.updatedAt > Date.now() - ITEM_DRAFT_TTL) return item;
        if (raw !== null) localStorage.removeItem(key);
    };

    const migrateItem = (oldKey: string, key: string): { text: string; updatedAt: number } | undefined => {
        const text = localStorage.getItem(oldKey);
        if (text !== null) {
            if (localStorage.getItem(key) === null) {
                // Older item drafts have no timestamp. Give them one retention window from discovery.
                localStorage.setItem(key, `${Date.now()}\n${text}`);
            }
            localStorage.removeItem(oldKey);
        }
        return readItem(key);
    };

    const makeRoom = (target: string): boolean => {
        const keys: string[] = [];
        for (let index = 0; index < localStorage.length; index += 1) {
            const key = localStorage.key(index);
            if (key?.startsWith(prefix)) keys.push(key);
        }
        const items = new Map<string, number>();
        let chats = 0;
        // Migrate old item keys before inspecting the timestamped keys, so a stale copy cannot
        // be restored after the timestamped draft expires.
        for (const key of keys.filter((key) => key.startsWith(oldItemPrefix))) {
            const next = `${itemPrefix}${key.slice(oldItemPrefix.length)}`;
            const item = migrateItem(key, next);
            if (item) items.set(next, item.updatedAt);
        }
        for (const key of keys) {
            if (key.startsWith(itemPrefix)) {
                const item = readItem(key);
                if (item) items.set(key, item.updatedAt);
            } else if (!key.startsWith(oldItemPrefix)) {
                chats += 1;
            }
        }
        if (localStorage.getItem(target) !== null) return true;
        const toEvict = chats + items.size - MAX_DRAFT_ENTRIES + 1;
        if (toEvict > items.size) return false;
        if (toEvict > 0) {
            const oldest = [...items].sort((a, b) => a[1] - b[1]).slice(0, toEvict);
            for (const [key] of oldest) localStorage.removeItem(key);
        }
        return true;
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

    const deleteEverywhere = (convoId: string): void => {
        mem.delete(convoId);
        itemEditedAt.delete(convoId);
        try {
            // Purge v1 first to minimize stale fallback after a partial failure.
            purgeLegacyEntry(convoId);
            if (isItem(convoId)) localStorage.removeItem(textKey(convoId));
            localStorage.removeItem(perKey(convoId));
            setDurability(convoId, "ok");
        } catch {
            // Storage removal failed: keep an in-memory empty tombstone so read() returns "" (mem-first)
            // instead of resurrecting the stale durable copy in-session (e.g. reloadDraft after a send).
            // The reload-after-tab-death resurrect remains the documented accepted edge (needs storage).
            mem.set(convoId, "");
            console.warn("matron: draft clear failed (storage full/unavailable)");
            setDurability(convoId, "non-durable");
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
                localStorage.setItem(target, isItem(convoId) ? `${Date.now()}\n${text}` : text);
                if (localStorage.getItem(target) === null) {
                    allDurable = false;
                    setDurability(convoId, "non-durable");
                    continue;
                }
            } catch {
                allDurable = false;
                setDurability(convoId, "non-durable");
            }
        }

        if (!allDurable) return;
        try {
            localStorage.removeItem(legacyKey);
        } catch {
            for (const [convoId] of entries) setDurability(convoId, "non-durable");
            console.warn("matron: draft migration cleanup failed (storage unavailable)");
        }
    };

    migrateLegacy();

    return {
        read(convoId) {
            const editedAt = itemEditedAt.get(convoId);
            if (editedAt !== undefined && editedAt <= Date.now() - ITEM_DRAFT_TTL) {
                mem.delete(convoId);
                itemEditedAt.delete(convoId);
            }
            if (mem.has(convoId)) return { text: mem.get(convoId)!, ok: true };
            try {
                if (isItem(convoId)) {
                    const oldKey = textKey(convoId);
                    try {
                        return { text: migrateItem(oldKey, perKey(convoId))?.text ?? "", ok: true };
                    } catch (error) {
                        const current = parseItem(localStorage.getItem(perKey(convoId)));
                        if (current && current.updatedAt > Date.now() - ITEM_DRAFT_TTL) {
                            return { text: current.text, ok: true };
                        }
                        const legacy = localStorage.getItem(oldKey);
                        if (!current && legacy !== null) return { text: legacy, ok: true };
                        throw error;
                    }
                }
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
            if (isItem(convoId)) itemEditedAt.set(convoId, Date.now());
        },
        persist(convoId) {
            // Only persist a conversation that was actually edited this session. A restored-but-
            // untouched draft is NOT in `mem` (read() is lazy and does not hydrate it), so treating
            // an absent entry as "" would silently delete the saved draft on any flush (blur/navigate/
            // pagehide/unmount) without an edit. No mem entry => nothing to write, and nothing to delete.
            if (!mem.has(convoId)) return;
            const text = mem.get(convoId) ?? "";
            if (text.trim() === "") {
                deleteEverywhere(convoId);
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
                const editedAt = itemEditedAt.get(convoId);
                localStorage.setItem(target, editedAt === undefined ? text : `${editedAt}\n${text}`);
                if (editedAt !== undefined) {
                    mem.delete(convoId);
                    itemEditedAt.delete(convoId);
                }
                setDurability(convoId, "ok");
            } catch {
                console.warn("matron: draft persist failed (storage full/unavailable)");
                setDurability(convoId, "non-durable");
            }
        },
        clear(convoId) {
            deleteEverywhere(convoId);
            clearListeners.get(convoId)?.forEach((listener) => listener());
        },
        clearSent(convoId, text) {
            if (mem.get(convoId) === text) {
                mem.delete(convoId);
                itemEditedAt.delete(convoId);
            }
            try {
                const key = perKey(convoId);
                if (isItem(convoId)) {
                    const oldKey = textKey(convoId);
                    if (localStorage.getItem(oldKey) === text) localStorage.removeItem(oldKey);
                    if (parseItem(localStorage.getItem(key))?.text === text) localStorage.removeItem(key);
                } else {
                    purgeLegacyEntry(convoId, text);
                    if (localStorage.getItem(key) === text) localStorage.removeItem(key);
                }
                setDurability(convoId, "ok");
            } catch {
                console.warn("matron: sent draft clear failed (storage unavailable)");
                setDurability(convoId, "non-durable");
            }
            clearListeners.get(convoId)?.forEach((listener) => listener(text));
        },
        subscribeToClear(convoId, listener) {
            const listeners = clearListeners.get(convoId) ?? new Set();
            clearListeners.set(convoId, listeners);
            listeners.add(listener);
            return () => {
                listeners.delete(listener);
                if (listeners.size === 0) clearListeners.delete(convoId);
            };
        },
        durability(convoId) {
            return durabilityByConvo.get(convoId) ?? "ok";
        },
    };
}
