/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/** An open page, a server and a device: what happens when two change one document, or something fails on the way. */

import { JournalApi, JournalApiError } from "../api";
import type { LiveListener, MatronJournalClient } from "../client";
import { hasEditDraft, unsentDrafts, unsentWords } from "../new/docs/edit-drafts";
import { pageAt } from "../new/docs/editor/save-state";
import { openPage, type Live } from "../new/docs/editor/live";
import { Sitting, type Head } from "../new/docs/editor/sitting";
import type { Asked } from "../new/docs/editor/versions";
import type { Titled } from "../new/docs/title";

const path = "/docs/plan";
const listeners = new Set<LiveListener>();
const account = { serverUrl: "https://example.test", token: "fixture", deviceId: 1, userId: 2, username: "sam" };
let editing = true;
const watching = new Set<() => void>();
const client = {
    getSnapshot: () => ({ session: account, docsEditEnabled: editing }),
    subscribe: (listener: () => void) => {
        watching.add(listener);
        return () => watching.delete(listener);
    },
    addLiveListener: (listener: LiveListener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
    },
} as unknown as MatronJournalClient;

type Put = { base_version: number; markdown: string; title?: string; mutation_key: string };
let server: { version: number; markdown: string; title?: string };
let done: Map<string, number>;
let puts: Put[];
let fail: ((kind: "before" | "after", body: Put) => Error | undefined) | undefined;
let author: () => Promise<string>;
let pages: Live[] = [];

async function answer(url: string, options?: { method?: string; body?: unknown }): Promise<unknown> {
    await Promise.resolve();
    return { status: 200, body: new TextEncoder().encode(JSON.stringify(await reply(url, options))) };
}
async function reply(url: string, options: { method?: string; body?: unknown } = {}): Promise<unknown> {
    if (url.startsWith(`${path}/versions/`)) return { by_name: await author() };
    if (options.method !== "PUT") return { ...server };
    const body = options.body as Put;
    puts.push(body);
    const before = fail?.("before", body);
    if (before) throw before;
    const known = done.get(body.mutation_key);
    if (known === undefined) {
        if (body.base_version !== server.version) throw new JournalApiError("", 409, "stale_version");
        server = { version: server.version + 1, markdown: body.markdown, title: body.title ?? server.title };
        done.set(body.mutation_key, server.version);
    }
    const after = fail?.("after", body);
    if (after) throw after;
    return { doc: { version: known ?? server.version } };
}

const wait = (ms = 0) => jest.advanceTimersByTimeAsync(ms);
async function screen(named = false) {
    const host = document.body.appendChild(document.createElement("div"));
    const shown: { title?: string; asked?: { theirs: string } } = { title: server.title };
    const live = openPage(host, {
        client,
        account,
        path,
        head: { base: server.version, markdown: server.markdown, title: server.title },
        label: "Plan",
        named,
        joins: () => true,
        above: () => false,
        scroller: () => null,
        renamed: (title) => (shown.title = title),
        titles: (asked: typeof shown.asked) => (shown.asked = asked),
        changed: () => {},
        openLink: () => {},
        copied: () => {},
        saved: () => {},
        refused: () => {},
    } as Parameters<typeof openPage>[1]);
    pages.push(live);
    await wait();
    const dom = live.engine.dom;
    return {
        live,
        shown,
        head: () => live.head({ base: server.version, markdown: server.markdown, title: server.title } as Head),
        text: () => live.markdown(),
        /** Types over words, as a keyboard does: the page finds them changed. */
        async type(from: string, to: string) {
            const walk = document.createTreeWalker(dom, NodeFilter.SHOW_TEXT);
            for (let node = walk.nextNode(); node; node = walk.nextNode())
                if (node.nodeValue!.includes(from) && !node.parentElement!.closest(".mn_DocBoth")) {
                    node.nodeValue = node.nodeValue!.replace(from, to);
                    return wait();
                }
            throw Error(`No “${from}” in ${dom.innerHTML}`);
        },
        offers: () => [...dom.querySelectorAll(".mn_DocBoth p")].map((box) => box.textContent),
        async choose(label: string) {
            const button = [...dom.querySelectorAll<HTMLElement>(".mn_DocBoth button")].find(
                (one) => one.textContent === label,
            );
            if (!button) throw Error(`No “${label}”`);
            button.click();
            await wait();
        },
        async close() {
            const closed = live.close();
            await wait(100);
            host.remove();
            return closed;
        },
    };
}
const theirs = (markdown: string, title = server.title) => (server = { version: server.version + 1, markdown, title });

