/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { JournalApiError } from "../../api";
import type { MatronJournalClient } from "../../client";
import type { Session } from "../../types";
import { receivedPath, shareApi, type OwnerSharing } from "./share-api";
import { recordShareEnd, shareRevision, watchSharing } from "./share-view";

export interface EditDraft {
    base: string | number;
    markdown: string;
    share?: string;
    mutation?: string;
    previous?: string;
}

const storageKey = "matron.doc-edits";
const watchers = new WeakSet<Session>();

function drafts(account: Session): Record<string, EditDraft> {
    try {
        const saved = JSON.parse(localStorage.getItem(storageKey) ?? "null");
        if (saved?.server === account.serverUrl && saved?.user === account.userId && saved?.device === account.deviceId)
            return saved.drafts ?? {};
    } catch {
        // Storage can be unavailable.
    }
    return {};
}

export const readEditDraft = (account: Session, path: string): EditDraft | undefined => drafts(account)[path];

export function writeEditDraft(account: Session, path: string, value?: EditDraft) {
    try {
        const entries = drafts(account);
        if (value) entries[path] = value;
        else delete entries[path];
        if (Object.keys(entries).length)
            localStorage.setItem(
                storageKey,
                JSON.stringify({
                    server: account.serverUrl,
                    user: account.userId,
                    device: account.deviceId,
                    drafts: entries,
                }),
            );
        else localStorage.removeItem(storageKey);
    } catch {
        // The editor still keeps the text in memory.
    }
}

export function watchEditDrafts(client: MatronJournalClient) {
    const { session, docsEditEnabled } = client.getSnapshot();
    if (!session || !docsEditEnabled || watchers.has(session)) return;
    const account = session;
    watchers.add(account);
    const api = shareApi(account);
    let read: AbortController | undefined;
    function ended(share: string) {
        for (const [path, draft] of Object.entries(drafts(account)))
            if (draft.share === share) writeEditDraft(account, path);
    }
    function verify() {
        read?.abort();
        const signal = (read = new AbortController()).signal;
        for (const [path, { share }] of Object.entries(drafts(account))) {
            if (!share) continue;
            const received = path === receivedPath(share);
            void api<OwnerSharing>(received ? path : path + "/sharing", { signal }).then(
                (value) => {
                    if (!signal.aborted && !received && value.share?.share_id !== share) recordShareEnd(account, share);
                },
                (error: unknown) => {
                    if (!signal.aborted && error instanceof JournalApiError && error.status === 404)
                        recordShareEnd(account, share);
                },
            );
        }
    }
    const stop = watchSharing(
        client,
        account,
        (frame) => {
            if (frame?.op === "ended") ended(frame.share_id);
            if (!frame || frame.op === "refresh") verify();
        },
        () => {
            read?.abort();
            watchers.delete(account);
            stop();
        },
        undefined,
        undefined,
        (state) => state.docsEditEnabled === true,
    );
    verify();
}

export function editShareEnded(account: Session, share: string | undefined) {
    return !!share && shareRevision(account, share)?.ended === true;
}
