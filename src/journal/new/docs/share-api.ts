/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { JournalApi } from "../../api";
import type { Session } from "../../types";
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

export interface SharedSummary {
    share_id: string;
    revision: number;
    title: string;
    version: number;
    updated_at: number;
    owner_label: string;
}

export interface Received extends SharedSummary {
    markdown: string;
    threads: Thread[];
}

export interface OwnerSharing {
    title: string;
    markdown: string;
    version: number;
    updated_at: number;
    share: { share_id: string; contact_id: string; revision: number; recipient_label: string } | null;
    thread_share_id: string | null;
    revision: number | null;
    threads: Thread[];
    archives: { share_id: string; ended_at: number; revision: number }[];
    next_cursor: string | null;
}

export interface ShareCard {
    id: string;
    share_id: string;
    doc_id?: string;
    thread_id: string;
    title: string;
    alert_revision: number;
    unread: boolean;
}

export const sharedRoot = "/docs/shared-with-me";
export const cardsRoot = "/docs/share-cards";
export const docPath = (id: string) => "/docs/" + encodeURIComponent(id);
export const receivedPath = (id: string) => sharedRoot + "/" + encodeURIComponent(id);

export function shareApi(account: Session) {
    const api = new JournalApi(account.serverUrl, account.token);
    return async function request<T>(
        path: string,
        { method, body, signal }: { method?: "POST" | "PATCH" | "DELETE"; body?: object; signal?: AbortSignal } = {},
    ): Promise<T> {
        const response = await api.request(path, { method, body, signal, cache: "no-store" });
        return response.status === 204 ? (undefined as T) : JSON.parse(new TextDecoder().decode(response.body));
    };
}

export type ShareApi = ReturnType<typeof shareApi>;