beforeEach(() => {
    jest.useFakeTimers();
    server = { version: 1, markdown: "One.\n\nTwo.\n\nThree.\n" };
    [done, puts, fail] = [new Map(), [], undefined];
    author = async () => "Priya";
    jest.spyOn(JournalApi.prototype, "request").mockImplementation(answer as never);
});
afterEach(async () => {
    await Promise.all(pages.map((page) => page.close()).concat(wait(100) as never));
    pages = [];
    jest.useRealTimers();
    jest.restoreAllMocks();
    localStorage.clear();
    document.body.replaceChildren();
});

describe("a line two people changed", () => {
    const [mine, other] = ["One.\n\nTwo, mine.\n\nThree.\n", "One.\n\nTwo, theirs.\n\nThree.\n"];
    async function clash() {
        const page = await screen();
        await page.type("Two.", "Two, mine.");
        theirs(other);
        page.head();
        await wait();
        return page;
    }

    it("is not saved over the other one's while nobody chose, and everything else is", async () => {
        const page = await clash();
        expect(page.text()).toBe(mine);
        expect(page.offers()).toEqual(["Priya changed this line tooTwo, theirs."]);
        await wait(60_000);
        expect(server.markdown).toBe(other);
        await page.type("Three.", "Three and four.");
        await page.type("Two, mine.", "Two, still mine.");
        await wait(60_000);
        expect(server.markdown).toBe(other.replace("Three.", "Three and four."));
        expect(page.text()).toBe("One.\n\nTwo, still mine.\n\nThree and four.\n");
        expect(page.offers()).toHaveLength(1);
    });

    it("waits with both versions when the page closes before the server says there is a newer one", async () => {
        const page = await screen();
        await page.type("Two.", "Two, mine.");
        await page.type("Three.", "Three and four.");
        theirs(other);
        expect(await page.close()).toBeTruthy();
        expect(server.markdown).toBe(other.replace("Three.", "Three and four."));
        const again = await screen();
        expect(again.text()).toBe("One.\n\nTwo, mine.\n\nThree and four.\n");
        expect(again.offers()).toEqual([expect.stringContaining("Two, theirs.")]);
        await again.close();
        expect(server.markdown).toBe(other.replace("Three.", "Three and four."));
        const third = await screen();
        expect(third.offers()).toEqual([expect.stringContaining("Two, theirs.")]);
        await third.choose("Keep mine");
        await wait(5_000);
        expect(server.markdown).toBe("One.\n\nTwo, mine.\n\nThree and four.\n");
        expect(third.offers()).toEqual([]);
        await third.close();
        expect(hasEditDraft(account, path)).toBe(false);
    });

    it("offers what the other one writes there next", async () => {
        const page = await clash();
        theirs("Zero.\n\nOne.\n\nTwo, theirs again.\n\nThree.\n");
        page.head();
        await wait();
        expect(page.text()).toBe("Zero.\n\nOne.\n\nTwo, mine.\n\nThree.\n");
        expect(page.offers()).toEqual(["Priya changed this line tooTwo, theirs again."]);
        await page.choose("Use Priya’s");
        await wait(60_000);
        expect(page.text()).toBe(server.markdown);
        expect(server.markdown).toBe("Zero.\n\nOne.\n\nTwo, theirs again.\n\nThree.\n");
        expect(page.offers()).toEqual([]);
        expect(hasEditDraft(account, path)).toBe(false);
    });

    it("saves a paragraph added right after it", async () => {
        server = { version: 1, markdown: "One.\n\nTwo.\n" };
        const page = await screen();
        await page.type("Two.", "Two, mine.");
        theirs("One.\n\nTwo, theirs.\n");
        page.head();
        await wait();
        page.live.engine.dom.focus();
        const last = page.live.engine.dom.querySelectorAll("p")[1];
        document.getSelection()!.collapse(last.firstChild, last.textContent!.length);
        document.dispatchEvent(new Event("selectionchange"));
        last.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
        const fresh = page.live.engine.dom.querySelectorAll(":scope > p")[2];
        fresh.replaceChildren("A new end.");
        await wait(60_000);
        expect(page.text()).toBe("One.\n\nTwo, mine.\n\nA new end.\n");
        expect(server.markdown).toBe("One.\n\nTwo, theirs.\n\nA new end.\n");
        await page.choose("Use Priya’s");
        expect(page.text()).toBe("One.\n\nTwo, theirs.\n\nA new end.\n");
    });

    it.each([
        ["a paragraph of several lines", "Keep this\nold line\nand this\n", "old line", "my line", "their line"],
        ["a code block", "```txt\nkeep\nold\nkeep too\n```\n", "old", "mine", "theirs"],
        ["a list", "- keep\n- old\n- keep too\n", "old", "mine", "theirs"],
    ])("is the only one the other version replaces, in %s", async (_, markdown, old, own, next) => {
        server = { version: 1, markdown };
        const page = await screen();
        await page.type(old, own);
        theirs(markdown.replace(old, next));
        page.head();
        await wait();
        expect(page.text()).toBe(markdown.replace(old, own));
        await page.choose("Use Priya’s");
        expect(page.text()).toBe(markdown.replace(old, next));
        await wait(60_000);
        expect(server.markdown).toBe(markdown.replace(old, next));
    });

    it("stays on the newest version while the other one's name is looked up", async () => {
        let found = (_: string) => {};
        author = () => new Promise((resolve) => (found = resolve));
        const page = await clash();
        theirs(other.replace("Three.", "Three, revised."));
        page.head();
        await wait();
        found("Priya");
        await wait();
        expect(page.text()).toBe(mine.replace("Three.", "Three, revised."));
        expect(page.offers()).toEqual(["Priya changed this line tooTwo, theirs."]);
        await wait(60_000);
        expect(server.markdown).toBe(other.replace("Three.", "Three, revised."));
    });
});

