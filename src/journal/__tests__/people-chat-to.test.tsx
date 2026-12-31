/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { act } from "react";
import { createRoot } from "react-dom/client";
import { MatronApp } from "../components";
import { MatronJournalClient } from "../client";
import { makeDraftStore } from "../composer-drafts";
import { readDraftRecipient, writePeopleMentions } from "../people-mention-drafts";
import type { ClientState, Conversation, JournalEvent, PeopleChat, PendingMessage } from "../types";

jest.mock("../../../res/matron-logo-simple.svg", () => "matron-logo.svg");
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const claude = { ref: "pa_mine", name: "Claude", label: "Your agent", mine: true, state: "active" };
const theirs = { ref: "r:pa_peer", name: "Priya's agent", mine: false };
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
    agents: [claude, theirs],
};
const row: Conversation = {
    id: "chat",
    title: "Priya",
    unread_count: 0,
    snippet: "",
    session_state: "done",
    created_at: 1,
    last_seq: 1,
    read_up_to_seq: 1,
    chat_kind: "people",
    people_chat: chat,
};
const session = { serverUrl: "https://to.test", token: "test", username: "Sam", userId: 1, deviceId: 1 };
const now = Date.parse("2026-06-10T12:00:00Z");
const fold = { to: "own", notice: { kind: "chat.own_agent", weight: "fold" } };

function event(
    seq: number,
    sender: string,
    body: string,
    payload: JournalEvent["payload"] = {},
    ts = now,
): JournalEvent {
    return { seq, ts, convo_id: row.id, type: "text", sender, payload: { body, ...payload } };
}

let close: (() => Promise<void>) | undefined;
beforeEach(() => localStorage.clear());
afterEach(async () => {
    await close?.();
    close = undefined;
    getSelection()?.removeAllRanges();
    jest.useRealTimers();
    jest.restoreAllMocks();
});

async function open(overrides: Partial<ClientState> = {}, people: Partial<PeopleChat> = {}) {
    await close?.();
    const node = document.createElement("div");
    document.body.append(node);
    const root = createRoot(node);
    const client = new MatronJournalClient();
    const internal = client as unknown as { state: ClientState; patch(patch: Partial<ClientState>): void };
    const other: Conversation = { ...row, id: "other", people_chat: undefined, chat_kind: undefined };
    internal.state = {
        ...client.getSnapshot(),
        phase: "signed-in",
        connection: "online",
        peopleChatEnabled: true,
        peopleChatTo: true,
        conversations: [{ ...row, people_chat: { ...chat, ...people } }, other],
        selectedConversationId: row.id,
        session: { ...session },
        ...overrides,
    };
    const send = jest.spyOn(client, "sendMessage").mockResolvedValue(true);
    await act(async () => root.render(<MatronApp client={client} />));
    await act(async () => undefined);
    close = async () => {
        await act(async () => root.unmount());
        node.remove();
    };
    const box = () => node.querySelector<HTMLTextAreaElement>("textarea")!;
    const button = (name: string) =>
        [...node.querySelectorAll<HTMLButtonElement>("button")].find(
            (item) => (item.getAttribute("aria-label") ?? item.textContent) === name,
        );
    return {
        node,
        send,
        box,
        button,
        patch: (patch: Partial<ClientState>) => act(async () => internal.patch(patch)),
        people: (next: Partial<PeopleChat>) =>
            act(async () => internal.patch({ conversations: [{ ...row, people_chat: { ...chat, ...next } }, other] })),
        line: () => node.querySelector(".mj_PeopleRecipient")?.textContent,
        press: (name: string) => act(async () => button(name)!.click()),
        key: (key: string) =>
            act(async () =>
                box().dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })),
            ),
        type: (text: string) =>
            act(async () => {
                Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box(), text);
                box().setSelectionRange(text.length, text.length);
                box().dispatchEvent(new Event("input", { bubbles: true }));
            }),
        bubble: (seq: number) => node.querySelector<HTMLElement>(`[data-event-id="${seq}"] .mj_Markdown`)!,
    };
}

