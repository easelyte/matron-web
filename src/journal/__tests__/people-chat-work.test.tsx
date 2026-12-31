/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { act } from "react";
import { createRoot } from "react-dom/client";
import { JournalApi, JournalApiError } from "../api";
import { MatronApp } from "../components";
import { MatronJournalClient } from "../client";
import { setAllLooks } from "../look";
import { rowConsentAnswers } from "../tracker/format";
import { fromTrackerItem } from "../new/for-you/model";
import { sharedFixture } from "../new/projects/shared-fixtures";
import { classifyEvent } from "../notifications";
import { unansweredAsk } from "../people-chat-to";
import { newFiles, workError, workView } from "../people-chat-work";
import type {
    ClientState,
    Conversation,
    JournalEvent,
    MissionDetail,
    PeopleChat,
    PeopleChatLink,
    SharedMission,
    TrackerItem,
} from "../types";

jest.mock("../../../res/matron-logo-simple.svg", () => "matron-logo.svg");
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const now = Date.now();
const link: PeopleChatLink = {
    mission_id: "ms_reels",
    num: 4,
    title: "Reels",
    shared_by: "me",
    linked_by: "peer",
    agent: "Codex",
    can_work: true,
    work_chat: { convo_id: "work-chat", title: "Reels edit", box: "laptop", can_report: true },
};
const chat: PeopleChat = {
    id: "pr_test",
    convo_id: "chat",
    state: "open",
    role: "starter",
    updated_at: 1,
    people: [
        { name: "Priya", me: true },
        { name: "Sam", me: false },
    ],
    agents: [
        { ref: "pa_mine", name: "Codex", label: "Your agent", mine: true, state: "active" },
        { ref: "r:pa_peer", name: "Sam's agent", mine: false },
    ],
};
const row: Conversation = {
    id: "chat",
    title: "Sam",
    unread_count: 0,
    snippet: "",
    session_state: "done",
    created_at: 1,
    last_seq: 1,
    read_up_to_seq: 1,
    chat_kind: "people",
    people_chat: chat,
};

const event = (
    seq: number,
    sender: string,
    body: string,
    payload: JournalEvent["payload"] = {},
    type = "text",
): JournalEvent => ({ seq, ts: now, convo_id: "chat", type, sender, payload: { body, ...payload } }) as JournalEvent;
const reel = { id: "it_2", num: 12, title: "Reel 2" };
const file = { name: "reel-2-v3.mp4", mime: "video/mp4", size: 10, blob_ref: "clip" };
const line = (seq: number, state: string, body: string, work: object = {}, id = "cw_1"): JournalEvent =>
    event(seq, "journal", body, {
        notice: "chat.work",
        work_id: id,
        work_state: state,
        ask_seq: 1,
        work: { convo_id: "work-chat", ...work },
    });
const card = (seq: number, action: string, kind = "allow"): JournalEvent =>
    event(
        seq,
        "journal",
        "Let Codex do work from this chat?",
        {
            item_id: "it_card",
            num: 90,
            kind: "question",
            consent: "people_chat_work",
            title: "Let Codex do work from this chat?",
            action,
            chat_work: { card: kind, work_id: "cw_1", chat_id: chat.id, work_chat: link.work_chat },
        },
        "item",
    );
const cardItem = {
    id: "it_card",
    num: 90,
    kind: "question",
    state: "open",
    awaiting: "user",
    title: "Let Codex do work from this chat?",
    body: "It works in your chat “Reels edit”.",
    actions: ["Yes", "Not now"],
    consent: "people_chat_work",
    labels: [],
    links: [],
    attachments: [],
    created_at: now,
    updated_at: now,
} as unknown as TrackerItem;
const ask = event(1, "user:Priya", "make the second one shorter", { to: "own" });
const theirPost = (seq: number, chatWork: object): JournalEvent =>
    event(seq, "person:Priya", "Priya's Codex finished: Reel 2", {
        via: "agent",
        agent: { ref: "r:pa_peer" },
        to: "own",
        notice: { kind: "chat.own_agent", weight: "fold" },
        chat_work: chatWork,
    });