describe("what an open choice touches waits with it", () => {
    /** A server and a page without a screen, so that one change can be any text. */
    function sitting(base: string) {
        let page: Titled = { markdown: base };
        let there: Head = { base: 1, markdown: base };
        let asked: Asked = { lines: [] };
        const sitting = new Sitting({
            head: there,
            page: {
                saved: () => ({ ...page, exact: true }),
                take: (doc, next) => ([page, asked] = [doc, next]),
                ask: (next) => (asked = next),
                quiet: (run) => run(),
            },
            async put({ base, markdown, title }) {
                if (base !== there.base) throw new JournalApiError("", 409, "stale_version");
                there = { base: Number(base) + 1, markdown, title };
                return Number(there.base);
            },
            read: async () => there,
            who: async () => "Priya",
            draft: () => undefined,
            show: () => undefined,
            saved: () => undefined,
            refused: () => undefined,
            joins: () => true,
        });
        return {
            sitting,
            type(markdown: string) {
                page = { markdown };
                sitting.typed();
            },
            theirs(markdown: string) {
                there = { base: Number(there.base) + 1, markdown };
                sitting.head(there);
            },
            async saved() {
                await sitting.flush();
                return there.markdown;
            },
            async choose(theirs: boolean) {
                expect(asked.lines).toHaveLength(1);
                sitting.choose(asked.lines[0].id, theirs);
                await sitting.flush();
                expect(there.markdown).toBe(page.markdown);
                return page.markdown;
            },
        };
    }
    const [lines, other] = ["Top long\nOriginal\nBottom\nEnd\n", "Top long\nTheirs\nBottom\nEnd\n"];
    const paragraphs = (text: string) => text.trim().replace(/\n/g, "\n\n") + "\n";

    it.each([
        ["joined with the line above", "Top long Mine\nBottom\nEnd\n", "Top long\nTheirs\nBottom\nEnd\n"],
        ["joined with the line below", "Top long\nMine Bottom\nEnd\n", "Top long\nTheirs\nBottom\nEnd\n"],
        ["joined with both", "Top long Mine Bottom\nEnd\n", "Top long\nTheirs\nBottom\nEnd\n"],
        ["split", "Top long\nMi\nne\nBottom\nEnd\n", "Top long\nTheirs\nBottom\nEnd\n"],
        ["deleted", "Top long\nBottom\nEnd\n", "Top long\nTheirs\nBottom\nEnd\n"],
        ["deleted with the line above", "Bottom\nEnd\n", "Top long\nTheirs\nBottom\nEnd\n"],
    ])("%s", async (_, mine, left) => {
        for (const form of [(text: string) => text, paragraphs]) {
            const one = sitting(form(lines));
            one.type(form(lines.replace("Original", "Mine")));
            one.theirs(form(other));
            one.type(form(mine));
            expect(await one.saved()).toBe(form(other));
            // What is typed elsewhere is saved as before.
            one.type(form(mine.replace("End", "The end")));
            expect(await one.saved()).toBe(form(other.replace("End", "The end")));
            expect(await one.choose(true)).toBe(form(left.replace("End", "The end")));

            const two = sitting(form(lines));
            two.type(form(lines.replace("Original", "Mine")));
            two.theirs(form(other));
            two.type(form(mine));
            expect(await two.choose(false)).toBe(form(mine));
        }
    });

    it("also where the reader had joined them before the other version came", async () => {
        for (const form of [(text: string) => text, paragraphs])
            for (const mine of [
                "Top long Mine\nBottom\nEnd\n",
                "Top long\nBottom\nEnd\n",
                "Top long\nOri\nginal mine\nBottom\nEnd\n",
            ]) {
                const one = sitting(form(lines));
                one.type(form(mine));
                one.theirs(form(other));
                expect(one.sitting.open()).toBe(true);
                expect(await one.saved()).toBe(form(other));
                expect(await one.choose(true)).toBe(form(other));
            }
    });

    it("keeps an edit beside it, made before the lines were joined", async () => {
        const one = sitting(lines);
        one.type(lines.replace("Original", "Mine"));
        one.theirs(other);
        one.type("Top longer\nMine\nBottom\nEnd\n");
        one.type("Top longer Mine\nBottom\nEnd\n");
        expect(await one.saved()).toBe(other);
        expect(await one.choose(true)).toBe("Top longer\nTheirs\nBottom\nEnd\n");
    });

    it("while a save is on its way, too", async () => {
        const one = sitting(lines);
        one.type(lines.replace("Original", "Mine"));
        one.theirs(other);
        one.type("Top longer\nMine\nBottom\nEnd\n");
        const saving = one.sitting.flush();
        one.type("Top longer Mine\nBottom\nEnd\n");
        await saving;
        expect(await one.saved()).toBe("Top longer\nTheirs\nBottom\nEnd\n");
        expect(await one.choose(false)).toBe("Top longer Mine\nBottom\nEnd\n");
    });

    it("never lets a word of it out, whatever is typed", async () => {
        let seed = 11;
        const pick = (count: number) => {
            seed = (seed * 1103515245 + 12345) % 2147483648;
            return Math.floor((seed / 2147483648) * count);
        };
        for (let run = 0; run < 300; run++) {
            const form = run % 2 ? paragraphs : (text: string) => text;
            const start = form("Alpha one\nBeta two\nGamma three\nDelta four\nEpsilon five\n");
            const one = sitting(start);
            let text = start.replace("Gamma three", "Gamma secret");
            one.type(text);
            one.theirs(start.replace("Gamma three", "Gamma public"));
            for (let step = 0; step < 8; step++) {
                // One change as the keyboard makes it: some of the text goes, or something comes.
                const at = pick(text.length - 1);
                const gone = pick(3) ? 0 : pick(9);
                const typed = gone && pick(2) ? "" : ["x", " y", form("\n\n").trim() || "\n", "zz"][pick(4)];
                text = text.slice(0, at) + typed + text.slice(at + gone);
                one.type(text);
                if (!pick(3)) {
                    const saved = await one.saved();
                    expect(saved).toContain("Gamma public");
                    expect(saved).not.toMatch(/secr|ecre|cret/);
                }
            }
            expect(one.sitting.open()).toBe(true);
            await one.choose(!pick(2));
        }
    });
});

