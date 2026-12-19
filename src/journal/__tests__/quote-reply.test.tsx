/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

import { loadChatsSkin } from "../chats-look";
import { favoriteStore, MatronJournalClient, pinnedStore, unreadStore } from "../client";
import { MatronApp, resetCoordinatorEventsForTests } from "../components";
import { reloadLooks, setLook } from "../look";
import { MarkdownBody } from "../markdown";
import { formatMessageTime } from "../room-sender";
import {
    addQuote,
    clearQuotes,
    formatQuotedMessage,
    makeQuote,
    MAX_QUOTES,
    quoteExcerpt,
    quoteLink,
    quotesFor,
    removeLastQuote,
    removeQuote,
    resetQuotesForTests,
} from "../quote-reply";
import { SWIPE_REPLY_PX } from "../QuoteReply";
import type { ClientState, Conversation, JournalEvent, Session } from "../types";

jest.mock("../../../res/matron-logo-simple.svg", () => "matron-logo.svg");

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const quote = (seq: number, text: string, extra: Partial<Parameters<typeof makeQuote>[0]> = {}) =>
    makeQuote({
        convoId: "c1",
        seq,
        author: "Opus",
        label: "Opus",
        time: "14:02",
        text,
        passage: false,
        ...extra,
    })!;

beforeEach(() => resetQuotesForTests());

describe("the quoted message text", () => {
    it("puts each quote as a linked markdown quote block, a blank line, then the typed text", () => {
        const text = formatQuotedMessage(
            [quote(42, "The build is ready.\n\nTwo checks left."), quote(43, "Merge?", { author: "alice" })],
            "  Ship it.  ",
        );
        expect(text).toBe(
            [
                "> [Opus, 14:02](matron://convo/c1#seq-42)",
                ">",
                "> The build is ready.",
                ">",
                "> Two checks left.",
                "",
                "> [alice, 14:02](matron://convo/c1#seq-43)",
                ">",
                "> Merge?",
                "",
                "Ship it.",
            ].join("\n"),
        );
    });

    it("keeps brackets and line breaks out of the link text, and escapes the conversation id", () => {
        expect(formatQuotedMessage([quote(1, "x", { author: "a[b]\nc" })], "")).toBe(
            "> [ab c, 14:02](matron://convo/c1#seq-1)\n>\n> x",
        );
        expect(quoteLink("a b/c", 7)).toBe("matron://convo/a%20b%2Fc#seq-7");
    });

    it("quotes the start of a whole message, cut at a word, and a passage as selected", () => {
        const long = "word ".repeat(100);
        const whole = quote(1, long).text;
        expect(whole.length).toBeLessThanOrEqual(281);
        expect(whole.endsWith("word…")).toBe(true);
        expect(quote(2, long, { passage: true }).text).toBe(long.trim());
        expect(quoteExcerpt("a\n\n\n\nb  \nc", 50)).toBe("a\n\nb\nc");
        expect(makeQuote({ convoId: "c1", seq: 1, author: "a", label: "a", time: "", text: "  ", passage: true })).toBe(
            null,
        );
    });

    it("renders in the timeline as a quote whose attribution is plain text", async () => {
        const host = document.createElement("div");
        document.body.append(host);
        const root = createRoot(host);
        await act(async () =>
            root.render(
                <MarkdownBody
                    text={formatQuotedMessage([quote(42, "The build is ready.")], "Ship it.")}
                    label="t"
                    onTrackerLink={jest.fn()}
                />,
            ),
        );
        const block = host.querySelector("blockquote")!;
        expect([...block.querySelectorAll("p")].map((p) => p.textContent)).toEqual([
            "Opus, 14:02",
            "The build is ready.",
        ]);
        expect(host.querySelector("a[href]")).toBeNull();
        expect(host.textContent).not.toContain("matron://");
        expect(host.querySelector(":scope blockquote + p")?.textContent).toBe("Ship it.");
        await act(async () => root.unmount());
        host.remove();
    });
});

describe("each conversation's quotes", () => {
    it("adds up to the cap, refuses a duplicate, removes one, the newest or the sent ones", () => {
        expect(addQuote(quote(1, "one"))).toBe("added");
        expect(addQuote(quote(1, "one"))).toBe("duplicate");
        expect(addQuote(quote(1, "one", { passage: true }))).toBe("duplicate");
        expect(addQuote(quote(1, "a passage of one", { passage: true }))).toBe("added");
        expect(addQuote(quote(2, "two"))).toBe("added");
        expect(addQuote(quote(3, "three"))).toBe("full");
        expect(quotesFor("c1")).toHaveLength(MAX_QUOTES);
        expect(quotesFor("c2")).toHaveLength(0);
        removeQuote("c1", quotesFor("c1")[1].key);
        expect(quotesFor("c1").map((entry) => entry.text)).toEqual(["one", "two"]);
        expect(removeLastQuote("c1")).toBe(true);
        expect(quotesFor("c1").map((entry) => entry.text)).toEqual(["one"]);
        const sent = quotesFor("c1");
        addQuote(quote(4, "added while sending"));
        clearQuotes("c1", sent);
        expect(quotesFor("c1").map((entry) => entry.text)).toEqual(["added while sending"]);
        expect(removeLastQuote("c1")).toBe(true);
        expect(removeLastQuote("c1")).toBe(false);
    });
});