const toClaude = "To ClaudeTalk to Priya";
const toPriya = "To Priya";

test("a message goes to the own agent, or to the other person for one message", async () => {
    const screen = await open();
    expect(screen.line()).toBe(toClaude);
    expect(screen.box().placeholder).toBe("Message Claude…");
    expect(screen.box().getAttribute("aria-label")).toBe("Message Claude");
    await screen.type("which song?");
    await screen.key("Enter");
    expect(screen.send).toHaveBeenLastCalledWith("which song?", row.id, [], "own");

    await screen.press("Talk to Priya");
    expect(screen.line()).toBe(toPriya);
    expect(screen.box().placeholder).toBe("Message Priya…");
    expect(document.activeElement).toBe(screen.box());
    await screen.press("Back to Claude");
    expect(screen.line()).toBe(toClaude);
    await screen.press("Talk to Priya");
    await screen.type("hello");
    await screen.key("Enter");
    expect(screen.send).toHaveBeenLastCalledWith("hello", row.id, [], "peer");
    expect(screen.box().value).toBe("");
    expect(screen.line()).toBe(toClaude);
});

test("an agent with no name is called your agent", async () => {
    const screen = await open({}, { agents: [{ ...claude, name: undefined }, theirs] });
    expect(screen.line()).toBe("To your agentTalk to Priya");
    expect(screen.box().placeholder).toBe("Message your agent…");
});

test("a failed send keeps the choice and the text", async () => {
    const screen = await open();
    screen.send.mockResolvedValueOnce(false);
    await screen.press("Talk to Priya");
    await screen.type("hello");
    await screen.key("Enter");
    expect(screen.node.textContent).toContain("Couldn't send the message.");
    expect([screen.line(), screen.box().value]).toEqual([toPriya, "hello"]);
});