describe("a title two people changed", () => {
    beforeEach(() => (server = { version: 1, title: "Plan", markdown: "Body.\n" }));

    it("asks, as a line does, and keeps the other one's until then", async () => {
        const page = await screen(true);
        page.live.title("My plan");
        theirs(server.markdown, "Their plan");
        page.head();
        await wait(60_000);
        expect(server.title).toBe("Their plan");
        expect(page.shown.asked).toMatchObject({ theirs: "Their plan", who: "Priya" });
        await page.type("Body.", "Body and soul.");
        await page.close();
        expect(server).toMatchObject({ title: "Their plan", markdown: "Body and soul.\n" });
        const again = await screen(true);
        expect(again.shown).toMatchObject({ title: "My plan", asked: { theirs: "Their plan" } });
        again.live.choose("title", false);
        await wait(5_000);
        expect(server.title).toBe("My plan");
        expect(again.shown.asked).toBeUndefined();
    });

    it("takes the other one when asked", async () => {
        const page = await screen(true);
        page.live.title("My plan");
        theirs(server.markdown, "Their plan");
        page.head();
        await wait();
        page.live.choose("title", true);
        await wait(60_000);
        expect(page.shown).toMatchObject({ title: "Their plan", asked: undefined });
        expect(server.title).toBe("Their plan");
    });

    it("is not lost to an older one that waited on this device", async () => {
        fail = () => new TypeError("offline");
        const first = await screen(true);
        first.live.title("Old draft");
        await first.close();
        fail = undefined;
        const host = document.body.appendChild(document.createElement("div"));
        host.remove();
        const opening = screen(true);
        pages.at(-1)!.title("Typed now");
        const page = await opening;
        await wait();
        const typed = page.live.words().split("\n")[0];
        expect([typed, page.shown.asked?.theirs].sort()).toEqual(["Old draft", "Typed now"]);
    });
});