describe("what the lines say", () => {
    it("keeps the newest line of a piece of work, and every one with words that last", () => {
        const { hidden, last } = workView([
            line(2, "started", "Codex is on it"),
            line(3, "question", "Codex has a question", { text: "Keep the title?" }),
            line(4, "progress", "Codex is on it", { text: "Cutting" }),
            line(5, "started", "Codex is on it", {}, "cw_2"),
            line(6, "done", "Codex finished", { text: "Done." }),
            event(7, "agent:chat", "Priya's Codex finished", { chat_work: { state: "done" } }),
        ]);
        expect([...hidden].sort()).toEqual([2, 4, 7]);
        expect(last).toBe(7);
    });

    it("shows a card once, until it is answered, and knows which answers were shown", () => {
        const view = workView([
            card(2, "created"),
            card(3, "updated"),
            event(4, "user:Priya", "Done.", { to: "peer", work_shown: 9 }),
        ]);
        expect([...view.hidden]).toEqual([3]);
        expect(view.cards.get("it_card")).toBe(3);
        expect(view.shown.has(9)).toBe(true);
        expect([...workView([card(2, "created"), card(3, "closed")]).hidden].sort()).toEqual([2, 3]);
    });

    it("calls a file new for a day, until its item is opened", () => {
        const events = [theirPost(2, { state: "done", item: reel, file: true })];
        expect([...newFiles(events, now, new Set())]).toEqual(["it_2"]);
        expect(newFiles(events, now, new Set(["it_2"])).size).toBe(0);
        expect(newFiles(events, now + 25 * 3_600_000, new Set()).size).toBe(0);
        expect(newFiles([theirPost(2, { state: "done", item: reel })], now, new Set()).size).toBe(0);
    });

    it("ends the wait for the message a line is about, and for no other", () => {
        expect(unansweredAsk([ask, line(2, "started", "Codex is on it")])).toBeUndefined();
        expect(unansweredAsk([ask, card(2, "created")])).toBeUndefined();
        const second = event(3, "user:Priya", "and the third", { to: "own" });
        expect(unansweredAsk([ask, second, line(4, "done", "Codex finished", { text: "Done." })])).toBe(second);
        // A reason this app does not know yet still answers the message.
        const reason = event(2, "journal", "Codex needs to sign in again.", { notice: "chat.other", ask_seq: 1 });
        expect(unansweredAsk([ask, reason])).toBeUndefined();
    });

    it("notifies of what is not quiet", () => {
        const done = line(2, "done", "Codex finished", { text: "Done." });
        expect(classifyEvent(done, "done", true)).toEqual({ kind: "attention", people: true });
        const quiet = { ...done, payload: { ...done.payload, silent: true } };
        expect(classifyEvent(quiet, "done", true)).toBeNull();
    });

    it("says why a tap did not go through", () => {
        const refused = (detail: string) => new JournalApiError("Conflict", 409, "conflict", undefined, { detail });
        expect(workError(refused("not_shared"), "Sam")).toBe("You and Sam don't share this mission any more.");
        expect(workError(refused("cannot_report"), "Sam")).toBe("This work chat can't report back. Pick another.");
        expect(workError(new Error("offline"), "Sam")).toBe("That didn’t go through. Try again.");
    });

    it("answers a card from For you with Yes or Not now, and shows quoted words as words", () => {
        expect(rowConsentAnswers(cardItem)).toEqual(["Yes", "Not now"]);
        const words = { ...cardItem, body: "> The second one\n> feels \\*long\\*" };
        expect(fromTrackerItem(words).body).toBe("The second one\nfeels *long*");
    });
});

let close: (() => Promise<void>) | undefined;
afterEach(async () => {
    await close?.();
    close = undefined;
    setAllLooks("current");
    localStorage.clear();
    jest.restoreAllMocks();
});

