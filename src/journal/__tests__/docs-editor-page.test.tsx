/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { act, createRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { JournalApi, JournalApiError } from "../api";
import { MatronJournalClient } from "../client";
import { RichTextContext } from "../markdown";
import { createEngine } from "../new/docs/editor/engine";
import SharedDocument, { type SharedTarget } from "../new/docs/SharedDocument";
import { anchorFor, anchorRanges } from "../new/docs/share-anchor";
import type { Received, Thread } from "../new/docs/share-api";
import { splitTitle } from "../new/docs/title";
import { DocumentPaper } from "../new/docs/version-body";
import type { ClientState, JournalControlFrame, ServerFrame, Session } from "../types";
import { samples } from "./doc-editor-samples";

const account: Session = {
    serverUrl: "https://example.test",
    token: "fixture",
    deviceId: 1,
    userId: 2,
    username: "Priya",
};
const store = "matron.doc-edits";
const plan = "# Launch plan\n\nDoors open at 8.\n\nPriya looks after the photo wall.\n";
const note = "\n[Working notes](file:///example/notes)\n";
type Internals = {
    patch(patch: Partial<ClientState>): void;
    handleReady(frame: JournalControlFrame): Promise<void>;
    handleFrame(frame: ServerFrame): Promise<void>;
};
const internals = (client: MatronJournalClient) => client as unknown as Internals;

let root: Root;
let container: HTMLDivElement;
let app: MatronJournalClient;
let version: number;
let markdown: string;
let named: string;
let role: "edit" | "comment";
let threads: Thread[];
let failure: Error | undefined;
/** Whether this server knows the id that a stay in the page gives its saves. */
let joins: boolean;
/** Whether a received document says so. */
let announced: boolean;
let writes: { path: string; body: Record<string, unknown> }[];

const shared = () => ({ title: named, version, updated_at: 1, revision: version, threads });
const received = (): Received => ({
    ...shared(),
    share_id: "share",
    owner_label: "Sam",
    markdown,
    role,
    editable: role === "edit",
    last_by: "owner",
    ...(role === "edit" && { base: `shown-${version}` }),
});

beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    localStorage.clear();
    named = "Launch plan";
    [version, markdown, role, threads, failure, joins, announced, writes] = [
        3,
        plan,
        "edit",
        [],
        undefined,
        true,
        false,
        [],
    ];
    container = document.body.appendChild(document.createElement("div"));
    root = createRoot(container);
    app = new MatronJournalClient();
    internals(app).patch({ session: { ...account }, phase: "signed-in", connection: "online" });
    jest.spyOn(JournalApi.prototype, "request").mockImplementation(async (path, options = {}) => {
        let value: unknown = {};
        const body = options.body as Record<string, unknown>;
        if (options.method === "PUT") {
            writes.push({ path, body });
            if (failure) throw failure;
            if (!joins && body.sitting) throw new JournalApiError("", 400, "bad_request");
            if (body.base_version !== version && body.base !== `shown-${version}`)
                throw new JournalApiError("", 409, "stale_version");
            markdown = (body.markdown as string).replace(note, "");
            version++;
            value = path === "/docs/plan" ? { doc: { version } } : { version, revision: version };
        } else if (options.method === "POST") {
            writes.push({ path, body });
            value = { thread_id: "new" };
        } else if (path.startsWith("/docs/shared-with-me/"))
            value = { ...received(), ...(announced && { joins_saves: true }) };
        else if (path === "/docs/plan") value = { ...shared(), id: "plan", markdown: markdown + note };
        else if (path === "/docs/plan/sharing")
            value = { ...shared(), markdown, share: null, thread_share_id: null, archives: [] };
        else if (path.startsWith("/docs/plan/versions/")) value = { ...shared(), markdown, by_name: "Priya" };
        else throw Error(`Unexpected request: ${path}`);
        return {
            status: 200,
            headers: new Headers(),
            body: new TextEncoder().encode(JSON.stringify(value)).buffer,
        };
    });
});
afterEach(async () => {
    await act(async () => root.unmount());
    internals(app).patch({ session: undefined });
    container.remove();
    jest.restoreAllMocks();
});

