/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { useEffect, useMemo, useRef, useState } from "react";
import {
    errorCode,
    googleEnabled,
    labelled,
    mayRetry,
    type GoogleFeedback,
    type GooglePreview,
    type GoogleVersion,
} from "./google-api";
import type { GoogleStore } from "./google-store";
import { useShareView } from "./share-view";

type Write = { busy?: boolean; code?: string; retry?: boolean };

/** Taps that change something here, for one window. The store keeps what was sent, so closing it loses nothing. */
export function useGoogleWrite(store: GoogleStore) {
    const [writes, setWrites] = useState<Record<string, Write>>(() =>
        Object.fromEntries(
            [...store.writes].flatMap(([name, { answer }]) =>
                answer ? [] : [[name, { code: "offline", retry: true }]],
            ),
        ),
    );
    const running = useRef(new Set<string>());
    /** Without a request, or while the last answer was lost, the last one again. */
    async function run<T>(name: string, path?: string, body: object = {}, method: "POST" | "PUT" = "POST") {
        if (running.current.has(name)) return;
        running.current.add(name);
        const put = (write: Write) => setWrites((all) => ({ ...all, [name]: write }));
        put({ busy: true });
        try {
            const sent = await store.write<T>(name, path ? { path, method, body } : undefined);
            put({});
            return sent;
        } catch (failure) {
            put({ code: errorCode(failure), retry: mayRetry(failure) });
        } finally {
            running.current.delete(name);
        }
    }
    return { writes, run, clear: (name: string) => setWrites((all) => ({ ...all, [name]: {} })) };
}

/** What the client said, read when a window that shows it opens. */
export function useFeedback(store: GoogleStore, fileId?: string) {
    const latest = useRef<{ fileId?: string; revision: number }>({ revision: 0 });
    return useShareView<GoogleFeedback>(
        store.client,
        store.account,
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
export function useAllSeen(feedback: Feedback, store: GoogleStore, review: () => void, held: boolean) {
    const { value } = feedback.state;
    const [seen, setSeen] = useState<number>();
    const [failed, setFailed] = useState<{ code: string; again: boolean }>();
    const [attempt, setAttempt] = useState(0);
    const open = useRef(review);
    // A window whose request got no answer stays, to send it again.
    open.current = held ? () => undefined : review;
    const { file_id, review_revision, shown_revision, check_error, changed_while_sending: moved, points } = value ?? {};
    const unseen = !!points?.some(({ state }) => state === "new");
    useEffect(() => {
        if (review_revision === undefined || check_error) return;
        // What they typed during a send may have no points: the owner says it was looked at, not this window.
        if (unseen || (moved && shown_revision !== review_revision)) return open.current();
        if (shown_revision === review_revision) return setSeen(review_revision);
        let left = false;
        setFailed(undefined);
        // Everything in it was on screen before, or it is empty: only the journal can say it is complete.
        store
            .write<{ shown_revision: number | null }>(`receipt ${file_id} ${review_revision}`, {
                path: "/feedback/seen",
                method: "POST",
                body: { file_id, review_revision, point_ids: [], mark_all: false },
            })
            .then((sent) => {
                if (left) return;
                if (sent?.answer.shown_revision === review_revision) setSeen(review_revision);
                else open.current();
            })
            .catch((failure: unknown) => {
                if (left) return;
                const code = errorCode(failure);
                if (code === "changed_since") open.current();
                else setFailed({ code, again: mayRetry(failure) });
            });
        return () => {
            left = true;
        };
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

/** Every version Google has had or could get, with its times. */
export const useVersions = (store: GoogleStore, wanted = true) =>
    useShareView<{ versions: GoogleVersion[] }>(
        store.client,
        store.account,
        wanted ? store.path + "/history" : undefined,
        { enabled: googleEnabled, extra: store.concerns },
    );

/** When a version was written; undefined until it is read. */
export function useVersionTime(store: GoogleStore, wanted = true) {
    const { value } = useVersions(store, wanted).state;
    return (version: number) => value?.versions.find((entry) => entry.version === version)?.updated_at;
}
