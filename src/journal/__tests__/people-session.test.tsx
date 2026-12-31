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
import { JournalDatabase } from "../database";
import { loadChatsSkin } from "../chats-look";
import { setAllLooks } from "../look";
import { classifyEvent } from "../notifications";
import { unansweredAsk } from "../people-chat-to";
import { mergeEvents } from "../people-session";
import type { ClientState, Conversation, JournalEvent, PeopleChat } from "../types";

jest.mock("../../../res/matron-logo-simple.svg", () => "matron-logo.svg");
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const now = Date.now();
const chat: PeopleChat = {
    id: "pr_test",
    convo_id: "chat",
    state: "open",
    role: "starter",
    updated_at: 1,
    people: [
        { name: "Sam", me: true },
        { name: "Priya", me: false },
    ],
    agents: [
        {
            ref: "pa_mine",
            name: "Claude",
            label: "Your agent",
            mine: true,
            state: "active",
            session: { convo_id: "work", state: "ready", kind: "claude" },
        },
        { ref: "r:pa_peer", name: "Priya's agent", mine: false },
    ],
};
const base: Conversation = {
    id: "chat",
    title: "Priya",
    unread_count: 0,
    snippet: "",
    session_state: "done",
    created_at: 1,
    last_seq: 1,
    read_up_to_seq: 1,
};
const row: Conversation = { ...base, chat_kind: "people", people_chat: chat };
const sessionRow = (session_state = "done"): Conversation => ({
    ...base,
    id: "work",
    title: "Chat with Priya",
    session_state,
    people_chat_session: chat.id,
});

const event = (
    seq: number,
    sender: string,
    body: string,
    payload: JournalEvent["payload"] = {},
    type = "text",
    convo_id = "chat",
): JournalEvent => ({ seq, ts: now + seq, convo_id, type, sender, payload: { body, ...payload } }) as JournalEvent;
const work = (seq: number, type: string, payload: JournalEvent["payload"], sender = "agent:claude"): JournalEvent =>
    event(seq, sender, "", payload, type, "work");
const ask = event(1, "user:Sam", "make a plan", { to: "own" });
const told = work(2, "text", { body: "make a plan", people_chat_work: { v: 2, work_id: "cw_1" } }, "user:Sam");
const ran = (seq: number, command: string): JournalEvent => work(seq, "tool_output", { command, exit_code: 0 });
const post = event(20, "agent:chat", "Here's the plan.", { to: "own", agent_ref: "pa_mine" });

let close: (() => Promise<void>) | undefined;
beforeAll(async () => void (await loadChatsSkin()));
beforeEach(() => setAllLooks("new"));
afterEach(async () => {
    await close?.();
    close = undefined;
    setAllLooks("current");
    localStorage.clear();
    jest.restoreAllMocks();
});