test.each([
    ["own", "hi Claude", toClaude],
    ["peer", "hi there", toPriya],
    // Sent to the agent although it names Priya: × had been used.
    ["own", "tell me about @Priya", toClaude],
    // Sent before the journal took `to`.
    [undefined, "hi there", toPriya],
] as const)("a refused message (%s) comes back addressed as it was sent", async (to, body, line) => {
    const screen = await open();
    jest.spyOn(MatronJournalClient.prototype, "dismissAttachment").mockResolvedValue(undefined);
    const refused: PendingMessage = {
        localId: "refused",
        convoId: row.id,
        body,
        createdAt: 1,
        peopleDeviceId: 1,
        errorMessage: "your agent can't join this chat right now. Tap Talk to Priya to write to Priya",
        to,
    };
    await screen.patch({ pendingMessages: [refused] });
    expect([screen.line(), screen.box().value]).toEqual([line, body]);
    expect(screen.node.querySelector(".mj_ConnectionError")?.textContent).toMatch(/^Your agent can't join/);
});

test("the choice is kept with the draft across chats and a reload", async () => {
    const first = await open();
    await first.press("Talk to Priya");
    await first.type("half a mess");
    await first.patch({ selectedConversationId: "other" });
    await first.patch({ selectedConversationId: row.id });
    expect([first.line(), first.box().value]).toEqual([toPriya, "half a mess"]);
    const second = await open();
    expect([second.line(), second.box().value]).toEqual([toPriya, "half a mess"]);
    await second.press("Back to Claude");
    const third = await open();
    expect([third.line(), third.box().value]).toEqual([toClaude, "half a mess"]);
});

test("a draft written when every message was for the other person still is", async () => {
    const before = await open({ peopleChatTo: false });
    await before.type("half a message");
    const after = await open();
    expect([after.line(), after.box().value]).toEqual([toPriya, "half a message"]);
});

test("typing the other person's full name after @ switches the line, their agent's name does not", async () => {
    const screen = await open();
    await screen.type("ask @Pri");
    expect(screen.line()).toBe(toClaude);
    await screen.type("ask @Priya");
    expect(screen.line()).toBe(toPriya);
    await screen.type("ask @Priya's agent");
    expect(screen.line()).toBe(toClaude);
    await screen.type("@Priya hi");
    await screen.key("Enter");
    expect(screen.send).toHaveBeenLastCalledWith("@Priya hi", row.id, [], "peer");
});

test("× wins over the typed name until the box is empty", async () => {
    const screen = await open();
    await screen.type("@Priya");
    await screen.press("Back to Claude");
    expect(screen.line()).toBe(toClaude);
    await screen.type("@Priya likes blue");
    expect(screen.line()).toBe(toClaude);
    await screen.type("");
    await screen.type("@Priya");
    expect(screen.line()).toBe(toPriya);
});

test("the @ list says who it sends to, and picking someone switches the line", async () => {
    const screen = await open();
    await screen.type("@");
    expect(screen.node.querySelector(".mj_PeoplePicker .mj_PeopleSectionHeading")?.textContent).toBe("Send to");
    const rows = [...screen.node.querySelectorAll<HTMLElement>('[role="option"]')];
    expect(rows.map((item) => item.querySelector(".mj_PeopleIdentity")?.textContent)).toEqual([
        "Claudeyour agent",
        "Priyagets a notification",
        "Priya's agentonly Priya can ask it",
    ]);
    expect(rows.map((item) => item.getAttribute("aria-disabled"))).toEqual(["false", "false", "true"]);
    await act(async () => rows[1].click());
    expect([screen.line(), screen.box().value]).toEqual([toPriya, "@Priya "]);
    await screen.type("@Priya @");
    await act(async () => screen.node.querySelector<HTMLElement>('[role="option"]')!.click());
    expect([screen.line(), screen.box().value]).toEqual([toClaude, "@Priya @Claude "]);
});

test("without an agent that can answer, the box is for the other person and offers nothing else", async () => {
    for (const people of [
        { agents: [theirs] },
        { agents: [{ ...claude, state: "idle" }, theirs] },
        { state: "waiting" as const },
        { state: "invited" as const },
    ]) {
        const screen = await open({}, people);
        expect(screen.line()).toBe(toPriya);
        expect(screen.button("Back to Claude")).toBeUndefined();
        await screen.type("hello");
        await screen.key("Enter");
        expect(screen.send).toHaveBeenLastCalledWith("hello", row.id, [], "peer");
        expect(screen.line()).toBe(toPriya);
    }
    const ended = await open({}, { state: "ended" });
    expect(ended.line()).toBeUndefined();
});

test("a chat or an agent coming or going never readdresses a half-written message", async () => {
    const waiting = await open({}, { state: "waiting" });
    await waiting.type("for Priya");
    await waiting.people({ state: "open" });
    expect(waiting.line()).toBe(toPriya);
    expect(waiting.button("Back to Claude")).toBeDefined();
    await waiting.type("");
    expect(waiting.line()).toBe(toClaude);

    await waiting.type("for Claude");
    await waiting.people({ agents: [{ ...claude, state: "idle" }, theirs] });
    expect(waiting.line()).toBe("To your agentTalk to Priya");
    await waiting.press("Talk to Priya");
    expect(waiting.line()).toBe(toPriya);
});

const messages = [
    event(1, "person:Priya", "from Priya", { via: "user", to: "peer" }),
    event(2, "person:Priya", "@Sam Priya asks", { via: "agent", agent: { ref: theirs.ref }, to: "peer" }),
    event(3, "agent:chat", "from Claude", { agent_ref: claude.ref, to: "own" }),
    event(4, "user:Sam", "to Priya", { to: "peer" }),
];

test("tapping what the other person or their agent wrote to the reader answers them", async () => {
    const screen = await open({ events: messages });
    for (const seq of [1, 2]) {
        await act(async () => screen.bubble(seq).click());
        expect(screen.line()).toBe(toPriya);
        expect(document.activeElement).toBe(screen.box());
        await screen.press("Back to Claude");
    }
    for (const seq of [3, 4]) {
        await act(async () => screen.bubble(seq).click());
        expect(screen.line()).toBe(toClaude);
    }
    const replies = [...screen.node.querySelectorAll<HTMLButtonElement>(".mj_PeopleReply")];
    expect(replies.map((item) => item.textContent)).toEqual(["Reply to Priya", "Reply to Priya"]);
    await act(async () => replies[1].click());
    expect(screen.line()).toBe(toPriya);
});

test("selecting text or following a link is not a reply", async () => {
    const screen = await open({ events: messages });
    const bubble = screen.bubble(1);
    const press = () => act(async () => bubble.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true })));
    const click = (detail = 1, target: Element = bubble) =>
        act(async () => target.dispatchEvent(new MouseEvent("click", { bubbles: true, detail })));
    const select = () => getSelection()!.selectAllChildren(bubble);

    // A drag ends with a click.
    await press();
    select();
    await click();
    expect(screen.line()).toBe(toClaude);
    // The next press lets go of the selection.
    await press();
    getSelection()!.removeAllRanges();
    await click();
    expect(screen.line()).toBe(toClaude);
    // A double click selects a word, and takes back the reply its first click began.
    await press();
    await click();
    expect(screen.line()).toBe(toPriya);
    await press();
    select();
    await click(2);
    expect(screen.line()).toBe(toClaude);
    getSelection()!.removeAllRanges();

    const link = bubble.appendChild(document.createElement("a"));
    await press();
    await click(1, link);
    expect(screen.line()).toBe(toClaude);
});

