/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { useEffect, useRef, useState } from "react";

import type { MatronJournalClient } from "./client";
import type { QueueChoice } from "./queue-command";
import {
    queueKey,
    type QueueAction,
    type QueueCard,
    type QueueResolution,
    type ReleasedAction,
} from "./queued-release";

export const QUEUE_TIMEOUT = 20_000;
export const editAction: QueueAction = { id: "edit", label: "Edit", intent: "neutral" };

interface Pending {
    card: QueueCard;
    choice: QueueChoice;
    finish: (result?: ReleasedAction) => void;
}

export function useQueuedActions(client: MatronJournalClient, resolve: QueueResolution) {
    const attempts = useRef(new Map<string, Pending>());
    const [pending, setPending] = useState<ReadonlyMap<string, QueueChoice>>(new Map());
    const [failures, setFailures] = useState<ReadonlyMap<string, string>>(new Map());

    const generation = client.sessionGeneration;
    useEffect(() => {
        const active = attempts.current;
        return () => {
            for (const attempt of active.values()) attempt.finish();
        };
    }, [client, generation]);

    useEffect(() => {
        for (const { card, finish } of attempts.current.values()) {
            const result = resolve(card);
            if (result) finish(result);
        }
    }, [resolve, pending]);

    function run(card: QueueCard, choice: QueueChoice, text?: string): Promise<ReleasedAction | undefined> {
        const key = queueKey(card);
        if (attempts.current.has(key) || resolve(card)) return Promise.resolve(undefined);
        const failure = (reason: string): void => setFailures((current) => new Map(current).set(key, reason));
        if (!client.sendQueuedReply(card, choice, text)) {
            failure("Reconnect before trying again.");
            return Promise.resolve(undefined);
        }
        setFailures((current) => {
            if (!current.has(key)) return current;
            const next = new Map(current);
            next.delete(key);
            return next;
        });
        if (choice === "edit" || choice === "edit_cancel") return Promise.resolve(undefined);
        return new Promise((complete) => {
            const finish = (result?: ReleasedAction): void => {
                clearTimeout(timer);
                attempts.current.delete(key);
                setPending((current) => {
                    const next = new Map(current);
                    next.delete(key);
                    return next;
                });
                complete(result);
            };
            const timer = setTimeout(() => {
                failure("The agent did not confirm the action.");
                finish();
            }, QUEUE_TIMEOUT);
            attempts.current.set(key, { card, choice, finish });
            setPending((current) => new Map(current).set(key, choice));
        });
    }

    return {
        run,
        pending: (card: QueueCard) => pending.get(queueKey(card)),
        failure: (card: QueueCard) => failures.get(queueKey(card)),
    };
}

export function useHoldExpired(deadline?: number): boolean {
    const [expired, setExpired] = useState<number>();
    useEffect(() => {
        if (deadline === undefined) return;
        const timer = setTimeout(() => setExpired(deadline), Math.max(0, deadline - Date.now()));
        return () => clearTimeout(timer);
    }, [deadline]);
    return deadline !== undefined && expired === deadline;
}

export function QueuedReplyCard({
    className,
    leading,
    trailing,
    children,
}: {
    className: string;
    leading?: React.ReactNode;
    trailing?: React.ReactNode;
    children: React.ReactNode;
}): React.ReactElement {
    return (
        <div className={className}>
            <div className="mj_PromptHeader">
                {leading}
                <span className="mj_PromptLabel">Queued message</span>
                {trailing}
            </div>
            {children}
        </div>
    );
}

export function queuedPendingText(choice: QueueChoice): string {
    return choice === "cancel" ? "Cancelling…" : choice === "edit_save" ? "Saving…" : "Sending now…";
}

export function QueuedReplyPending({ choice }: { choice: QueueChoice }): React.ReactElement {
    return (
        <div className="mj_AttachmentChip_status" role="status">
            <span className="mj_AttachmentChip_spinner" aria-hidden="true" />
            {queuedPendingText(choice)}
        </div>
    );
}

export function QueuedReplyButtons({
    actions,
    onAction,
}: {
    actions: readonly QueueAction[];
    onAction: (choice: QueueChoice) => void;
}): React.ReactElement {
    const primary = Math.max(
        0,
        actions.findIndex((action) => action.intent === "primary"),
    );
    return (
        <div className="mj_PromptOptions mj_QueuedReplyButtons">
            {actions.map((action, index) => (
                <button
                    key={action.id}
                    type="button"
                    className={index === primary ? "mj_PromptOption_affirmative" : undefined}
                    data-intent={action.intent}
                    data-variant={index === primary ? "primary" : "neutral"}
                    value={action.id}
                    onClick={() => onAction(action.id)}
                >
                    {action.label}
                </button>
            ))}
        </div>
    );
}