const closed = jest.fn();
beforeEach(() => closed.mockClear());
const settle = () => act(async () => new Promise((done) => setTimeout(done, 20)));
async function open(target: SharedTarget = { shareId: "share" }, features = {}) {
    await act(async () =>
        internals(app).handleReady({
            kind: "control",
            op: "hello_ok",
            features: { docs: true, docs_share_v1: true, docs_edit_v1: true, ...features },
        }),
    );
    await act(async () =>
        root.render(
            <SharedDocument client={app} account={app.getSnapshot().session!} target={target} close={closed} />,
        ),
    );
    await settle();
    await settle();
}
const page = () => document.querySelector<HTMLElement>(".mn_DocPage .ProseMirror");
/** Text goes in as a paste: a test page has no keyboard and no selection of its own. */
async function put(text: string) {
    await act(async () => {
        const event = new Event("paste", { bubbles: true, cancelable: true });
        Object.assign(event, {
            clipboardData: { getData: (type: string) => (type === "text/plain" ? text : ""), files: [], items: [] },
        });
        page()!.dispatchEvent(event);
    });
}
const button = (name: string) =>
    [...document.querySelectorAll("button")].find(
        (node) => (node.getAttribute("aria-label") ?? node.textContent?.trim()) === name,
    );
const leave = () => act(async () => window.dispatchEvent(new Event("pagehide")));

it("opens somebody's shared document for typing and saves it by itself", async () => {
    await open();
    expect(page()?.getAttribute("role")).toBe("textbox");
    expect(page()?.textContent).toContain("Doors open at 8.");
    expect(button("Edit")).toBeUndefined();
    await put("Summer: ");
    expect(document.querySelector(".mn_DocShare_bar")?.textContent).toContain("Saving");
    await leave();
    await settle();
    expect(writes).toEqual([
        {
            path: "/docs/shared-with-me/share",
            body: {
                base: "shown-3",
                markdown: plan.replace("Doors", "Summer: Doors"),
                mutation_key: expect.any(String),
            },
        },
    ]);
    expect(document.querySelector(".mn_DocShare_bar")?.textContent).toContain("Saved");
    expect(localStorage.getItem(store)).toBeNull();
});

it("saves the reader's own document with its private links", async () => {
    await open({ shareId: null, docId: "plan" });
    expect(page()?.textContent).toContain("Working notes");
    await put("Summer: ");
    await leave();
    await settle();
    expect(writes[0]).toMatchObject({ path: "/docs/plan", body: { base_version: 3 } });
    expect(writes[0].body.markdown).toBe((plan + note).replace("Doors", "Summer: Doors"));
});

it("takes in what the other person saved while the page is open", async () => {
    await open();
    await put("Summer: ");
    markdown = markdown.replace("photo wall", "music");
    version = 4;
    await act(async () =>
        internals(app).handleFrame({ kind: "docs_share", op: "changed", share_id: "share", revision: 4 }),
    );
    await settle();
    expect(page()?.textContent).toContain("Summer: Doors open");
    expect(page()?.textContent).toContain("Priya looks after the music.");
});

it("saves the last words when the document closes, and keeps them here where that fails", async () => {
    await open();
    await put("Summer: ");
    failure = new TypeError("Failed to fetch");
    await act(async () => root.render(null));
    await settle();
    expect(writes).toHaveLength(1);
    expect(localStorage.getItem(store)).toContain("Summer: Doors open");
    failure = undefined;
    markdown = markdown.replace("photo wall", "music");
    version = 4;
    await open();
    expect(page()?.textContent).toContain("Summer: Doors open");
    expect(page()?.textContent).toContain("looks after the music.");
    await act(async () => root.render(null));
    await settle();
    expect(markdown).toBe(plan.replace("Doors", "Summer: Doors").replace("photo wall", "music"));
    expect(localStorage.getItem(store)).toBeNull();
});