// ---- in the chat screen ----

const SESSION: Session = {
    serverUrl: "https://journal.example",
    token: "t",
    deviceId: 1,
    userId: 2,
    username: "alice",
};
const conversation = (id: string): Conversation => ({
    id,
    title: id,
    agent_device_id: 7,
    session_state: "idle",
    last_seq: 2,
    unread_count: 0,
    snippet: "",
    created_at: 1,
    read_up_to_seq: 2,
});
const T = Date.now();
const time = (ts: number) => formatMessageTime(ts);
const EVENTS: JournalEvent[] = [
    { seq: 1, convo_id: "c1", ts: T - 2000, sender: "user:alice", type: "text", payload: { body: "Where are we?" } },
    {
        seq: 2,
        convo_id: "c1",
        ts: T - 1000,
        sender: "agent:claude",
        type: "text",
        payload: { body: "**Nearly** done. Two checks left.", model: "claude-opus-4" },
    },
];

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
    resetCoordinatorEventsForTests();
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
});
afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    document.body.innerHTML = "";
    window.localStorage.clear();
    reloadLooks({ fresh: true });
});

async function render(newLook: boolean): Promise<MatronJournalClient> {
    const client = new MatronJournalClient();
    client.sessionShareCandidates = jest.fn(async () => ["c1"]);
    (client as unknown as { state: ClientState }).state = {
        ...client.getSnapshot(),
        phase: "signed-in",
        session: SESSION,
        conversations: [conversation("c1"), conversation("c2")],
        agents: [{ device_id: 7, name: "box-a" }],
        selectedConversationId: "c1",
        events: EVENTS,
        pendingMessages: [],
        connection: "online",
        sessionStatus: { model: "claude-opus-4", effort: "high", workdir: "/srv/app" },
        archivedIds: new Set(),
        pinnedIds: pinnedStore.read(SESSION).ids,
        favoriteIds: favoriteStore.read(SESSION).ids,
        unreadOverrideIds: unreadStore.read(SESSION).ids,
    };
    await act(async () => root.render(<MatronApp client={client} />));
    if (newLook)
        await act(async () => {
            setLook("chats", "new");
            await loadChatsSkin();
        });
    return client;
}

const row = (seq: number) => container.querySelector<HTMLElement>(`[data-event-id="${seq}"]`)!;
const chips = () =>
    [...container.querySelectorAll(".mj_QuoteTray .mj_QuoteChip")].map((chip) => [
        chip.querySelector(".mj_StagedAttachment_name")!.textContent,
        chip.querySelector(".mj_QuoteChip_text")!.textContent,
    ]);
const field = () => container.querySelector<HTMLTextAreaElement>("textarea.mj_ComposerInput_input")!;
async function type(value: string): Promise<void> {
    await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field(), value);
        field().dispatchEvent(new Event("input", { bubbles: true }));
    });
}
async function menuReply(seq: number): Promise<void> {
    await act(async () => {
        row(seq).dispatchEvent(
            new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 9, clientY: 9 }),
        );
    });
    const items = [...container.querySelectorAll<HTMLButtonElement>('.mj_EventRowMenu [role="menuitem"]')];
    expect(items[0].textContent).toBe("Reply");
    await act(async () => items[0].click());
}
function pointer(type: string, pointerType: string): Event {
    const event = new MouseEvent(type, { bubbles: true });
    Object.defineProperty(event, "pointerType", { value: pointerType });
    return event;
}
function touch(type: string, x: number, y: number): Event {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(event, "touches", { value: type === "touchend" ? [] : [{ clientX: x, clientY: y }] });
    return event;
}

