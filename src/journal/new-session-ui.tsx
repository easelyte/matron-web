/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React from "react";

import type { MatronJournalClient } from "./client";
import { deferred } from "./lazy";
import { SheetFrame } from "./deferred-ui";
import type { BoxStatus } from "./ops/model";
import { formatSampleAge, resetCountdown, resetDisplay } from "./status";

// df -h style size for the disk line: "53G", "1.8T". One decimal below 10, whole numbers above.
export function formatDiskSize(bytes: number): string {
    const units = ["B", "K", "M", "G", "T", "P"];
    let value = bytes;
    let unit = 0;
    while (value >= 1024 && unit < units.length - 1) {
        value /= 1024;
        unit += 1;
    }
    const text = unit > 0 && value < 10 ? value.toFixed(1).replace(/\.0$/, "") : String(Math.round(value));
    return `${text}${units[unit]}`;
}

// The box's last capacity report under its name: one line per limit (with its reset when the
// bridge sent one), live sessions, disk, then how old the numbers are. No status → nothing.
export function BoxUsage({ status, now }: { status: BoxStatus | undefined; now: number }): React.ReactElement | null {
    if (!status) return null;
    const lines: string[] = [];
    for (const line of status.limits?.lines ?? []) {
        const reset = resetDisplay(line.resets_at, line.resets, now);
        const countdown = resetCountdown(line.resets_at, now);
        const usage = `${line.label} ${Math.round(line.percent)}%`;
        lines.push(reset ? `${usage} · resets ${reset}${countdown ? ` · ${countdown}` : ""}` : usage);
    }
    if (status.activity) {
        const count = status.activity.live_sessions;
        lines.push(`${count} live session${count === 1 ? "" : "s"}`);
    }
    if (status.disk) {
        const { free_bytes: free, total_bytes: total } = status.disk;
        const freePercent = Math.round((free / total) * 100);
        lines.push(`${formatDiskSize(free)} free of ${formatDiskSize(total)} (${freePercent}% free)`);
    }
    if (lines.length === 0 && status.reported_at === undefined) return null;
    return (
        <span className="mj_NewSessionSheet_usage">
            {lines.map((line, index) => (
                <span key={index} className="mj_NewSessionSheet_usageLine">
                    {line}
                </span>
            ))}
            {status.reported_at !== undefined ? (
                <span className="mj_NewSessionSheet_usageAsOf">
                    as of {formatSampleAge(Math.max(0, now - status.reported_at))}
                </span>
            ) : null}
        </span>
    );
}

/** Resolves once the client knows the conversation (its row can lag the start reply). */
function waitForConversation(client: MatronJournalClient, convoId: string, timeoutMs = 20_000): Promise<void> {
    const known = (): boolean => client.getSnapshot().conversations.some((conversation) => conversation.id === convoId);
    if (known()) return Promise.resolve();
    return new Promise((resolve) => {
        const done = (): void => {
            unsubscribe();
            window.clearTimeout(timer);
            resolve();
        };
        const unsubscribe = client.subscribe(() => {
            if (known()) done();
        });
        const timer = window.setTimeout(done, timeoutMs);
    });
}

/**
 * After a start: open the conversation and send the first task as an ordinary message
 * (CONTRACTS 5) once the conversation exists on the journal, so the send isn't refused.
 */
export async function openStarted(client: MatronJournalClient, convoId: string, task: string): Promise<void> {
    try {
        await client.selectConversation(convoId, { fromRpcCreate: true });
        if (!task.trim()) return;
        await waitForConversation(client, convoId);
        await client.sendMessage(task, convoId);
    } catch (error) {
        console.warn("matron: opening the new session failed", error);
    }
}

// The options form is only needed when opening a new session. Keep the shared usage summary and
// start helper independent so the legacy box chooser and the new-look sheet can still use them.
export const NewSessionSheet = deferred<React.ComponentProps<typeof import("./new-session-sheet").NewSessionSheet>>(
    () =>
        import(/* webpackChunkName: "new-session-current" */ "./new-session-sheet").then(
            (module) => module.NewSessionSheet,
        ),
    (props, failed) => (
        <SheetFrame
            scrimClassName="mj_UploadConfirm_scrim"
            sheetClassName="mj_UploadConfirm mj_UploadConfirm_queue mj_NewSessionSheet"
            label="New session"
            failed={failed}
            onClose={() => props.onClose(false)}
        />
    ),
);
