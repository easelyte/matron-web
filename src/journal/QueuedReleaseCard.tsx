/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { useEffect, useState } from "react";

import type { MatronJournalClient } from "./client";
import { formatClockTime } from "./date-format";
import {
    editAction,
    QueuedReplyButtons,
    QueuedReplyCard,
    QueuedReplyPending,
    useQueuedActions,
} from "./QueuedReplyControls";
import type { QueueChoice } from "./queue-command";
import { foldReleasedActions, readQueueCard } from "./queued-release";
import { asString, type JournalEvent } from "./types";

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
    const [Editor, setEditor] = useState<"loading" | "failed" | typeof import("./QueuedChatEditor").default>();
    const pending = card && queue.pending(card);
    const failure = card && queue.failure(card);
    const writable = !isReadOnly && client.canReplyToQueue(event.convo_id);
    const edit = card?.edit?.mode === "replace" ? card.edit : undefined;
    const actions = card ? [...card.actions, ...(edit ? [editAction] : [])] : [];

    useEffect(() => {
        if (Editor !== "loading") return;
        let active = true;
        void import("./QueuedChatEditor").then(
            ({ default: Editor }) => {
                if (active) setEditor(() => Editor);
            },
            () => {
                if (active) setEditor("failed");
            },
        );
        return () => {
            active = false;
        };
    }, [Editor]);

    useEffect(() => {
        if (typeof Editor !== "function" || deadline !== undefined) return;
        if (card && edit && writable && !pending && !resolution && client.sendQueuedReply(card, "edit")) {
            setDeadline(Date.now() + edit.holdSeconds * 1000);
        } else {
            setEditor(undefined);
        }
    }, [card, client, deadline, edit, Editor, pending, resolution, writable]);

    const choose = (choice: QueueChoice): void => {
        if (!card || !writable || resolution || pending) return;
        if (choice === "edit" && edit) {
            setEditor("loading");
        } else {
            void queue.run(card, choice);
        }
    };

    return (
        <QueuedReplyCard
            className="mj_PromptCard mj_QueuedReleaseCard"
            trailing={
                <time className="mj_PromptTime" dateTime={new Date(event.ts).toISOString()}>
                    {formatClockTime(event.ts)}
                </time>
            }
        >
            {!(event.payload.in_chat === true && resolution !== "edited" && card?.items.length) && (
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
            )}
            {pending && !resolution && <QueuedReplyPending choice={pending} />}
            {failure && !pending && !resolution && <div role="status">Still queued. {failure}</div>}
            {Editor === "failed" && !resolution && <div role="status">Could not load the editor. Try Edit again.</div>}
            {card && typeof Editor === "function" && deadline !== undefined && resolution !== "edited" ? (
                <Editor
                    original={card.items[0].text}
                    deadline={deadline}
                    writable={writable}
                    pending={!!pending}
                    resolution={resolution}
                    onSave={(text) => void queue.run(card, "edit_save", text)}
                    onCancel={() => {
                        if (resolution || Date.now() >= deadline || client.sendQueuedReply(card, "edit_cancel")) {
                            setEditor(undefined);
                            setDeadline(undefined);
                        }
                    }}
                />
            ) : Editor === "loading" && !resolution ? (
                <div role="status">Opening editor…</div>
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
        </QueuedReplyCard>
    );
}
