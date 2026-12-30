/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { useCallback, useEffect, useEffectEvent, useState } from "react";

import { JournalApiError } from "../../api";
import type { MatronJournalClient } from "../../client";
import type { ProjectFeedPage, ProjectFileRow } from "../../types";
import { FilesGrid } from "../project/FilesGrid";

export function MissionFiles({
    client,
    id,
    now,
    onOpenItem,
    onTotal,
    onUnsupported,
}: {
    client: MatronJournalClient;
    id: string;
    now: number;
    onOpenItem: (num: number) => void;
    onTotal: (total: number) => void;
    onUnsupported: () => void;
}): React.ReactElement {
    const [page, setPage] = useState<ProjectFeedPage<ProjectFileRow>>();
    const [request, read] = useState<{ before?: string }>({});
    const [status, setStatus] = useState<"loading" | "failed" | undefined>("loading");
    const unsupported = useEffectEvent(onUnsupported);
    const total = useEffectEvent(onTotal);
    const thumbUrl = useCallback((blobId: string) => client.mediaUrl(blobId), [client]);

    useEffect(() => {
        const controller = new AbortController();
        const { signal } = controller;
        void (async () => {
            try {
                const next = await client.fetchMissionFiles(id, request.before, signal);
                if (signal.aborted) return;
                if (!Array.isArray(next?.rows)) {
                    unsupported();
                    return;
                }
                // The cursor distinguishes occurrences even when their visible fields are identical.
                setPage((have) =>
                    have && request.before
                        ? {
                              ...next,
                              rows: [...have.rows, ...next.rows],
                              next_before: next.next_before === request.before ? null : next.next_before,
                          }
                        : next,
                );
                total(next.total);
                setStatus(undefined);
            } catch (error) {
                if (signal.aborted) return;
                if (!request.before && error instanceof JournalApiError && error.status === 404) unsupported();
                else setStatus("failed");
            }
        })();
        return () => controller.abort();
    }, [client, id, request]);

    return (
        <>
            {page?.rows.length ? (
                <FilesGrid rows={page.rows} {...{ client, now, onOpenItem, thumbUrl }} />
            ) : (
                page && <p className="mn_BriefEmpty">No files yet.</p>
            )}
            {status === "loading" && (
                <p className="mn_BriefEmpty" role="status">
                    Loading…
                </p>
            )}
            {status === "failed" && (
                <p className="mn_BriefEmpty" role="alert">
                    Couldn't load files.
                </p>
            )}
            {status === "failed" || (page?.next_before && !status) ? (
                <button
                    type="button"
                    className="mn_BriefMore"
                    onClick={() => {
                        setStatus("loading");
                        read(status === "failed" ? { ...request } : { before: page?.next_before ?? undefined });
                    }}
                >
                    {status === "failed" ? "Retry" : "Load more"}
                </button>
            ) : null}
        </>
    );
}
