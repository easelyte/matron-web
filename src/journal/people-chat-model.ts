/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { JournalApiError } from "./api";
import { makeDraftStore, peopleDraftStores } from "./composer-drafts";
import type { JournalEvent, PeopleChat, Session } from "./types";

export function peopleMessageTime(event: JournalEvent): number {
    const sentAt = event.payload.sent_at;
    return typeof sentAt === "number" && Number.isFinite(sentAt) && Math.abs(sentAt) <= 8.64e15 ? sentAt : event.ts;
}

export function peerOf(chat: PeopleChat): { name: string; address?: string } {
    return chat.people.find((person) => !person.me) ?? { name: "The other person" };
}

export function readersLine(chat: PeopleChat): string {
    const peer = peerOf(chat).name;
    if (chat.state === "invited")
        return `Only you and ${peer} can read this chat. Your agent stays out unless you ask it.`;
    if (chat.state === "waiting" || chat.state === "not_delivered")
        return `Only you can read your new messages until ${peer} opens the chat.`;
    return `Only you and ${peer} can read this chat. Your agents read it only when you ask.`;
}

export function noticeKind(event: JournalEvent): string | undefined {
    if (event.sender !== "journal") return;
    const notice = event.payload.notice;
    if (typeof notice === "string") return notice;
    const kind = (notice as { kind?: unknown } | null)?.kind;
    return typeof kind === "string" ? kind : undefined;
}

export function foldsNotice(event: JournalEvent): boolean {
    return (
        event.sender === "journal" &&
        event.type === "text" &&
        (event.payload.notice as { weight?: unknown } | null)?.weight === "fold"
    );
}

export function peerServer(chat: PeopleChat): string | undefined {
    const address = peerOf(chat).address;
    if (address?.includes("@")) return address.slice(address.lastIndexOf("@") + 1) || undefined;
}

export function agentName(agent: PeopleChat["agents"][number]): string {
    return agent.label && agent.label.toLowerCase() !== "your agent" ? agent.label : agent.name || "Your agent";
}

export function messageAuthor(
    chat: PeopleChat,
    event: JournalEvent,
): { label: string; badge?: string; agent: boolean; mine: boolean } {
    const mine = event.sender.startsWith("user:") || event.sender.startsWith("agent:");
    const agent = event.sender.startsWith("agent:") || (!mine && event.payload.via === "agent");
    if (agent) {
        // Both local and federated copies use agent.ref. Only original local posts use agent_ref.
        const ref = mine ? event.payload.agent_ref : (event.payload.agent as { ref?: unknown } | undefined)?.ref;
        const entry = chat.agents.find((row) => row.ref === ref && row.mine === mine);
        if (mine) {
            const name = entry ? agentName(entry) : "Your agent";
            return { agent, mine, label: name, ...(name !== "Your agent" && { badge: "your agent" }) };
        }
        const label = entry?.label || entry?.name || `${peerOf(chat).name}'s agent`;
        const name = entry?.name;
        return name && name !== label ? { agent, mine, label: name, badge: label } : { agent, mine, label };
    }
    return { agent, mine, label: mine ? "You" : peerOf(chat).name };
}

export function cleanPeopleChatText(text: string): string {
    return text
        .trim()
        .replace(/\r\n?|[\u0085\u2028\u2029]/g, "\n")
        .replace(/(?![\n\t\u200c\u200d])[\p{Cc}\p{Cf}\u{e0000}-\u{e007f}]/gu, "")
        .replace(/(?<=^|\n)(?:[^\S\n]*\n){2,}[^\S\n]*(?=\n|$)/gu, "\n");
}

export function checkPeopleChatText(text: string): string | undefined {
    const clean = cleanPeopleChatText(text);
    if (!clean.trim()) return "Enter a message.";
    if (clean.split("\n", 301).length > 300) return "That message is too long: over 300 lines.";
    if (clean.length > 16_000) return "That message is too long: over 16,000 characters.";
}

export const expiredPeopleInvite = "This invite has expired.";

export function peopleChatError(
    error: unknown,
    peer: string,
): { message: string; readOnly?: boolean; cooldown?: boolean } {
    if (error instanceof JournalApiError) {
        switch (error.body?.detail) {
            case "cooldown":
                return { message: `You can ask ${peer} again tomorrow.`, readOnly: true, cooldown: true };
            case "expired":
                return { message: expiredPeopleInvite, readOnly: true };
            case "ended":
                return { message: "This chat has ended.", readOnly: true };
        }
        if (error.status === 404) return { message: "This chat is unavailable.", readOnly: true };
    }
    return { message: "That didn’t go through. Try again." };
}

const firstMessageDrafts = new WeakMap<Session, EventTarget>();

export function firstMessageDraftEvents(session: Session): EventTarget {
    let events = firstMessageDrafts.get(session);
    if (!events) {
        events = new EventTarget();
        firstMessageDrafts.set(session, events);
    }
    return events;
}

/** Invite sheets and the composer share this page's draft store. */
export function sessionDrafts(session: Session | undefined) {
    return (session && peopleDraftStores.get(session)) ?? makeDraftStore(session, true);
}