async function open(
    events: JournalEvent[],
    session: { events?: JournalEvent[]; state?: string; rows?: Conversation[] } = {},
    overrides: Partial<ClientState> = {},
    people: Partial<PeopleChat> = {},
) {
    const node = document.createElement("div");
    document.body.append(node);
    const root = createRoot(node);
    const client = new MatronJournalClient();
    const internal = client as unknown as { state: ClientState; patch(patch: Partial<ClientState>): void };
    jest.spyOn(client, "canReadTimeline", "get").mockReturnValue(true);
    let rows = session.rows ?? [sessionRow(session.state)];
    let stored = session.events ?? [];
    jest.spyOn(client, "peopleSessions").mockImplementation(() => rows);
    const read = jest
        .spyOn(client, "conversationEvents")
        .mockImplementation(async (id) => (id === "work" ? stored : []));
    internal.state = {
        ...client.getSnapshot(),
        phase: "signed-in",
        connection: "online",
        peopleChatEnabled: true,
        peopleChatTo: true,
        features: { people_chat_session: 1 },
        conversations: [{ ...row, people_chat: { ...chat, ...people } }],
        selectedConversationId: row.id,
        session: { serverUrl: "https://work.test", token: "test", username: "Sam", userId: 1, deviceId: 1 },
        events,
        ...overrides,
    };
    const request = jest.spyOn(JournalApi.prototype, "request");
    const respond = (body: unknown): void =>
        void request.mockResolvedValue({ body: new TextEncoder().encode(JSON.stringify(body)) } as never);
    respond({ seq: 40 });
    const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
    await act(async () => root.render(<MatronApp client={client} />));
    await settle();
    close = async () => {
        await act(async () => root.unmount());
        node.remove();
    };
    const button = (name: string, from: ParentNode = document) =>
        [...from.querySelectorAll<HTMLButtonElement>("button")].find(
            (item) => (item.getAttribute("aria-label") ?? item.textContent) === name,
        );
    return {
        node,
        client,
        read,
        request,
        respond,
        button,
        settle,
        patch: (patch: Partial<ClientState>) => act(async () => internal.patch(patch)),
        works: async (events: JournalEvent[], state = "done") => {
            stored = events;
            rows = [{ ...sessionRow(state), last_seq: events.at(-1)?.seq ?? 1 }];
            await act(async () => internal.patch({}));
            await settle();
        },
        press: async (name: string, from?: ParentNode) => {
            const found = button(name, from);
            if (!found) throw new Error(`Missing button: ${name}`);
            await act(async () => found.click());
            await settle();
        },
        /** The rows of the timeline, by what they are. */
        rows: () =>
            [...node.querySelectorAll(".mj_ChatView_messageList > li")]
                .filter((item) => !item.matches(".mj_TimelineSpacer, .mj_DateDivider, .mj_HistoryRow"))
                .map((item) => item.querySelector(".mn_StepsCard")?.textContent ?? item.textContent ?? ""),
        timeline: () => node.querySelector(".mj_ChatView_timeline")?.textContent ?? "",
    };
}

test("two conversations merge into one order, whatever their times", () => {
    const one = event(1, "user:Sam", "a");
    const same = (seq: number, convo: string) => ({ ...event(seq, "agent:x", "", {}, "diff", convo), ts: now });
    const merged = mergeEvents([one, same(4, "chat")], [same(5, "work"), same(3, "work"), same(3, "work")]);
    expect(merged.map(({ seq }) => seq)).toEqual([1, 3, 4, 5]);
    // Work from before the messages on screen waits until those are loaded too.
    expect(mergeEvents([same(4, "chat")], [same(3, "work")]).map(({ seq }) => seq)).toEqual([4]);
});

test("the steps stand between the messages they were done for, and the session's own words nowhere", async () => {
    const view = await open([ask, post, event(30, "user:Sam", "shorter", { to: "own" })], {
        events: [
            told,
            ran(3, "cat notes.md"),
            ran(4, "npm test"),
            work(5, "text", { body: "I wrote the plan and posted it." }),
            work(31, "text", { body: "shorter" }, "user:Sam"),
            ran(32, "sed -i s/a/b/ plan.md"),
        ],
    });
    const rows = view.rows();
    expect(rows).toHaveLength(5);
    expect(rows[0]).toContain("make a plan");
    expect(rows[1]).toMatch(/^Done. 2 steps/);
    expect(rows[2]).toContain("Here's the plan.");
    expect(rows[3]).toContain("shorter");
    expect(rows[4]).toMatch(/^Done. 1 step/);
    expect(view.timeline()).not.toContain("I wrote the plan and posted it.");
    expect(view.timeline().match(/make a plan/g)).toHaveLength(1);
});

test("the wait says the agent is starting, until its session does something", async () => {
    const view = await open([ask], { events: [told] });
    expect(view.timeline()).toContain("Claude is starting…");
    await view.works([told], "running");
    expect(view.timeline()).not.toContain("Claude is starting…");
    expect(view.node.querySelector("[data-spec='chat.activity']")).not.toBeNull();
    expect(view.node.querySelector(".mj_Composer_wrapper[data-running]")).not.toBeNull();
});