test("the other person's talk with their agent folds by day and apart from the journal's updates", async () => {
    const update = { notice: { kind: "chat.delivered", weight: "fold" } };
    const screen = await open({
        events: [
            event(1, "person:Priya", "yesterday's", { via: "user", ...fold }, now - 86_400_000),
            event(2, "person:Priya", "first", { via: "user", ...fold }),
            event(3, "person:Priya", "second", { via: "agent", agent: { ref: theirs.ref }, ...fold }),
            event(4, "journal", "Messages delivered.", update),
            event(5, "person:Priya", "third", { via: "user", ...fold }),
            event(6, "person:Priya", "for you", { via: "agent", agent: { ref: theirs.ref }, to: "peer" }),
        ],
    });
    const folds = [...screen.node.querySelectorAll("details")];
    expect(folds.map((item) => item.querySelector("summary span")?.textContent)).toEqual([
        "Priya and their agent · 1 message",
        "Priya and their agent · 2 messages",
        "1 update",
        "Priya and their agent · 1 message",
    ]);
    expect(screen.bubble(2)).toBeNull();
    expect(screen.bubble(6).textContent).toContain("for you");
    await act(async () => {
        folds[1].open = true;
        folds[1].dispatchEvent(new Event("toggle"));
    });
    expect(
        [...folds[1].querySelectorAll(".mj_PeopleMessage")].map((item) => item.getAttribute("data-event-id")),
    ).toEqual(["2", "3"]);
    expect(folds[1].textContent).not.toContain("For you");
});

test("marks say who a message was for", async () => {
    const screen = await open({
        events: [...messages, event(5, "agent:chat", "@Priya Sam asks", { agent_ref: claude.ref, to: "peer" })],
    });
    const text = (seq: number) => screen.node.querySelector(`[data-event-id="${seq}"]`)!.textContent;
    expect(text(2)).toContain("Priya's agentFor you");
    expect(text(1)).not.toContain("For you");
    expect(text(5)).toContain("Priya gets a notification");
    expect(text(3)).not.toContain("gets a notification");
    expect(text(4)).toContain("To Priya");
    expect(text(3)).not.toContain("To Priya");
});

test("a message to the agent waits, then says that nothing came", async () => {
    jest.useFakeTimers({ now });
    const ask = event(2, "user:Sam", "which song?", { to: "own" });
    const events = [event(1, "user:Sam", "how long?", { to: "own" }), ask];
    const screen = await open({ events });
    const waits = () => [...screen.node.querySelectorAll(".mj_SendingLabel")].map((item) => item.textContent);
    expect(waits()).toEqual(["Waiting for Claude…"]);
    expect(screen.node.querySelector('[data-event-id="2"]')?.textContent).toContain("Waiting for Claude…");
    await act(async () => jest.advanceTimersByTimeAsync(34 * 60_000));
    expect(waits()).toEqual(["Waiting for Claude…"]);
    await act(async () => jest.advanceTimersByTimeAsync(60_000));
    expect(waits()).toEqual(["Claude didn't answer. Send it again, or tap Talk to Priya."]);
    await screen.patch({
        events: [...events, event(3, "agent:chat", "This one", { agent_ref: claude.ref, to: "own" })],
    });
    expect(waits()).toEqual([]);
});

