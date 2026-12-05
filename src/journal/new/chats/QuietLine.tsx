/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React from "react";
import { FailedIcon, RefreshIcon } from "../../icons";
import { workerKind, type MatronJournalClient } from "../../client";
import { bridgeTextKind } from "../../turn-assembly";
import { noticeText } from "../../turn-card";
import { asString, spawnOutcomeKind, spawnOutcomeSnippet, type JournalEvent } from "../../types";
import { quietSystemEvent } from "../../quiet-system";
import { systemNotice } from "../../system-notice";

export function hasQuietLine(event: JournalEvent): boolean {
    return event.type === "spawn_outcome" || (event.type === "text" && quietSystemEvent(event) && !systemNotice(event));
}

export function QuietLine({ event, client }: { event: JournalEvent; client: MatronJournalClient }): React.ReactElement {
    const spawn = event.type === "spawn_outcome";
    const body = spawn ? spawnOutcomeSnippet(event.payload) : asString(event.payload.body);
    const kind = spawnOutcomeKind(event.payload);
    const failed = spawn ? kind === "failed" : bridgeTextKind(body) === "error";
    const roomId = asString(event.payload.room_id);
    const open =
        spawn && kind === "started" && roomId
            ? () => void client.selectConversation(roomId, { suppressNotFound: true })
            : undefined;
    const text =
        failed && !spawn
            ? body
                  .trim()
                  .replace(/^⚠️?\s*/u, "")
                  .replace(/^\[(.*)\]$/, "$1")
            : noticeText(body);
    const child =
        spawn &&
        client.getSnapshot().conversations.find((c) => c.id === (asString(event.payload.child_convo_id) || roomId));
    const title = child ? `${body} · Subagent · ${workerKind(child) ?? ""}` : body;
    return (
        <div
            className={`mj_QuietLine${failed ? " mj_QuietLine_failed" : ""}`}
            title={title}
            role={failed ? "alert" : undefined}
        >
            {failed ? <FailedIcon aria-hidden /> : <RefreshIcon aria-hidden />}
            <span>{text}</span>
            {open && (
                <button type="button" className="mj_TextButton" onClick={open}>
                    Open
                </button>
            )}
        </div>
    );
}