describe("a save that fails", () => {
    it("whose answer is lost does not save the words twice", async () => {
        server.markdown = "First.\n";
        const page = await screen();
        fail = (kind) => (kind === "after" ? new TypeError("lost") : undefined);
        await page.type("First.", "First. One");
        await wait(2_000);
        expect(server.markdown).toBe("First. One\n");
        fail = undefined;
        await page.type("First. One", "First. One two");
        await wait(60_000);
        expect(server.markdown).toBe("First. One two\n");
        expect(page.offers()).toEqual([]);
        expect(puts[1]).toEqual(puts[0]);
    });

    it("whose answer is lost is settled after the page was opened again", async () => {
        const page = await screen();
        fail = (kind) => (kind === "after" ? new TypeError("lost") : new TypeError("offline"));
        const send = fail;
        let first = true;
        fail = (kind, body) => {
            if (kind === "before" && first) return void (first = false);
            return send(kind, body);
        };
        await page.type("Two.", "Two and more.");
        await wait(2_000);
        await page.type("Two and more.", "Two and more words.");
        await page.close();
        expect(server.markdown).toContain("Two and more.\n");
        theirs(server.markdown.replace("Three.", "Three, theirs."));
        fail = undefined;
        const again = await screen();
        await wait(60_000);
        expect(again.offers()).toEqual([]);
        expect(server.markdown).toBe("One.\n\nTwo and more words.\n\nThree, theirs.\n");
        expect(again.text()).toBe(server.markdown);
    });

    it("is not forgotten where the reader took the words back and closed", async () => {
        let late: (() => Promise<unknown>) | undefined;
        fail = (kind, body) => {
            if (kind === "after") return;
            late ??= () => reply(path, { method: "PUT", body });
            return new TypeError("no answer");
        };
        const page = await screen();
        await page.type("Two.", "Two, for now.");
        await wait(2_500);
        await page.type("Two, for now.", "Two.");
        expect(await page.close()).toBe("kept");
        // The server still has the old text, the same as the reader's.
        const again = await screen();
        await wait(1_000);
        expect(hasEditDraft(account, path)).toBe(true);
        fail = undefined;
        await late!();
        again.head();
        await wait(60_000);
        expect(again.text()).toBe("One.\n\nTwo.\n\nThree.\n");
        expect(server.markdown).toBe("One.\n\nTwo.\n\nThree.\n");
        expect(new Set(puts.map(({ mutation_key }) => mutation_key)).size).toBe(2);
        await again.close();
        expect(hasEditDraft(account, path)).toBe(false);
    });

    it("of somebody else's document brings no older version back to the page", async () => {
        const text = (note: string) => `First\n\nOne\n\n${note} note\n`;
        const opened = { base: "three", version: 3, markdown: text("First") };
        let there: Head = { base: "four", version: 4, markdown: text("Latest") };
        let page: Titled = opened;
        const sitting = new Sitting({
            head: opened,
            page: {
                saved: () => ({ ...page, exact: true }),
                take: (next) => (page = next),
                ask: () => undefined,
                quiet: (run) => run(),
            },
            async put({ mutation, markdown }) {
                if (mutation === "kept") return 2;
                there = { base: "five", version: 5, markdown };
                return 5;
            },
            read: async () => there,
            who: async () => "",
            draft: () => undefined,
            show: () => undefined,
            saved: () => undefined,
            refused: () => undefined,
            joins: () => true,
        });
        const sent = { base: "one", markdown: "First\n\nOne\n", mutation: "kept", lines: [] };
        await sitting.resume({ base: "one", from: "First\n", markdown: "First\n\nOne two\n", sent });
        await sitting.flush();
        expect(there.markdown).toBe(text("Latest").replace("One", "One two"));
        expect(page.markdown).toBe(there.markdown);
        sitting.head(opened);
        expect(page.markdown).toBe(there.markdown);
        sitting.stop();
    });

    it("again and again because of newer versions stops, until the reader asks", async () => {
        fail = () => new JournalApiError("", 409, "stale_version");
        const page = await screen();
        await page.type("Two.", "Two, mine.");
        await wait(120_000);
        expect(puts).toHaveLength(5);
        await page.type("Two, mine.", "Two, all mine.");
        await wait(120_000);
        expect(puts).toHaveLength(5);
        expect(hasEditDraft(account, path)).toBe(true);
        fail = undefined;
        await page.live.flush();
        expect(server.markdown).toContain("Two, all mine.");
    });

    it("says so when the device can't hold the words either, and gives them out", async () => {
        fail = () => new TypeError("offline");
        jest.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
            throw new DOMException("storage is full", "QuotaExceededError");
        });
        const page = await screen();
        await page.type("Two.", "Two, mine.");
        await wait(1_000);
        expect(await page.live.leave()).toBe(false);
        expect(await page.close()).toBe("lost");
        fail = undefined;
    });

    it("keeps the page open while a choice is open and the device can't hold both versions", async () => {
        jest.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
            throw new DOMException("", "QuotaExceededError");
        });
        const page = await screen();
        await page.type("Two.", "Two, mine.");
        theirs("One.\n\nTwo, theirs.\n\nThree.\n");
        await wait(5_000);
        expect(page.offers()).toHaveLength(1);
        expect(await page.live.leave()).toBe(false);
        await page.choose("Keep mine");
        expect(await page.live.leave()).toBe(true);
        expect(server.markdown).toBe("One.\n\nTwo, mine.\n\nThree.\n");
        expect(await page.close()).toBe("saved");
    });

    it("because the document was deleted says so, and the words stay on the device", async () => {
        for (const change of [true, false]) {
            const page = await screen();
            await page.type("Two.", "Two, mine.");
            if (!change) {
                theirs(server.markdown.replace("Two.", "Two, theirs."));
                await wait(5_000);
                expect(page.offers()).toHaveLength(1);
            }
            jest.mocked(JournalApi.prototype.request).mockRejectedValue(new JournalApiError("", 404, "not_found"));
            expect(await page.close()).toBe("gone");
            expect(unsentWords(unsentDrafts(account, path))).toContain("Two, mine.");
            jest.mocked(JournalApi.prototype.request).mockImplementation(answer as never);
            localStorage.clear();
        }
    });

    it("says that the document was deleted where only the live connection tells", async () => {
        const page = await screen();
        await page.type("Two.", "Two, mine.");
        jest.mocked(JournalApi.prototype.request).mockRejectedValue(new TypeError("Failed to fetch"));
        const home = { kind: "none", id: "" } as const;
        for (const listener of listeners)
            listener.frame?.({ kind: "docs", op: "changed", home, doc_id: "plan", version: 9, deleted: true });
        expect(await page.close()).toBe("gone");
    });

    it("lets the page close where the device does hold them", async () => {
        fail = () => new TypeError("offline");
        const page = await screen();
        await page.type("Two.", "Two, mine.");
        expect(await page.live.leave()).toBe(true);
        expect(await page.close()).toBe("kept");
        fail = undefined;
    });
});