test("an older journal keeps today's box and words, and gets no `to`", async () => {
    const screen = await open({ peopleChatTo: false, events: messages });
    expect(screen.line()).toBeUndefined();
    expect(screen.box().getAttribute("aria-label")).toBe("Message Priya");
    expect(screen.box().placeholder).toBe("Message Priya");
    expect(screen.node.textContent).toContain("Only you and Priya can read this chat. Your agents read it only");
    expect(screen.node.querySelector(".mj_PeopleReply")).toBeNull();
    await act(async () => screen.bubble(1).click());
    expect(document.activeElement).not.toBe(screen.box());
    await screen.type("@");
    expect(screen.node.querySelector(".mj_PeoplePicker")?.textContent).toMatch(/^Ask an agent.*answers this message/);
    await screen.type("hello");
    await screen.key("Enter");
    expect(screen.send).toHaveBeenLastCalledWith("hello", row.id);
});

test("before the welcome the box looks as this journal's last one left it", async () => {
    const cold = { peopleChatTo: undefined, peopleChatEnabled: undefined };
    expect((await open(cold)).line()).toBeUndefined();
    await open();
    expect((await open(cold)).line()).toBe(toClaude);
    await open({ peopleChatTo: false });
    expect((await open(cold)).line()).toBeUndefined();
});

test("a people chat has no general Reply: no arrow, swipe or button on selected text", async () => {
    const dispatch = async (target: EventTarget, type: string, props: object = {}) =>
        act(async () => {
            target.dispatchEvent(Object.assign(new Event(type, { bubbles: true, cancelable: true }), props));
        });
    const rect = Range.prototype.getBoundingClientRect;
    Range.prototype.getBoundingClientRect = () => new DOMRect(100, 200, 80, 16);
    try {
        for (const convo of ["other", row.id]) {
            const screen = await open({
                selectedConversationId: convo,
                events: [{ ...event(1, "agent:one", "hello there"), convo_id: convo }],
            });
            // The controls load on demand.
            await act(async () => void (await import("../QuoteReply")));
            const tile = screen.node.querySelector<HTMLElement>('[data-event-id="1"]')!;
            const text = [...tile.querySelectorAll("*")].find((node) => node.firstChild?.nodeValue === "hello there")!;
            const found: string[] = [];
            const look = (name: string, selector: string) => {
                if (document.querySelector(selector)) found.push(name);
            };
            await dispatch(text, "pointerover", { pointerType: "mouse" });
            look("arrow", ".mj_QuoteReplyHover");
            await dispatch(text, "touchstart", { touches: [{ clientX: 10, clientY: 10 }] });
            await dispatch(text, "touchmove", { touches: [{ clientX: 90, clientY: 11 }] });
            look("swipe", ".mj_QuoteReplySwipe");
            expect(tile.style.transform).toBe(convo === row.id ? "" : "translateX(64px)");
            await dispatch(text, "touchend", { touches: [] });
            getSelection()!.selectAllChildren(text);
            await dispatch(document, "selectionchange");
            await act(async () => new Promise((resolve) => setTimeout(resolve, 200)));
            look("selection", ".mj_QuoteReplySelection");
            expect(found).toEqual(convo === row.id ? [] : ["arrow", "swipe", "selection"]);
            getSelection()!.removeAllRanges();
        }
    } finally {
        Range.prototype.getBoundingClientRect = rect;
    }
});

const sendButton = (node: HTMLElement) => node.querySelector<HTMLButtonElement>(".mj_ComposerSend")!;
const alertText = (node: HTMLElement) => node.querySelector(".mj_ConnectionError")?.textContent;
const needsUpdate = "Not sent: this Matron needs an update.";

