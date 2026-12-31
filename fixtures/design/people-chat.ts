/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import type { ClientState, Conversation, JournalEvent, PeopleChat, TrackerItem } from "../../src/journal/types";
import { CHATS_DEMO_NOW } from "./chats-demo";
import { HARMONY_TALK, harmonyTime } from "./harmony";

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
    // The journal that takes `to`: what a person writes goes to their own agent first.
    const addressed = variant.startsWith("to-");
    state.peopleChatTo = addressed;
    const invitee = view === "invited" || variant === "phone" || variant === "to-priya";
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
            {
                ref: "pa_local",
                name: invitee ? "Claude" : "Opus",
                label: "Your agent",
                mine: true,
                state: variant === "unavailable" ? "idle" : "active",
                box: "Main",
                agent_convo_id: "activity_test",
            },
            { ref: "r:pa_peer", name: `${row.title}'s agent`, mine: false, state: "active" },
        ];
        chat.readers = ["me", "peer", "pa_local", "r:pa_peer"];
    }
    if (addressed) {
        chat.agents[0].name = invitee ? undefined : "Claude";
        if (variant === "to-nobody") chat.agents.shift();
        // No computer here runs an agent, and the journal knows no more of the other person's.
        if (variant === "to-idle")
            chat.agents = [
                { ref: "pa_local", name: "Sam's agent", mine: true, state: "idle" },
                { ref: "r:pa_peer", name: "Priya's agent", mine: false },
            ];
        row.unread_count = 0;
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
    if (addressed) {
        if (variant === "to-harmony") harmonyScene(state, event);
        else addressedScene(variant, event);
        row.snippet = String(state.events.at(-1)!.payload.body);
        row.last_ts = state.events.at(-1)!.ts;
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
        event(
            `user:${me}`,
            invitee ? "Agreed. @Claude can you make them warmer?" : "Agreed. @Opus can you make them warmer?",
            {
                mentions: [{ kind: "agent", ref: "pa_local", start: 8, len: invitee ? 7 : 5 }],
            },
        );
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

/** The shared talk (./harmony), then a fold of each kind, a question nobody answered yet and one on its way. */
function harmonyScene(
    state: ClientState,
    event: (sender: string, body: string, payload?: JournalEvent["payload"]) => void,
): void {
    const peer = { via: "user", to: "peer" };
    const folded = { via: "user", to: "own", notice: { kind: "chat.own_agent", weight: "fold" } };
    const senders = {
        peer: ["person:Priya", peer],
        me: ["user:Sam", { to: "own" }],
        agent: ["agent:chat", { agent_ref: "pa_local", to: "own" }],
    } as const;
    for (const { by, body } of HARMONY_TALK) event(senders[by][0], body, senders[by][1]);
    event("journal", "Priya's agent is quiet again.", { notice: { kind: "chat.quiet", weight: "fold" } });
    event("journal", "Queued messages delivered.", { notice: { kind: "chat.delivered", weight: "fold" } });
    event("person:Priya", "how long should the second reel be?", folded);
    event("person:Priya", "ask sam if they like the blue one", folded);
    event("journal", "Priya's agent joined the chat.", { notice: "chat.agent_joined" });
    event("agent:chat", "@Priya the captions are ready.", { agent_ref: "pa_local", to: "peer" });
    event("user:Sam", "Yes, go with the blue one", { to: "peer" });
    event("user:Sam", "Yes please.", { to: "own" });
    state.events.forEach((row, index) => (row.ts = harmonyTime(index)));
    state.pendingMessages = [
        { localId: "harmony-pending", convoId: id, body: "Yes please.", createdAt: CHATS_DEMO_NOW, to: "own" },
    ];
}

/** The same moment on both sides: Priya asks their agent something, then has it ask Sam. */
function addressedScene(
    variant: string,
    event: (sender: string, body: string, payload?: JournalEvent["payload"]) => void,
): void {
    const question = "@Sam Priya asks: do you like the blue cover?";
    const asked = "how long should the second reel be?";
    const answer = "About 12 seconds. Short reels get watched to the end.";
    const passOn = "ask sam if they like the blue one";
    if (variant === "to-idle") {
        event("person:Priya", "Do you like the blue cover?", { via: "user", to: "peer" });
        event("user:Sam", "Yes, go with the blue one", { to: "peer" });
        return;
    }
    if (variant === "to-priya") {
        event("user:Priya", asked, { to: "own" });
        event("agent:chat", answer, { agent_ref: "pa_local", to: "own" });
        event("user:Priya", passOn, { to: "own" });
        event("agent:chat", question, {
            agent_ref: "pa_local",
            to: "peer",
            mentions: [{ kind: "person", ref: "peer", start: 0, len: 4 }],
        });
        return;
    }
    const folded = { to: "own", notice: { kind: "chat.own_agent", weight: "fold" } };
    const agent = { via: "agent", agent: { ref: "r:pa_peer" } };
    event("person:Priya", asked, { via: "user", ...folded });
    event("person:Priya", answer, { ...agent, ...folded });
    event("person:Priya", passOn, { via: "user", ...folded });
    event("person:Priya", question, {
        ...agent,
        to: "peer",
        mentions: [{ kind: "person", ref: "me", start: 0, len: 4 }],
    });
    if (variant === "to-sent") {
        event("user:Sam", "Yes, go with the blue one", { to: "peer" });
        event("user:Sam", "which song is best for a short reel?", { to: "own" });
    }
}

export function peopleChatCards(): TrackerItem[] {
    return (["notice", "question"] as const).map((kind, index) => ({
        id: "it_people_" + index,
        num: 982 + index,
        kind,
        state: "open",
        resolution: null,
        awaiting: "user",
        rank: index,
        title: "From your chat with Priya (written by your agent)",
        body:
            kind === "notice"
                ? "> Priya confirmed the wording."
                : "> Priya asked for last quarter’s numbers.\n> I can’t look them up here. \\[Report\\]\\(https://example.test/hidden\\)",
        labels: [],
        links: [{ url: "matron://convo/" + id, title: "People chat" }],
        supersedes: null,
        origin_convo_id: id,
        created_by: "agent",
        created_at: CHATS_DEMO_NOW,
        updated_at: CHATS_DEMO_NOW + index,
        closed_at: null,
        mission_id: null,
        mission_num: null,
        comment_count: 0,
        last_comment_at: null,
        attachments: [],
        has_image: false,
        actions: kind === "notice" ? ["Seen"] : ["Ask my Coordinator about this", "Dismiss"],
        consent: "people_chat_card",
    }));
}