test("Stop goes to the session, not to the other person", async () => {
    const view = await open([ask], { events: [told], state: "running" });
    const send = jest.spyOn(view.client, "sendMessage").mockResolvedValue(true);
    await view.press("Stop the current turn");
    expect(send).toHaveBeenCalledWith("!esc", "work");
});

test("a question is answered in the session", async () => {
    const view = await open([ask], {
        events: [told, work(3, "prompt", { question: "Which prices?", options: ["Old", "New"] })],
        state: "waiting",
    });
    const reply = jest.spyOn(view.client, "sendPromptReply").mockReturnValue(true);
    expect(view.timeline()).toContain("Which prices?");
    await view.press("New");
    expect(reply).toHaveBeenCalledWith(3, "New", undefined, "work");
});

describe.each(["quiet", "standard"] as const)("in the display mode %s", (display_mode) => {
    const userSettings = { notices: true, display_mode };
    const woken = work(3, "text", {
        body: "⏳ Session was idle — auto-resuming it now…",
        notice: { kind: "resume", summary: "Session resumed" },
    });
    const sending = work(4, "text", { body: "📬 Sending 1 queued message" });

    test.each(["claude", "codex"])("everything the session of %s shows is drawn as what it is", async (kind) => {
        const [mine, peer] = chat.agents;
        const agents = [{ ...mine, name: kind, session: { ...mine.session!, kind } }, peer];
        const options = [
            { label: "Allow once", value: "perm:1:allow" },
            { label: "Deny", value: "perm:1:deny" },
        ];
        const events = [
            told,
            woken,
            sending,
            work(5, "prompt", { question: "Change “Launch plan”? Priya can see it.", options }),
            work(6, "permission_request", { tool_name: "Bash", description: "Send the list", options }),
            work(7, "file", { blob_ref: "list", name: "prices.zip", content_type: "application/zip", size: 9 }),
            work(8, "text", { body: " " }),
        ];
        const check = async (view: Awaited<ReturnType<typeof open>>) => {
            expect(view.timeline()).toContain("Change “Launch plan”? Priya can see it.");
            expect(view.node.querySelectorAll(".mj_ChatView_messageList .mj_PromptCard")).toHaveLength(2);
            expect(view.timeline()).toContain("prices.zip");
            // Only the reader's own message is one, and nothing is an empty bubble.
            expect(view.node.querySelectorAll(".mj_PeopleMessage")).toHaveLength(1);
            for (const bubble of view.node.querySelectorAll(".mj_ChatView_messageList .mj_EventTile"))
                expect(bubble.textContent?.trim()).toBeTruthy();
            // As in any chat: small lines, and none in Quiet.
            expect(view.timeline().includes("queued message")).toBe(display_mode === "standard");
            const reply = jest.spyOn(view.client, "sendPromptReply").mockReturnValue(true);
            await view.press("Deny", view.node.querySelector('[data-event-id="5"]')!);
            expect(reply).toHaveBeenCalledWith(5, "perm:1:deny", undefined, "work");
        };
        const live = await open([ask], { events: [told], state: "running" }, { userSettings }, { agents });
        await live.works(events, "waiting");
        await check(live);
        await close!();
        await check(await open([ask], { events, state: "waiting" }, { userSettings }, { agents }));
    });
});

test("a message without words or anything with it isn't drawn", async () => {
    const view = await open([ask, event(2, "agent:chat", " ", { to: "own", agent_ref: "pa_mine" }), post]);
    expect(view.rows()).toHaveLength(2);
});

