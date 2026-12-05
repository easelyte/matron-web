/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { systemNotice } from "../../system-notice";
import { bridgeTextKind, isOperatorEvent } from "../../turn-assembly";
import { asString, type JournalEvent } from "../../types";

export function quietSystemEvent(event: JournalEvent): boolean {
    return (
        ["mission", "memory", "coordinator", "routine", "consent_decision", "spawn_outcome"].includes(event.type) ||
        (event.type === "text" &&
            !isOperatorEvent(event) &&
            (systemNotice(event) !== null || bridgeTextKind(asString(event.payload.body)) !== null))
    );
}

/** A standalone tagged failure has no outcome card to supply its error tone. */
export function quietNoticeFailure(event: JournalEvent): boolean {
    const body = asString(event.payload.body);
    if (bridgeTextKind(body) === "error") return true;
    const kind = systemNotice(event)?.kind;
    return (
        (kind === "spawn" || kind === "queue" || kind === "restart") &&
        (/^❌/u.test(body) || /\b(?:failed|could not deliver|cannot resume)\b/i.test(body))
    );
}

/** Only remove a duplicate when its identity can be established from a visible card. */
export function quietTranscript(events: readonly JournalEvent[]): JournalEvent[] {
    const cards = events.filter(
        (e) =>
            e.type === "permission_request" ||
            e.type === "spawn_outcome" ||
            (e.type === "item" &&
                (e.payload.action === "created" || e.payload.action === "closed") &&
                (e.payload.consent === "spawn" || e.payload.consent === "chat")),
    );
    return events.filter((event, index) => {
        const p = event.payload;
        const next = events[index + 1];
        if (
            event.type === "mission" &&
            p.action === "updated" &&
            next?.type === "mission" &&
            next.convo_id === event.convo_id &&
            next.payload.action === "updated" &&
            p.num === next.payload.num
        )
            return false;
        if (
            event.type === "routine" &&
            p.action === "fired" &&
            typeof p.outcome === "string" &&
            /^(?:applied\b|delivered$)/.test(p.outcome)
        )
            return false;
        if (event.type !== "text" || isOperatorEvent(event)) return true;
        const notice = systemNotice(event);
        const body = asString(p.body);
        if (/^(?:[⚡📬]\s*)?Sending \d+ queued messages?:/u.test(body.trim()) && (!notice || notice.kind === "queue"))
            return false;
        if (!notice || !["spawn", "invite", "consent"].includes(notice.kind)) return true;
        return !cards.some((card) => {
            if (card.convo_id !== event.convo_id) return false;
            const c = card.payload;
            const spawn = card.type === "spawn_outcome" || c.kind === "agent_spawn";
            const chat = c.kind === "agent_chat";
            if ((notice.kind === "spawn" && !spawn) || (notice.kind === "invite" && !chat)) return false;
            if (card.type === "item") {
                return (
                    notice.kind === "consent" &&
                    typeof c.num === "number" &&
                    notice.summary.split(" · ").includes(`#${c.num}`)
                );
            }
            if (notice.kind === "consent" && card.type === "permission_request") {
                const from = asString(c.from_name);
                const task = asString(c.task);
                const topic = asString(c.topic);
                const [heading, subject] = notice.summary.split(" · ");
                if (
                    spawn &&
                    from &&
                    task &&
                    c.target_name &&
                    heading === `${from} → spawn on ${c.target_name}` &&
                    subject === task
                )
                    return true;
                if (
                    chat &&
                    from &&
                    topic &&
                    c.to_name &&
                    heading === `${from} → ${c.to_name} chat` &&
                    subject === topic
                )
                    return true;
            }
            if (notice.kind === "spawn" && card.type !== "spawn_outcome" && /\bfailed\b/i.test(body)) return false;
            const matches = (key: string) => typeof c[key] === "string" && !!c[key] && c[key] === p[key];
            return (
                matches("request_id") ||
                (notice.kind === "spawn" &&
                    card.type === "spawn_outcome" &&
                    typeof c.request_id === "string" &&
                    body.includes(`Spawn ${c.request_id}:`)) ||
                (notice.kind === "invite" &&
                    chat &&
                    typeof c.topic === "string" &&
                    !!c.topic &&
                    typeof c.from_name === "string" &&
                    body.includes(`Agent "${c.from_name}"`) &&
                    body.includes(`about "${c.topic}"`)) ||
                matches("room_id") ||
                (typeof c.item_num === "number" && new RegExp(`#${c.item_num}(?!\\d)`).test(notice.summary))
            );
        });
    });
}
