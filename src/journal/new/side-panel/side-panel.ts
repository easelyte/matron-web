/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * One rule for the side panels beside a chat (Tasks & decisions, a subagent, a file preview, an
 * item preview):
 *
 * - One panel at a time: opening one replaces the one that is open.
 * - One width, 320 to 520 (380 to start), dragged on the panel's left edge. A narrow window may
 *   show it narrower, or over the chat, without changing the width kept.
 * - The same X in the same place, and Esc closes the panel unless something under the focus uses
 *   Esc itself (escapeClosesSidePanel).
 * - Per chat, whether a panel was open, which one, and its width are kept in this browser
 *   (localStorage, the last SIDE_PANEL_MEMORY_LIMIT chats, per account). A chat with no record of
 *   its own opens a panel at the width used last. A chat arriving on a desktop brings back Tasks,
 *   its subagent or its file, if still there (FilePreviewRoot); an item preview keeps only its width.
 *
 * Phones keep their sheets and pages: the width does not apply to them.
 */

import { sidePanelSession } from "./use-chat-side-panel";

export const SIDE_PANEL_MIN = 320;
export const SIDE_PANEL_MAX = 520;
export const SIDE_PANEL_DEFAULT = 380;
/** Chats whose panel is remembered; the least recently used one is forgotten first. */
export const SIDE_PANEL_MEMORY_LIMIT = 50;

/** A width the user chose, kept between the rule's limits. */
export function clampSidePanelWidth(width: number): number {
    if (!Number.isFinite(width)) return SIDE_PANEL_DEFAULT;
    return Math.round(Math.min(SIDE_PANEL_MAX, Math.max(SIDE_PANEL_MIN, width)));
}

/** A file shown in the preview, enough to show it again. */
export type SidePanelFile =
    | { kind: "blob"; blobRef: string; name: string; mime: string; size: number; download?: boolean; card?: boolean }
    | { kind: "path"; path: string };

/** The panel open beside a chat, enough to open it again. */
export type SidePanelOpen =
    { panel: "tasks" } | { panel: "subagent"; childId: string } | { panel: "file"; file: SidePanelFile };

export interface SidePanelRecord {
    open?: SidePanelOpen;
    width?: number;
}

interface Stored {
    /** The width used last, for a chat with none of its own. */
    width?: number;
    /** Least recently used first. */
    chats: [string, SidePanelRecord][];
}

const STORAGE_ID = "matron-side-panels";

function storageKey(): string {
    const session = sidePanelSession();
    return session ? `${STORAGE_ID}:${encodeURIComponent(session.serverUrl)}:${session.userId}` : STORAGE_ID;
}

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json => !!value && typeof value === "object" && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === "string" && value.length > 0;
const isWidth = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const isFlag = (value: unknown): boolean => value === undefined || typeof value === "boolean";

function parseFile(value: unknown): SidePanelFile | undefined {
    if (!isObject(value)) return undefined;
    if (value.kind === "path") return isText(value.path) ? { kind: "path", path: value.path } : undefined;
    const { blobRef, name, mime, size, download, card } = value;
    if (value.kind !== "blob" || !isText(blobRef) || !isText(name) || typeof mime !== "string") return undefined;
    if (!isWidth(size) || size < 0 || !isFlag(download) || !isFlag(card)) return undefined;
    return {
        kind: "blob",
        blobRef,
        name,
        mime,
        size,
        ...(download ? { download: true } : {}),
        ...(card ? { card: true } : {}),
    };
}

function parseOpen(value: unknown): SidePanelOpen | undefined {
    if (!isObject(value)) return undefined;
    if (value.panel === "tasks") return { panel: "tasks" };
    if (value.panel === "subagent")
        return isText(value.childId) ? { panel: "subagent", childId: value.childId } : undefined;
    if (value.panel === "file") {
        const file = parseFile(value.file);
        return file && { panel: "file", file };
    }
    return undefined;
}