it("tries again when asked, once it has stopped by itself", async () => {
    await open({ shareId: null, docId: "plan" }, { docs_list_v1: true, docs_join_saves: true });
    failure = new JournalApiError("", 409, "stale_version");
    await put("Summer: ");
    await leave();
    await settle();
    expect(writes).toHaveLength(5);
    const strip = () => document.querySelector(".mn_DocSaveError")?.textContent;
    expect(strip()).toBe("The document keeps changing elsewhere. Your text is still here.Retry");
    await leave();
    await settle();
    expect(writes).toHaveLength(5);
    failure = undefined;
    await act(async () => button("Retry")!.click());
    await settle();
    expect(markdown).toContain("Summer: Doors");
    expect(strip()).toBeUndefined();
});

describe("on a device without room", () => {
    const copy = jest.fn(async (_: string) => undefined);
    const full = () => document.querySelector(".mn_DocSaveError")?.textContent;
    beforeEach(() => {
        Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: copy } });
        copy.mockClear();
        jest.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
            throw new DOMException("", "QuotaExceededError");
        });
    });
    async function offline() {
        await open();
        failure = new TypeError("Failed to fetch");
        await put("Summer: ");
        await leave();
        await settle();
    }

    it("the page stays open with words that can't be saved, and gives them out", async () => {
        await offline();
        expect(full()).toBe(
            "Your words aren’t saved, and this device’s storage is full. Keep this page open, or copy them.Copy",
        );
        await act(async () => button("Back")!.click());
        await settle();
        expect(closed).not.toHaveBeenCalled();
        await act(async () => button("Copy")!.click());
        expect(copy).toHaveBeenCalledWith(plan.replace("Doors", "Summer: Doors"));
        await act(async () => button("Back")!.click());
        await settle();
        expect(closed).toHaveBeenCalled();
    });

    it("only the words that reached the clipboard count as copied", async () => {
        let finish!: () => void;
        copy.mockImplementationOnce(() => new Promise<undefined>((done) => (finish = () => done(undefined))));
        await offline();
        await act(async () => button("Copy")!.click());
        await put("Warm ");
        await act(async () => finish());
        await act(async () => button("Back")!.click());
        await settle();
        expect(closed).not.toHaveBeenCalled();
        await act(async () => button("Copy")!.click());
        expect(copy.mock.lastCall![0]).toContain("Warm");
        await act(async () => button("Back")!.click());
        await settle();
        expect(closed).toHaveBeenCalled();
    });

    it("words of a page that closed all the same can still be copied", async () => {
        await offline();
        await act(async () => root.render(null));
        await settle();
        const sheet = document.querySelector('[role="dialog"]')!;
        expect(sheet.textContent).toContain("“Launch plan” isn’t saved, and this device’s storage is full.");
        await act(async () => button("Copy")!.click());
        expect(copy).toHaveBeenCalledWith(plan.replace("Doors", "Summer: Doors"));
        expect(document.querySelector('[role="dialog"]')).toBeNull();
    });

    it("nothing is said while the words are saved", async () => {
        await open();
        await put("Summer: ");
        await leave();
        await settle();
        expect(markdown).toContain("Summer: Doors");
        expect(full()).toBeUndefined();
    });
});

it("gives out the last words where the document was deleted before it closed", async () => {
    const copy = jest.fn(async (_: string) => undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: copy } });
    await open({ shareId: null, docId: "plan" });
    await put("Summer: ");
    failure = new JournalApiError("", 404, "not_found");
    await act(async () => root.render(null));
    await settle();
    const sheet = document.querySelector('[role="dialog"]')!;
    expect(sheet.textContent).toContain("“Launch plan” was deleted, and your last words in it weren’t saved.");
    await act(async () => button("Copy")!.click());
    expect(copy.mock.lastCall![0]).toContain("Summer: Doors");
    await settle();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(localStorage.getItem(store)).toBeNull();
});

