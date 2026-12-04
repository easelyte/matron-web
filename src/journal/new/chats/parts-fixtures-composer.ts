/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import type { ClientState, JournalEvent, PendingMessage } from "../../types";

/** Composer accessories are local state, not persisted timeline events. */
export function composerPartsEvents(_now: number, _convoId: string): JournalEvent[] {
    return [];
}

/** Pass the selected fixture conversation when it differs from the default Chats demo. */
export function composerPartsState(
    now: number,
    convoId = "c-web",
): Pick<ClientState, "composerAttachments" | "pendingMessages"> {
    const pending = (
        localId: string,
        filename: string,
        attachState: PendingMessage["attachState"],
    ): PendingMessage => ({
        localId,
        convoId,
        body: "",
        createdAt: now,
        kind: "file",
        filename,
        size: 2048,
        contentType: "text/plain",
        attachState,
    });
    return {
        composerAttachments: {
            [convoId]: [
                {
                    id: "staged-file",
                    file: new File(["name,value\nalice,12\nbob,18\n"], "benchmark.csv", { type: "text/csv" }),
                    state: "staged",
                },
                {
                    id: "staged-image",
                    file: new File(
                        [
                            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 56 56"><path fill="teal" d="M0 0h56v56H0z"/><path fill="none" stroke="white" stroke-width="3" d="M8 44L24 28 34 35 48 12"/></svg>',
                        ],
                        "chart.svg",
                        { type: "image/svg+xml" },
                    ),
                    state: "staged",
                },
                {
                    id: "uploading-file",
                    file: new File(["Uploading example"], "notes.txt", { type: "text/plain" }),
                    state: "uploading",
                    progress: 0.45,
                },
                {
                    id: "queued-file",
                    file: new File(["Queued example"], "summary.txt", { type: "text/plain" }),
                    state: "queued",
                },
                {
                    id: "failed-file",
                    file: new File(["Retry example"], "draft.txt", { type: "text/plain" }),
                    state: "failed",
                    error: "Upload failed",
                },
            ],
        },
        pendingMessages: [
            pending("pending-upload", "report.txt", "uploading"),
            pending("pending-send", "review.txt", "sending"),
            {
                ...pending("pending-error", "outline.txt", "error"),
                errorKind: "upload_failed",
                errorMessage: "Upload failed",
                canRetry: true,
            },
        ],
    };
}
