/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Who a message in a people chat is for (`to`), and what follows from it on screen. Apart from
 * people-chat-model.ts so the sheet that starts a chat doesn't carry it.
 */

import { agentName, noticeKind, peerOf } from "./people-chat-model";
import type { JournalEvent, PeopleChat } from "./types";

/**
 * The agents known to work in this chat: the header counts them, the details list them, and the box is for the
 * reader's own when it is one. A journal can't say whether the other person's agent is set up, so that one counts
 * once it has worked here: its state says so on a shared journal, its messages (`events`) on another one.
 */
export function agentsHere(chat: PeopleChat, events: readonly JournalEvent[] = []): PeopleChat["agents"] {
    if (chat.state !== "open") return [];
    return chat.agents.filter(
        ({ mine, ref, state }) =>
            state === "active" ||
            (!mine && events.some(({ payload }) => (payload.agent as { ref?: unknown } | undefined)?.ref === ref)),
    );
}

/** What the reader's own agent is called in a sentence. */
export function ownAgentName(chat: PeopleChat): string {
    const agent = chat.agents.find((row) => row.mine && row.state === "active");
    const name = agent && agentName(agent);
    return !name || name === "Your agent" ? "your agent" : name;
}

/** Whether the reader's own agent can be written to; without one every message is for the other person. */
export function ownAgentReady(chat: PeopleChat): boolean {
    return agentsHere(chat).some((agent) => agent.mine);
}

export const capitalised = (text: string): string => text.slice(0, 1).toUpperCase() + text.slice(1);

/** `addressed`: the journal takes `to`, so what the reader writes goes to their own agent first. */
export function readersLine(chat: PeopleChat, addressed = false): string {
    const peer = peerOf(chat).name;
    if (addressed && chat.state === "open")
        return `You and ${peer} can read this chat. Your messages go to ${
            ownAgentReady(chat) ? `${ownAgentName(chat)} unless you tap ${peer}` : peer
        }.`;
    if (addressed && (chat.state === "invited" || chat.state === "ended"))
        return `Only you and ${peer} can read this chat.`;
    if (chat.state === "invited")
        return `Only you and ${peer} can read this chat. Your agent stays out unless you ask it.`;
    if (chat.state === "waiting" || chat.state === "not_delivered")
        return `Only you can read your new messages until ${peer} opens the chat.`;
    return `Only you and ${peer} can read this chat. Your agents read it only when you ask.`;
}

/** Which folded line an event belongs in: the journal's updates, or what the other person does with their agent. */
export function foldKind(event: JournalEvent): "updates" | "agent" | undefined {
    const notice = event.payload.notice as { kind?: unknown; weight?: unknown } | null | undefined;
    if (event.type !== "text" || notice?.weight !== "fold") return;
    if (event.sender === "journal") return notice.kind === "chat.doc" ? "agent" : "updates";
    if (event.sender.startsWith("person:") && notice.kind === "chat.own_agent") return "agent";
}

/** The reader's newest message to their own agent, while neither an answer nor a line about it has come. */
export function unansweredAsk(events: readonly JournalEvent[]): JournalEvent | undefined {
    const handled = new Set<unknown>();
    for (let index = events.length - 1; index >= 0; index--) {
        const event = events[index];
        const { payload, sender, type } = event;
        if (type === "text" && payload.to === "own" && sender.startsWith("user:"))
            return handled.has(event.seq) ? undefined : event;
        const kind = noticeKind(event);
        // Work goes on for a while: its lines, and the post that it is done, answer the message they are about.
        if (sender === "journal" && payload.ask_seq !== undefined) handled.add(payload.ask_seq);
        if (
            (type === "text" && sender.startsWith("agent:") && !payload.chat_work) ||
            (type === "item" &&
                (payload.consent === "people_chat_card" || payload.consent === "people_chat_work") &&
                payload.action === "created") ||
            kind === "chat.timeout" ||
            kind === "chat.break"
        )
            return;
    }
}