describe.each([
    ["new look", true],
    ["current look", false],
])("Reply with a quote, %s", (_name, newLook) => {
    it("replies from the message menu, shows the chip, and sends the quote in front of the text", async () => {
        const client = await render(newLook);
        const send = jest.spyOn(client, "sendMessage").mockResolvedValue(true);
        await menuReply(2);
        const agent = newLook ? "Opus" : "claude";
        expect(chips()).toEqual([[`${agent} · ${time(T - 1000)}`, "Nearly done. Two checks left."]]);
        expect(document.activeElement).toBe(field());
        await menuReply(1);
        expect(chips()[1]).toEqual([`You · ${time(T - 2000)}`, "Where are we?"]);
        await type("Ship it.");
        await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Send message"]')!.click());
        expect(send).toHaveBeenCalledWith(
            [
                `> [${agent}, ${time(T - 1000)}](matron://convo/c1#seq-2)`,
                ">",
                "> Nearly done. Two checks left.",
                "",
                `> [alice, ${time(T - 2000)}](matron://convo/c1#seq-1)`,
                ">",
                "> Where are we?",
                "",
                "Ship it.",
            ].join("\n"),
            "c1",
        );
        expect(chips()).toEqual([]);
    });

    it("removes a chip with its X or with Esc, and keeps each chat's own", async () => {
        const client = await render(newLook);
        await menuReply(2);
        await menuReply(1);
        await act(async () =>
            container.querySelector<HTMLButtonElement>('button[aria-label="Remove quote from You"]')!.click(),
        );
        expect(chips()).toHaveLength(1);
        expect(document.activeElement).toBe(field());
        await act(async () =>
            (client as unknown as { patch(update: Partial<ClientState>): void }).patch({
                selectedConversationId: "c2",
                events: [],
            }),
        );
        expect(chips()).toEqual([]);
        await act(async () =>
            (client as unknown as { patch(update: Partial<ClientState>): void }).patch({
                selectedConversationId: "c1",
                events: EVENTS,
            }),
        );
        expect(chips()).toHaveLength(1);
        await act(async () => {
            field().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        });
        expect(chips()).toEqual([]);
    });

    it("shows Reply beside a hovered message", async () => {
        await render(newLook);
        await act(async () => row(2).querySelector(".mj_Markdown")!.dispatchEvent(pointer("pointerover", "touch")));
        expect(container.querySelector(".mj_QuoteReplyHover")).toBeNull();
        await act(async () => row(2).querySelector(".mj_Markdown")!.dispatchEvent(pointer("pointerover", "mouse")));
        const button = container.querySelector<HTMLButtonElement>(".mj_QuoteReplyHover")!;
        expect(button.getAttribute("aria-label")).toBe("Reply");
        await act(async () => button.click());
        expect(chips()).toHaveLength(1);
        expect(container.querySelector(".mj_QuoteReplyHover")).toBeNull();
    });

    it("quotes just a selected passage", async () => {
        jest.useFakeTimers();
        const rect = Range.prototype.getBoundingClientRect;
        Range.prototype.getBoundingClientRect = () => new DOMRect(100, 200, 80, 16);
        try {
            await render(newLook);
            const text = [...row(2).querySelectorAll(".mj_Markdown p")].pop()!.lastChild!;
            const range = document.createRange();
            range.setStart(text, 1);
            range.setEnd(text, 11);
            document.getSelection()!.removeAllRanges();
            document.getSelection()!.addRange(range);
            await act(async () => {
                document.dispatchEvent(new Event("selectionchange"));
                jest.advanceTimersByTime(200);
            });
            const button = container.querySelector<HTMLButtonElement>(".mj_QuoteReplySelection button")!;
            expect(button.textContent).toBe("Reply");
            await act(async () => button.click());
            expect(chips()[0][1]).toBe("done. Two");
            expect(quotesFor("c1")[0].passage).toBe(true);
            expect(container.querySelector(".mj_QuoteReplySelection")).toBeNull();
        } finally {
            Range.prototype.getBoundingClientRect = rect;
            jest.useRealTimers();
        }
    });

    it("replies to a swipe right on a touch screen, not to a short or mostly vertical one", async () => {
        await render(newLook);
        const target = row(2).querySelector(".mj_Markdown")!;
        const swipe = async (dx: number, dy: number) => {
            await act(async () => {
                target.dispatchEvent(touch("touchstart", 10, 10));
                for (const step of [0.25, 0.5, 0.75, 1])
                    target.dispatchEvent(touch("touchmove", 10 + dx * step, 10 + dy * step));
            });
            await act(async () => target.dispatchEvent(touch("touchend", 0, 0)));
        };
        await swipe(SWIPE_REPLY_PX - 20, 0);
        await swipe(10, 80);
        expect(chips()).toEqual([]);
        await act(async () => {
            target.dispatchEvent(touch("touchstart", 10, 10));
            target.dispatchEvent(touch("touchmove", 40, 11));
            target.dispatchEvent(touch("touchmove", 90, 12));
        });
        expect(container.querySelector(".mj_QuoteReplySwipe_armed")).not.toBeNull();
        expect(row(2).style.transform).toBe("translateX(64px)");
        await act(async () => target.dispatchEvent(touch("touchend", 0, 0)));
        expect(row(2).style.transform).toBe("");
        expect(chips()).toHaveLength(1);
    });
});
