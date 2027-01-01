/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { useLayoutEffect, useMemo, useRef, useState } from "react";
import type { MatronJournalClient } from "../../client";
import type { ClientState, DocsShareFrame, ServerFrame, Session } from "../../types";
import { shareApi, type ShareApi } from "./share-api";
import { ShareRead } from "./share-read";

const revisions = new WeakMap<Session, Map<string, { revision: number; ended: boolean }>>();

type EndFrame = Extract<DocsShareFrame, { share_id: string }>;
const endListeners = new WeakMap<Session, Set<(frame: EndFrame) => void>>();

export function recordShareEnd(account: Session, id: string, docId?: string) {
    const known = shareRevision(account, id);
    if (known?.ended) return;
    const revision = known?.revision ?? 0;
    noteRevision(account, id, revision, true);
    endListeners.get(account)?.forEach((listener) =>
        listener({
            kind: "docs_share",
            op: "ended",
            share_id: id,
            revision,
            doc_id: docId,
        }),
    );
}

export function watchSharing(
    client: MatronJournalClient,
    account: Session,
    change: (frame?: DocsShareFrame) => void,
    revoked: () => void,
    extra?: (frame: ServerFrame) => boolean,
    disconnect?: () => void,
    enabled = (state: ClientState) => state.docsShareEnabled === true,
) {
    const verify = () => {
        const state = client.getSnapshot();
        if (state.session === account && enabled(state)) return true;
        revoked();
        return false;
    };
    let connection = client.getSnapshot().connection;
    const stopAccount = client.subscribe(() => {
        if (!verify()) return;
        const next = client.getSnapshot().connection;
        if (connection === "online" && next !== "online") disconnect?.();
        connection = next;
    });
    let ends = endListeners.get(account);
    if (!ends) endListeners.set(account, (ends = new Set()));
    ends.add(change);
    const refresh = () => {
        if (verify()) change();
    };
    window.addEventListener("focus", refresh);
    const stopLive = client.addLiveListener({
        frame(frame) {
            if (!verify()) return;
            if (frame.kind === "docs_share") {
                if (frame.op !== "refresh") {
                    noteRevision(account, frame.share_id, frame.revision, frame.op === "ended");
                }
                change(frame);
            } else if ((frame.kind === "control" && frame.op === "hello_ok") || extra?.(frame)) change();
        },
    });
    return () => {
        stopAccount();
        stopLive();
        ends.delete(change);
        window.removeEventListener("focus", refresh);
    };
}

export const shareRevision = (account: Session, id: string) => revisions.get(account)?.get(id);

function noteRevision(account: Session, id: string, revision: number, ended = false) {
    let entries = revisions.get(account);
    if (!entries) revisions.set(account, (entries = new Map()));
    const previous = entries.get(id);
    if (!previous?.ended && (ended || revision >= (previous?.revision ?? 0))) entries.set(id, { revision, ended });
}

type Policy<T> = {
    shareId?: string;
    docId?: string;
    accept?: (value: T) => boolean;
    extra?: (frame: ServerFrame) => boolean;
    enabled?: (state: ClientState) => boolean;
    onEnd?: () => void;
    load?: (api: ShareApi, signal: AbortSignal) => Promise<T>;
    invalidate?: (value: T, frame: DocsShareFrame) => boolean;
    removeEnded?: (value: T, shareId: string) => T;
};

type ShareView<T> = {
    state: ReturnType<ShareRead<T>["snapshot"]>;
    api: ShareApi;
    refresh: () => void;
    pause: () => void;
    clear: () => void;
    restart: () => void;
    changed: (revision: number) => void;
};

export function useShareView<T>(
    client: MatronJournalClient,
    account: Session,
    path: string | undefined,
    policy?: Policy<T>,
): ShareView<T>;
export function useShareView<T>(
    client: MatronJournalClient,
    account: Session | undefined,
    path: string | undefined,
    policy?: Policy<T>,
): Omit<ShareView<T>, "api"> & { api?: ShareApi };
export function useShareView<T>(
    client: MatronJournalClient,
    account: Session | undefined,
    path: string | undefined,
    policy?: Policy<T>,
) {
    const api = useMemo(() => account && shareApi(account), [account]);
    const read = useRef<ShareRead<T> | undefined>(undefined);
    const rules = useRef(policy);
    rules.current = policy;
    const { shareId, docId } = policy ?? {};
    const [result, setResult] = useState<{
        path: string;
        account: Session;
        state: ReturnType<ShareRead<T>["snapshot"]>;
    }>();
    useLayoutEffect(() => {
        setResult(undefined);
        if (!path || !api || !account) return;
        const revisionOf = (value: T) => (shareId ? ((value as { revision?: number }).revision ?? 0) : 0);
        const reader = new ShareRead(
            (signal) => rules.current?.load?.(api, signal) ?? api<T>(path, { signal }),
            revisionOf,
            (state) => {
                if (shareId && state.value) noteRevision(account, shareId, revisionOf(state.value));
                if (shareId && state.ended) recordShareEnd(account, shareId);
                if (state.ended || state.paused) rules.current?.onEnd?.();
                setResult({ path, account, state });
            },
            (value) => rules.current?.accept?.(value) ?? true,
            // A document of the reader's own can be restored. A share that ended never comes back.
            !!docId,
        );
        read.current = reader;
        const refresh = (frame?: DocsShareFrame) => {
            if (frame && frame.op !== "refresh") {
                if (shareId && shareId !== frame.share_id) return;
                if (docId && docId !== frame.doc_id) return;
                if (frame.op === "ended" && shareId) return reader.close(true);
                // The owner retains archives; re-read to enter the read-only view.
                const snapshot = reader.snapshot();
                const value = snapshot.value;
                if (frame.op === "ended" && value && rules.current?.removeEnded)
                    reader.invalidate({ ...snapshot, value: rules.current.removeEnded(value, frame.share_id) });
                if ((frame.op === "ended" && docId) || (value && rules.current?.invalidate?.(value, frame)))
                    reader.invalidate({});
            }
            const known = shareId && shareRevision(account, shareId);
            if (known && known.ended) reader.close(true);
            else if (shareId && frame?.op === "changed") reader.changed(frame.revision);
            else reader.refresh(known ? known.revision : 0);
        };
        const stop = watchSharing(
            client,
            account,
            refresh,
            () => {
                reader.close();
                setResult(undefined);
            },
            (frame) => rules.current?.extra?.(frame) ?? false,
            reader.invalidate,
            rules.current?.enabled,
        );
        refresh();
        return () => {
            stop();
            reader.close();
            read.current = undefined;
        };
    }, [client, account, api, path, shareId, docId]);
    return {
        state: result && result.account === account && result.path === path ? result.state : {},
        api,
        refresh: () => read.current?.refresh(),
        pause: () => read.current?.invalidate({ paused: true }),
        clear: () => read.current?.invalidate({}),
        /** A change made here is in `revision` of what is shared. */
        changed: (revision: number) => {
            if (account && shareId) noteRevision(account, shareId, revision);
            read.current?.changed(revision);
        },
        /** Drop an answer already on its way: it may predate a change made here. */
        restart: () => {
            read.current?.invalidate();
            read.current?.refresh();
        },
    };
}