async function open(events: JournalEvent[], overrides: Partial<ClientState> = {}, people: Partial<PeopleChat> = {}) {
    const node = document.createElement("div");
    document.body.append(node);
    const root = createRoot(node);
    const client = new MatronJournalClient();
    const internal = client as unknown as { state: ClientState; patch(patch: Partial<ClientState>): void };
    jest.spyOn(client, "canReadTimeline", "get").mockReturnValue(true);
    internal.state = {
        ...client.getSnapshot(),
        phase: "signed-in",
        connection: "online",
        peopleChatEnabled: true,
        peopleChatTo: true,
        peopleChatWork: true,
        conversations: [{ ...row, people_chat: { ...chat, link, ...people } }],
        selectedConversationId: row.id,
        session: { serverUrl: "https://work.test", token: "test", username: "Priya", userId: 1, deviceId: 1 },
        events,
        ...overrides,
    };
    const items = [
        { ...reel, kind: "task", state: "open" },
        { id: "it_3", num: 13, title: "Reel 3", kind: "task", state: "open" },
    ];
    const mission = jest
        .spyOn(client, "fetchSharedMission")
        .mockResolvedValue({ items, milestones: [], conversations: [] } as unknown as MissionDetail);
    const read = jest.spyOn(client, "readItem").mockResolvedValue({ item: cardItem, comments: [] });
    const request = jest.spyOn(JournalApi.prototype, "request");
    const respond = (body: unknown): void =>
        void request.mockResolvedValue({ body: new TextEncoder().encode(JSON.stringify(body)) } as never);
    respond({ seq: 40 });
    // The panel stands beside the chat on a wide window only.
    const matchMedia = window.matchMedia;
    window.matchMedia = ((query: string) => ({
        matches: false,
        media: query,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
    })) as unknown as typeof window.matchMedia;
    await act(async () => root.render(<MatronApp client={client} />));
    await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
    close = async () => {
        await act(async () => root.unmount());
        node.remove();
        window.matchMedia = matchMedia;
    };
    const button = (name: string, from: ParentNode = document) =>
        [...from.querySelectorAll<HTMLButtonElement>("button")].find(
            (item) => (item.getAttribute("aria-label") ?? item.textContent) === name,
        );
    return {
        node,
        client,
        mission,
        read,
        request,
        respond,
        button,
        patch: (patch: Partial<ClientState>) => act(async () => internal.patch(patch)),
        press: async (name: string, from?: ParentNode) => {
            const found = button(name, from);
            if (!found) throw new Error(`Missing button: ${name}`);
            await act(async () => found.click());
            await act(async () => undefined);
        },
        timeline: () => node.querySelector(".mj_ChatView_timeline")?.textContent ?? "",
        panel: () => node.querySelector(".mj_PeoplePanel")?.textContent ?? "",
        subtitle: () => node.querySelector(".mj_PeopleSubtitle")?.textContent,
    };
}

/** Waits for a part of the app that loads on demand. */
async function shows(words: string): Promise<void> {
    for (let tries = 0; tries < 200 && !document.body.textContent?.includes(words); tries++)
        await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(document.body.textContent).toContain(words);
}

const finished = line(3, "done", "Codex finished: Reel 2", {
    text: "Reel 2 is 22 seconds now.",
    item: { ...reel, shared: true, file },
});

test("the answer takes the place of the line before it, for the reader alone until they show it", async () => {
    const view = await open([ask, line(2, "started", "Codex is on it: Reel 2")]);
    expect(view.subtitle()).toBe("Reels");
    expect(view.timeline()).toContain("Codex is on it: Reel 2");
    await view.patch({ events: [ask, line(2, "started", "Codex is on it: Reel 2"), finished] });
    expect(view.timeline()).not.toContain("Codex is on it");
    expect(view.timeline()).not.toContain("Codex finished");
    for (const words of ["Only you see this", "Reel 2 is 22 seconds now.", "reel-2-v3.mp4", "Sam can open it."])
        expect(view.timeline()).toContain(words);

    view.request.mockRejectedValueOnce(
        new JournalApiError("Conflict", 409, "conflict", undefined, { detail: "not_linked" }),
    );
    await view.press("Show Sam");
    expect(view.timeline()).toContain("This chat is not linked any more.");
    await view.press("Show Sam");
    expect(view.request).toHaveBeenLastCalledWith(
        "/people-chats/pr_test/work/cw_1/show",
        expect.objectContaining({ method: "POST", body: { seq: 3 } }),
    );
    expect(view.timeline()).toContain("Shown to Sam");
    expect(view.button("Show Sam")).toBeUndefined();
});

test("an answer already shown says so, and one the other person can't open does not claim it", async () => {
    const own = line(3, "done", "Codex finished", { text: "Done.", item: { ...reel, shared: false, file } });
    const view = await open([ask, own, event(4, "user:Priya", "Done.", { to: "peer", work_shown: 3 })]);
    expect(view.timeline()).toContain("Shown to Sam");
    expect(view.timeline()).toContain("On Reel 2.");
    expect(view.timeline()).not.toContain("can open it");
});

test("a reason this app does not know yet shows as its plain line", async () => {
    const view = await open([ask, line(2, "sign_in", "Codex needs to sign in again.")]);
    expect(view.node.querySelector('[data-event-id="2"] .mj_QuietLine')?.textContent?.trim()).toBe(
        "Codex needs to sign in again.",
    );
});

test("an agent that has to sign in again says so on a plain line, linked or not, and the wait ends", async () => {
    const body = "Codex needs to sign in again on your computer. Then send your message again, or tap Talk to Sam.";
    const signIn = event(2, "journal", body, { notice: "chat.timeout", reason: "signed_out" });
    expect(unansweredAsk([ask, signIn])).toBeUndefined();
    const view = await open([ask, signIn]);
    const shown = (): string | undefined =>
        view.node.querySelector('[data-event-id="2"] .mj_QuietLine')?.textContent?.trim();
    expect(shown()).toBe(body);
    await view.patch({ peopleChatWork: false });
    expect(shown()).toBe(body);
});

