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
    /** Its mission's name, or its project's when it has no mission. */
    partOf?: string;
    /** What the search looks in: the title, the mission's name and the project's. */
    find: string;
    tab: Exclude<DocsTab, "all"> | null;
    doc: NonNullable<TrackerViewState["selectedDoc"]>;
    ownerName?: string;
    chatId?: string;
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
export function docsRows(own: Iterable<OwnDocument>, received: Iterable<SharedSummary>, now: number): DocsRow[] {
    const rows: DocsRow[] = [];
    // A document that changed while the pages were read can be on two of them.
    for (const doc of new Map([...own].map((doc) => [doc.doc_id, doc])).values())
        rows.push({
            key: doc.doc_id,
            title: doc.title,
            updatedAt: doc.updated_at,
            changed: changed(doc.by_name, doc.updated_at, now),
            share: doc.share ? `Shared with ${doc.share.recipient_label}` : undefined,
            partOf: doc.mission?.title || doc.project?.title || undefined,
            find: findable(doc.title, doc.mission?.title, doc.project?.title),
            tab: doc.share ? "by-you" : null,
            doc: { id: doc.doc_id },
            chatId: doc.convo_id ?? undefined,
        });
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
        });
    return rows.sort((a, b) => b.updatedAt - a.updatedAt);
}