test("a message the agent will read later shows once: its card says it waits, and goes once it was read", async () => {
    const queued = work(5, "prompt", {
        kind: "queued_release",
        prompt_id: "pr_1",
        items: [{ id: "pr_1::0", text: "Make it shorter." }],
        actions: [
            { id: "send", label: "Send now", intent: "primary" },
            { id: "cancel", label: "Cancel", intent: "neutral" },
        ],
    });
    const later = event(4, "user:Sam", "Make it shorter.", { to: "own" });
    const view = await open([ask, later], { events: [told, queued], state: "running" });
    const sent = jest.fn().mockReturnValue(true);
    Object.assign(view.client, { connection: { send: sent } });
    expect(view.timeline().match(/Make it shorter\./g)).toHaveLength(1);
    expect(view.timeline()).toContain("Queued message");
    await view.press("Send now");
    expect(sent).toHaveBeenCalledWith(expect.objectContaining({ convo_id: "work", target_seq: 5, choice: "send" }));
    Object.assign(view.client, { connection: undefined });
    const answer = (action: string, seq = 6): JournalEvent =>
        work(seq, "prompt_reply", { kind: "queued_release", action, prompt_id: "pr_1", released: ["pr_1::0"] });
    await view.works([told, queued, answer("cancel")]);
    expect(view.timeline()).toContain("Cancelled");
    await view.works([told, queued, answer("send", 7)]);
    expect(view.timeline().match(/Make it shorter\./g)).toHaveLength(1);
    expect(view.timeline()).not.toContain("Queued message");
});

test("work the reader stopped says so while it is folded, and so does work that failed", async () => {
    const stop = work(4, "text", { body: "!esc" }, "user:Sam");
    const broke = work(5, "tool_output", { command: "make photos", exit_code: 1 });
    const view = await open([ask], { events: [told, ran(3, "ls"), stop, broke] });
    expect(view.node.querySelector(".mj_TurnCard_metaVisible")?.textContent).toMatch(/^Stopped · /);
    expect(view.timeline()).not.toContain("!esc");
    const header = () => view.node.querySelector(".mj_TurnCard_metaVisible")?.textContent;
    await view.works([told, broke]);
    expect(header()).toBe("Failed");
    await view.works([told, ran(3, "cat notes.md"), { ...broke, seq: 6 }]);
    expect(header()).toBe("Last step failed · Read 1 file");
    await view.works([told, broke, ran(7, "make photos")]);
    expect(header()).toBe("2 steps · 1 step failed · Ran a command");
    const refused = (seq: number) => work(seq, "tool_output", { command: "cat notes.md", exit_code: 1, denied: true });
    await view.works([told, refused(3), ran(8, "make photos")]);
    expect(header()).toBe("2 steps · 1 step refused · Ran a command");
    await view.works([told, broke, ran(6, "make photos"), refused(7), refused(9)]);
    expect(header()).toBe("Last step refused · 1 earlier step refused, 1 earlier step failed · Ran a command");
    await view.works([told, broke], "running");
    expect(header()).toBe("1 step · 1 step failed");
});

test("making and changing a document are steps", async () => {
    const step = (seq: number, tool: string, description?: string): JournalEvent =>
        work(seq, "text", { body: "📄", step: { tool: `mcp__ask-user__${tool}`, description } });
    const view = await open([ask], { events: [told, step(3, "docs_create", "Launch plan")] });
    expect(view.node.querySelector(".mj_TurnCard_metaVisible")?.textContent).toBe("1 step · Wrote “Launch plan”");
    await view.works([told, ran(3, "cat notes.md"), step(4, "docs_shared_edit")]);
    expect(view.node.querySelector(".mj_TurnCard_metaVisible")?.textContent).toBe(
        "2 steps · Read 1 file, changed a document",
    );
});

