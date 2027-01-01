/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { JournalApiError } from "../../api";
import type { MatronJournalClient } from "../../client";
import type { Session } from "../../types";
import type { Anchor } from "./share-anchor";
import type { OwnerSharing, ShareApi } from "./share-api";
import { watchSharing } from "./share-view";
import { shareWriteFailure } from "./share-write";

export type Passage = {
    key: string;
    anchor: Anchor;
    version: number;
    /** Saves them where they are typed in. The version that has them, 0 if unknown; nothing where that failed, `gone` where they are. */
    holds?: (find: () => Range | undefined) => Promise<number | "gone" | undefined>;
};
type Post = (signal: AbortSignal) => Promise<{ thread_id: string }>;
type Draft = {
    text: string;
    passage?: Passage;
    busy?: AbortController;
    error?: string;
    retry?: Post;
    stale?: boolean;
    missing?: boolean;
};
export type DraftUpdate = { key?: string; threadId?: string; refresh?: boolean; paused?: boolean };

const accounts = new WeakMap<Session, Map<string, ShareDrafts>>();

export function draftsFor(
    client: MatronJournalClient,
    account: Session,
    shareId: string,
    api: ShareApi,
    path: string,
    received: boolean,
) {
    let shares = accounts.get(account);
    if (!shares) accounts.set(account, (shares = new Map()));
    let drafts = shares.get(shareId);
    if (!drafts) {
        const release = () => {
            if (shares.get(shareId) === drafts) shares.delete(shareId);
        };
        drafts = new ShareDrafts(client, account, shareId, api, path, received, release);
        shares.set(shareId, drafts);
    }
    return drafts;
}

export function clearShareDrafts(account: Session, shareId: string) {
    accounts.get(account)?.get(shareId)?.clear();
}

class ShareDrafts {
    readonly entries = new Map<string, Draft>();
    private listeners = new Set<(update: DraftUpdate) => void>();
    private stop?: () => void;
    private read?: AbortController;

    constructor(
        private client: MatronJournalClient,
        private account: Session,
        private shareId: string,
        private api: ShareApi,
        private path: string,
        private received: boolean,
        private release: () => void,
    ) {}

    subscribe(listener: (update: DraftUpdate) => void) {
        this.listeners.add(listener);
        return () => {
            this.listeners.delete(listener);
            this.releaseIfEmpty();
        };
    }

    private publish(update: DraftUpdate = {}) {
        if (this.entries.size === 0) {
            this.stop?.();
            this.stop = undefined;
            this.read?.abort();
            this.releaseIfEmpty();
        }
        this.listeners.forEach((listener) => listener(update));
    }

    private releaseIfEmpty() {
        // React may detach and reattach the subscriber in the same commit.
        queueMicrotask(() => {
            if (!this.entries.size && !this.listeners.size) this.release();
        });
    }

    private verify() {
        if (this.read || this.listeners.size || !this.entries.size) return;
        const request = new AbortController();
        const { signal } = request;
        this.read = request;
        void this.api<OwnerSharing>(this.path, { signal })
            .then(
                (value) => {
                    if (!signal.aborted && !this.received && value.share?.share_id !== this.shareId) this.clear();
                },
                (error: unknown) => {
                    if (!signal.aborted && error instanceof JournalApiError && [404, 423].includes(error.status))
                        this.clear();
                },
            )
            .finally(() => {
                this.read = undefined;
            });
    }

    private watch() {
        this.stop = watchSharing(
            this.client,
            this.account,
            (frame) => {
                if (frame?.op === "ended" && frame.share_id === this.shareId) this.clear();
                if (!frame || frame.op === "refresh") this.verify();
            },
            () => this.clear(),
        );
    }

    clear(update?: DraftUpdate) {
        for (const draft of this.entries.values()) draft.busy?.abort();
        this.entries.clear();
        this.publish(update);
    }

    edit(key: string, text: string, passage?: Passage) {
        if (this.entries.get(key)?.busy) return;
        if (text) {
            this.entries.set(key, { text, passage });
            if (!this.stop) this.watch();
        } else this.entries.delete(key);
        this.publish();
    }

    reselect(passage: Passage) {
        if (this.entries.has(passage.key)) return;
        const previous = [...this.entries].reverse().find(([, draft]) => draft.stale && draft.passage);
        if (!previous) return;
        const [key, draft] = previous;
        this.entries.delete(key);
        this.edit(passage.key, draft.text, passage);
    }

    async send(key: string, peer: string, post?: Post) {
        const draft = this.entries.get(key);
        const write = post ?? draft?.retry;
        if (!draft || draft.busy || !write) return;
        const busy = new AbortController();
        const { text, passage } = draft;
        this.entries.set(key, { text, passage, busy });
        this.publish();
        try {
            const result = await write(busy.signal);
            if (busy.signal.aborted) return;
            this.entries.delete(key);
            this.publish({ key, threadId: result.thread_id, refresh: true });
        } catch (failure) {
            if (busy.signal.aborted) return;
            const { status, error, retry, stale } = shareWriteFailure(failure, peer);
            if (status === 423) return this.clear({ paused: true });
            this.entries.set(key, {
                text,
                passage,
                error,
                stale,
                retry: retry ? write : undefined,
                missing: status === 404 && !passage,
            });
            this.publish({ refresh: status === 404 || stale });
            if (status === 404) this.verify();
        }
    }
}
