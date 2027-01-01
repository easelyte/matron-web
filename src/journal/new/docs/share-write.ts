/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { useLayoutEffect, useReducer, useRef } from "react";
import { JournalApiError } from "../../api";

type Write = (signal: AbortSignal) => Promise<unknown>;
type Attempt = { busy?: AbortController; retry?: Write; error?: string; stale?: boolean };
export const commentUnavailable = "This comment is no longer available.";
const refusals: Record<string, string> = {
    not_found: commentUnavailable,
    words_gone: "These words are no longer in the document, so the comment wasn’t sent. Select a passage again.",
    unsaved: "These words aren’t saved yet, so the comment wasn’t sent.",
    already_shared: "This document is already shared.",
    peer_unsupported: "Their journal can’t share documents yet.",
    incoming_share_limit: "This person has too many shared documents.",
    thread_limit: "This document has reached its comment-thread limit.",
    comment_limit: "This document has too many comments.",
    thread_view_limit: "This comment thread is full.",
    home_doc_limit: "The chat or mission it was in has 20 documents. That is the most there can be.",
    owner_doc_limit: "You have 1,000 documents. That is the most there can be.",
    comment_rate: "You’re commenting too quickly. Wait a minute before sending another comment.",
};

export function shareWriteFailure(
    failure: unknown,
    peer?: string,
    staleMessage = "The document changed. Select the passage again.",
    editing = false,
) {
    const status = failure instanceof JournalApiError ? failure.status : 0;
    const code = failure instanceof JournalApiError ? (failure.code ?? "") : "";
    const retry = code === "peer_unreachable" || status === 0 || status >= 500;
    const stale = code === "stale_version" || code === "words_gone";
    const error =
        code === "stale_version"
            ? staleMessage
            : editing && code === "peer_unsupported" && peer
              ? `${peer}'s server can't do shared editing yet.`
              : editing && code === "peer_unreachable" && peer
                ? `${peer}'s server can't be reached right now.`
                : code === "peer_unreachable" && peer
                  ? `${peer}’s server can’t be reached right now.`
                  : (refusals[code] ?? (retry ? "Couldn’t save. Try again." : "Couldn’t save this change."));
    return { status, retry, stale, error };
}

export function useShareWrites({
    refresh,
    peer,
    staleMessage,
    editing,
}: {
    refresh?: () => void;
    peer?: string;
    staleMessage?: string;
    editing?: boolean;
} = {}) {
    const attempts = useRef(new Map<string, Attempt>());
    const [, render] = useReducer((current: number) => current + 1, 0);
    useLayoutEffect(
        () => () => {
            for (const { busy } of attempts.current.values()) busy?.abort();
            attempts.current.clear();
        },
        [],
    );
    return (key = "") => {
        const previous = attempts.current.get(key);
        return {
            ...previous,
            reset() {
                if (!attempts.current.get(key)?.busy && attempts.current.delete(key)) render();
            },
            async run(write = previous?.retry) {
                if (!write || attempts.current.get(key)?.busy) return;
                const request = new AbortController();
                attempts.current.set(key, { busy: request });
                render();
                try {
                    await write(request.signal);
                    if (!request.signal.aborted) attempts.current.delete(key);
                } catch (failure) {
                    if (request.signal.aborted) return;
                    const { status, error, retry, stale } = shareWriteFailure(failure, peer, staleMessage, editing);
                    attempts.current.set(key, { error, retry: retry ? write : undefined, stale });
                    if (status === 404 || stale) refresh?.();
                } finally {
                    if (!request.signal.aborted) render();
                }
            },
        };
    };
}
