/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { docPath, shareApi } from "./doc-request";
import type { Anchor } from "./share-anchor";

export interface Comment {
    id: string;
    author: "owner" | "recipient";
    mine: boolean;
    text: string | null;
    created_at: number;
}

export interface Thread {
    id: string;
    state: "open" | "resolved";
    author: Comment["author"];
    anchor: Anchor;
    comments: Comment[];
}

export type ShareRole = "comment" | "edit";

export interface SharedSummary {
    share_id: string;
    revision: number;
    title: string;
    version: number;
    updated_at: number;
    owner_label: string;
    role?: ShareRole;
    /** Null when the owner's journal is too old to say. */
    last_by?: "owner" | "owner_agent" | "you" | "your_agent" | "other" | null;
}

export interface Received extends SharedSummary {
    base?: string;
    editable?: boolean;
    /** The owner's server joins one person's saves in a row into one version. */
    joins_saves?: boolean;
    markdown: string;
    threads: Thread[];
}

export interface OwnerSharing {
    title: string;
    markdown: string;
    version: number;
    updated_at: number;
    share: { share_id: string; contact_id: string; revision: number; recipient_label: string; role?: ShareRole } | null;
    thread_share_id: string | null;
    revision: number | null;
    threads: Thread[];
    archives: { share_id: string; ended_at: number; revision: number }[];
}

export interface ShareCard {
    id: string;
    share_id: string;
    doc_id?: string;
    /** None on the card for a document that was just shared. */
    thread_id?: string;
    /** What the card tells: a comment, unless the journal says the document itself is new. */
    kind?: "comment" | "shared";
    role?: ShareRole;
    title: string;
    alert_revision: number;
    unread: boolean;
}

export const sharedRoot = "/docs/shared-with-me";
export const cardsRoot = "/docs/share-cards";
export const receivedPath = (id: string) => sharedRoot + "/" + encodeURIComponent(id);

export { docPath, shareApi };
export type ShareApi = ReturnType<typeof shareApi>;
