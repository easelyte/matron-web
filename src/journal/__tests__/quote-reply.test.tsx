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
    quoteExcerpt,
    quoteLink,
    quotesFor,
    removeQuote,
    resetQuotesForTests,
} from "../quote-lists";
import {
    MAX_QUOTES,
    quoteDraftKey,
    quotedSend,
    removeLastQuote,
    replyFromMenu,
    syncQuoteAccount,
} from "../quote-reply";
import { SWIPE_REPLY_PX } from "../QuoteReply";
import type { ClientState, Conversation, JournalEvent, Session } from "../types";

jest.mock("../../../res/matron-logo-simple.svg", () => "matron-logo.svg");

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ACCOUNT = { serverUrl: "https://journal.example", userId: 2 };
const C1 = quoteDraftKey(ACCOUNT, "c1")!;
const C2 = quoteDraftKey(ACCOUNT, "c2")!;

const quote = (seq: number, text: string, extra: Partial<Parameters<typeof makeQuote>[0]> = {}) =>
    makeQuote({
        draft: C1,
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
                "> The build is ready\\.",
                ">",
                "> Two checks left\\.",
                "",
                "> [alice, 14:02](matron://convo/c1#seq-43)",
                ">",
                "> Merge\\?",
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
        expect(
            makeQuote({
                draft: C1,
                convoId: "c1",
                seq: 1,
                author: "a",
                label: "a",
                time: "",
                text: "  ",
                passage: true,
            }),
        ).toBe(null);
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

describe("quoted text that looks like markdown", () => {
    const tricky = [
        "__b__ and *a* and ~x~ and ~~gone~~ and **strong**",
        "see https://example.com/a~b_c*d and www.example.com/x_y_",
        "<b>html</b> &amp; &#35; | a | b |",
        "[x](y) and ![pic](z) and [ref][1] and <https://example.com>",
        "# h",
        "> q",
        "```fence``` and `code`",
        "a \\ b \\* c \\",
        "1. item",
        "2) item",
        "- item",
        "+ item",
        "---",
        "===",
        "snake_case_name, done. Ok!",
    ];

    async function rendered(line: string): Promise<{ text: string; links: (string | null)[][]; marks: number }> {
        const host = document.createElement("div");
        document.body.append(host);
        const root = createRoot(host);
        await act(async () =>
            root.render(
                <MarkdownBody
                    text={formatQuotedMessage([quote(42, line, { passage: true })], "ok")}
                    label="t"
                    onTrackerLink={jest.fn()}
                />,
            ),
        );
        const block = host.querySelector("blockquote")!;
        const paragraphs = [...block.querySelectorAll(":scope > p")];
        const result = {
            text: paragraphs[1]?.textContent ?? "",
            links: [...paragraphs[1].querySelectorAll("a")].map((a) => [a.getAttribute("href"), a.textContent]),
            marks: block.querySelectorAll(
                "h1, h2, h3, code, pre, img, em, strong, del, ul, ol, hr, table, b, blockquote",
            ).length,
        };
        await act(async () => root.unmount());
        host.remove();
        return result;
    }

    it.each(tricky)("renders %p in the quote exactly as written", async (line) => {
        const { text, links, marks } = await rendered(line);
        expect(text).toBe(line);
        expect(marks).toBe(0);
        // A bare address still links, as it did in the message, to exactly itself.
        for (const [href, label] of links) expect(href?.replace(/^http:\/\//, "")).toBe(label);
    });

    it("links the bare addresses, and nothing else", async () => {
        expect((await rendered(tricky[1])).links).toEqual([
            ["https://example.com/a~b_c*d", "https://example.com/a~b_c*d"],
            // GFM leaves a trailing underscore out of the link, as in the message.
            ["http://www.example.com/x_y", "www.example.com/x_y"],
        ]);
        // Only the address inside `<…>` links; the link and image syntax stays text.
        expect((await rendered(tricky[3])).links).toEqual([["https://example.com", "https://example.com"]]);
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
        expect(quotesFor(C1)).toHaveLength(MAX_QUOTES);
        expect(quotesFor(C2)).toHaveLength(0);
        removeQuote(C1, quotesFor(C1)[1].key);
        expect(quotesFor(C1).map((entry) => entry.text)).toEqual(["one", "two"]);
        expect(removeLastQuote(C1)).toBe(true);
        expect(quotesFor(C1).map((entry) => entry.text)).toEqual(["one"]);
        const sent = quotesFor(C1);
        addQuote(quote(4, "added while sending"));
        clearQuotes(C1, sent);
        expect(quotesFor(C1).map((entry) => entry.text)).toEqual(["added while sending"]);
        expect(removeLastQuote(C1)).toBe(true);
        expect(removeLastQuote(C1)).toBe(false);
    });

    it("keeps each account's quotes apart and empties them on sign-out or an account switch", () => {
        const other = quoteDraftKey({ serverUrl: "https://journal.example", userId: 3 }, "c1")!;
        expect(other).not.toBe(C1);
        expect(quoteDraftKey(null, "c1")).toBeUndefined();
        syncQuoteAccount(ACCOUNT);
        addQuote(quote(1, "one"));
        expect(quotesFor(other)).toHaveLength(0);
        syncQuoteAccount(ACCOUNT);
        expect(quotesFor(C1)).toHaveLength(1);
        syncQuoteAccount(null);
        expect(quotesFor(C1)).toHaveLength(0);
        syncQuoteAccount(ACCOUNT);
        addQuote(quote(1, "one"));
        syncQuoteAccount({ serverUrl: "https://journal.example", userId: 3 });
        expect(quotesFor(C1)).toHaveLength(0);
    });

    it("sends a slash command as typed and leaves the quotes for the next message", () => {
        addQuote(quote(1, "one"));
        expect(quotedSend(C1, "  /compact")).toMatchObject({ text: "  /compact", sent: [] });
        const send = quotedSend(C1, "ok");
        expect(send.text).toBe("> [Opus, 14:02](matron://convo/c1#seq-1)\n>\n> one\n\nok");
        expect(send.sent).toEqual(quotesFor(C1));
        expect(quotedSend(C2, "ok")).toMatchObject({ text: "ok", sent: [] });
        send.drop();
        expect(quotesFor(C1)).toEqual([]);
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

const patch = (client: MatronJournalClient, update: Partial<ClientState>) =>
    act(async () => (client as unknown as { patch(update: Partial<ClientState>): void }).patch(update));
const sendButton = () => container.querySelector<HTMLButtonElement>('button[aria-label="Send message"]')!;
function select(start: Node, startAt: number, end: Node, endAt: number): void {
    const range = document.createRange();
    range.setStart(start, startAt);
    range.setEnd(end, endAt);
    document.getSelection()!.removeAllRanges();
    document.getSelection()!.addRange(range);
}
const lastText = (seq: number) => [...row(seq).querySelectorAll(".mj_Markdown p")].pop()!.lastChild!;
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
        const agent = newLook ? "Opus 4" : "claude";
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
                "> Nearly done\\. Two checks left\\.",
                "",
                `> [alice, ${time(T - 2000)}](matron://convo/c1#seq-1)`,
                ">",
                "> Where are we\\?",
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
        // The Esc that removes a chip is spent: a side panel's Esc handler leaves it alone.
        const escape = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
        await act(async () => {
            field().dispatchEvent(escape);
        });
        expect(escape.defaultPrevented).toBe(true);
        expect(chips()).toEqual([]);
    });

    it("quotes a message from its Reply button", async () => {
        await render(newLook);
        const bubble = row(2).querySelector(".mj_Markdown")!;
        const floating = () =>
            container.querySelector<HTMLButtonElement>(".mj_QuoteReplyHover:not(.mj_QuoteReplyCorner)");
        await act(async () => bubble.dispatchEvent(pointer("pointerover", "touch")));
        expect(floating()).toBeNull();
        await act(async () => bubble.dispatchEvent(pointer("pointerover", "mouse")));
        const button = newLook
            ? row(2).querySelector<HTMLButtonElement>(".mj_SenderName .mj_QuoteReplyCorner")!
            : floating()!;
        if (newLook) expect(floating()).toBeNull();
        expect(button.getAttribute("aria-label")).toBe("Reply");
        await act(async () => button.click());
        expect(chips()).toHaveLength(1);
        expect(floating()).toBeNull();
    });

    it("keeps a focusable corner Reply on own messages in the new look", async () => {
        await render(newLook);
        const corners = container.querySelectorAll<HTMLButtonElement>(".mj_QuoteReplyCorner");
        expect(corners).toHaveLength(newLook ? 2 : 0);
        if (!newLook) return;
        const button = row(1).querySelector<HTMLButtonElement>(".mj_EventTile_line .mj_QuoteReplyCorner")!;
        await act(async () => button.focus());
        expect(document.activeElement).toBe(button);
        await act(async () => button.click());
        expect(chips()[0][1]).toBe("Where are we?");
        expect(document.activeElement).toBe(field());
    });

    it("copies agent bubbles in the new look and marks the latest reply for touch", async () => {
        const client = await render(newLook);
        await patch(client, {
            events: [
                ...EVENTS,
                {
                    ...EVENTS[1],
                    seq: 3,
                    ts: T - 500,
                    payload: { ...EVENTS[1].payload, body: "Read the **sample**." },
                },
                {
                    ...EVENTS[1],
                    seq: 4,
                    ts: T,
                    payload: { body: "Session stopped.", notice: { kind: "status", summary: "Session stopped" } },
                },
                {
                    ...EVENTS[1],
                    seq: 5,
                    ts: T + 500,
                    payload: { ...EVENTS[1].payload, body: "Tracker fallback", fallback_for: "item" },
                },
            ],
        });
        const copySelector = 'button[aria-label="Copy message"]';
        const buttons = [...container.querySelectorAll<HTMLButtonElement>(copySelector)];
        expect(buttons).toHaveLength(newLook ? 2 : 0);
        if (!newLook) return;
        expect(row(1).querySelector(copySelector)).toBeNull();
        expect(container.textContent).not.toContain("Tracker fallback");
        expect(buttons[0]).toBe(row(2).querySelector(`.mj_SenderName ${copySelector}`));
        expect(buttons[0].hasAttribute("data-latest")).toBe(false);
        expect(row(3).querySelector(".mj_SenderName")).toBeNull();
        const copy = row(3).querySelector<HTMLButtonElement>(`.mj_Markdown ${copySelector}`)!;
        expect(copy.getAttribute("data-latest")).toBe("true");
        expect(copy.previousElementSibling?.getAttribute("aria-label")).toBe("Reply");
        const writeText = jest.fn().mockResolvedValue(undefined);
        const original = Object.getOwnPropertyDescriptor(navigator, "clipboard");
        Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
        try {
            await act(async () => copy.focus());
            expect(document.activeElement).toBe(copy);
            await act(async () => copy.click());
            expect(writeText).toHaveBeenCalledWith("Read the sample.");
            expect(document.body.textContent).toContain("Copied");
        } finally {
            if (original) Object.defineProperty(navigator, "clipboard", original);
            else Reflect.deleteProperty(navigator, "clipboard");
        }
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
            expect(quotesFor(quoteDraftKey(SESSION, "c1"))[0].passage).toBe(true);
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

    it("offers no Reply for a selection across two messages, and quotes nothing once it has moved", async () => {
        jest.useFakeTimers();
        const rect = Range.prototype.getBoundingClientRect;
        Range.prototype.getBoundingClientRect = () => new DOMRect(100, 200, 80, 16);
        try {
            await render(newLook);
            select(lastText(1), 1, lastText(2), 5);
            await act(async () => {
                document.dispatchEvent(new Event("selectionchange"));
                jest.advanceTimersByTime(200);
            });
            expect(container.querySelector(".mj_QuoteReplySelection")).toBeNull();

            select(lastText(2), 1, lastText(2), 11);
            await act(async () => {
                document.dispatchEvent(new Event("selectionchange"));
                jest.advanceTimersByTime(200);
            });
            const button = container.querySelector<HTMLButtonElement>(".mj_QuoteReplySelection button")!;
            // The selection moves to the other message before the click, faster than the button follows.
            select(lastText(1), 1, lastText(1), 6);
            await act(async () => button.click());
            expect(chips()).toEqual([]);
            expect(container.querySelector(".mj_QuoteReplySelection")).toBeNull();
        } finally {
            Range.prototype.getBoundingClientRect = rect;
            jest.useRealTimers();
        }
    });

    it("quotes nothing from a Reply button left over from the chat before", async () => {
        const client = await render(newLook);
        await act(async () => row(2).querySelector(".mj_Markdown")!.dispatchEvent(pointer("pointerover", "mouse")));
        const button =
            row(2).querySelector<HTMLButtonElement>(".mj_QuoteReplyCorner") ??
            container.querySelector<HTMLButtonElement>(".mj_QuoteReplyHover")!;
        await patch(client, {
            selectedConversationId: "c2",
            events: EVENTS.map((event) => ({ ...event, convo_id: "c2" })),
        });
        await act(async () => button.click());
        expect(quotesFor(quoteDraftKey(SESSION, "c1"))).toEqual([]);
        expect(quotesFor(quoteDraftKey(SESSION, "c2"))).toEqual([]);
    });

    it("drops the swipe once the move turns vertical, and leaves a held touch to the long-press", async () => {
        await render(newLook);
        const target = row(2).querySelector(".mj_Markdown")!;
        await act(async () => {
            target.dispatchEvent(touch("touchstart", 10, 10));
            target.dispatchEvent(touch("touchmove", 40, 11));
            target.dispatchEvent(touch("touchmove", 90, 12));
        });
        expect(container.querySelector(".mj_QuoteReplySwipe_armed")).not.toBeNull();
        await act(async () => target.dispatchEvent(touch("touchmove", 70, 120)));
        expect(row(2).style.transform).toBe("");
        expect(container.querySelector(".mj_QuoteReplySwipe")).toBeNull();
        await act(async () => target.dispatchEvent(touch("touchmove", 90, 12)));
        await act(async () => target.dispatchEvent(touch("touchend", 0, 0)));
        expect(chips()).toEqual([]);

        const now = jest.spyOn(Date, "now");
        try {
            now.mockReturnValue(1000);
            await act(async () => target.dispatchEvent(touch("touchstart", 10, 10)));
            now.mockReturnValue(1450);
            await act(async () => {
                target.dispatchEvent(touch("touchmove", 40, 11));
                target.dispatchEvent(touch("touchmove", 90, 12));
            });
            expect(row(2).style.transform).toBe("");
            await act(async () => target.dispatchEvent(touch("touchend", 0, 0)));
            expect(chips()).toEqual([]);
        } finally {
            now.mockRestore();
        }
    });

    it("moves focus to the field when the chips are full", async () => {
        await render(newLook);
        await act(async () => {
            for (const seq of [7, 8, 9])
                addQuote(quote(seq, `earlier ${seq}`, { draft: quoteDraftKey(SESSION, "c1")! }));
        });
        await menuReply(2);
        expect(chips()).toHaveLength(MAX_QUOTES);
        expect(document.activeElement).toBe(field());
    });

    it("sends a slash command as typed and keeps the chips", async () => {
        const client = await render(newLook);
        const send = jest.spyOn(client, "sendMessage").mockResolvedValue(true);
        await menuReply(2);
        await type("/compact");
        await act(async () => sendButton().click());
        const sent = send.mock.calls.map((call) => call[0]);
        expect(sent.every((text) => !text.includes("> "))).toBe(true);
        expect(chips()).toHaveLength(1);
    });

    it("empties the chips when another account signs in", async () => {
        const client = await render(newLook);
        await menuReply(2);
        expect(chips()).toHaveLength(1);
        await patch(client, { session: { ...SESSION, userId: 3, username: "bob" } });
        expect(chips()).toEqual([]);
        await patch(client, { session: SESSION });
        expect(chips()).toEqual([]);
    });

    it("keeps the chips when the text didn't go out with the files, and clears them once it did", async () => {
        const client = await render(newLook);
        const sendStaged = jest
            .spyOn(client, "sendStagedFiles")
            .mockResolvedValue({ outcome: "failed", captionDelivered: false });
        await menuReply(2);
        await act(async () => client.stageFiles([new File(["x"], "notes.txt", { type: "text/plain" })]));
        await type("read this");
        await act(async () => sendButton().click());
        expect(sendStaged.mock.calls[0][1]).toContain("> Nearly done\\. Two checks left\\.\n\nread this");
        expect(chips()).toHaveLength(1);
        // Handed to the files (sent, or kept on a retry tile): the caption owns the quote now.
        sendStaged.mockResolvedValue({ outcome: "failed", captionDelivered: true });
        await act(async () => sendButton().click());
        expect(chips()).toEqual([]);
    });

    it("quotes what a reply said, not the quote it carried, and all of a message that only quotes", async () => {
        const client = await render(newLook);
        const message = (seq: number, body: string): JournalEvent => ({
            seq,
            convo_id: "c1",
            ts: T - 500,
            sender: "agent:claude",
            type: "text",
            payload: { body, model: "claude-opus-4" },
        });
        await patch(client, {
            events: [
                ...EVENTS,
                // The quote's last line runs on unmarked (a lazy continuation): still the quote.
                message(3, "> [bob, 9:00](matron://convo/c1#seq-1)\n>\n> Where are\nwe?\n\nAll green."),
                message(4, "> Only a quote."),
                message(5, "```\n> kept\n```"),
            ],
        });
        await menuReply(3);
        await menuReply(4);
        await menuReply(5);
        expect(chips().map((chip) => chip[1])).toEqual(["All green.", "Only a quote.", "> kept"]);
    });

    it("takes a Reply made from the menu before the Reply controls loaded", async () => {
        replyFromMenu(EVENTS[1]);
        expect(chips()).toEqual([]);
        await render(newLook);
        // The chunk loads after the first render; the layer then takes the waiting Reply.
        await act(async () => undefined);
        expect(chips().map((chip) => chip[1])).toEqual(["Nearly done. Two checks left."]);
    });
});