test.each([
    ["perm:1:deny", "Denied"],
    ["perm:1:allow", "Answered"],
])("a question for leave says when it was denied: %s", async (choice, words) => {
    const options = [
        { label: "Allow once", value: "perm:1:allow" },
        { label: "Deny", value: "perm:1:deny" },
    ];
    const view = await open([ask], {
        events: [
            told,
            work(3, "prompt", { question: "Put it in the shared plan?", options }),
            work(4, "prompt_reply", { target_seq: 3, choice }, "user:Sam"),
        ],
    });
    expect(view.node.querySelector(".mj_Answered")?.textContent).toBe(words);
});

const own = (seq: number, payload: JournalEvent["payload"] = {}): JournalEvent =>
    event(seq, "journal", "Rent is 900.", { notice: "chat.private", agent_ref: "pa_mine", ask_seq: 1, ...payload });

test("an answer only the reader sees says so, says what it used, and is shown once", async () => {
    const used = [{ kind: "connector", name: "Gm\u202eail" }, { kind: "memories" }, { kind: "new" }];
    const view = await open([ask, own(20, { used })], { events: [told] });
    const tile = view.node.querySelector<HTMLElement>('[data-event-id="20"]')!;
    expect(tile.querySelector(".mj_SenderName")?.textContent).toMatch(/^Claude Only you see this/);
    expect(tile.textContent).toContain("Used: Gmail, your memories");
    let answer = (): void => undefined;
    view.request.mockReset();
    view.request.mockReturnValue(
        new Promise((resolve) => {
            answer = () => resolve({ body: new TextEncoder().encode('{"seq":21}') } as never);
        }),
    );
    const show = view.button("Show Priya")!;
    await act(async () => {
        show.click();
        show.click();
    });
    expect(view.request).toHaveBeenCalledTimes(1);
    expect(view.request).toHaveBeenCalledWith(
        "/people-chats/pr_test/show",
        expect.objectContaining({ method: "POST", body: { seq: 20 } }),
    );
    await act(async () => answer());
    await view.settle();
    expect(view.button("Show Priya")).toBeUndefined();
    expect(tile.textContent).toContain("Shown to Priya");
});

test("an answer shown on another device says so, and a failed one can be tried again", async () => {
    const view = await open([ask, own(20)], { events: [told] });
    view.request.mockRejectedValue(new Error("offline"));
    await view.press("Show Priya");
    expect(view.timeline()).toContain("That didn’t go through. Try again.");
    await view.patch({ events: [ask, own(20), event(21, "user:Sam", "Rent is 900.", { to: "peer", work_shown: 20 })] });
    expect(view.button("Show Priya")).toBeUndefined();
    expect(view.timeline()).toContain("Shown to Priya");
    // The message that took it there says nothing new, unless the answer itself isn't loaded.
    expect(view.timeline().match(/Rent is 900\./g)).toHaveLength(1);
    await view.patch({ events: [ask, event(21, "user:Sam", "Rent is 900.", { to: "peer", work_shown: 20 })] });
    expect(view.timeline()).toContain("To Priya");
});

test("before its first request the session answers already, and the details say what each agent does", async () => {
    const [mine, peer] = chat.agents;
    const session = { convo_id: null, state: "none" as const, kind: "claude" };
    const agents = [
        { ...mine, state: "idle", session },
        { ...peer, state: "active" },
    ];
    const view = await open([], { rows: [] }, {}, { agents });
    expect(view.node.querySelector(".mj_PeopleRecipient [role=status]")?.textContent).toBe("To Claude");
    expect(view.node.querySelector(".mj_ComposerAttach")).not.toBeNull();
    expect(view.node.querySelector(".mj_PeoplePanel")?.textContent).toContain(
        "Priya's agent does things for you only when Priya says yes.",
    );
});

test("without the switch, or before the agent is set up, the chat stays as it was", async () => {
    const work = { events: [told, ran(3, "ls")], state: "running" };
    const off = await open([ask], work, { features: {} });
    expect(off.timeline()).toContain("Waiting for Claude…");
    expect(off.rows()).toHaveLength(1);
    expect(off.read).not.toHaveBeenCalled();
    expect(off.button("Stop the current turn")).toBeUndefined();
    await close?.();
    const agents = [{ ref: "pa_mine", name: "Claude", mine: true, state: "unavailable" }];
    const none = await open([ask], work, {}, { agents });
    expect(none.rows()).toHaveLength(1);
});