test("a held-back message for the own agent stays theirs on a journal that went back", async () => {
    await open();
    const screen = await open({ peopleChatTo: false });
    jest.spyOn(MatronJournalClient.prototype, "dismissAttachment").mockResolvedValue(undefined);
    const refused: PendingMessage = {
        localId: "refused",
        convoId: row.id,
        body: "a note for Claude",
        createdAt: 1,
        peopleDeviceId: 1,
        errorMessage: needsUpdate,
        to: "own",
    };
    await screen.patch({ pendingMessages: [refused] });
    await screen.patch({ pendingMessages: [] });
    expect([screen.line(), screen.box().value]).toEqual([toClaude, "a note for Claude"]);
    expect(alertText(screen.node)).toBe(needsUpdate);
    expect(sendButton(screen.node).disabled).toBe(true);
    await screen.key("Enter");
    // Writing on, or naming the other person, doesn't let it go either.
    await screen.type("a note for Claude about @Priya");
    await screen.key("Enter");
    expect(screen.line()).toBe(toClaude);
    expect(screen.send).not.toHaveBeenCalled();

    await screen.press("Talk to Priya");
    expect(screen.line()).toBeUndefined();
    expect(alertText(screen.node)).toBeUndefined();
    expect(document.activeElement).toBe(screen.box());
    await screen.key("Enter");
    expect(screen.send.mock.calls).toEqual([["a note for Claude about @Priya", row.id]]);
});

test("a draft for the own agent waits while the journal takes no `to`; new text goes as before", async () => {
    const before = await open();
    await before.type("a note for Claude");
    // While the page is open, and after a reload.
    await before.patch({ peopleChatTo: false });
    expect([before.line(), sendButton(before.node).disabled]).toEqual([toClaude, true]);
    const back = await open({ peopleChatTo: false });
    expect([back.line(), back.box().value]).toEqual([toClaude, "a note for Claude"]);
    await back.key("Enter");
    expect(back.send).not.toHaveBeenCalled();
    await back.patch({ peopleChatTo: true });
    expect([back.line(), sendButton(back.node).disabled]).toEqual([toClaude, false]);
    await back.patch({ peopleChatTo: false });

    await back.type("");
    expect(back.line()).toBeUndefined();
    await back.type("hello");
    expect(back.line()).toBeUndefined();
    await back.key("Enter");
    expect(back.send.mock.calls).toEqual([["hello", row.id]]);
    // Text begun there stays for the other person, also after a reload and an update.
    await back.type("see you");
    expect((await open({ peopleChatTo: false })).line()).toBeUndefined();
    expect((await open()).line()).toBe(toPriya);
});

test("another tab's send or choice never readdresses this tab's draft", async () => {
    const text = "a note for Claude";
    await (await open()).type(text);
    await close!();
    const stored = () => readDraftRecipient(session, row.id, text);
    expect(stored()).toEqual({ base: "own" });
    // The other tab sent something and removed the recipient, or chose Priya for its own text.
    for (const other of [
        () => writePeopleMentions(session, row.id, "", []),
        () => writePeopleMentions(session, row.id, "hi", [], { base: "own", pick: "peer" }),
    ]) {
        other();
        expect(stored()).toBeUndefined();
        const screen = await open();
        expect([screen.line(), screen.box().value]).toEqual([toClaude, text]);
        await screen.key("Enter");
        expect(screen.send).toHaveBeenLastCalledWith(text, row.id, [], "own");
        const drafts = makeDraftStore(session);
        drafts.setDraft(row.id, text);
        drafts.persist(row.id);
    }
    // Nor does the older journal get it, when nothing says who it was for.
    writePeopleMentions(session, row.id, "", []);
    const back = await open({ peopleChatTo: false });
    expect([back.line(), sendButton(back.node).disabled]).toEqual([toClaude, true]);
});