describe("a draft of an earlier page", () => {
    const store = "matron.doc-edits";
    type Stored = Record<string, Record<string, unknown>>;
    const stored = (): Stored => JSON.parse(localStorage.getItem(store) ?? "{}").drafts?.[path] ?? {};
    const put = (drafts: Stored) =>
        localStorage.setItem(
            store,
            JSON.stringify({
                server: account.serverUrl,
                user: account.userId,
                device: account.deviceId,
                drafts: { [path]: drafts },
            }),
        );
    const text = (two: string, three = "Three.") => `One.\n\n${two}\n\n${three}\n`;
    const waitingSave = (lines: object = { lines: [] }) => ({
        left: {
            at: 1,
            base: 1,
            from: text("Two."),
            markdown: text("Two, sent and more."),
            sent: { base: 1, mutation: "old-key", markdown: text("Two, sent."), ...lines },
        },
    });
    /** Storage that answers only when told to. */
    function slowly() {
        let answer!: () => void;
        const wait = new Promise<void>((done) => (answer = done));
        Object.defineProperty(navigator, "locks", {
            configurable: true,
            value: {
                request: async (name: string, run: () => unknown) => {
                    if (name === store) await wait;
                    return run();
                },
                query: async () => ({ held: [] }),
            },
        });
        return answer;
    }
    afterEach(() => {
        Reflect.deleteProperty(navigator, "locks");
        editing = true;
    });

    it("in the format of the release before is taken up, and its save goes out once as it was", async () => {
        put(waitingSave({ places: [] }));
        // The server took it, and nobody heard.
        await reply(path, {
            method: "PUT",
            body: { base_version: 1, mutation_key: "old-key", markdown: text("Two, sent.") },
        });
        puts = [];
        fail = () => new TypeError("offline");
        const page = await screen();
        expect(page.text()).toBe(text("Two, sent and more."));
        await page.type("Three.", "Three, too.");
        await wait(5_000);
        expect(new Set(puts.map(({ mutation_key }) => mutation_key))).toEqual(new Set(["old-key"]));
        fail = undefined;
        expect(await page.live.flush()).toBe(3);
        expect(puts.at(-2)).toMatchObject({
            base_version: 1,
            mutation_key: "old-key",
            markdown: text("Two, sent."),
        });
        expect(server).toMatchObject({ version: 3, markdown: text("Two, sent and more.", "Three, too.") });
        expect(page.offers()).toEqual([]);
        expect(await page.close()).toBe("saved");
        expect(localStorage.getItem(store)).toBeNull();
    });

    it("in that format keeps a choice that is open, and its save", async () => {
        const page = await screen();
        await page.type("Two.", "Two, mine.");
        theirs(text("Two, theirs."));
        await wait(5_000);
        fail = (kind) => (kind === "after" ? new TypeError("lost") : undefined);
        await page.type("Three.", "Three, too.");
        await wait(2_500);
        fail = () => new TypeError("offline");
        await page.close();
        const drafts = stored();
        const [draft] = Object.values(drafts) as { sent: { lines?: object[]; places?: object[] } }[];
        draft.sent.places = draft.sent.lines!.map((line) => {
            const { id, on, held } = line as Record<string, number>;
            return { id, on, held };
        });
        delete draft.sent.lines;
        expect(draft.sent.places).toHaveLength(1);
        put(drafts);
        fail = undefined;
        const again = await screen();
        await wait(60_000);
        expect(server.markdown).toBe(text("Two, theirs.", "Three, too."));
        expect(again.offers()).toHaveLength(1);
        await again.choose("Keep mine");
        await wait(5_000);
        expect(server.markdown).toBe(text("Two, mine.", "Three, too."));
        expect(await again.close()).toBe("saved");
    });

    /** The reader types a title before the draft is found, and its old save takes a while. */
    async function typedFirst() {
        put(waitingSave());
        let answerPut!: (lost?: boolean) => void;
        const asked = new Promise<boolean | undefined>((done) => (answerPut = done));
        jest.mocked(JournalApi.prototype.request).mockImplementation((async (url: string, options: object) => {
            const { body } = options as { body?: Put };
            if (body?.mutation_key === "old-key" && (await asked)) throw new TypeError("offline");
            return answer(url, options);
        }) as never);
        const free = slowly();
        const page = await screen(true);
        page.live.title("My title");
        free();
        await wait(1_000);
        return { page, answerPut };
    }

    it("stays as it was while its save has no answer, next to what is typed meanwhile", async () => {
        const before = waitingSave();
        const { page, answerPut } = await typedFirst();
        expect(stored().left).toMatchObject(before.left);
        expect(Object.values(stored()).map(({ title }) => title)).toContain("My title");
        // Another window takes neither of the two.
        const other = await screen();
        expect(other.text()).toBe(text("Two."));
        await other.close();
        answerPut(true);
        await wait(60_000);
        expect(stored().left).toMatchObject(before.left);
        expect(server).toMatchObject({ title: "My title", markdown: text("Two.") });
        await page.close();
        expect(Object.keys(stored())).toEqual(["left"]);
        jest.mocked(JournalApi.prototype.request).mockImplementation(answer as never);
        const again = await screen(true);
        await wait(60_000);
        expect(server).toMatchObject({ title: "My title", markdown: text("Two, sent and more.") });
        await again.close();
        expect(localStorage.getItem(store)).toBeNull();
    });

    it("becomes one text with what is typed meanwhile, once its save is answered", async () => {
        const { page, answerPut } = await typedFirst();
        answerPut();
        await wait(60_000);
        expect(server).toMatchObject({ title: "My title", markdown: text("Two, sent and more.") });
        expect(page.text()).toBe(text("Two, sent and more."));
        expect(await page.close()).toBe("saved");
        expect(localStorage.getItem(store)).toBeNull();
    });

    it("is still there after a page that closed before it was found", async () => {
        put(waitingSave());
        const before = localStorage.getItem(store);
        const free = slowly();
        const page = await screen();
        const closed = page.live.close();
        free();
        await wait(100);
        expect(await closed).toBe("saved");
        expect(localStorage.getItem(store)).toBe(before);
    });

    it("that holds nothing new takes nothing with it that was typed here", async () => {
        put({ left: { at: 1, base: 1, from: text("Two."), markdown: text("Two.") } });
        fail = () => new TypeError("offline");
        const free = slowly();
        const page = await screen();
        await page.type("Two.", "Two, mine.");
        await wait(1_000);
        free();
        await wait();
        expect(Object.values(stored())).toEqual([expect.objectContaining({ markdown: text("Two, mine.") })]);
        await page.close();
        fail = undefined;
    });

    it("stays on the device when the server turns editing off", async () => {
        fail = () => new TypeError("offline");
        const page = await screen();
        await page.type("Two.", "Two, mine.");
        editing = false;
        watching.forEach((tell) => tell());
        expect(await page.close()).toBe("kept");
        expect(unsentWords(unsentDrafts(account, path))).toContain("Two, mine.");
        fail = undefined;
    });

    it("that is not in the page counts as unsaved before the document is deleted", async () => {
        const { page, answerPut } = await typedFirst();
        const { settle, unsaid, forget } = pageAt(path);
        const first = settle!();
        await wait(3_000);
        expect(await first).toBeUndefined();
        answerPut(true);
        await wait();
        await settle!();
        expect(unsaid!()).toHaveLength(1);
        // Told so, the reader deletes it all the same.
        forget!();
        await wait();
        expect(localStorage.getItem(store)).toBeNull();
        await page.close();
    });

    it("can't hold a page up on a device that never answers", async () => {
        slowly();
        fail = () => new TypeError("offline");
        const page = await screen();
        await page.type("Two.", "Two, mine.");
        const leave = page.live.leave();
        await wait(3_000);
        expect(await leave).toBe(false);
        expect(pageAt(path).full).toBe(true);
        const closed = page.live.close();
        await wait(3_000);
        expect(await closed).toBe("lost");
        fail = undefined;
    });
});