test("without a reason, or with one it does not know, the line is the ordinary one", async () => {
    const body = "Codex couldn't answer. Send your message again, or tap Talk to Sam.";
    for (const [seq, more] of [{}, { reason: "other" }].entries()) {
        const failed = event(seq + 2, "journal", body, { notice: "chat.timeout", ...more });
        expect(unansweredAsk([ask, failed])).toBeUndefined();
        const view = await open([ask, failed]);
        expect(view.node.querySelector(`[data-event-id="${seq + 2}"] .mj_QuietLine`)?.textContent?.trim()).toBe(body);
        await close?.();
        close = undefined;
    }
});

test("a line that needs the reader leads to the work chat", async () => {
    const view = await open([ask, line(2, "needs_ok", "Codex needs your OK")]);
    const select = jest.spyOn(view.client, "selectConversation").mockResolvedValue();
    await view.press("Open work chat");
    expect(select).toHaveBeenCalledWith("work-chat");
});

test("the card asks once; another work chat rewrites it and answers nothing", async () => {
    const view = await open([ask, card(2, "created")]);
    const tap = jest.spyOn(view.client, "tapItem").mockResolvedValue(true);
    expect(view.timeline()).toContain("It works in your chat “Reels edit”.");
    view.respond({
        link: null,
        missions: [],
        work_chats: [
            { convo_id: "plan", title: "Reels plan", box: "desk", can_report: true },
            { convo_id: "old", title: "Song ideas", box: "desk", can_report: false },
        ],
    });
    await view.press("Change work chat");
    expect(view.button("Song ideasCan’t report back")!.disabled).toBe(true);
    view.respond({
        people_chat: { ...chat, link: { ...link, work_chat: { ...link.work_chat, title: "Reels plan" } } },
    });
    await view.press("Reels plandesk");
    expect(view.request).toHaveBeenLastCalledWith(
        "/people-chats/pr_test/work-chat",
        expect.objectContaining({ method: "PUT", body: { convo_id: "plan" } }),
    );
    expect(document.querySelector("#mj-people-link")).toBeNull();
    expect(view.panel()).toContain("Codex works in: Reels plan");
    expect(tap).not.toHaveBeenCalled();

    view.read.mockResolvedValue({ item: { ...cardItem, body: "It works in “Reels plan”." }, comments: [] });
    await view.patch({ events: [ask, card(2, "created"), card(3, "updated")] });
    expect(view.timeline()).toContain("It works in “Reels plan”.");
    await view.press("Yes");
    expect(tap).toHaveBeenCalledWith(expect.objectContaining({ label: "Yes" }), expect.any(String));
    await view.patch({ events: [ask, card(2, "created"), card(3, "updated"), card(4, "closed")] });
    expect(view.node.querySelector(".mj_PeopleAgentCard")).toBeNull();
});

test("the card about the other person's words quotes them and offers no work chat", async () => {
    const view = await open([ask]);
    view.read.mockResolvedValue({ item: { ...cardItem, body: "> feels long\n\n> and loud" }, comments: [] });
    await view.patch({ events: [ask, card(2, "created", "peer_words")] });
    expect(view.node.querySelector("blockquote")?.textContent).toBe("feels long\n\nand loud");
    expect(view.button("Change work chat")).toBeUndefined();
});

test("the details list the mission's items, and unlinking asks first", async () => {
    const view = await open([ask, finished]);
    expect(view.panel()).toContain("Shared by you");
    expect(view.panel()).toContain("Reel 2 · New file");
    expect(view.panel()).toContain("Reel 3 · Open");
    expect(view.panel()).toContain("Linked by Sam");
    view.respond({ people_chat: chat });
    await view.press("Unlink");
    expect(view.request).not.toHaveBeenCalledWith(expect.stringContaining("people-chats"), expect.anything());
    await view.press("Unlink", document.querySelector("[role=alertdialog]")!);
    expect(view.request).toHaveBeenLastCalledWith(
        "/people-chats/pr_test/link",
        expect.objectContaining({ method: "DELETE" }),
    );
    expect(view.subtitle()).toContain("People chat");
    expect(view.button("Link to a mission")).toBeDefined();
});