test("closing the page stores the draft's recipient again after another tab removed it", async () => {
    const screen = await open();
    await screen.press("Talk to Priya");
    await screen.type("hi Priya");
    writePeopleMentions(session, row.id, "", []);
    await act(async () => window.dispatchEvent(new Event("pagehide")));
    expect(readDraftRecipient(session, row.id, "hi Priya")).toEqual({ base: "own", pick: "peer" });
});

test("only drafts from before the journal first took `to` are for the other person", async () => {
    const drafts = makeDraftStore(session);
    const write = (id: string, text: string) => {
        drafts.setDraft(id, text);
        drafts.persist(id);
    };
    const second = { ...row, id: "chat2", people_chat: { ...chat, id: "pr_2", convo_id: "chat2" } };
    const conversations = [row, second];
    write(row.id, "from before");
    write(second.id, "also from before");
    expect((await open({ conversations })).line()).toBe(toPriya);
    // Marked at once, for the chats not opened yet too.
    expect((await open({ conversations, selectedConversationId: second.id })).line()).toBe(toPriya);
    await close!();
    // A journal that goes back and forth doesn't mark again.
    write(second.id, "unknown");
    await open({ conversations, peopleChatTo: false });
    expect((await open({ conversations, selectedConversationId: second.id })).line()).toBe(toClaude);
});

test("a draft with no recipient in a chat that isn't open yet is for the other person", async () => {
    await open();
    await close!();
    const drafts = makeDraftStore(session);
    drafts.setDraft(row.id, "a first message");
    drafts.persist(row.id);
    expect((await open({}, { state: "waiting" })).line()).toBe(toPriya);
    expect((await open()).line()).toBe(toPriya);
});

test("a double click takes back only the tap it began with", async () => {
    const screen = await open({ events: messages });
    const bubble = screen.bubble(1);
    const press = () => act(async () => bubble.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true })));
    const click = (detail = 1) =>
        act(async () => bubble.dispatchEvent(new MouseEvent("click", { bubbles: true, detail })));
    await screen.press("Talk to Priya");
    await press();
    await click();
    await screen.press("Back to Claude");
    await screen.type("a note for Claude");
    getSelection()!.selectAllChildren(bubble);
    // The first click only lets go of the selection.
    await press();
    getSelection()!.removeAllRanges();
    await click();
    await press();
    getSelection()!.selectAllChildren(bubble);
    await click(2);
    expect(screen.line()).toBe(toClaude);
});

test("a tap on a message changes nothing once there is text in the box", async () => {
    const screen = await open({ events: messages });
    await screen.type("a note for Claude");
    await act(async () => screen.box().blur());
    await act(async () => screen.bubble(1).click());
    await act(async () => screen.node.querySelector<HTMLButtonElement>(".mj_PeopleReply")!.click());
    expect([screen.line(), screen.box().value]).toEqual([toClaude, "a note for Claude"]);
    expect(document.activeElement).not.toBe(screen.box());
    await screen.type("");
    await act(async () => screen.bubble(1).click());
    expect(screen.line()).toBe(toPriya);
});

test("a send that finishes after leaving the chat and coming back resets the box", async () => {
    for (const typed of ["", "and another"]) {
        const screen = await open();
        let accept: (ok: boolean) => void = () => undefined;
        screen.send.mockImplementationOnce(() => new Promise((resolve) => (accept = resolve)));
        await screen.press("Talk to Priya");
        await screen.type("hello");
        await screen.key("Enter");
        await screen.patch({ selectedConversationId: "other" });
        await screen.patch({ selectedConversationId: row.id });
        if (typed) await screen.type(typed);
        await act(async () => accept(true));
        // What was written meanwhile keeps its recipient.
        expect([screen.line(), screen.box().value]).toEqual([typed ? toPriya : toClaude, typed]);
    }
});

