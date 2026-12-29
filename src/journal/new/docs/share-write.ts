/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { useLayoutEffect, useRef, useState } from "react";
import { JournalApiError } from "../../api";

type Write = (signal: AbortSignal) => Promise<unknown>;

export function useShareWrite(onDone: () => void, onMissing?: () => void, onPaused?: () => void) {
    const [status, setStatus] = useState<"pending" | "failed">();
    const [error, setError] = useState("");
    const operation = useRef<Write | undefined>(undefined);
    const request = useRef<AbortController | undefined>(undefined);
    useLayoutEffect(() => () => request.current?.abort(), []);
    async function run(write = operation.current) {
        if (!write || request.current) return;
        operation.current = write;
        const active = new AbortController();
        request.current = active;
        setStatus("pending");
        try {
            await write(active.signal);
            if (active.signal.aborted) return;
            operation.current = undefined;
            setStatus(undefined);
            onDone();
        } catch (failure) {
            if (active.signal.aborted) return;
            if (failure instanceof JournalApiError && failure.status === 423 && onPaused) {
                onPaused();
                return;
            }
            if (failure instanceof JournalApiError && failure.status === 404 && onMissing) {
                onMissing();
                return;
            }
            setError(
                failure instanceof JournalApiError && failure.code === "peer_unsupported"
                    ? "Their journal can’t share documents yet."
                    : failure instanceof JournalApiError && failure.code === "stale_version"
                      ? "The document changed. Select the passage again."
                      : "Couldn’t save. Try again.",
            );
            setStatus("failed");
        } finally {
            request.current = undefined;
        }
    }
    function reset() {
        if (request.current) return;
        operation.current = undefined;
        setStatus(undefined);
    }
    return { status, error, run, reset, busy: status === "pending" };
}
