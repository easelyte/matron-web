/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { JournalApiError } from "../../api";
import type { MatronJournalClient } from "../../client";
import type { Session } from "../../types";
import type { Sent } from "./editor/sitting";
import type { Asked } from "./editor/versions";
import { receivedPath, shareApi } from "./share-api";
import { withTitle } from "./title";
import { recordShareEnd, shareRevision, watchSharing } from "./share-view";

export interface EditDraft {
    base: string | number;
    markdown: string;
    share?: string;
    mutation?: string;
    previous?: string[];
    clean?: boolean;
    /** The text it started from, where it was typed into the page itself. The page takes it up again. */
    from?: string;
    /** The title typed with it, and the one it had. */
    title?: string;
    fromTitle?: string;
    /** What nobody chose between yet, with the other version. */
    asked?: Asked;
    /** A save nobody answered: the server may have it. */
    sent?: Sent;
    at: number;
}

type Drafts = Record<string, Record<string, EditDraft>>;
const storageKey = "matron.doc-edits";
const watchers = new WeakSet<Session>();
const open = new Set<string>();
const lockPrefix = storageKey + ":";
let pending: Promise<unknown> = Promise.resolve();

function drafts(account: Session): Drafts {
    try {
        const saved = JSON.parse(localStorage.getItem(storageKey) ?? "null");
        if (
            saved?.server === account.serverUrl &&
            saved?.user === account.userId &&
            saved?.device === account.deviceId
        ) {
            const entries = saved.drafts ?? {};
            // Before each editor had its own ID, a path held a single draft.
            for (const [path, entry] of Object.entries(entries) as [
                string,
                Omit<EditDraft, "previous"> & { previous?: string },
            ][]) {
                if (typeof entry.markdown !== "string") continue;
                const { previous, share, ...draft } = entry;
                entries[path] = {
                    [path]: {
                        ...draft,
                        at: 0,
                        share: share && path === receivedPath(share) ? share : undefined,
                        previous: previous === undefined ? undefined : [previous],
                    },
                };
            }
            return entries;
        }
    } catch {
        // Storage can be unavailable.
    }
    return {};
}

const sorted = (entries: Drafts[string] = {}, page?: boolean) =>
    Object.entries(entries)
        .filter(([, draft]) => page === undefined || page === (draft.from !== undefined))
        .sort((a, b) => b[1].at - a[1].at);
/** With `page`, only text typed into the page (true) or only what was written as Markdown (false). */
export const hasEditDraft = (account: Session, path: string, page?: boolean) =>
    sorted(drafts(account)[path], page).length > 0;

/** All words typed into a document here that no server has, for a reader who can no longer open it. */
export const unsentWords = (account: Session, path: string) =>
    sorted(drafts(account)[path])
        .map(([, draft]) => withTitle(draft))
        .join("\n\n---\n\n");

// Serialize changes to the shared storage record. An editor holds a second lock
// for its draft, which the browser releases if the tab closes or reloads.
async function transaction<T>(change: () => T | Promise<T>): Promise<T> {
    if (navigator.locks) return await navigator.locks.request(storageKey, change);
    const next = pending.then(change);
    pending = next.catch(() => undefined);
    return next;
}

async function activeDrafts() {
    const held = (await navigator.locks?.query())?.held ?? [];
    return new Set([
        ...open,
        ...held.flatMap(({ name }) => (name?.startsWith(lockPrefix) ? [name.slice(lockPrefix.length)] : [])),
    ]);
}

export function openEditDraft(
    client: MatronJournalClient,
    account: Session,
    path: string,
    preferred?: string,
    page?: boolean,
) {
    return transaction(async () => {
        const active = await activeDrafts();
        const available = sorted(drafts(account)[path], page);
        const [source, draft] =
            available.find(([id]) => id === preferred) ??
            available.find(([id]) => !active.has(id)) ??
            available[0] ??
            [];
        // Starting from another open editor's text makes a separate draft.
        const id = source && !active.has(source) ? source : crypto.randomUUID();
        open.add(id);
        let releaseLock: (() => void) | undefined;
        if (navigator.locks) {
            await new Promise<void>((ready) => {
                void navigator.locks
                    .request(
                        lockPrefix + id,
                        () =>
                            new Promise<void>((release) => {
                                releaseLock = release;
                                ready();
                            }),
                    )
                    .catch(ready);
            });
        }
        return {
            id,
            source,
            draft,
            available,
            release() {
                open.delete(id);
                releaseLock?.();
                void changeDrafts(client, account, path, () => undefined);
            },
        };
    });
}

/** Whether the device took them. */
function store(account: Session, entries: Drafts): boolean {
    try {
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
        return true;
    } catch {
        // The editor still has the text in memory, and has to say that nothing else does.
        return false;
    }
}

function changeDrafts(
    client: MatronJournalClient,
    account: Session,
    path: string,
    change: (versions: Drafts[string]) => void,
) {
    return transaction(async () => {
        const active = await activeDrafts();
        if (client.getSnapshot().session !== account) return true;
        const entries = drafts(account);
        const versions = entries[path] ?? {};
        change(versions);
        for (const [older] of sorted(versions).slice(5)) {
            if (!active.has(older)) delete versions[older];
        }
        if (Object.keys(versions).length) entries[path] = versions;
        else delete entries[path];
        return store(account, entries);
    });
}

export const dropEditDrafts = (client: MatronJournalClient, account: Session, path: string) =>
    changeDrafts(client, account, path, (versions) => {
        for (const id of Object.keys(versions)) delete versions[id];
    });

/** Whether the device holds it now. */
export function writeEditDraft(
    client: MatronJournalClient,
    account: Session,
    path: string,
    id: string,
    value?: EditDraft,
) {
    return changeDrafts(client, account, path, (versions) => {
        if (value) {
            if (!editShareEnded(account, value.share)) versions[id] = value;
        } else delete versions[id];
    });
}

export function watchEditDrafts(client: MatronJournalClient) {
    const { session, docsEditEnabled } = client.getSnapshot();
    if (!session || !docsEditEnabled || watchers.has(session)) return;
    const account = session;
    watchers.add(account);
    const api = shareApi(account);
    let read: AbortController | undefined;
    function ended(share: string) {
        void transaction(() => {
            if (client.getSnapshot().session !== account) return;
            const entries = drafts(account);
            delete entries[receivedPath(share)];
            store(account, entries);
        });
    }
    function verify() {
        read?.abort();
        const signal = (read = new AbortController()).signal;
        for (const [path, versions] of Object.entries(drafts(account))) {
            const share = Object.values(versions)[0]?.share;
            if (!share || path !== receivedPath(share)) continue;
            if (editShareEnded(account, share)) {
                ended(share);
                continue;
            }
            void api(path, { signal }).catch((error: unknown) => {
                if (!signal.aborted && error instanceof JournalApiError && error.status === 404)
                    recordShareEnd(account, share);
            });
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