test("the header, the details and the box agree on which agents work here", async () => {
    const idle = { ...claude, name: "Sam's agent", label: undefined, state: "idle" };
    // What a journal sends for the other person's agent: nothing, "idle" from another journal, or that it worked here.
    const [unknown, remote, used] = [theirs, { ...theirs, state: "idle" }, { ...theirs, state: "active" }];
    const spoke = [event(1, "person:Priya", "About 12 seconds.", { via: "agent", agent: { ref: theirs.ref } })];
    const alone = "You and Priya can read this chat. Your messages go to Priya.";
    const both = "You and Priya can read this chat. Your messages go to Claude unless you tap Priya.";
    for (const [agents, events, count, listed, line, readers] of [
        [[idle, unknown], [], "2 people", [], toPriya, alone],
        [[idle, remote], [], "2 people", [], toPriya, alone],
        [[idle, remote], spoke, "2 people, 1 agent", ["Priya's agent"], toPriya, alone],
        [[idle, used], [], "2 people, 1 agent", ["Priya's agent"], toPriya, alone],
        [[claude, unknown], [], "2 people, 1 agent", ["Claude"], toClaude, both],
        [[claude, used], [], "2 people, 2 agents", ["Claude", "Priya's agent"], toClaude, both],
    ] as const) {
        const screen = await open({ events: [...events] }, { agents: [...agents] });
        const panel = screen.node.querySelector<HTMLElement>(".mj_PeoplePanel")!;
        expect(screen.node.querySelector(".mj_PeopleSubtitle")?.textContent).toBe(`People chat · ${count}`);
        expect([...panel.querySelectorAll(".mj_PeoplePanelAgent strong")].map((name) => name.textContent)).toEqual(
            listed,
        );
        expect(panel.textContent!.includes("Gets what you write")).toBe(line === toClaude);
        expect(screen.line()).toBe(line);
        expect(screen.node.querySelector(".mj_PeopleReaders")?.textContent).toBe(readers);
    }
    // The own agent can be set up while the chat is on screen.
    const screen = await open({}, { agents: [idle, unknown] });
    await screen.people({ agents: [claude, unknown] });
    expect(screen.line()).toBe(toClaude);
    expect(screen.node.querySelector(".mj_PeoplePanel")?.textContent).toContain("Gets what you write");
});

test("messages are drawn as in any chat: Markdown, one name a run, typed line breaks and mentions kept", async () => {
    const mention = (body: string, name: string) => [
        { start: body.indexOf(name), len: name.length, kind: "agent", ref: claude.ref },
    ];
    const asked = "**Hi**\n@Claude is this right?";
    const screen = await open({
        events: [
            event(1, "person:Priya", "one\ntwo [notes](https://example.test/notes) [item](matron://item/1)", {
                via: "user",
            }),
            event(2, "person:Priya", "![pic](https://example.test/a.png)", { via: "user" }),
            event(3, "person:Priya", "from the agent", { via: "agent", agent: { ref: theirs.ref } }),
            event(4, "user:Sam", asked, { to: "own", mentions: mention(asked, "@Claude") }),
            event(5, "agent:chat", "# Plan\n\none\ntwo", { agent_ref: claude.ref, to: "own" }),
            event(6, "agent:chat", "again", { agent_ref: claude.ref, to: "own" }),
            event(7, "agent:chat", "for them", { agent_ref: claude.ref, to: "peer" }),
        ],
    });
    const named = (seq: number) => !!screen.node.querySelector(`[data-event-id="${seq}"] .mj_SenderName`);
    expect([1, 2, 3, 4, 5, 6, 7].map(named)).toEqual([true, false, true, false, true, false, true]);
    expect(screen.bubble(1).textContent).toContain("one\ntwo");
    expect([1, 5].map((seq) => screen.bubble(seq).classList.contains("mj_PeopleTyped"))).toEqual([true, false]);
    expect([...screen.bubble(1).querySelectorAll("a[href]")].map((link) => link.getAttribute("href"))).toEqual([
        "https://example.test/notes",
    ]);
    expect(screen.bubble(2).querySelector("img")).toBeNull();
    expect(screen.bubble(4).querySelector("strong")?.textContent).toBe("Hi");
    expect(screen.bubble(4).querySelector(".mj_PeopleMention")?.textContent).toBe("@Claude");
    expect(screen.bubble(5).querySelector("h1")?.textContent).toBe("Plan");
});
