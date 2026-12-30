/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { useEffect, useMemo, useRef, useState } from "react";
import type { MatronJournalClient } from "../../client";
import type { Session } from "../../types";
import { errorCode, googleEnabled, labelled, mayRetry, type GoogleFeedback, type GooglePreview } from "./google-api";
import type { GoogleStore } from "./google-store";
import { useShareView } from "./share-view";

type Write = { busy?: boolean; code?: string; retry?: boolean };

/**
 * Taps that change something here and nothing in Google. A lost answer keeps its request key on the
 * document's store, so the same tap again, even after closing the window, is the same request.
 */
export function useGoogleWrite(store: GoogleStore) {
    const [writes, setWrites] = useState<Record<string, Write>>({});
    const running = useRef(new Set<string>());
    async function run<T>(
        name: string,
        path: string,
        body: object,
        method: "POST" | "PUT" = "POST",
    ): Promise<T | undefined> {
        if (running.current.has(name)) return;
        running.current.add(name);
        const put = (write: Write) => setWrites((all) => ({ ...all, [name]: write }));
        put({ busy: true });
        const tap = method + path + JSON.stringify(body);
        const key = store.keys.get(tap) ?? crypto.randomUUID();
        store.keys.set(tap, key);
        try {
            const answer = await store.api<T>(path, { method, body: { mutation_key: key, ...body } });
            store.keys.delete(tap);
            put({});
            return answer;
        } catch (failure) {
            if (!mayRetry(failure)) store.keys.delete(tap);
            put({ code: errorCode(failure), retry: mayRetry(failure) });
        } finally {
            running.current.delete(name);
        }
    }
    return { writes, run, clear: (name: string) => setWrites((all) => ({ ...all, [name]: {} })) };
}

/** What the client said, read when a window that shows it opens. */
export function useFeedback(client: MatronJournalClient, account: Session, store: GoogleStore, fileId?: string) {
    const latest = useRef<{ fileId?: string; revision: number }>({ revision: 0 });
    return useShareView<GoogleFeedback>(
        client,
        account,
        fileId && `${store.path}/feedback?file_id=${encodeURIComponent(fileId)}`,
        {
            enabled: googleEnabled,
            extra: store.concerns,
            accept: ({ file_id, review_revision }) => {
                const known = latest.current.fileId === file_id ? latest.current.revision : 0;
                if (review_revision < known) return false;
                latest.current = { fileId: file_id, revision: review_revision };
                return true;
            },
        },
    );
}

export type Feedback = ReturnType<typeof useFeedback>;

/**
 * Nothing goes out, and nothing is agreed, before the owner has seen everything the client said.
 * True once the journal agrees that the whole current batch was on screen; otherwise opens Review.
 */
export function useAllSeen(feedback: Feedback, store: GoogleStore, review: () => void) {
    const { value } = feedback.state;
    const [seen, setSeen] = useState<number>();
    const [failed, setFailed] = useState<{ code: string; again: boolean }>();
    const [attempt, setAttempt] = useState(0);
    const open = useRef(review);
    open.current = review;
    const { file_id, review_revision, shown_revision, check_error, changed_while_sending: moved, points } = value ?? {};
    const unseen = !!points?.some(({ state }) => state === "new");
    useEffect(() => {
        if (review_revision === undefined || check_error) return;
        // What they typed during a send may have no points: the owner says it was looked at, not this window.
        if (unseen || (moved && shown_revision !== review_revision)) return open.current();
        if (shown_revision === review_revision) return setSeen(review_revision);
        const request = new AbortController();
        setFailed(undefined);
        // Asked for again after a lost answer, it is the same request.
        const tap = `seen ${file_id} ${review_revision}`;
        const mutation_key = store.keys.get(tap) ?? crypto.randomUUID();
        store.keys.set(tap, mutation_key);
        // Everything in it was on screen before, or it is empty: only the journal can say it is complete.
        store
            .api<{ shown_revision: number | null }>(store.path + "/feedback/seen", {
                method: "POST",
                body: { mutation_key, file_id, review_revision, point_ids: [], mark_all: false },
                signal: request.signal,
            })
            .then((answer) => {
                store.keys.delete(tap);
                if (request.signal.aborted) return;
                if (answer.shown_revision === review_revision) setSeen(review_revision);
                else open.current();
            })
            .catch((failure: unknown) => {
                if (request.signal.aborted) return;
                if (!mayRetry(failure)) store.keys.delete(tap);
                setFailed({ code: errorCode(failure), again: mayRetry(failure) });
            });
        return () => request.abort();
    }, [store, file_id, review_revision, shown_revision, check_error, moved, unseen, attempt]);
    return {
        ready: review_revision !== undefined && seen === review_revision && !check_error && !unseen,
        code: check_error ?? (feedback.state.failed ? "offline" : failed?.code),
        /** The receipt again when that is what was lost; otherwise a fresh read. */
        retry: () => (failed?.again ? setAttempt((count) => count + 1) : feedback.restart()),
    };
}

interface Outgoing {
    file_id: string;
    version: number | null;
    review_revision: number;
    replies: { id: string; revision: number }[];
    note: string | null;
    reply: { point_id: string; text: string } | null;
}

/** The exact words that would go out, asked for again after every change. Send only takes a match. */
export function usePreview(store: GoogleStore, outgoing: Outgoing | undefined, typing: boolean) {
    const key = outgoing && JSON.stringify(outgoing);
    const [answer, setAnswer] = useState<{ key: string; preview?: GooglePreview; code?: string }>();
    const [attempt, setAttempt] = useState(0);
    useEffect(() => {
        if (!key) return;
        const request = new AbortController();
        // Typing settles first; what the window opens with is asked for at once.
        const timer = setTimeout(
            () =>
                void store
                    .api<GooglePreview>(store.path + "/outward-preview", {
                        method: "POST",
                        body: JSON.parse(key) as Outgoing,
                        signal: request.signal,
                    })
                    .then(
                        (preview) =>
                            !request.signal.aborted &&
                            setAnswer({ key, preview: { ...preview, account: labelled(preview.account) } }),
                        (failure: unknown) => !request.signal.aborted && setAnswer({ key, code: errorCode(failure) }),
                    ),
            typing ? 400 : 0,
        );
        return () => {
            clearTimeout(timer);
            request.abort();
        };
    }, [store, key, attempt, typing]);
    const current = answer && answer.key === key ? answer : undefined;
    return {
        preview: current?.preview,
        code: current?.code,
        /** The last answer, for words that stay on screen while the next one is on its way. */
        last: useMemo(() => answer?.preview, [answer]),
        retry: () => setAttempt((count) => count + 1),
    };
}
