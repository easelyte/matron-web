/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Quiet mode, rows that carry nothing the person has to act on. Only what is shown changes: a row
 * that waits on the person or reports a failure is never left out.
 */

import type { ItemCardFold } from "../../tracker/cards";
import { agentChatCardKey, parseAgentChatRequest, type AgentChatResolution } from "../../agent-chat";
import type { CoordinatorDecision } from "../../coordinator-consent";
import { asString, spawnOutcomeKind, type EventPayload, type JournalEvent } from "../../types";
import { malformedAgentRequest } from "./quiet-system";

const OTHER_KINDS = ["question", "decision", "notice"];

/**
 * A task card that waits on nobody and says nothing: the agent's own bookkeeping. The card draws
 * its item's latest state (`itemCards`), so that is what is read. A closing comment is a reply
 * and stays.
 */
function quietTask(event: JournalEvent, itemCards?: ItemCardFold): boolean {
    const p = itemCards?.restated.get(event.seq) ?? event.payload;
    const action = asString(p.action);
    if (event.type !== "item" || (action !== "created" && action !== "closed")) return false;
    if (OTHER_KINDS.includes(asString(p.kind))) return false;
    if (action === "closed") return !p.comment;
    return asString(p.awaiting) !== "user";
}

/** Whether Quiet leaves this event out of the transcript. */
function quietCut(event: JournalEvent, itemCards?: ItemCardFold): boolean {
    return event.type === "milestone" || quietTask(event, itemCards);
}

/** Quiet only: the transcript without the rows Quiet cuts. */
export function quietCuts(events: readonly JournalEvent[], itemCards?: ItemCardFold): JournalEvent[] {
    const cut = (event: JournalEvent): boolean => quietCut(event, itemCards);
    return events.some(cut) ? events.filter((event) => !cut(event)) : (events as JournalEvent[]);
}

/** What the timeline knows about how its asks were answered (the same maps its cards read). */
export interface AskAnswers {
    spawnOutcomes: ReadonlyMap<string, EventPayload>;
    agentChatResolutions: ReadonlyMap<string, AgentChatResolution>;
    coordinatorDecisions: ReadonlyMap<string, CoordinatorDecision>;
    /** The spawned child session's status, once known (its failure unfolds the ask). */
    childStatus?: string;
    /** The card would offer Stop chat (it is not read-only). */
    canStop?: boolean;
}

/**
 * Quiet only: the one line an ask folds to, or undefined while its card must stay. A spawn or
 * agent-chat ask folds once it is approved (by the Coordinator's standing approval or a tap);
 * one that waits, was declined, expired or failed keeps its card.
 */
export function foldedAsk(
    event: JournalEvent,
    answers: AskAnswers,
):
    | {
          text: string;
          roomId?: string;
          stopConvoId?: string;
          choices?: { label: string; value: string }[];
      }
    | undefined {
    const p = event.payload;
    if (event.type !== "permission_request" || malformedAgentRequest(event)) return undefined;
    const key = agentChatCardKey(event);
    if (asString(p.kind) === "agent_chat") {
        const request = parseAgentChatRequest(p);
        const resolution = answers.agentChatResolutions.get(key);
        const approved = resolution
            ? resolution.kind === "answered" && resolution.approved
            : answers.coordinatorDecisions.get(key)?.approved;
        if (!request || !approved) return undefined;
        return {
            text: `${request.fromName || "Agent"} · ${request.topic || request.fromConvoTitle || "Chat request"} · Approved`,
        };
    }
    if (asString(p.kind) !== "agent_spawn") return undefined;
    const outcome = answers.spawnOutcomes.get(asString(p.request_id));
    const kind = outcome ? spawnOutcomeKind(outcome) : undefined;
    const started = kind === "started";
    if (!started && (outcome || !answers.coordinatorDecisions.get(key)?.approved)) return undefined;
    // The child that started and then failed reads as the full card does: Failed, not Started.
    if (answers.childStatus === "failed") return undefined;
    const child = asString(outcome?.child_convo_id);
    const finished = answers.childStatus === "done" || answers.childStatus === "stopped";
    const stopConvoId =
        started && child && answers.canStop && !finished && answers.coordinatorDecisions.get(key)?.approved
            ? child
            : undefined;
    const title = asString(p.topic) || asString(p.task).split("\n")[0] || "New chat request";
    const text = `${asString(p.from_name) || asString(p.from_convo_title) || "Assistant"} · ${title} · ${started ? "Started" : "Approved"}`;
    return { text, stopConvoId, roomId: started ? asString(outcome?.room_id) || undefined : undefined };
}