test("an agent that can't be reached from the chat is said to be, and a message then has its line", async () => {
    const [mine, peer] = chat.agents;
    const away = { agents: [{ ...mine, session: { ...mine.session!, state: "unavailable" as const } }, peer] };
    const words = "Claude can't be reached from this chat right now.";
    const ask = event(1, "user:Sam", "anyone there?", { to: "own" });
    const line = event(2, "journal", "Claude couldn't answer. It may be offline.", { notice: "chat.timeout" });
    const view = await open([ask, line], {}, {}, away);
    expect(view.node.querySelector('.mj_PeopleBanner [role="status"]')?.textContent).toBe(words);
    expect(view.timeline()).toContain("Claude couldn't answer. It may be offline.");
    expect(view.timeline()).not.toContain("is starting");
    await view.patch({ conversations: [row] });
    expect(view.node.textContent).not.toContain(words);
});

test("while the agent answers as it did before sessions the screens are the older ones, an ended chat keeps its session's work", async () => {
    const [{ session: _, ...mine }, peer] = chat.agents;
    const older = { agents: [{ ...mine, agent_convo_id: "old" }, peer] };
    const ask = event(1, "user:Sam", "Do it", { to: "own" });
    const step = event(2, "agent:x", "", { command: "ls", exit_code: 0, output: "" }, "tool_output", "work");
    const view = await open([ask], { events: [step] }, {}, older);
    expect(view.node.querySelector(".mj_ComposerAttach, .mn_StepsCard")).toBeNull();
    expect(view.node.querySelector(".mj_PeoplePanel")?.textContent).toContain("It can't see your other chats");
    await view.patch({ conversations: [{ ...row, people_chat: { ...chat, ...older, state: "ended" } }] });
    await view.settle();
    expect(view.node.querySelector(".mn_StepsCard")).not.toBeNull();
});

test.each([
    ["codex", "Codex"],
    ["claude", "Claude"],
])("in a chat that ended the agent keeps its name: %s", async (agent_kind, name) => {
    // The journal lists no agents there any more.
    const rows = [{ ...sessionRow(), agent_kind }];
    const view = await open([ask, post, own(21)], { events: [told], rows }, {}, { state: "ended", agents: [] });
    const names = [...view.node.querySelectorAll(".mj_ChatView_messageList .mj_SenderName_displayName")];
    expect(names.map((item) => item.textContent)).toEqual([name, name]);
});

test("a session and its helpers are in no list, and a link to one opens its chat", async () => {
    const all = [row, sessionRow(), { ...base, id: "work:sub:1", parent_convo_id: "work" }, { ...base, id: "other" }];
    const request = { result: all } as never;
    const store = {
        transaction: () => ({
            objectStore: () => ({
                getAll: () => {
                    queueMicrotask(() => (request as { onsuccess?: () => void }).onsuccess?.());
                    return request;
                },
            }),
            set oncomplete(done: () => void) {
                queueMicrotask(done);
            },
        }),
    };
    const database = Object.create(JournalDatabase.prototype) as JournalDatabase;
    Object.assign(database, { database: store, peopleSessions: [] });
    expect((await database.conversations()).map(({ id }) => id).sort()).toEqual(["chat", "other"]);
    expect(database.peopleSessions.map(({ id }) => id)).toEqual(["work", "work:sub:1"]);

    const view = await open([ask], { rows: database.peopleSessions });
    expect(view.client.peopleChatAround("work")?.id).toBe("chat");
    expect(view.client.peopleChatAround("work:sub:1")?.id).toBe("chat");
    expect(view.client.peopleChatAround("other")).toBeUndefined();
});

