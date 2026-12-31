/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/* A people chat linked to a mission (`&peopleChat=link-…`), on Priya's side and on Sam's. */

import type { MatronJournalClient } from "../../src/journal/client";
import { sharedFixture } from "../../src/journal/new/projects/shared-fixtures";
import type {
    ClientState,
    JournalEvent,
    MissionDetail,
    MissionItemRef,
    PeopleChatLink,
    TrackerItem,
} from "../../src/journal/types";
import { CHATS_DEMO_NOW } from "./chats-demo";
import { peopleChatFixture } from "./people-chat";

const MISSION = "ms_reels";

const item = (num: number, title: string, more: Partial<TrackerItem> = {}): TrackerItem => ({
    id: `it_reel${num}`,
    num,
    kind: "task",
    state: "open",
    resolution: null,
    awaiting: "agent",
    rank: num,
    title,
    body: "Cut it for the small screen.",
    labels: [],
    links: [],
    supersedes: null,
    origin_convo_id: "",
    origin_device_id: 0,
    created_by: "user",
    created_at: CHATS_DEMO_NOW - 86_400_000,
    updated_at: CHATS_DEMO_NOW - 180_000,
    closed_at: null,
    mission_id: MISSION,
    mission_num: 4,
    comment_count: 0,
    last_comment_at: null,
    attachments: [],
    has_image: false,
    actions: [],
    ...more,
});

const workChat = (priya: boolean) => ({
    convo_id: "work-chat",
    title: priya ? "Reels edit" : "Reels plan",
    box: "laptop",
    can_report: true,
});

function card(kind: "allow" | "peer_words"): TrackerItem {
    const allow = kind === "allow";
    return item(990, allow ? "Let Codex do work from this chat?" : "Use Sam's words?", {
        id: "it_card",
        kind: "question",
        awaiting: "user",
        body: allow
            ? "It works in your chat “Reels edit”. Its answers are only for you. Sam sees which item changed."
            : "> The second one feels long to me",
        created_by: "agent",
        mission_id: null,
        mission_num: null,
        origin_convo_id: "person-chat",
        actions: ["Yes", "Not now"],
        consent: "people_chat_work",
    });
}