it("saves a letter still being composed when the page closes", async () => {
    server.markdown = "Start\n";
    const page = await screen();
    const { dom } = page.live.engine;
    dom.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    dom.querySelector("p")!.firstChild!.nodeValue = "Start文";
    await page.close();
    expect(server.markdown).toBe("Start文\n");
});

it("says a save is done only once it holds the words of that moment", async () => {
    let answered = () => {};
    const page = await screen();
    jest.spyOn(JournalApi.prototype, "request").mockImplementationOnce((async (url: string, options: object) => {
        await new Promise<void>((resolve) => (answered = resolve));
        return answer(url, options);
    }) as never);
    await page.type("Two.", "Two, first.");
    const first = page.live.flush();
    await wait();
    await page.type("Two, first.", "Two, second.");
    const second = page.live.flush();
    answered();
    expect(await first).toBe(2);
    expect(await second).toBe(3);
    expect(server.markdown).toContain("Two, second.");
});

it("leaves the line ends of a Windows file as they are", async () => {
    const file = "First\r\n\r\nSecond\r\n\r\n```text\r\nleave me\r\n```\r\n";
    server.markdown = file;
    const page = await screen();
    await page.type("First", "My first");
    theirs(file.replace("Second", "Their second"));
    page.head();
    await wait(60_000);
    expect(server.markdown).toBe(file.replace("First", "My first").replace("Second", "Their second"));
});

it("takes a new image description before the caption beside it changes", async () => {
    server.markdown = "Caption ![old](https://example.test/a.png)\n";
    const page = await screen();
    theirs("Caption ![new](https://example.test/a.png)\n");
    page.head();
    await wait();
    await page.type("Caption", "New caption");
    await wait(60_000);
    expect(server.markdown).toBe("New caption ![new](https://example.test/a.png)\n");
});
