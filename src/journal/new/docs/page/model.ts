/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { YOUR_AGENT } from "../../../agent-name";
import { relativeAge } from "../../chats/model";
import type { TrackerViewState } from "../../../types";
import type { ShareRole, SharedSummary } from "../share-api";

/** A document of the reader's own, as the journal's list of all of them gives it. */
export interface OwnDocument {
    doc_id: string;
    title: string;
    updated_at: number;
    /** Who made the last version: "You", an agent's name or a contact's. */
    by_name: string;
    /** The chat it came from; none when that chat is gone. */
    convo_id?: string | null;
    share?: { recipient_label: string; role?: ShareRole } | null;
    /** It has been sent to Google Docs; the copy there outlives it. */
    google?: boolean;
    /** Who can still open that copy. */
    google_people?: string[];
    comments?: number;
    version?: number;
    /** The mission it belongs to, and the project; null for none. */
    mission?: { num: number; title: string } | null;
    project?: { num: number; title: string } | null;
}

export type DocsTab = "all" | "with-you" | "by-you";

export interface DocsRow {
    key: string;
    title: string;
    updatedAt: number;
    /** "Priya · 12m"; the age alone where the other journal doesn't say who. */
    changed: string;
    /** "From Priya" or "Shared with Priya"; none for a document only the reader has. */
    share?: string;
    /** Its mission; without one its project, or else its chat. */
    partOf?: { kind: keyof DocOrigin; name: string };
    /** What the search looks in: the title, the mission's name and the project's. */
    find: string;
    tab: Exclude<DocsTab, "all"> | null;
    doc: NonNullable<TrackerViewState["selectedDoc"]>;
    ownerName?: string;
    chatId?: string;
    /** What it belongs to, each a place to go to. Nothing for a document shared with the reader. */
    from: DocOrigin;
    /** Who else has it: "With Priya", or "From Priya". */
    who?: string;
    /** A document of the reader's own, which they can delete. */
    own?: OwnDocument;
}

export interface Place {
    name: string;
    open: () => void;
}

export interface DocOrigin {
    chat?: Place;
    mission?: Place;
    project?: Place;
}

/** The opening of chats, missions and projects, and the chats' names. */
export interface Places {
    chatName: (id: string) => string | undefined;
    chat: (id: string) => void;
    mission: (num: number) => void;
    project: (num: number) => void;
}

function originOf(doc: OwnDocument, places: Places): DocOrigin {
    const { convo_id, mission, project } = doc;
    const chat = convo_id ? places.chatName(convo_id) : undefined;
    return {
        ...(chat && convo_id && { chat: { name: chat, open: () => places.chat(convo_id) } }),
        ...(mission && { mission: { name: mission.title, open: () => places.mission(mission.num) } }),
        ...(project && { project: { name: project.title, open: () => places.project(project.num) } }),
    };
}

function nearest(from: DocOrigin): DocsRow["partOf"] {
    const kind = (["mission", "project", "chat"] as const).find((kind) => from[kind]);
    return kind && { kind, name: from[kind]!.name };
}

/** A document that can still be brought back. */
export interface DeletedDocument {
    doc_id: string;
    title: string;
    deleted_at: number;
}

export type DocsSort = "name" | "changed" | "chat" | "mission" | "project" | "who";

const SORTED: Record<DocsSort, (row: DocsRow) => string | number | undefined> = {
    name: (row) => row.title,
    changed: (row) => row.updatedAt,
    chat: (row) => row.from.chat?.name,
    mission: (row) => row.from.mission?.name,
    project: (row) => row.from.project?.name,
    who: (row) => row.who,
};

/** Rows with nothing in the column come last, whichever way it is sorted. */
export function sortRows(rows: readonly DocsRow[], by: DocsSort, down: boolean): DocsRow[] {
    const value = SORTED[by];
    return [...rows].sort((a, b) => {
        const [x, y] = [value(a), value(b)];
        if (x === undefined || y === undefined) return x === y ? 0 : x === undefined ? 1 : -1;
        const order = typeof x === "number" ? x - (y as number) : x.localeCompare(y as string);
        return down ? -order : order;
    });
}

function lastBy(share: SharedSummary): string | undefined {
    switch (share.last_by) {
        case "owner":
            return share.owner_label;
        case "owner_agent":
            return `${share.owner_label}'s agent`;
        case "you":
            return "You";
        case "your_agent":
            return YOUR_AGENT;
        default:
            return undefined;
    }
}

const changed = (who: string | undefined, at: number, now: number): string =>
    [who, relativeAge(now - at)].filter(Boolean).join(" · ");

const findable = (...names: (string | undefined)[]): string => names.join("\n").toLowerCase();

/** One list from the reader's own documents and those shared with them, newest change first. */
export function docsRows(
    own: Iterable<OwnDocument>,
    received: Iterable<SharedSummary>,
    now: number,
    places: Places,
): DocsRow[] {
    const rows: DocsRow[] = [];
    // A document that changed while the pages were read can be on two of them.
    for (const doc of new Map([...own].map((doc) => [doc.doc_id, doc])).values()) {
        const from = originOf(doc, places);
        rows.push({
            key: doc.doc_id,
            title: doc.title,
            updatedAt: doc.updated_at,
            changed: changed(doc.by_name, doc.updated_at, now),
            share: doc.share ? `Shared with ${doc.share.recipient_label}` : undefined,
            partOf: nearest(from),
            find: findable(doc.title, doc.mission?.title, doc.project?.title, from.chat?.name),
            from,
            who: doc.share ? `With ${doc.share.recipient_label}` : undefined,
            own: doc,
            tab: doc.share ? "by-you" : null,
            doc: { id: doc.doc_id },
            chatId: doc.convo_id ?? undefined,
        });
    }
    for (const share of received)
        rows.push({
            key: share.share_id,
            title: share.title,
            find: findable(share.title),
            updatedAt: share.updated_at,
            changed: changed(lastBy(share), share.updated_at, now),
            share: `From ${share.owner_label}`,
            tab: "with-you",
            doc: { id: share.share_id, shared: true },
            ownerName: share.owner_label,
            from: {},
            who: `From ${share.owner_label}`,
        });
    return rows.sort((a, b) => b.updatedAt - a.updatedAt);
}
