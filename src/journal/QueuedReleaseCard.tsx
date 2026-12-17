/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { useState } from "react";

import type { MatronJournalClient } from "./client";
import { formatClockTime } from "./date-format";
import { editAction, QueuedReplyButtons, QueuedReplyPending, useQueuedActions } from "./QueuedReplyControls";
import type { QueueChoice } from "./queue-command";
import { foldReleasedActions, readQueueCard } from "./queued-release";
import { asString, type JournalEvent } from "./types";

const QueuedChatEditor = React.lazy(() => import(/* webpackChunkName: "queue-edit" */ "./QueuedChatEditor"));
const noEvents: JournalEvent[] = [];

export interface QueuedReleaseCardProps {
    client: MatronJournalClient;
    event: JournalEvent;
    isReadOnly?: boolean;
    queueEvents?: readonly JournalEvent[];
}

export function QueuedReleaseCard({
    client,
    event,
    isReadOnly = false,
    queueEvents = noEvents,
    mailGlyph,
    checkGlyph,
}: QueuedReleaseCardProps & { mailGlyph: React.ReactNode; checkGlyph: React.ReactNode }): React.ReactElement {
    const resolvedAction = foldReleasedActions(queueEvents);
    const card = readQueueCard(event);
    const resolution = card && resolvedAction(card);
    const queue = useQueuedActions(client, resolvedAction);
    const [deadline, setDeadline] = useState<number>();
    const pending = card && queue.pending(card);
    const failure = card && queue.failure(card);
    const writable = !isReadOnly && client.canReplyToQueue(event.convo_id);
    const edit = card?.edit?.mode === "replace" ? card.edit : undefined;
    const actions = card ? [...card.actions, ...(edit ? [editAction] : [])] : [];

    const choose = (choice: QueueChoice): void => {
        if (!card || !writable || resolution || pending) return;
        if (choice === "edit" && edit) {
            if (client.sendQueuedReply(card, choice)) setDeadline(Date.now() + edit.holdSeconds * 1000);
        } else {
            void queue.run(card, choice);
        }
    };

    return (
        <div className="mj_PromptCard mj_QueuedReleaseCard">
            <div className="mj_PromptHeader">
                <span className="mj_PromptLabel">Queued message</span>
                <time className="mj_PromptTime" dateTime={new Date(event.ts).toISOString()}>
                    {formatClockTime(event.ts)}
                </time>
            </div>
            <div className="mj_PromptBody">
                <span className="mj_PromptGlyph" aria-hidden="true">
                    {mailGlyph}
                </span>
                {card?.items.length ? (
                    <div>
                        {card.items.map(({ id, text }) => (
                            <span key={id} className="mj_PromptQuestion mj_QueuedRelease_preview">
                                {text}
                            </span>
                        ))}
                    </div>
                ) : (
                    <span className="mj_PromptQuestion">{asString(event.payload.body)}</span>
                )}
            </div>
            {pending && !resolution && <QueuedReplyPending choice={pending} />}
            {failure && !pending && !resolution && <div role="status">Still queued. {failure}</div>}
            {card && deadline !== undefined && resolution !== "edited" ? (
                <React.Suspense fallback={<div role="status">Opening editor…</div>}>
                    <QueuedChatEditor
                        original={card.items[0].text}
                        deadline={deadline}
                        writable={writable}
                        pending={!!pending}
                        resolution={resolution}
                        onSave={(text) => void queue.run(card, "edit_save", text)}
                        onCancel={() => {
                            if (resolution || Date.now() >= deadline || client.sendQueuedReply(card, "edit_cancel")) {
                                setDeadline(undefined);
                            }
                        }}
                    />
                </React.Suspense>
            ) : (
                writable &&
                !pending &&
                !resolution &&
                actions.length > 0 && <QueuedReplyButtons actions={actions} onAction={choose} />
            )}
            {resolution && (
                <div className={`mj_PromptResolved${resolution === "expired" ? " mj_PromptResolved_expired" : ""}`}>
                    <span
                        className={`mj_PromptGlyph${resolution === "expired" ? "" : " mj_PromptGlyph_ok"}`}
                        aria-hidden="true"
                    >
                        {resolution !== "expired" && checkGlyph}
                    </span>
                    <span className={`mj_Answered${resolution === "expired" ? " mj_Expired" : ""}`}>
                        {
                            { send: "Sent", cancel: "Cancelled", edited: "✎ Edited", expired: "Expired, not sent" }[
                                resolution
                            ]
                        }
                    </span>
                </div>
            )}
        </div>
    );
}