export function peopleWorkFixture(client: MatronJournalClient, state: ClientState, variant: string): void {
    const priya = !["link-sam", "link-mac", "link-peer"].includes(variant);
    peopleChatFixture(state, priya ? "to-priya" : "to-sam", false);
    if (variant !== "link-off") state.features = { ...state.features, people_chat_work: 1 };
    const row = state.conversations[0];
    const chat = row.people_chat!;
    const id = row.id;
    const [me, peer] = priya ? ["Priya", "Sam"] : ["Sam", "Priya"];
    const agent = priya ? "Codex" : "Claude";
    chat.agents[0].name = agent;
    const link: PeopleChatLink = {
        mission_id: MISSION,
        num: 4,
        title: "Reels",
        shared_by: priya ? "me" : "peer",
        linked_by: priya ? "peer" : "me",
        agent,
        can_work: true,
        work_chat: workChat(priya),
    };
    if (variant !== "link-none") chat.link = link;

    state.events = [];
    const event = (sender: string, body: string, payload: JournalEvent["payload"] = {}, type = "text"): number => {
        const seq = state.events.length + 1;
        state.events.push({
            convo_id: id,
            seq,
            ts: CHATS_DEMO_NOW - (7 - seq) * 60_000,
            type,
            sender,
            payload: { body, ...payload },
        } as JournalEvent);
        return seq;
    };
    const reel = { id: "it_reel12", num: 12, title: "Reel 2" };
    const line = (work: string, step: string, body: string, ask: number, more: object = {}): number =>
        event("journal", body, {
            notice: "chat.work",
            work_id: work,
            work_state: step,
            ask_seq: ask,
            work: { convo_id: "work-chat", item: { ...reel, shared: true }, ...more },
        });
    const showCard = (kind: "allow" | "peer_words"): void => {
        const shown = card(kind);
        event(
            "journal",
            shown.title,
            {
                item_id: shown.id,
                num: shown.num,
                kind: shown.kind,
                consent: shown.consent,
                title: shown.title,
                action: "created",
                chat_work: { card: kind, work_id: "cw_1", chat_id: chat.id, work_chat: link.work_chat },
            },
            "item",
        );
    };
    const file = { name: "reel-2-v3.mp4", mime: "video/mp4", size: 1_240_000, blob_ref: "fixture-clip-1" };
    const opinion = "The second one feels long to me";
    const answer = "Reel 2 is 22 seconds now. I cut the opening.";

    if (priya) {
        event("person:Sam", opinion, { via: "user", to: "peer" });
        const ask = event("user:Priya", "make the second one shorter", { to: "own" });
        if (variant === "link-ask" || variant === "link-off") showCard("allow");
        else if (variant === "link-words") showCard("peer_words");
        else if (variant === "link-busy") line("cw_1", "started", "Codex is on it: Reel 2", ask);
        else if (variant === "link-sign-in")
            event(
                "journal",
                "Codex needs to sign in again on your computer. Then send your message again, or tap Talk to Sam.",
                { notice: "chat.timeout", reason: "signed_out" },
            );
        else if (variant === "link-states") {
            state.events = [];
            const one = event("user:Priya", "make the second one shorter", { to: "own" });
            line("cw_1", "question", "Codex has a question: Reel 2", one, { text: "Keep the title card?" });
            const two = event("user:Priya", "yes, and add the song", { to: "own" });
            line("cw_1", "failed", "Codex couldn't finish: Reel 2", two, { text: "The song file is missing." });
            line("cw_2", "needs_ok", "Codex needs your OK", two);
            line("cw_3", "cannot_report", "This work chat can't report back. Pick another.", two);
        } else if (variant !== "link-none") {
            line("cw_1", "started", "Codex is on it: Reel 2", ask);
            line("cw_1", "done", "Codex finished: Reel 2", ask, {
                text: answer,
                item: { ...reel, shared: true, file },
            });
            event("agent:chat", "Priya's Codex finished: Reel 2", {
                agent_ref: "pa_local",
                silent: true,
                to: "own",
                chat_work: { state: "done", item: reel, file: true },
            });
        }
    } else {
        event("user:Sam", opinion, { to: "peer" });
        event("person:Priya", "Priya's Codex finished: Reel 2", {
            via: "agent",
            agent: { ref: "r:pa_peer" },
            to: "own",
            notice: { kind: "chat.own_agent", weight: "fold" },
            chat_work: { state: "done", item: reel, file: true },
        });
        if (variant === "link-mac") {
            const ask = event("user:Sam", "add the new length to the plan", { to: "own" });
            line("cw_2", "busy", "Claude is finishing something else and starts on this next", ask);
        }
    }
    row.snippet = String(state.events.at(-1)!.payload.body);
    row.last_ts = state.events.at(-1)!.ts;

    const items = [item(12, "Reel 2"), item(13, "Reel 3")].map((entry) =>
        priya ? entry : { ...entry, owner: { user_id: null, name: "Priya" }, shared_via: "grant" },
    );
    const mission = { ...sharedFixture(CHATS_DEMO_NOW)[0], id: MISSION, num: 4, title: "Reels" };
    mission.owner = { ...mission.owner, name: "Priya" };
    client.fetchSharedMissions = async () => [mission];
    client.fetchSharedMission = async () =>
        ({
            mission,
            milestones: [],
            items: items as MissionItemRef[],
            conversations: [],
        }) as MissionDetail;
    client.timelineApi = () =>
        ({
            item: async (ref: string) => ({ item: items.find((entry) => entry.id === ref), comments: [] }),
        }) as unknown as ReturnType<MatronJournalClient["timelineApi"]>;
    client.readItem = async () => ({ item: card(variant === "link-words" ? "peer_words" : "allow"), comments: [] });
    client.tapItem = async ({ label }) => {
        document.documentElement.dataset.peopleCardAction = label;
        return true;
    };
    client.selectConversation = async (convo) => {
        document.documentElement.dataset.peopleOpened = convo;
    };
    client.openTrackerItem = (num) => {
        document.documentElement.dataset.peopleItem = String(num);
    };
    document.title = `${me} and ${peer}`;
}
