/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { useLayoutEffect, useReducer, useRef } from "react";
import { JournalApiError } from "../../api";

type Write = (signal: AbortSignal) => Promise<unknown>;
type Attempt = { busy?: AbortController; retry?: Write; error?: string; stale?: boolean };
const refusals: Record<string, string> = {
    not_found: "This comment is no longer available.",
    peer_unsupported: "Their journal can’t share documents yet.",
    incoming_share_limit: "This person has too many shared documents.",
    thread_limit: "This document has reached its comment-thread limit.",
    comment_limit: "This document has too many comments.",
    thread_view_limit: "This comment thread is full.",
    comment_rate: "You’re commenting too quickly. Wait a minute before sending another comment.",
};

export function useShareWrites({
    refresh,
    pause,
    staleMessage = "The document changed. Select the passage again.",
}: {
    refresh?: () => void;
    pause?: () => void;
    staleMessage?: string;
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
                    const error = failure instanceof JournalApiError ? failure : undefined;
                    const code = error?.code ?? "";
                    const retry = !error || error.status === 0 || error.status >= 500 ? write : undefined;
                    const stale = code === "stale_version";
                    attempts.current.set(key, {
                        retry,
                        stale,
                        error: stale
                            ? staleMessage
                            : (refusals[code] ?? (retry ? "Couldn’t save. Try again." : "Couldn’t save this change.")),
                    });
                    if (error?.status === 423) pause?.();
                    if (error?.status === 404 || stale) refresh?.();
                } finally {
                    if (!request.signal.aborted) render();
                }
            },
        };
    };
}
