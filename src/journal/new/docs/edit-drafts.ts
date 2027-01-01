/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { JournalApiError } from "../../api";
import type { MatronJournalClient } from "../../client";
import type { Session } from "../../types";
import type { Clash } from "./editor/merge";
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

/** An earlier release kept of an open choice only where it is in the save: the rest of it is in `asked`. */
function current(draft: EditDraft): EditDraft {
    const sent = draft.sent as (Sent & { places?: Pick<Clash, "id" | "on" | "held">[] }) | undefined;
    if (!sent || sent.lines) return draft;
    const { places = [], ...save } = sent;
    const lines = (draft.asked?.lines ?? []).map((clash) => ({
        ...clash,
        ...places.find(({ id }) => id === clash.id),
    }));
    return { ...draft, sent: { ...save, lines } };
}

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
                if (typeof entry.markdown !== "string") {
                    for (const [id, draft] of Object.entries(entries[path] as Drafts[string]))
                        entries[path][id] = current(draft);
                    continue;
                }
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

/** A draft as it was read: what it says, and when it was written. */
export interface Unsent {
    id: string;
    at: number;
    words: string;
}
const between = "\n\n---\n\n";
const unsent = ([id, draft]: [string, EditDraft]): Unsent => ({
    id,
    at: draft.at,
    words: [...(draft.clean ? [] : [withTitle(draft)]), ...(draft.previous ?? [])].join(between),
});
/** Everything typed into a document here that no server has. */
export const unsentDrafts = (account: Session, path: string): Unsent[] =>
    sorted(drafts(account)[path])
        .map(unsent)
        .filter(({ words }) => words);
/** The same as one text, for a reader who can no longer open the document. */
export const unsentWords = (found: Unsent[]) => found.map(({ words }) => words).join(between);

/**
 * A page's draft for the Markdown window, which knows no open choices: as if from an older text, so that it shows
 * both before it saves anything.
 */
export function asMarkdown({ from: _, fromTitle, sent: __, asked, ...draft }: EditDraft): EditDraft {
    if (asked) draft.base = typeof draft.base === "number" ? 0 : "";
    return { ...draft, title: draft.title === fromTitle ? undefined : draft.title };
}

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

/** Keeps other windows from taking a draft for one that nobody has open. Gives the way to let it go. */
async function hold(id: string): Promise<() => void> {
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
    return () => {
        open.delete(id);
        releaseLock?.();
    };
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
        const held = [await hold(id)];
        return {
            id,
            source,
            draft,
            available,
            /** A draft beside this one, for what may not replace it. */
            async another() {
                const beside = crypto.randomUUID();
                held.push(await hold(beside));
                return beside;
            },
            release() {
                held.forEach((free) => free());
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

/** Removes what the reader has seen, and nothing that was written since. */
export const dropEditDrafts = (client: MatronJournalClient, account: Session, path: string, seen: Unsent[]) =>
    changeDrafts(client, account, path, (versions) => {
        for (const { id, at, words } of seen) {
            const now = versions[id] && unsent([id, versions[id]]);
            if (now?.at === at && now.words === words) delete versions[id];
        }
    });

/** Whether the device holds it now. With `instead` it takes the place of that draft too, in the same step. */
export function writeEditDraft(
    client: MatronJournalClient,
    account: Session,
    path: string,
    id: string,
    value?: EditDraft,
    instead?: string,
) {
    return changeDrafts(client, account, path, (versions) => {
        if (instead) delete versions[instead];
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