/** Only what has the right shape is kept: a damaged record loses its panel, or starts over. */
function parse(raw: string | null): Stored {
    let value: unknown;
    try {
        value = JSON.parse(raw ?? "null");
    } catch {
        return { chats: [] };
    }
    if (!isObject(value) || !Array.isArray(value.chats)) return { chats: [] };
    const chats: [string, SidePanelRecord][] = [];
    for (const entry of value.chats) {
        if (!Array.isArray(entry) || !isText(entry[0]) || !isObject(entry[1])) continue;
        const open = parseOpen(entry[1].open);
        const width = isWidth(entry[1].width) ? clampSidePanelWidth(entry[1].width) : undefined;
        chats.push([entry[0], { ...(open ? { open } : {}), ...(width === undefined ? {} : { width }) }]);
    }
    return { width: isWidth(value.width) ? clampSidePanelWidth(value.width) : undefined, chats };
}

/**
 * The per-chat panel records. Reads go through a parsed copy (also the only copy where storage is
 * blocked); every change is written through and announced to subscribers.
 */
class SidePanelMemory {
    private key?: string;
    private raw: string | null = null;
    private value: Stored = { chats: [] };
    private listeners = new Set<() => void>();
    private version = 0;

    /**
     * The stored records, read again only when storage holds something else (another tab, a reset).
     * Another account never sees this one's records, even where storage is blocked.
     */
    private load(): Stored {
        const key = storageKey();
        if (key !== this.key) {
            this.key = key;
            this.raw = null;
            this.value = { chats: [] };
            this.version += 1;
        }
        let raw: string | null;
        try {
            raw = localStorage.getItem(key);
        } catch {
            return this.value; // Memory only.
        }
        if (raw !== this.raw) {
            this.raw = raw;
            this.value = parse(raw);
            this.version += 1;
        }
        return this.value;
    }

    private save(next: Stored): void {
        this.value = next;
        this.version += 1;
        try {
            const raw = JSON.stringify(next);
            localStorage.setItem(this.key ?? storageKey(), raw);
            // Only once written: a failed write keeps the change for this page.
            this.raw = raw;
        } catch {
            // The choice still holds for this page.
        }
        for (const listener of this.listeners) listener();
    }

    /** Changes whenever a record does: a snapshot for useSyncExternalStore. */
    revision(): string {
        this.load();
        return `${this.key}#${this.version}`;
    }

    subscribe(listener: () => void): () => void {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }

    get(convoId: string): SidePanelRecord | undefined {
        return this.load().chats.find(([id]) => id === convoId)?.[1];
    }

    /** The width a panel beside `convoId` opens at: its own, else the one used last, else 380. */
    width(convoId?: string): number {
        const stored = this.load();
        const own = convoId ? this.get(convoId)?.width : undefined;
        return clampSidePanelWidth(own ?? stored.width ?? SIDE_PANEL_DEFAULT);
    }

    private put(convoId: string, change: (record: SidePanelRecord) => SidePanelRecord, width?: number): void {
        const stored = this.load();
        const old = this.get(convoId) ?? {};
        const record = change(old);
        const last = stored.chats[stored.chats.length - 1];
        if (
            last?.[0] === convoId &&
            JSON.stringify(record) === JSON.stringify(old) &&
            (width === undefined || width === stored.width)
        )
            return;
        const chats = stored.chats.filter(([id]) => id !== convoId);
        chats.push([convoId, record]);
        this.save({
            width: width ?? stored.width,
            chats: chats.slice(Math.max(0, chats.length - SIDE_PANEL_MEMORY_LIMIT)),
        });
    }

    /** What is open beside `convoId` now (undefined: nothing). */
    setOpen(convoId: string, open: SidePanelOpen | undefined): void {
        this.put(convoId, (record) => ({ ...record, open }));
    }

    /** A width the user chose; undefined goes back to the default. Without a chat, only the last-used width. */
    setWidth(convoId: string | undefined, width: number | undefined): void {
        const value = clampSidePanelWidth(width ?? SIDE_PANEL_DEFAULT);
        if (!convoId) {
            const stored = this.load();
            if (stored.width !== value) this.save({ ...stored, width: value });
            return;
        }
        this.put(convoId, (record) => ({ ...record, width: value }), value);
    }
}

export const sidePanelMemory = new SidePanelMemory();