test("a card of an agent with a session doesn't offer the Coordinator, and the details say what it can do", async () => {
    const card = event(
        2,
        "journal",
        "",
        { action: "created", item_id: "it_2", num: 2, consent: "people_chat_card" },
        "item",
    );
    jest.spyOn(MatronJournalClient.prototype, "readItem").mockResolvedValue({
        item: {
            id: "it_2",
            num: 2,
            kind: "question",
            title: "From your chat",
            body: "> Which date?",
            state: "open",
            consent: "people_chat_card",
            actions: ["Ask my Coordinator about this", "Dismiss"],
        },
        comments: [],
    } as never);
    const view = await open([ask, card]);
    expect(view.button("Dismiss")).toBeDefined();
    expect(view.button("Ask my Coordinator about this")).toBeUndefined();
    expect(view.node.querySelector(".mj_PeoplePanel")?.textContent).toContain(
        "Claude can work as in your other chats. If it uses your mail, memories or other chats, you see the answer first.",
    );
    expect(view.node.textContent).not.toContain("It can't see your other chats");
    await view.patch({ features: {} });
    await view.settle();
    expect(view.button("Ask my Coordinator about this")).toBeDefined();
});

test("a line about the work ends the wait for the message it is about, for no other, and is news unless silent", async () => {
    const failed = event(3, "journal", "Claude couldn't finish this.", {
        notice: "chat.work",
        work_id: "cw_1",
        work_state: "failed",
        ask_seq: ask.seq,
    });
    expect(unansweredAsk([ask, failed])).toBeUndefined();
    const second = event(2, "user:Sam", "and the dates", { to: "own" });
    expect(unansweredAsk([ask, second, failed])).toBe(second);
    expect(classifyEvent(failed, "done", true)).toEqual({ kind: "attention", people: true });
    expect(classifyEvent({ ...failed, payload: { ...failed.payload, silent: true } }, "done", true)).toBeNull();
    const view = await open([ask, failed]);
    expect(view.node.querySelector('[data-event-id="3"] .mj_QuietLine')?.textContent?.trim()).toBe(
        "Claude couldn't finish this.",
    );
});

test("a chat held at Strict until the computer is updated says so, only until then", async () => {
    const view = await open([ask], {}, {}, { level: "strict", limits_need_update: true });
    const line = "Strict until your computer is updated.";
    expect(view.node.textContent).toContain(line);
    await view.patch({ conversations: [{ ...row, people_chat: { ...chat, level: "open" } }] });
    expect(view.node.textContent).not.toContain(line);
});

const refusedShow = (seq: number): JournalApiError =>
    new JournalApiError("changed", 409, "doc_changed", undefined, { error: "doc_changed", seq });

test("a post whose document changed is not sent: the newer one says so and has the only button", async () => {
    const view = await open([ask, own(20)], { events: [told] });
    view.request.mockRejectedValue(refusedShow(21));
    await view.press("Show Priya");
    expect(view.timeline()).toContain("The document changed. Look at it again.");
    await view.patch({ events: [ask, own(20), own(21, { again_of: 20 })] });
    const tile = (seq: number) => view.node.querySelector<HTMLElement>(`[data-event-id="${seq}"]`)!;
    expect(view.button("Show Priya", tile(20))).toBeUndefined();
    expect(tile(20).textContent).not.toContain("The document changed");
    expect(tile(21).textContent).toContain("The document changed. Look at it again.");
    expect(view.button("Show Priya", tile(21))).toBeDefined();
    // Changed once more: only the last of the three can be shown.
    await view.patch({ events: [ask, own(20), own(21, { again_of: 20 }), own(22, { again_of: 20 })] });
    expect(view.button("Show Priya", tile(21))).toBeUndefined();
    expect(view.button("Show Priya", tile(22))).toBeDefined();
    // Sent from the newest: nothing is left to look at again.
    await view.patch({
        events: [ask, own(20), own(22, { again_of: 20 }), event(23, "user:Sam", "Rent is 900.", { work_shown: 22 })],
    });
    expect(view.timeline()).toContain("Shown to Priya");
    expect(view.timeline()).not.toContain("The document changed");
    expect(view.button("Show Priya")).toBeUndefined();
});

