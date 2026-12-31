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
let role: "edit" | "comment";
let threads: Thread[];
let failure: Error | undefined;
/** Whether this server knows the id that a stay in the page gives its saves. */
let joins: boolean;
/** Whether a received document says so. */
let announced: boolean;
let writes: { path: string; body: Record<string, unknown> }[];

const shared = () => ({ title: "Launch plan", version, updated_at: 1, revision: version, threads });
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
            <SharedDocument
                client={app}
                account={app.getSnapshot().session!}
                target={target}
                close={() => undefined}
            />,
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
            scroller: () => null,
            changed: () => undefined,
            openLink: () => undefined,
            copied: () => undefined,
        });
        return { host, engine };
    }

    // These show as Markdown, or as what they mean, while one types; the read page has other words for them.
    const other = ["images", "footnotes", "inline html", "front matter", "windows line ends"];
    const alike = samples.filter(([name]) => !other.includes(name));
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