test("a list of items that did not load can be read again", async () => {
    const view = await open([ask]);
    view.mission.mockRejectedValueOnce(new Error("offline"));
    await view.patch({
        conversations: [{ ...row, people_chat: { ...chat, link: { ...link, mission_id: "ms_other" } } }],
    });
    expect(view.panel()).toContain("Couldn’t load the list.");
    await view.press("Retry");
    expect(view.panel()).toContain("Reel 3 · Open");
});

test("a chat is linked to one of the missions the two share", async () => {
    const view = await open([ask], {}, { link: undefined });
    view.respond({
        link: null,
        missions: [{ mission_id: "ms_covers", num: 9, title: "Covers", shared_by: "peer" }],
        work_chats: [],
    });
    await view.press("Link to a mission");
    view.request.mockRejectedValueOnce(
        new JournalApiError("Conflict", 409, "conflict", undefined, { detail: "not_shared" }),
    );
    await view.press("CoversShared by Sam");
    expect(document.body.textContent).toContain("You and Sam don't share this mission any more.");
    view.respond({ people_chat: { ...chat, link: { ...link, title: "Covers" } } });
    await view.press("CoversShared by Sam");
    expect(view.request).toHaveBeenLastCalledWith(
        "/people-chats/pr_test/link",
        expect.objectContaining({ method: "PUT", body: { mission_id: "ms_covers" } }),
    );
    expect(view.subtitle()).toBe("Covers");
});

describe("the other person's finished work", () => {
    const people: Partial<PeopleChat> = {
        people: [
            { name: "Sam", me: true },
            { name: "Priya", me: false },
        ],
        link: { ...link, shared_by: "peer", agent: "Claude" },
    };
    beforeEach(() => setAllLooks("new"));
    const post = theirPost(2, { state: "done", item: reel, file: true });
    const shared = { ...sharedFixture(now)[0], id: "ms_reels", title: "Reels" } as SharedMission;

    it("stands open in the chat; its item opens there and goes back to the chat", async () => {
        const view = await open([post], {}, people);
        expect(view.node.querySelector(".mj_SystemGroup")).toBeNull();
        expect(view.timeline()).toContain("Priya's Codex finished: Reel 2");
        const item = jest.fn().mockRejectedValueOnce(new JournalApiError("Not found", 404, "not_found"));
        jest.spyOn(view.client, "timelineApi").mockReturnValue({ item } as never);
        const listed = jest.spyOn(view.client, "fetchSharedMissions").mockRejectedValue(new Error("offline"));
        await view.press("Reel 2New file");
        expect(view.timeline()).toContain("Not available any more");

        item.mockResolvedValue({
            item: {
                ...cardItem,
                ...reel,
                consent: null,
                body: "Cut it.",
                mission_id: "ms_reels",
                owner: { name: "Priya" },
            },
            comments: [],
        });
        await view.press("Reel 2Not available any more");
        await shows("Retry");
        expect(view.client.getSnapshot().trackerView?.view).toBe("missions");
        listed.mockResolvedValue([shared]);
        await view.press("Retry");
        await shows("Cut it.");
        expect(document.querySelector(".mn_SharedItem")?.textContent).toContain("Cut it.");
        await view.press("Back to Chat");
        expect(view.client.getSnapshot().trackerView).toBeUndefined();
        expect(view.timeline()).toContain("Priya's Codex finished: Reel 2");
    });

    it("says that a mission is shared no more", async () => {
        const view = await open([post], {}, people);
        const item = { ...cardItem, ...reel, mission_id: "ms_reels", owner: { name: "Priya" } };
        jest.spyOn(view.client, "timelineApi").mockReturnValue({ item: async () => ({ item, comments: [] }) } as never);
        jest.spyOn(view.client, "fetchSharedMissions").mockResolvedValue([]);
        await view.press("Reel 2New file");
        await shows("Not available any more");
        expect(document.body.textContent).toContain("Priya doesn't share this with you now.");
    });
});

test("where the journal does not offer it, nothing of it shows", async () => {
    const view = await open([ask, card(2, "created"), finished, theirPost(4, { state: "done", item: reel })], {
        peopleChatWork: false,
    });
    expect(view.subtitle()).toContain("People chat");
    expect(view.timeline()).toContain("Codex finished: Reel 2");
    expect(view.timeline()).not.toContain("Reel 2 is 22 seconds now.");
    expect(view.node.querySelector(".mj_PeopleAgentCard, .mj_PeopleLink, .mj_PeopleTile")).toBeNull();
    expect(view.node.querySelector(".mj_SystemGroup")).not.toBeNull();
    expect(view.panel()).not.toContain("mission");
    expect(view.mission).not.toHaveBeenCalled();
});
