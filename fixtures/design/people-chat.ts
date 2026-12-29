/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import type { ClientState, Conversation, JournalEvent, PeopleChat } from "../../src/journal/types";
import { CHATS_DEMO_NOW } from "./chats-demo";

const sam = { name: "Sam", address: "sam@north.test", me: true };
const priya = { name: "Priya", address: "priya@harbor.test", me: false };
const id = "person-chat";

function conversation(convoId: string, title: string, state: PeopleChat["state"], unread: number): Conversation {
    return {
        id: convoId,
        title,
        chat_kind: "people",
        people_chat: {
            id: "pr_" + convoId,
            convo_id: convoId,
            state,
            role: state === "invited" ? "invitee" : "starter",
            people: [sam, { ...priya, name: title, address: title === "Priya" ? priya.address : "sam@north.test" }],
            agents: [],
            updated_at: CHATS_DEMO_NOW,
        },
        created_at: CHATS_DEMO_NOW,
        last_seq: 10,
        read_up_to_seq: 0,
        session_state: "idle",
        unread_count: unread,
        snippet: "Morning! Can we sort the launch examples today?",
    };
}

export function peopleChatFixture(state: ClientState, variant: string, list: boolean): void {
    if (variant === "absent") return;
    if (state.session) state.session = { ...state.session, serverUrl: location.origin, username: "Sam" };
    state.peopleChatEnabled = variant !== "switched-off";
    state.connection = variant === "offline" ? "offline" : "online";
    const view: PeopleChat["state"] =
        variant === "waiting" || variant === "invited" || variant === "not_delivered"
            ? variant
            : ["ended", "expired", "cooldown"].includes(variant)
              ? "ended"
              : "open";
    const invitee = view === "invited" || variant === "phone";
    const row = conversation(id, invitee ? "Sam" : "Priya", view, 2);
    const chat = row.people_chat!;
    if (invitee) {
        chat.role = "invitee";
        chat.people = [
            { ...priya, me: true },
            { ...sam, me: false },
        ];
        if (state.session) state.session = { ...state.session, username: "Priya" };
    }
    chat.undelivered = variant === "undelivered";
    if (view === "open") {
        chat.agents = [
            { ref: "pa_local", label: "Opus", mine: true },
            { ref: "r:pa_peer", name: `${row.title}'s agent`, mine: false },
        ];
        chat.readers = ["me", "peer", "pa_local", "r:pa_peer"];
    }
    state.conversations = [row, ...state.conversations];
    // The production database filters private activity conversations before exposing the list.
    state.selectedConversationId = list ? undefined : id;
    state.sessionStatus = undefined;
    state.activity = undefined;
    state.pendingMessages = [];
    state.events = [];
    if (list) return;
    const event = (sender: string, body: string, payload: JournalEvent["payload"] = {}): void => {
        const seq = state.events.length + 1;
        state.events.push({
            convo_id: id,
            seq,
            ts: CHATS_DEMO_NOW - (10 - seq) * 60_000,
            type: "text",
            sender,
            payload: { body, ...payload },
        });
    };
    if (variant === "dates") {
        event("journal", "Quiet again.", { notice: { weight: "fold" } });
        state.events[0].ts -= 86_400_000;
        event("journal", "Messages delivered.", { notice: { weight: "fold" } });
        event("person:Priya", "Yesterday’s message.", { via: "user", sent_at: CHATS_DEMO_NOW - 86_400_000 });
        event("user:Sam", "Today’s reply.");
        return;
    }
    if (view === "invited") {
        event("journal", "Sam wants to chat with you.", { notice: "chat.invited" });
        event("person:Sam", "Morning! Can we sort the launch examples today?", { via: "user" });
    } else if (view === "waiting" || view === "not_delivered") {
        event("journal", "You started this chat with Priya. Agents stay out unless their own person asks them in.", {
            notice: "chat.started",
        });
        event("user:Sam", "Morning! Can we sort the launch examples today?");
    } else if (view === "ended") {
        event("user:Sam", "Morning! Can we sort the launch examples today?");
        if (variant === "expired") event("journal", "Priya didn't open the chat.", { notice: "chat.ended" });
        else event("journal", "Priya ended the chat.", { notice: "chat.ended" });
        if (variant === "cooldown") event("journal", "You can ask Priya again tomorrow.", { notice: "chat.cooldown" });
    } else if (variant !== "empty") {
        const me = invitee ? "Priya" : "Sam";
        event("journal", `You and ${row.title} opened the chat.`, { notice: "chat.opened" });
        event(`person:${row.title}`, "Morning! I read the draft. The launch examples sound a bit stiff.", {
            via: "user",
        });
        event(`user:${me}`, "Agreed. Can we make them warmer? Under 40 words each.");
        event("agent:example", "Warmer versions:\n1. Your week, sorted before Monday.\n2. Less admin, more making.", {
            agent_ref: "pa_local",
        });
        event("journal", `${row.title}'s agent is quiet again.`, { notice: { kind: "chat.quiet", weight: "fold" } });
        event("journal", "Queued messages delivered.", { notice: { kind: "chat.delivered", weight: "fold" } });
        event(`person:${row.title}`, "The first two fit. Let’s keep them.", {
            via: "agent",
            agent: { ref: "r:pa_peer" },
        });
        event(`user:${me}`, "Good catch. I’ll update the draft.");
    }
}