it("takes only what it gave out off the device, and gives out all there is", async () => {
    const copy = jest.fn(async (_: string) => undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: copy } });
    const add = (id: string, markdown: string) => {
        const all = JSON.parse(localStorage.getItem(store)!);
        all.drafts["/docs/plan"][id] = { at: Date.now(), base: 3, from: plan, markdown };
        localStorage.setItem(store, JSON.stringify(all));
    };
    await open({ shareId: null, docId: "plan" });
    await put("Summer: ");
    await act(async () => new Promise((done) => setTimeout(done, 600)));
    add("earlier", "Words of an earlier page");
    failure = new JournalApiError("", 404, "not_found");
    await act(async () => root.render(null));
    await settle();
    add("other", "Words of another window");
    await act(async () => button("Copy")!.click());
    await settle();
    expect(copy.mock.lastCall![0]).toContain("Summer: Doors");
    expect(copy.mock.lastCall![0]).toContain("Words of an earlier page");
    expect(copy.mock.lastCall![0]).not.toContain("another window");
    expect(Object.keys(JSON.parse(localStorage.getItem(store)!).drafts["/docs/plan"])).toEqual(["other"]);
});

it("drops the words when the owner stops sharing", async () => {
    await open();
    await put("Summer: ");
    await act(async () =>
        internals(app).handleFrame({ kind: "docs_share", op: "ended", share_id: "share", revision: 4 }),
    );
    await settle();
    expect(page()).toBeNull();
    expect(writes).toEqual([]);
    expect(localStorage.getItem(store)).toBeNull();
});

it("is only read where the reader can comment, and stops being typed in when that changes", async () => {
    await open();
    await put("Summer: ");
    role = "comment";
    version = 4;
    failure = new JournalApiError("", 403, "edit_not_allowed");
    await act(async () =>
        internals(app).handleFrame({ kind: "docs_share", op: "changed", share_id: "share", revision: 4 }),
    );
    await settle();
    await settle();
    expect(page()).toBeNull();
    expect(document.querySelector(".mn_DocPage")?.textContent).toContain("Doors open at 8.");
    expect(button("View unsent text")).toBeDefined();
    expect(localStorage.getItem(store)).toContain("Summer: Doors open");
});