test("a post already sent has no button left on its newer copy", async () => {
    const again = own(21, { again_of: 20 });
    const sent = event(22, "user:Sam", "Rent is 900.", { to: "peer", work_shown: 20 });
    const view = await open([ask, own(20), again, sent], { events: [told] });
    expect(view.button("Show Priya")).toBeUndefined();
    expect(view.timeline()).not.toContain("The document changed");
    // The other way round: sent from the newer one, with the first still on screen.
    await view.patch({ events: [ask, own(20), again, { ...sent, payload: { ...sent.payload, work_shown: 21 } }] });
    expect(view.node.querySelector('[data-event-id="20"]')!.textContent).toContain("Shown to Priya");
});

test("the focus of a tapped button moves to the button of the newer copy", async () => {
    const view = await open([ask, own(20)], { events: [told] });
    view.request.mockRejectedValue(refusedShow(21));
    const show = view.button("Show Priya")!;
    show.focus();
    await act(async () => show.click());
    await view.patch({ events: [ask, own(20), own(21, { again_of: 20 })] });
    await view.settle();
    const newer = view.button("Show Priya")!;
    expect(newer.closest("[data-event-id]")!.getAttribute("data-event-id")).toBe("21");
    expect(document.activeElement).toBe(newer);
});

test.each([
    ["an own unknown level", { level: "paranoid" }],
    ["an unknown option in force", { limits: { own: "everything", theirs: "files", posts: "itself" } }],
    ["half the options", { limits: {} }],
])("what the app doesn't know reads as Strict: %s", async (_, inForce) => {
    const view = await open([ask], {}, {}, inForce as Partial<PeopleChat>);
    const details = view.node.querySelector(".mj_PeoplePanel")!.textContent;
    expect(details).toContain("reads this chat's files and works on its documents, nothing else.");
    expect(details).not.toContain("can work as in your other chats");
});

test.each([
    ["the options", { limits: { own: "anything", theirs: "files", posts: "ok" } }],
    ["an unknown way of posting", { limits: { own: "anything", theirs: "files", posts: "later" } }],
    ["the level", { level: "strict" }],
])("the details say that every post is approved: %s", async (_, inForce) => {
    const view = await open([ask], {}, {}, inForce as Partial<PeopleChat>);
    expect(view.node.querySelector(".mj_PeoplePanel")!.textContent).toContain("You approve every post.");
});

test.each([
    ["anything", {}, "can work as in your other chats. If it uses your mail"],
    ["anything", { level: "open" }, "can work as in your other chats. If it uses your mail"],
    [
        "asks first",
        { level: "careful" },
        "asks you before a command, the web, a file outside this chat's folder or passing work on. If it uses your mail",
    ],
    ["documents and files", { level: "strict" }, "reads this chat's files and works on its documents, nothing else."],
    // What is in force for this chat says it better than the level, which reads strict for a mix.
    [
        "the options over the level",
        { level: "strict", limits: { own: "asks", theirs: "never", posts: "itself" } },
        "asks you before a command, the web, a file outside",
    ],
] as const)("the details say what the agent may do in this chat: %s", async (_, inForce, sentence) => {
    for (const name of ["Claude", "Codex"]) {
        const mine = { ...chat.agents[0], name };
        const view = await open([ask], {}, {}, { ...inForce, agents: [mine, chat.agents[1]] });
        const details = view.node.querySelector(".mj_PeoplePanel")!.textContent;
        expect(details).toContain(`${name} ${sentence}`);
        if (sentence.startsWith("reads")) expect(details).not.toContain("your mail");
        await close?.();
        close = undefined;
    }
});