describe("comments", () => {
    // A test page has no layout.
    beforeEach(() => {
        Range.prototype.getBoundingClientRect = () => new DOMRect();
        Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
    });
    afterEach(() => {
        Reflect.deleteProperty(Range.prototype, "getBoundingClientRect");
        Reflect.deleteProperty(Range.prototype, "getClientRects");
    });
    async function select(text: string) {
        const words = [...page()!.querySelectorAll("p")].find((one) => one.textContent?.includes(text))!.firstChild!;
        const at = words.textContent!.indexOf(text);
        await act(async () => {
            page()!.focus();
            document.getSelection()!.setBaseAndExtent(words, at, words, at + text.length);
            document.dispatchEvent(new Event("selectionchange"));
        });
        await settle();
    }
    async function write(text: string) {
        await act(async () => button("Comment")!.click());
        const field = document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Comment"]')!;
        await act(async () => {
            Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, text);
            field.dispatchEvent(new Event("input", { bubbles: true }));
        });
        await act(async () => button("Send comment")!.click());
        await settle();
    }
    const sent = () => writes.map(({ path }) => path.replace(/^.*\//, ""));

    it("go to the version that has their words", async () => {
        await open();
        await put("Summer: ");
        await select("Summer: Doors");
        await write("All of them?");
        expect(sent()).toEqual(["share", "threads"]);
        expect(markdown).toContain("Summer: Doors open");
        expect(writes[1].body).toMatchObject({ base_version: 4, anchor: { quote: "Summer: Doors" } });
    });

    it("are not sent while their words can't be saved, and go once they are", async () => {
        await open();
        await put("Summer: ");
        await select("Summer: Doors");
        failure = new TypeError("Failed to fetch");
        await write("All of them?");
        expect(sent()).not.toContain("threads");
        expect(document.querySelector(".mn_DocShare_thread [role=alert]")?.textContent).toBe(
            "These words aren’t saved yet, so the comment wasn’t sent. Retry",
        );
        failure = undefined;
        await act(async () => button("Retry")!.click());
        await settle();
        expect(sent().at(-1)).toBe("threads");
        expect(writes.at(-1)!.body).toMatchObject({ base_version: 4, anchor: { quote: "Summer: Doors" } });
    });

    it("are not sent about words that are gone again", async () => {
        await open();
        await select("photo wall");
        const saved = markdown;
        await act(async () => button("Comment")!.click());
        markdown = saved.replace("photo wall", "music");
        version = 4;
        await act(async () =>
            internals(app).handleFrame({ kind: "docs_share", op: "changed", share_id: "share", revision: 4 }),
        );
        await settle();
        const field = document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Comment"]')!;
        await act(async () => {
            Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, "Which one?");
            field.dispatchEvent(new Event("input", { bubbles: true }));
        });
        await act(async () => button("Send comment")!.click());
        await settle();
        expect(sent()).toEqual([]);
        expect(document.querySelector(".mn_DocShare_thread [role=alert]")?.textContent).toContain(
            "These words are no longer in the document, so the comment wasn’t sent. Select a passage again.",
        );
    });

    it("are not sent where the save itself took their words away, and keep their text", async () => {
        const request = jest.mocked(JournalApi.prototype.request);
        const original = request.getMockImplementation()!;
        let finish: (() => void) | undefined;
        request.mockImplementation(async (path, options) => {
            if (options?.method === "PUT" && !finish) await new Promise<void>((done) => (finish = done));
            return original(path, options);
        });
        await open();
        await put("Summer: ");
        await select("photo wall");
        await write("Which one?");
        markdown = markdown.replace("photo wall", "music");
        version = 4;
        await act(async () => finish!());
        await settle();
        expect(markdown).toBe(plan.replace("Doors", "Summer: Doors").replace("photo wall", "music"));
        expect(sent()).not.toContain("threads");
        const tray = document.querySelector(".mn_DocShare_thread")!;
        expect(tray.querySelector("[role=alert]")?.textContent).toContain("no longer in the document");
        expect(tray.querySelector("textarea")?.value).toBe("Which one?");
        await select("music");
        await act(async () => button("Comment")!.click());
        expect(document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Comment"]')?.value).toBe("Which one?");
    });

    async function paper(text: string) {
        const body = createRef<HTMLDivElement>();
        await act(async () =>
            root.render(
                <RichTextContext.Provider value>
                    <div ref={body}>
                        <DocumentPaper version={{ title: "Launch plan", markdown: text }} />
                    </div>
                </RichTextContext.Provider>,
            ),
        );
        return body.current!;
    }
    function typed(text: string) {
        const host = container.appendChild(document.createElement("div"));
        const engine = createEngine(host.appendChild(document.createElement("div")), {
            markdown: splitTitle({ title: "Launch plan", markdown: text }).body,
            label: "Launch plan",
            above: () => false,
            choose: () => undefined,
            whole: () => false,
            scroller: () => null,
            changed: () => undefined,
            openLink: () => undefined,
            copied: () => undefined,
        });
        return { host, engine };
    }

    // These show as Markdown, or as what they mean, while one types; the read page has other words for them.
    const other = ["images", "footnotes", "inline html", "front matter", "windows line ends"];
    const alike = samples
        .filter(([name]) => !other.includes(name))
        .concat([
            ["a line end before bold words", "One\\\n**two** three\n", null],
            ["a line end inside bold words", "**One\\\ntwo** three\n", null],
            ["a line end after a link", "[One](https://example.test)\\\n*two*\\\nthree\n", null],
        ]);
    it.each(alike)("keep their words from the read page to the typed one: %s", async (_, text) => {
        const read = await paper(text);
        const { host, engine } = typed(text);
        const [from, to] = [anchorRanges(read), anchorRanges(host)];
        for (const [here, there, find] of [
            [read, host, to],
            [host, read, from],
        ] as const) {
            for (const block of here.querySelectorAll("p, li, td, th, h2, h3, pre code")) {
                const range = document.createRange();
                range.selectNodeContents(block);
                const anchor = anchorFor(here, range);
                if (!anchor) continue;
                const found = find(anchor);
                expect([anchor, found && anchorFor(there, found)]).toEqual([anchor, anchor]);
            }
        }
        engine.destroy();
        host.remove();
    });
});

describe("the title", () => {
    const field = () => document.querySelector<HTMLTextAreaElement>('.mn_DocPage [aria-label="Title"]');
    const type = (text: string) =>
        act(async () => {
            Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field(), text);
            field()!.dispatchEvent(new Event("input", { bubbles: true }));
        });

    it("of the reader's own document is typed above the page, and its heading follows", async () => {
        await open({ shareId: null, docId: "plan" }, { docs_list_v1: true, docs_join_saves: true });
        expect(field()?.value).toBe("Launch plan");
        expect(page()?.textContent).not.toContain("Launch plan");
        await type("The big\nday");
        expect(field()?.value).toBe("The big day");
        await leave();
        await settle();
        expect(writes).toHaveLength(1);
        expect(writes[0].body).toMatchObject({
            title: "The big day",
            markdown: (plan + note).replace("Launch plan", "The big day"),
            sitting: expect.stringMatching(/^[\w-]{8,64}$/),
        });
        await put("Summer: ");
        await leave();
        await settle();
        expect(writes[1].body.sitting).toBe(writes[0].body.sitting);
    });

    it("of the reader stays where somebody else gave another one, until they choose", async () => {
        await open({ shareId: null, docId: "plan" }, { docs_list_v1: true, docs_join_saves: true });
        await type("The big day");
        named = "Party plan";
        markdown = markdown.replace("Launch plan", named);
        version = 4;
        await act(async () =>
            internals(app).handleFrame({ kind: "docs", op: "changed", doc_id: "plan", version: 4 } as ServerFrame),
        );
        await settle();
        await settle();
        const box = document.querySelector<HTMLElement>(".mn_DocTitle + .mn_DocBoth")!;
        expect(box.textContent).toBe("Priya changed the title tooParty planKeep mineUse Priya’s");
        expect(field()?.value).toBe("The big day");
        await leave();
        await settle();
        expect(named).toBe("Party plan");
        await act(async () => button("Use Priya’s")!.click());
        expect(field()?.value).toBe("Party plan");
        expect(document.querySelector(".mn_DocBoth")).toBeNull();
    });

    it("of somebody else's stays, and older journals are sent no new fields", async () => {
        await open(undefined, { docs_list_v1: true });
        expect(field()).toBeNull();
        expect(document.querySelector(".mn_DocPage h1")?.textContent).toBe("Launch plan");
        await put("Summer: ");
        await leave();
        await settle();
        expect(Object.keys(writes[0].body).sort()).toEqual(["base", "markdown", "mutation_key"]);
    });

    it("stays where the journal takes none", async () => {
        await open({ shareId: null, docId: "plan" });
        expect(field()).toBeNull();
        await put("Summer: ");
        await leave();
        await settle();
        expect(Object.keys(writes[0].body).sort()).toEqual(["base_version", "markdown", "mutation_key"]);
    });
});

it.each<[string, SharedTarget]>([
    ["the reader's own", { shareId: null, docId: "plan" }],
    ["a received", { shareId: "share" }],
])("saves %s document without the stay's id once its server refuses that", async (_, target) => {
    announced = true;
    await open(target, { docs_join_saves: true });
    joins = false;
    await put("Summer: ");
    await leave();
    await settle();
    expect(writes.map(({ body }) => typeof body.sitting)).toEqual(["string", "undefined"]);
    const [refused, sent] = writes.map(({ body }) => body);
    expect({ ...sent, sitting: refused.sitting }).toEqual(refused);
    expect(markdown).toContain("Summer: Doors open");
    expect(document.querySelector(".mn_DocShare_bar")?.textContent).not.toContain("Not saved");
    await put("Early ");
    await leave();
    await settle();
    expect(writes).toHaveLength(3);
    expect(writes[2].body.sitting).toBeUndefined();
    expect(markdown).toContain("Early");
});
