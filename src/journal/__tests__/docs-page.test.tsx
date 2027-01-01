/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { JournalApi, JournalApiError } from "../api";
import { MatronJournalClient } from "../client";
import DocsMount from "../new/docs/page/DocsMount";
import type { DeletedDocument, OwnDocument } from "../new/docs/page/model";
import { docsRows } from "../new/docs/page/model";
import type { SharedSummary } from "../new/docs/share-api";
import { useSyncExternalStore } from "react";
import { MoreNavigationContext, ShellHistory, type ShellHistoryControls } from "../new/shell/routes";
import type { ClientState, Conversation, JournalControlFrame, ServerFrame } from "../types";

// "New" is behind one constant; its tests turn it on.

const MINUTE = 60_000;
const NOW = Date.now();
const own = (doc_id: string, title: string, age: number, rest: Partial<OwnDocument> = {}): OwnDocument => ({
    doc_id,
    title,
    version: 1,
    updated_at: NOW - age * MINUTE,
    by_name: "You",
    ...rest,
});
const shared = (share_id: string, title: string, age: number, rest: Partial<SharedSummary> = {}): SharedSummary => ({
    share_id,
    title,
    updated_at: NOW - age * MINUTE,
    owner_label: "Priya",
    version: 2,
    revision: 1,
    role: "edit",
    last_by: "owner",
    ...rest,
});

type Internals = {
    patch(patch: Partial<ClientState>): void;
    handleReady(frame: JournalControlFrame): Promise<void>;
    handleFrame(frame: ServerFrame): Promise<void>;
};
let client: MatronJournalClient;
const internals = () => client as unknown as Internals;
let root: Root;
let container: HTMLDivElement;
let docs: OwnDocument[];
let shares: SharedSummary[];
let bin: DeletedDocument[];
/** What the journal says goes with a document. */
let going: object;
/** Who has one in Google Docs. */
let google: string[];
/** Google's answer to the last stop, which comes after the journal's. */
let stopping: object | undefined;
let fail: Partial<Record<"docs" | "shares" | "create" | "remove" | "save" | "deleted" | "restore" | "going", Error>>;
let version: number;
let requests: { path: string; method?: string; body?: Record<string, unknown> }[];

const DAY = 24 * 60 * MINUTE;
const binned = (id: string, title: string, days: number): DeletedDocument => ({
    id,
    title,
    deleted_at: NOW - days * DAY,
    expires_at: NOW + (30 - days) * DAY,
});
const all = { docs: true, docs_share_v1: true, docs_edit_v1: true, docs_list_v1: true };

beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    localStorage.clear();
    docs = [
        own("opening", "Opening day", 40, {
            by_name: "Sam",
            convo_id: "chat",
            share: { recipient_label: "Sam", role: "edit" },
            mission: { num: 4, title: "Summer menu" },
            project: { num: 2, title: "Launch" },
        }),
        own("suppliers", "Supplier list", 200, { by_name: "Claude", project: { num: 2, title: "Launch" } }),
        own("budget", "Budget", 300),
    ];
    shares = [shared("plan", "Launch plan", 12), shared("photos", "Photo day", 100, { last_by: null })];
    bin = [binned("menu", "Spring menu", 2), binned("paint", "Paint colours", 19), binned("late", "Too late", 30)];
    going = { google: "none", people: [], comments: 0, open_suggestions: 0 };
    google = [];
    stopping = undefined;
    fail = {};
    version = 1;
    requests = [];
    client = new MatronJournalClient();
    internals().patch({
        session: { serverUrl: "https://example.test", token: "fixture", deviceId: 1, userId: 2, username: "alice" },
        phase: "signed-in",
        connection: "online",
        conversations: [
            {
                id: "chat",
                title: "Planning",
                unread_count: 0,
                snippet: "",
                session_state: "done",
                created_at: 1,
                last_seq: 1,
                read_up_to_seq: 1,
                agent_kind: "claude",
            } satisfies Conversation,
        ],
        trackerView: { open: true, view: "docs" },
    });
    container = document.body.appendChild(document.createElement("div"));
    root = createRoot(container);
    jest.spyOn(JournalApi.prototype, "request").mockImplementation(async (path, options = {}) => {
        requests.push({ path, method: options.method, body: options.body as Record<string, unknown> });
        const url = new URL(path, "https://example.test");
        let value: unknown;
        if (path === "/docs" && options.method === "POST") {
            if (fail.create) throw fail.create;
            docs = [own("new", "Untitled", 0), ...docs];
            value = { doc: { id: "new", title: "Untitled", version: 1 } };
        } else if (path === "/docs/deleted") {
            if (fail.deleted) throw fail.deleted;
            value = { docs: bin };
        } else if (path.startsWith("/docs/deleted/")) {
            if (fail.restore) throw fail.restore;
            const back = bin.find(({ id }) => path === `/docs/deleted/${id}/restore`)!;
            bin = bin.filter((doc) => doc !== back);
            docs = [...docs, own(back.id, back.title, 9_000)];
            value = { doc: { id: back.id, title: back.title, version: 1 } };
        } else if (path.endsWith("/deletion")) {
            if (fail.going) throw fail.going;
            value = { ...going, google: google.length ? "shared" : "none" };
        } else if (path === "/google/ops/stop") {
            value = { op: stopping };
        } else if (path.endsWith("/google")) {
            if (options.method === "DELETE" && !stopping) google = [];
            value = {
                version: 1,
                formats: ["doc"],
                file: {
                    file_id: "file",
                    account: { id: "a", email: "sam@example.test", company: "Example", state: "connected" },
                    link: "",
                    people: google.map((email) => ({ email, role: "reader" })),
                    anyone: null,
                    state: google.length ? "active" : "stopped",
                },
                review_revision: 1,
                counts: {},
                ...(options.method === "DELETE" && { op: stopping }),
            };
        } else if (options.method === "DELETE") {
            if (fail.remove) throw fail.remove;
            docs = docs.filter(({ doc_id }) => path !== "/docs/" + doc_id);
            value = {};
        } else if (options.method === "PUT") {
            if (fail.save) throw fail.save;
            value = { doc: { version: ++version } };
        } else if (url.pathname === "/docs") {
            if (fail.docs) throw fail.docs;
            const from = Number(url.searchParams.get("cursor") ?? 0);
            value = { docs: docs.slice(from, from + 2), next_cursor: from + 2 < docs.length ? String(from + 2) : null };
        } else if (path === "/docs/shared-with-me") {
            if (fail.shares) throw fail.shares;
            value = { shares, next_cursor: null };
        } else if (url.pathname.startsWith("/docs/shared-with-me/")) {
            const share = shares.find(({ share_id }) => url.pathname.endsWith("/" + share_id));
            if (!share) throw new JournalApiError("not found", 404, "not_found");
            value = { ...share, markdown: `# ${share.title}`, threads: [], editable: true, base: "shown" };
        } else {
            const [, , id, part] = url.pathname.split("/");
            const doc = docs.find(({ doc_id }) => doc_id === id);
            if (!doc) throw new JournalApiError("not found", 404, "not_found");
            if (part === "sharing" && !client.getSnapshot().docsShareEnabled)
                throw new JournalApiError("not found", 404, "not_found");
            const markdown = id === "new" ? "" : `# ${doc.title}`;
            value =
                part === "sharing"
                    ? {
                          title: doc.title,
                          markdown,
                          version,
                          updated_at: doc.updated_at,
                          share: null,
                          thread_share_id: null,
                          revision: null,
                          threads: [],
                          archives: [],
                      }
                    : part === "versions"
                      ? { versions: [] }
                      : { doc_id: id, title: doc.title, markdown, version, updated_at: doc.updated_at };
        }
        return {
            status: 200,
            headers: new Headers(),
            body: new TextEncoder().encode(JSON.stringify(value)).buffer as ArrayBuffer,
        };
    });
});
afterEach(async () => {
    await act(async () => root.unmount());
    internals().patch({ session: undefined });
    container.remove();
    localStorage.clear();
    jest.restoreAllMocks();
});

function Page() {
    return <DocsMount client={client} state={useSyncExternalStore(client.subscribe, client.getSnapshot)} />;
}
const hello = (features: Record<string, boolean>) =>
    act(async () => internals().handleReady({ kind: "control", op: "hello_ok", features }));
async function show(features: Record<string, boolean> = all) {
    await hello(features);
    await act(async () => root.render(<Page />));
}
/** The list's rows; on a wide window with nothing open, the table's. */
const table = () => container.querySelector(".mn_DocsTable");
const rows = () =>
    table()
        ? [...container.querySelectorAll(".mn_DocsTable tbody tr")].map((row) =>
              [...row.children].map((cell) => cell.textContent).join(" | "),
          )
        : [...container.querySelectorAll(".mn_DocsList .mn_ChatRow")].map((row) =>
              [
                  ...row.querySelectorAll(
                      ".mn_ChatRow_titleLabel, .mn_ChatRow_box, .mn_ChatRow_mission, .mn_DocRow_share",
                  ),
              ]
                  .map((part) => part.textContent)
                  .join(" | "),
          );
const said = () => container.querySelector(".mj_ConversationListEmpty")?.textContent;
const button = (name: string) =>
    [...document.querySelectorAll("button")].find(
        (entry) => (entry.getAttribute("aria-label") ?? entry.textContent?.trim()) === name,
    );
const press = (name: string) => act(async () => button(name)!.click());
const openRow = (title: string) =>
    act(async () =>
        [...container.querySelectorAll<HTMLElement>(".mn_DocsList :is(.mn_ChatRow, tbody tr)")]
            .find((row) => row.querySelector(".mn_ChatRow_titleLabel, th")?.textContent === title)!
            .click(),
    );
const search = (text: string) =>
    act(async () => {
        const field = container.querySelector<HTMLInputElement>("#docs-search-input")!;
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, text);
        field.dispatchEvent(new Event("input", { bubbles: true }));
    });
const paper = () => container.querySelector(".mn_DocsDetail")!.textContent;

const typeTitle = (text: string) =>
    act(async () => {
        const title = document.querySelector<HTMLTextAreaElement>('.mn_DocPage [aria-label="Title"]')!;
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(title, text);
        title.dispatchEvent(new Event("input", { bubbles: true }));
    });

/** As on a phone: the list, and a document over all of it. */
const phone = () => jest.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(390);

describe("the list", () => {
    beforeEach(() => void phone());

    it("reads every page and puts own and received documents in one list, newest change first", async () => {
        await show();
        expect(rows()).toEqual([
            "Launch plan | Priya · 12m | From Priya",
            "Opening day | Sam · 40m | Summer menu | Shared with Sam",
            "Photo day | 1h | From Priya",
            "Supplier list | Claude · 3h | Launch",
            "Budget | You · 5h",
        ]);
        expect(requests.map(({ path }) => path)).toContain("/docs?scope=mine&cursor=2");
    });

    it("filters by tab, and finds by title, mission and project", async () => {
        await show();
        expect(button("Shared with you, 2")).toBeDefined();
        await press("Shared by you, 1");
        expect(rows()).toHaveLength(1);
        await press("All");
        await search("  summer ");
        expect(rows()).toEqual(["Opening day | Sam · 40m | Summer menu | Shared with Sam"]);
        // A mission's project is found too, though the row names the mission.
        await search("launch");
        expect(rows().map((row) => row.split(" | ")[0])).toEqual(["Launch plan", "Opening day", "Supplier list"]);
        await search("nowhere");
        expect(said()).toBe("No documents match");
    });

    it("says so in each empty tab", async () => {
        docs = [];
        shares = [];
        await show();
        expect(said()).toBe("No documents yet");
        await press("Shared with you");
        expect(said()).toBe("Nobody has shared a document with you yet");
        await press("Shared by you");
        expect(said()).toBe("You haven't shared a document yet");
    });

    it("keeps a very long title and mission whole for the ellipsis and the tooltip", async () => {
        const long = "A title that goes on ".repeat(12).trim();
        docs = [own("long", long, 1, { mission: { num: 4, title: long } })];
        shares = [];
        await show();
        expect(rows()).toEqual([`${long} | You · 1m | ${long}`]);
        expect(container.querySelector(".mn_ChatRow_mission")?.getAttribute("title")).toBe(long);
    });

    it("reads again when a document or a share changes", async () => {
        await show();
        docs = [own("budget", "Budget for June", 0), ...docs.slice(0, 2)];
        await act(async () =>
            internals().handleFrame({
                kind: "docs",
                op: "changed",
                home: { kind: "none", id: "" },
                doc_id: "budget",
                version: 2,
            }),
        );
        expect(rows()[0]).toBe("Budget for June | You · now");
        shares = [shared("menu", "Menu", 0), ...shares];
        await act(async () => internals().handleFrame({ kind: "docs_share", op: "refresh" }));
        expect(rows().join()).toContain("Menu | Priya · now | From Priya");
    });

    it("shows what it has when the shares can't be read, and all of it after Retry", async () => {
        fail.shares = new TypeError("offline");
        await show();
        expect(rows()).toHaveLength(3);
        expect(said()).toBe("Some documents couldn't be loaded Retry");
        fail = {};
        await press("Retry");
        expect(rows()).toHaveLength(5);
        expect(said()).toBeUndefined();
    });

    it("offers Retry when nothing could be read, and shows the last lists on coming back", async () => {
        fail = { docs: new TypeError("offline"), shares: new TypeError("offline") };
        await show();
        expect(said()).toBe("Couldn't load documents Retry");
        fail = {};
        await press("Retry");
        expect(rows()).toHaveLength(5);
        await act(async () => root.render(null));
        fail = { docs: new TypeError("offline"), shares: new TypeError("offline") };
        await act(async () => root.render(<Page />));
        expect(rows()).toHaveLength(5);
        expect(said()).toContain("couldn't be loaded");
    });

    it("has no tabs, received documents or New where the journal shares and edits nothing", async () => {
        await show({ docs: true, docs_list_v1: true });
        expect(rows()).toHaveLength(3);
        expect(button("All")).toBeUndefined();
        expect(button("New document")).toBeUndefined();
        expect(requests.some(({ path }) => path.includes("shared-with-me"))).toBe(false);
    });

    it("asks an older journal for nothing", async () => {
        await show({ docs: true, docs_edit_v1: true });
        expect(requests).toEqual([]);
        expect(rows()).toEqual([]);
    });

    it("goes away, rows and all, when the journal comes back without it", async () => {
        await show();
        expect(rows()).toHaveLength(5);
        await hello({ docs: true, docs_share_v1: true, docs_edit_v1: true });
        expect(rows()).toEqual([]);
        expect(client.getSnapshot().trackerView).toBeUndefined();
    });

    it("shows every document when sharing goes away under a filter", async () => {
        await show();
        await press("Shared with you, 2");
        expect(rows()).toHaveLength(2);
        await hello({ docs: true, docs_list_v1: true });
        expect(rows().map((row) => row.split(" | ")[0])).toEqual(["Opening day", "Supplier list", "Budget"]);
    });
});

it("takes a document that is on two pages once, as the later page has it", () => {
    const rows = docsRows([own("a", "Before", 5), own("b", "Other", 6), own("a", "After", 1)], [], NOW, {
        chatName: () => undefined,
        chat: jest.fn(),
        mission: jest.fn(),
        project: jest.fn(),
    });
    expect(rows.map(({ title }) => title)).toEqual(["After", "Other"]);
});

describe("the open document", () => {
    it("opens beside the list, with the agent of its chat to ask", async () => {
        await show();
        await openRow("Opening day");
        expect(client.getSnapshot().trackerView).toMatchObject({ view: "docs", selectedDoc: { id: "opening" } });
        expect(paper()).toContain("Opening day");
        expect(container.querySelector(".mn_DocsList [aria-current]")?.textContent).toContain("Opening day");
        expect(container.querySelector(".mn_DocMessage textarea")?.getAttribute("placeholder")).toBe(
            "Ask Claude to change this…",
        );
        await openRow("Launch plan");
        expect(client.getSnapshot().trackerView?.selectedDoc).toEqual({ id: "plan", shared: true });
        expect(paper()).toContain("From Priya · can edit");
    });

    it("goes to the chat a document came from, and shares one that only the reader has", async () => {
        await show();
        await openRow("Opening day");
        const select = jest.spyOn(client, "selectConversation").mockResolvedValue(undefined);
        await press("Open chat Planning");
        expect(select).toHaveBeenCalledWith("chat");
        const mission = jest.spyOn(client, "openTrackerMission").mockReturnValue(undefined);
        await press("Open mission Summer menu");
        expect(mission).toHaveBeenCalledWith(4);
        const project = jest.spyOn(client, "openTrackerProject").mockReturnValue(undefined);
        await press("Open project Launch");
        expect(project).toHaveBeenCalledWith(2);
        await openRow("Budget");
        expect(container.querySelector(".mn_DocOrigin")).toBeNull();
        expect(container.querySelector(".mn_DocMessage")).toBeNull();
        await press("Share");
        await act(async () => new Promise((done) => setTimeout(done, 20)));
        expect(document.querySelector(".mn_DocShare_sharePicker")?.textContent).toContain("Share “Budget”");
        await openRow("Launch plan");
        expect(container.querySelector(".mn_DocOrigin")).toBeNull();
        expect(button("Share")).toBeUndefined();
    });

    it("says that a share ended while it was open, and takes its row away", async () => {
        await show();
        await openRow("Launch plan");
        shares = shares.slice(1);
        await act(async () =>
            internals().handleFrame({ kind: "docs_share", op: "ended", share_id: "plan", revision: 2 }),
        );
        expect(paper()).toBe("This document is no longer shared with you.");
        expect(rows().join()).not.toContain("Launch plan");
        expect(rows()).toHaveLength(4);
    });

    it("says that a document of the reader's own is gone", async () => {
        client.openTrackerView({ view: "docs", doc: { id: "gone" } });
        await show();
        expect(paper()).toBe("This document is no longer available.");
    });

    it("opens a document of the reader's own where the journal shares nothing", async () => {
        await show({ docs: true, docs_edit_v1: true, docs_list_v1: true });
        await openRow("Budget");
        expect(container.querySelector(".mn_DocShare_paper")?.textContent).toContain("Budget");
        expect(requests.some(({ path }) => path.endsWith("/sharing"))).toBe(false);
        expect(button("Share")).toBeUndefined();
    });

    it("asks for no shared document where the journal shares nothing", async () => {
        client.openTrackerView({ view: "docs", doc: { id: "plan", shared: true } });
        await show({ docs: true, docs_list_v1: true });
        expect(requests.some(({ path }) => path.includes("shared-with-me"))).toBe(false);
        expect(paper()).toBe("This document is no longer shared with you.");
    });

    it.each([
        ["with sharing", all],
        ["without it", { docs: true, docs_list_v1: true }],
    ])("follows a document of the reader's own as it changes, %s", async (_name, features) => {
        await show(features);
        await openRow("Budget");
        const changed = (rest: { doc_id: string; version: number; deleted?: boolean }) =>
            act(async () =>
                internals().handleFrame({ kind: "docs", op: "changed", home: { kind: "none", id: "" }, ...rest }),
            );
        const read = () => {
            const title = container.querySelector(".mn_DocShare_paper .mn_DocTitle");
            return title?.querySelector("textarea")?.value ?? title?.textContent;
        };
        const rename = (title: string) => {
            version++;
            docs = docs.map((doc) => (doc.doc_id === "budget" ? { ...doc, title } : doc));
        };
        rename("Costs");
        await changed({ doc_id: "budget", version: 2 });
        expect(read()).toContain("Costs");
        rename("Spending");
        await act(async () => internals().handleFrame({ kind: "docs", op: "refresh" }));
        expect(read()).toContain("Spending");
        const before = requests.filter(({ path }) => path.startsWith("/docs/budget")).length;
        await changed({ doc_id: "opening", version: 2 });
        expect(requests.filter(({ path }) => path.startsWith("/docs/budget"))).toHaveLength(before);
        docs = docs.filter(({ doc_id }) => doc_id !== "budget");
        await changed({ doc_id: "budget", version: 3, deleted: true });
        expect(paper()).toBe("This document is no longer available.");
    });

    it("takes the keyboard to the document and back to its row", async () => {
        await show();
        const region = container.querySelector<HTMLElement>(".mn_DocsDetail")!;
        const row = (title: string) =>
            [...container.querySelectorAll<HTMLElement>("[data-opens]")].find((node) =>
                node.textContent!.startsWith(title),
            )!;
        const click = (title: string, detail: number) =>
            act(async () => {
                row(title).focus();
                row(title).dispatchEvent(new MouseEvent("click", { bubbles: true, detail }));
            });
        const close = () => act(async () => client.openTrackerView({ view: "docs" }));
        // Enter and Space click without a pointer.
        await click("Opening day", 0);
        expect(document.activeElement).toBe(region);
        expect(region.getAttribute("aria-label")).toBe("Document");
        await close();
        expect(table()).not.toBeNull();
        expect(document.activeElement).toBe(row("Opening day"));
        // From the list beside an open document too.
        await click("Opening day", 1);
        expect(document.activeElement).not.toBe(region);
        await click("Budget", 1);
        expect(document.activeElement).toBe(row("Budget"));
        await click("Supplier list", 0);
        expect(document.activeElement).toBe(region);
        await close();
        expect(document.activeElement).toBe(row("Supplier list"));
    });

    it("leaves the reader by a step back, not by a new one", async () => {
        const width = jest.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(390);
        const closeTo = jest.fn();
        await hello(all);
        await act(async () =>
            root.render(
                <MoreNavigationContext.Provider value={{ closeTo } as unknown as ShellHistoryControls}>
                    <Page />
                </MoreNavigationContext.Provider>,
            ),
        );
        await openRow("Budget");
        await press("Back");
        expect(closeTo).toHaveBeenCalledTimes(1);
        expect(client.getSnapshot().trackerView?.selectedDoc).toEqual({ id: "budget" });
        await act(async () => closeTo.mock.calls[0][0]());
        expect(client.getSnapshot().trackerView?.selectedDoc).toBeUndefined();
        width.mockRestore();
    });
});

describe("Delete", () => {
    const deletions = () => requests.filter(({ method }) => method === "DELETE");
    const actions = () =>
        [...container.querySelectorAll(".mn_DocShare_bar > button:not(.mn_DocsVersion)")].map((node) =>
            node.textContent?.trim(),
        );

    it("is there for the reader's own documents, and takes the row away once confirmed", async () => {
        await show();
        await openRow("Launch plan");
        expect(button("Download")).toBeDefined();
        expect(button("Delete document")).toBeUndefined();
        await openRow("Opening day");
        expect(actions()).toEqual(["Download", "Delete", "0"]);
        await press("Delete document");
        const sheet = document.querySelector('[role="dialog"]')!;
        expect(sheet.textContent).toBe(
            "Delete document?Deleting “Opening day” cannot be undone.CancelDelete permanently",
        );
        await press("Cancel");
        expect(deletions()).toEqual([]);
        await press("Delete document");
        await press("Delete permanently");
        expect(deletions()).toMatchObject([
            { path: "/docs/opening", body: { base_version: 1, mutation_key: expect.any(String) } },
        ]);
        expect(client.getSnapshot().trackerView?.selectedDoc).toBeUndefined();
        expect(rows().join()).not.toContain("Opening day");
        expect(document.querySelector('[role="dialog"]')).toBeNull();
    });

    it("sends the same request again after a failure, and says when the document changed", async () => {
        await show();
        await openRow("Budget");
        fail.remove = new TypeError("offline");
        await press("Delete document");
        await press("Delete permanently");
        expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Couldn’t delete this document.");
        fail.remove = new JournalApiError("", 409, "stale_version");
        await press("Retry");
        const [first, second] = deletions();
        expect(second.body).toEqual(first.body);
        expect(document.querySelector('[role="dialog"]')).toBeNull();
        expect(paper()).toContain("The document changed. Review it before deleting.");
        expect(rows().join()).toContain("Budget");
    });

    const pause = () => act(async () => new Promise((done) => setTimeout(done, 25)));
    const sheet = () => document.querySelector('[role="dialog"]')?.textContent;
    /** The page behind the sheet has a Retry of its own. */
    const retry = () =>
        act(async () =>
            [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')]
                .find(({ textContent }) => textContent === "Retry")!
                .click(),
        );

    it("says first when the last words could not be saved, and still deletes if asked to", async () => {
        await show();
        await press("New document");
        await typeTitle("Costs");
        fail.save = new JournalApiError("", 413, "too_large");
        await press("Delete document");
        await pause();
        const unsaved = "Not all savedYour last words in “Costs” aren’t saved yet.CancelDelete anywayRetry";
        expect(sheet()).toBe(unsaved);
        await retry();
        await pause();
        expect(sheet()).toBe(unsaved);
        await press("Delete anyway");
        expect(sheet()).toBe(
            "Delete document?Deleting “Costs” cannot be undone. Your last words in it aren’t saved.CancelDelete permanently",
        );
        await press("Cancel");
        expect(deletions()).toEqual([]);
        await press("Delete document");
        await pause();
        fail = {};
        await retry();
        await pause();
        expect(sheet()).toBe("Delete document?Deleting “Costs” cannot be undone.CancelDelete permanently");
        await press("Delete permanently");
        expect(deletions()).toMatchObject([{ path: "/docs/new", body: { base_version: 2 } }]);
    });

    describe("with words of an earlier page on this device", () => {
        const store = "matron.doc-edits";
        let free: () => void;
        beforeEach(() => {
            const { serverUrl: server, userId: user, deviceId: device } = client.getSnapshot().session!;
            const left = {
                at: 1,
                base: 1,
                from: "# Budget",
                fromTitle: "Budget",
                title: "My budget",
                markdown: "# My budget\n\nNotes.\n",
            };
            localStorage.setItem(store, JSON.stringify({ server, user, device, drafts: { "/docs/budget": { left } } }));
            const wait = new Promise<void>((done) => (free = done));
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
        });
        afterEach(async () => {
            await act(async () => free());
            Reflect.deleteProperty(navigator, "locks");
        });

        it("waits for them before it asks", async () => {
            fail.save = new TypeError("Failed to fetch");
            await show();
            await openRow("Budget");
            await press("Delete document");
            expect(sheet()).toBeUndefined();
            await act(async () => free());
            await pause();
            expect(sheet()).toBe(
                "Not all savedYour last words in “My budget” aren’t saved yet.CancelDelete anywayRetry",
            );
            expect(deletions()).toEqual([]);
            expect(localStorage.getItem(store)).toContain("Notes.");
        });

        it("says that they aren't saved where no page is open to save them", async () => {
            await show({ ...all, docs_edit_v1: false });
            await openRow("Budget");
            await press("Delete document");
            expect(sheet()).toBe("Not all savedYour last words in “Budget” aren’t saved yet.CancelDelete anywayRetry");
        });

        it("says that they aren't saved where the device never answers", async () => {
            await show();
            await openRow("Budget");
            jest.useFakeTimers();
            await press("Delete document");
            await act(async () => jest.advanceTimersByTimeAsync(3_000));
            jest.useRealTimers();
            expect(sheet()).toBe("Not all savedYour last words in “Budget” aren’t saved yet.CancelDelete anywayRetry");
            expect(localStorage.getItem(store)).toContain("Notes.");
        });
    });

    it("says first when there is a choice to make", async () => {
        await show();
        await openRow("Budget");
        await typeTitle("My budget");
        docs = docs.map((doc) => (doc.doc_id === "budget" ? { ...doc, title: "Their budget" } : doc));
        version = 2;
        await act(async () =>
            internals().handleFrame({ kind: "docs", op: "changed", doc_id: "budget", version: 2 } as ServerFrame),
        );
        await pause();
        expect(button("Keep mine")).toBeDefined();
        await press("Delete document");
        await pause();
        expect(sheet()).toBe(
            "Not all savedYou haven’t chosen between two versions in “My budget” yet.CancelDelete anyway",
        );
        await press("Cancel");
        expect(deletions()).toEqual([]);
    });

    it("elsewhere leaves the words typed here to be copied", async () => {
        const copy = jest.fn(async (_: string) => undefined);
        Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: copy } });
        await show();
        await openRow("Budget");
        await typeTitle("Budget for June");
        docs = docs.filter(({ doc_id }) => doc_id !== "budget");
        fail.save = new JournalApiError("", 404, "not_found");
        await act(async () =>
            internals().handleFrame({
                kind: "docs",
                op: "changed",
                doc_id: "budget",
                version: 1,
                deleted: true,
            } as ServerFrame),
        );
        await pause();
        await pause();
        expect(paper()).toBe("This document is no longer available.Your last words in it weren’t saved. CopyDiscard");
        expect(sheet()).toBeUndefined();
        await press("Copy");
        expect(copy.mock.lastCall![0]).toContain("Budget for June");
        // Another window's words reach the device after these were shown.
        const all = JSON.parse(localStorage.getItem("matron.doc-edits")!);
        all.drafts["/docs/budget"].other = { at: 9, base: 1, from: "", markdown: "Of another window" };
        localStorage.setItem("matron.doc-edits", JSON.stringify(all));
        await press("Discard");
        await press("Copy");
        expect(copy.mock.lastCall![0]).toBe("Of another window");
        await press("Discard");
        expect(paper()).toBe("This document is no longer available.");
        expect(localStorage.length).toBe(0);
    });

    it("takes a new document with its last words, and leaves nothing of it on the device", async () => {
        await show();
        await press("New document");
        const title = document.querySelector<HTMLTextAreaElement>('.mn_DocPage [aria-label="Title"]')!;
        await act(async () => {
            Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(title, "Costs");
            title.dispatchEvent(new Event("input", { bubbles: true }));
        });
        await press("Delete document");
        await act(async () => new Promise((done) => setTimeout(done, 20)));
        await press("Delete permanently");
        expect(deletions()).toMatchObject([{ path: "/docs/new", body: { base_version: 2 } }]);
        await act(async () => new Promise((done) => setTimeout(done, 20)));
        expect(localStorage.length).toBe(0);
        expect(rows().join()).not.toContain("Untitled");
    });
});

const kept = { ...all, docs_deleted_v1: true, google_docs_share_v1: true };
const dialog = () => document.querySelector('[role="dialog"]')?.textContent;
const wait = (ms = 20) => act(async () => new Promise((done) => setTimeout(done, ms)));
const sent = (method: string) => requests.filter((request) => request.method === method);
const rightClick = (title: string) =>
    act(async () =>
        [...container.querySelectorAll<HTMLElement>(".mn_DocsList :is(.mn_ChatRow, tbody tr)")]
            .find((row) => row.querySelector(".mn_ChatRow_titleLabel, th")?.textContent === title)!
            .dispatchEvent(
                new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 50, clientY: 50 }),
            ),
    );
const menu = () => [...document.querySelectorAll('[role="menuitem"]')].map((item) => item.textContent);
async function askToDelete(title: string) {
    await rightClick(title);
    await press("Delete…");
    await wait();
}

describe("the table", () => {
    it("has the whole page while nothing is open, and each thing a document belongs to is a way there", async () => {
        docs[1].chat_title = "Orders";
        docs[1].convo_id = "elsewhere";
        await show();
        expect(rows()).toEqual([
            "Launch plan | Priya · 12m |  |  |  | From Priya",
            "Opening day | Sam · 40m | Planning | Summer menu | Launch | With Sam",
            "Photo day | 1h |  |  |  | From Priya",
            "Supplier list | Claude · 3h | Orders |  | Launch | ",
            "Budget | You · 5h |  |  |  | ",
        ]);
        const select = jest.spyOn(client, "selectConversation").mockResolvedValue(undefined);
        await press("Orders");
        expect(select).toHaveBeenCalledWith("elsewhere");
        expect(client.getSnapshot().trackerView?.selectedDoc).toBeUndefined();
        await openRow("Budget");
        expect(table()).toBeNull();
        expect([...container.querySelectorAll(".mj_ConversationListGroup")].map((day) => day.ariaLabel)).not.toEqual(
            [],
        );
    });

    it("sorts by every column, with rows that have nothing there last", async () => {
        await show();
        const names = () => rows().map((row) => row.split(" | ")[0]);
        const sorted = () => container.querySelector("th[aria-sort]")?.getAttribute("aria-sort");
        expect(sorted()).toBe("descending");
        await press("Name");
        expect(sorted()).toBe("ascending");
        expect(names()).toEqual(["Budget", "Launch plan", "Opening day", "Photo day", "Supplier list"]);
        await press("Name");
        expect(names()[0]).toBe("Supplier list");
        await press("Chat");
        expect(names()[0]).toBe("Opening day");
        await press("Chat");
        expect(names()[0]).toBe("Opening day");
        await press("Last change");
        expect(names()[0]).toBe("Launch plan");
    });
});

describe("a row's menu", () => {
    it("goes where the document belongs and deletes it, for the reader's own only", async () => {
        await show(kept);
        await rightClick("Launch plan");
        expect(menu()).toEqual([]);
        await rightClick("Opening day");
        expect(menu()).toEqual(["Open chat", "Open mission", "Open project", "Delete…"]);
        await act(async () =>
            document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })),
        );
        going = { ...going, people: [{ name: "Sam" }], comments: 2, open_suggestions: 1 };
        await askToDelete("Opening day");
        expect(dialog()).toBe(
            "Delete document?Sam can’t open “Opening day” any more. You can restore the document for 30 days. " +
                "Comments and suggestions don’t come back.CancelDelete",
        );
        await press("Cancel");
        expect(dialog()).toBeUndefined();
        going = { ...going, people: [], comments: 0, open_suggestions: 0 };
        await askToDelete("Budget");
        expect(dialog()).toBe(
            "Delete document?“Budget” goes to Recently deleted. You can restore the document for 30 days.CancelDelete",
        );
        bin = [binned("budget", "Budget", 0), ...bin];
        await press("Delete");
        expect(sent("DELETE")).toMatchObject([{ path: "/docs/budget", body: { base_version: 1 } }]);
        expect(dialog()).toBeUndefined();
        expect(rows().join()).not.toContain("Budget");
        expect(button("Recently deleted (3)")).toBeDefined();
    });

    it("asks in general terms when the journal doesn't say what goes with it", async () => {
        await show(kept);
        fail.going = new TypeError("offline");
        await askToDelete("Opening day");
        expect(dialog()).toBe(
            "Delete document?Couldn’t check who has “Opening day”. " +
                "If there is a Google copy, it stays in your Google Drive. You can restore the document for 30 days. " +
                "Sharing, comments and suggestions don’t come back.CancelDelete",
        );
    });

    it("says that a slow journal is being asked, and lets go of it", async () => {
        await show(kept);
        const { request } = JournalApi.prototype;
        let answer = () => {};
        jest.spyOn(JournalApi.prototype, "request").mockImplementation(async function (
            this: JournalApi,
            path,
            options,
        ) {
            if (path.endsWith("/deletion")) await new Promise<void>((done) => (answer = done));
            return request.call(this, path, options);
        });
        await askToDelete("Budget");
        expect(dialog()).toBeUndefined();
        await wait(420);
        expect(dialog()).toContain("Checking who has “Budget”…");
        expect(button("Delete")!.disabled).toBe(true);
        await press("Cancel");
        await act(async () => answer());
        expect(dialog()).toBeUndefined();
    });

    it("warns of words that are not saved, as the open document does", async () => {
        const { serverUrl: server, userId: user, deviceId: device } = client.getSnapshot().session!;
        const left = { at: 1, base: 1, markdown: "Notes." };
        localStorage.setItem(
            "matron.doc-edits",
            JSON.stringify({ server, user, device, drafts: { "/docs/budget": { left } } }),
        );
        await show(kept);
        await askToDelete("Budget");
        expect(dialog()).toBe("Not all savedYour last words in “Budget” aren’t saved yet.CancelDelete anywayRetry");
        await press("Delete anyway");
        await wait();
        expect(dialog()).toContain("Your last words in it aren’t saved.");
        expect(sent("DELETE")).toEqual([]);
    });

    it("keeps asking when the document changed meanwhile, with the version it has now", async () => {
        await show(kept);
        await askToDelete("Budget");
        fail.remove = new JournalApiError("", 409, "stale_version");
        docs = docs.map((doc) => (doc.doc_id === "budget" ? { ...doc, version: 2 } : doc));
        await press("Delete");
        await wait();
        expect(dialog()).toContain("This changed just now.");
        fail = {};
        await press("Delete");
        expect(sent("DELETE").map(({ body }) => body!.base_version)).toEqual([1, 2]);
        expect(rows().join()).not.toContain("Budget");
    });

    it("takes the document back from Google Docs first", async () => {
        google = ["priya@example.test", "maya@example.test"];
        await show(kept);
        await askToDelete("Budget");
        expect(dialog()).toBe(
            "Stop sharing on Google firstPriya and Maya can still open “Budget” in Google Docs. " +
                "Stop sharing it there, then you can delete it here.CancelStop sharing",
        );
        await press("Stop sharing");
        await wait();
        expect(sent("DELETE")).toMatchObject([{ path: "/docs/budget/google", body: { file_id: "file" } }]);
        expect(dialog()).toBe(
            "Delete document?“Budget” goes to Recently deleted. The Google copy stays in your Google Drive. " +
                "You can restore the document for 30 days.CancelDelete",
        );
        await press("Delete");
        expect(rows().join()).not.toContain("Budget");
    });

    it("waits until Google has stopped, and lets the reader say so where Google doesn't", async () => {
        google = ["priya@example.test"];
        const op = { op_id: "stop", after_op_id: null, kind: "stop", file_id: "file", result: null, error: null };
        stopping = { ...op, state: "claimed" };
        await show(kept);
        await askToDelete("Budget");
        await press("Stop sharing");
        expect(dialog()).toContain("Stopping…");
        expect(button("Stop sharing")!.disabled).toBe(true);
        stopping = { ...op, state: "claimed", error: { code: "outcome_unknown" } };
        await wait(1_100);
        expect(dialog()).toContain("Google may have saved the change.");
        expect(dialog()).not.toContain("Stopping…");
        expect(button("It went through")).toBeDefined();
        stopping = { ...op, state: "succeeded" };
        google = [];
        await wait(5_100);
        expect(dialog()).toContain("The Google copy stays in your Google Drive.");
    }, 15_000);

    it("says that it can't be undone where the journal keeps nothing", async () => {
        await show();
        await askToDelete("Budget");
        expect(dialog()).toBe("Delete document?Deleting “Budget” cannot be undone.CancelDelete permanently");
        expect(requests.some(({ path }) => path.includes("delet"))).toBe(false);
        expect(container.querySelector(".mn_DocsDeleted")).toBeNull();
    });
});

describe("Recently deleted", () => {
    const trash = () =>
        [...container.querySelectorAll(".mn_DocsTrash tbody tr")].map((row) =>
            [...row.children].map((cell) => cell.textContent).join(" | "),
        );
    const enter = async () => {
        await show(kept);
        await press("Recently deleted (2)");
    };

    it("has an address of its own, and lists what can still be restored", async () => {
        await enter();
        expect(client.getSnapshot().trackerView?.selectedDoc).toEqual({ id: "deleted" });
        expect(trash()).toEqual([
            "Spring menu | 2d ago | 28 days left | Restore",
            "Paint colours | 19d ago | 11 days left | Restore",
        ]);
        expect(requests.some(({ path }) => path.startsWith("/docs/deleted/"))).toBe(false);
        await press("Back to Docs");
        expect(client.getSnapshot().trackerView?.selectedDoc).toBeUndefined();
        expect(document.activeElement).toBe(button("Recently deleted (2)"));
    });

    it("restores a document, with the same request after a lost answer", async () => {
        await enter();
        fail.restore = new TypeError("offline");
        await press("Restore Spring menu");
        expect(said()).toBe("Couldn’t restore “Spring menu”. Try again.");
        fail = {};
        await press("Restore Spring menu");
        const [first, second] = sent("POST");
        expect(first.path).toBe("/docs/deleted/menu/restore");
        expect(second.body).toEqual(first.body);
        expect(trash()).toHaveLength(1);
        expect(said()).toBeUndefined();
        await press("Back to Docs");
        expect(rows().join()).toContain("Spring menu");
    });

    it("says why a document can't be restored", async () => {
        await enter();
        fail.restore = new JournalApiError("", 413, "home_doc_limit");
        await press("Restore Spring menu");
        expect(said()).toBe("The chat or mission it was in has 20 documents. That is the most there can be.");
        fail.restore = new JournalApiError("", 404, "not_found");
        bin = bin.slice(1);
        await press("Restore Spring menu");
        expect(said()).toBe("“Spring menu” can’t be restored any more.");
        expect(trash()).toHaveLength(1);
    });

    it("follows the journal, and says when it can't be read", async () => {
        await enter();
        bin = [];
        await act(async () => internals().handleFrame({ kind: "docs_deleted", op: "changed" }));
        expect(said()).toBe("Nothing deleted");
        fail.deleted = new TypeError("offline");
        await act(async () => internals().handleFrame({ kind: "docs_deleted", op: "changed" }));
        expect(said()).toBe("Couldn't refresh this list Retry");
        fail = {};
        bin = [binned("menu", "Spring menu", 29)];
        await press("Retry");
        expect(trash()).toEqual(["Spring menu | 29d ago | 1 day left | Restore"]);
    });
});

describe("New", () => {
    const creates = () => requests.filter(({ method }) => method === "POST");

    it("makes an empty document and opens it to be typed in, once", async () => {
        await show();
        await press("New document");
        expect(creates()).toHaveLength(1);
        expect(client.getSnapshot().trackerView?.selectedDoc).toEqual({ id: "new" });
        expect(rows()[0]).toBe("Untitled | You · now");
        const title = () => document.querySelector<HTMLTextAreaElement>('.mn_DocPage [aria-label="Title"]');
        expect([title()?.value, title()?.placeholder]).toEqual(["", "Title"]);
        expect(document.activeElement).toBe(title());
        await openRow("Budget");
        expect(title()?.value).toBe("Budget");
        await openRow("Untitled");
        expect(document.activeElement).not.toBe(title());
    });

    it("sends the same request again after a failure", async () => {
        await show();
        fail.create = new TypeError("offline");
        await press("New document");
        expect(said()).toBe("Couldn't create the document Retry");
        fail = {};
        await press("Retry");
        const [first, second] = creates();
        expect(second.body).toEqual(first.body);
        expect(client.getSnapshot().trackerView?.selectedDoc).toEqual({ id: "new" });
        expect(said()).toBeUndefined();
    });

    it("tells when there is no room for another", async () => {
        await show();
        fail.create = new JournalApiError("full", 413, "owner_doc_limit");
        await press("New document");
        expect(said()?.trim()).toBe("You have 1,000 documents. That is the most there can be.");
    });
});

describe("what the reader was told is what goes", () => {
    /** Answers some requests in the journal's place, or before it does. */
    function intercept(answer: (path: string, method?: string) => unknown) {
        const request = jest.mocked(JournalApi.prototype.request).getMockImplementation()!;
        jest.spyOn(JournalApi.prototype, "request").mockImplementation(async function (
            this: JournalApi,
            path,
            options,
        ) {
            const value = await answer(path, options?.method);
            if (value === undefined) return request.call(this, path, options);
            const body = new TextEncoder().encode(JSON.stringify(value)).buffer as ArrayBuffer;
            return { status: 200, headers: new Headers(), body };
        });
    }
    const gate = () => {
        let open = () => {};
        const wait = new Promise<void>((done) => (open = done));
        return { wait, open: () => act(async () => open()) };
    };
    const store = "matron.doc-edits";
    const otherTab = (markdown: string) => {
        const { serverUrl: server, userId: user, deviceId: device } = client.getSnapshot().session!;
        const other = { base: 1, at: Date.now(), markdown };
        localStorage.setItem(store, JSON.stringify({ server, user, device, drafts: { "/docs/budget": { other } } }));
    };
    const frame = (value: object) => act(async () => internals().handleFrame(value as ServerFrame));
    const lists = () => requests.filter(({ path }) => path === "/docs?scope=mine").length;

    it("saves what was typed while the details loaded, and says so where it can't", async () => {
        await show(kept);
        await openRow("Budget");
        await wait();
        const details = gate();
        intercept((path) => (path.endsWith("/deletion") ? details.wait : undefined));
        fail.save = new TypeError("offline");
        await press("Delete document");
        await wait();
        await typeTitle("Late words");
        await details.open();
        await wait();
        expect(dialog()).toContain("Your last words in “Late words” aren’t saved yet.");
        await press("Delete anyway");
        await wait();
        // Written under the question.
        await typeTitle("Later words");
        await press("Delete");
        await wait();
        expect(sent("DELETE")).toEqual([]);
        expect(dialog()).toBe(
            "Not all savedYour last words in “Later words” aren’t saved yet.This changed just now." +
                "CancelDelete anywayRetry",
        );
        await press("Delete anyway");
        await wait();
        await press("Delete");
        await wait(50);
        expect(sent("DELETE")).toHaveLength(1);
        expect(localStorage.getItem(store)).toBeNull();
    });

    it("asks again with the version that has words typed under the question", async () => {
        await show(kept);
        await openRow("Budget");
        await wait();
        await press("Delete document");
        await wait();
        await typeTitle("Later words");
        await press("Delete");
        await wait(50);
        expect(sent("DELETE")).toEqual([]);
        expect(dialog()).toContain("“Later words” goes to Recently deleted.");
        expect(dialog()).toContain("This changed just now.");
        await press("Delete");
        expect(sent("DELETE")).toMatchObject([{ path: "/docs/budget", body: { base_version: 2 } }]);
    });

    it("looks at every tab's words again at the tap", async () => {
        await show(kept);
        await askToDelete("Budget");
        otherTab("Of another tab");
        await press("Delete");
        await wait();
        expect(sent("DELETE")).toEqual([]);
        expect(dialog()).toContain("aren’t saved yet.This changed just now.");
        await press("Delete anyway");
        await wait();
        otherTab("Of another tab, and more");
        await press("Delete");
        await wait();
        expect(sent("DELETE")).toEqual([]);
        expect(dialog()).toContain("This changed just now.");
        await press("Delete anyway");
        await wait();
        await press("Delete");
        expect(sent("DELETE")).toHaveLength(1);
    });

    it("names who has it now, and asks again where that changed before the tap", async () => {
        going = { ...going, people: [{ name: "Sam" }] };
        await show(kept);
        await askToDelete("Opening day");
        going = { ...going, people: [{ name: "Maya" }] };
        await frame({ kind: "docs_share", op: "refresh" });
        await wait();
        expect(dialog()).toContain("Maya can’t open “Opening day” any more.");
        expect(dialog()).toContain("This changed just now.");
        going = { ...going, people: [{ name: "Priya" }] };
        await press("Delete");
        expect(sent("DELETE")).toEqual([]);
        expect(dialog()).toContain("Priya can’t open “Opening day” any more.");
        await press("Delete");
        expect(sent("DELETE")).toHaveLength(1);
    });

    it("stops Google first for a journal without Recently deleted too", async () => {
        google = ["priya@example.test"];
        await show({ ...all, google_docs_share_v1: true });
        fail.remove = new JournalApiError("", 409, "stop_first");
        await askToDelete("Budget");
        await press("Delete permanently");
        await wait();
        expect(dialog()).toContain("Priya can still open “Budget” in Google Docs.");
        await press("Stop sharing");
        await wait();
        fail = {};
        expect(dialog()).toBe(
            "Delete document?Deleting “Budget” cannot be undone. The Google copy stays in your Google Drive." +
                "CancelDelete permanently",
        );
        await press("Delete permanently");
        expect(rows().join()).not.toContain("Budget");
    });

    it("has a way on where Google never confirmed a first copy, and claims no copy", async () => {
        const op = { op_id: "copy", after_op_id: null, kind: "create_and_share", file_id: null, result: null };
        let now: object = { ...op, state: "claimed", error: null };
        let blocked = true;
        intercept((path, method) => {
            if (path.endsWith("/deletion")) return { ...going, google: blocked ? "shared" : "none" };
            if (path.endsWith("/resolve") && method === "POST") {
                blocked = false;
                now = { ...op, state: "failed", error: { code: "outcome_unknown" } };
                return { op: now };
            }
            if (path.startsWith("/google/ops/")) return { op: now };
            if (path.endsWith("/google")) return { version: 1, file: null, counts: {}, op: now };
        });
        await show(kept);
        await askToDelete("Budget");
        expect(dialog()).toBe("Stop sharing on Google firstMaking the Google Doc…CancelCheck again");
        now = { ...op, state: "claimed", error: { code: "outcome_unknown" } };
        await wait(1_100);
        expect(dialog()).toContain("If there is one, only you can open it.");
        await press("Go on without it");
        await wait();
        expect(dialog()).toBe(
            "Delete document?“Budget” goes to Recently deleted. If there is a Google copy, it stays in your Google Drive. " +
                "You can restore the document for 30 days.CancelDelete",
        );
    });

    it("can check Google again", async () => {
        google = ["priya@example.test"];
        let reads = 0;
        intercept((path) => {
            if (path.endsWith("/google") && !reads++) throw new TypeError("offline");
        });
        await show(kept);
        await askToDelete("Budget");
        expect(dialog()).toBe(
            "Stop sharing on Google firstGoogle sharing is temporarily unavailable. Try again.CancelCheck again",
        );
        await press("Check again");
        await wait();
        expect(dialog()).toContain("Priya can still open “Budget” in Google Docs.");
    });

    it("mentions a Google link that is open to everyone", async () => {
        const file = {
            file_id: "file",
            account: { id: "a", email: "sam@example.test", company: "Example", state: "connected" },
            link: "",
            people: [{ email: "priya@example.test", role: "reader" }],
            anyone: "reader",
            state: "active",
        };
        google = ["priya@example.test"];
        intercept((path) => (path.endsWith("/google") ? { version: 1, file, counts: {} } : undefined));
        await show(kept);
        await askToDelete("Budget");
        expect(dialog()).toContain("Priya and everyone with the link can still open “Budget” in Google Docs.");
    });

    it("waits for a save in sight, reads the list for it, and lets go", async () => {
        await show(kept);
        await openRow("Budget");
        await wait();
        let save = gate();
        intercept(async (path, method) => {
            if (path !== "/docs/budget" || method !== "PUT") return;
            await save.wait;
            docs = docs.map((doc) => (doc.doc_id === "budget" ? { ...doc, version: version + 1 } : doc));
        });
        await typeTitle("Just saved");
        await askToDelete("Budget");
        await wait(420);
        expect(dialog()).toBe("Delete document?Saving your last words in “Just saved”…CancelDelete");
        await press("Cancel");
        expect(dialog()).toBeUndefined();
        await save.open();
        await wait();
        expect(dialog()).toBeUndefined();

        save = gate();
        await typeTitle("Saved again");
        await askToDelete("Budget");
        const before = lists();
        await save.open();
        await wait(50);
        expect(lists()).toBeGreaterThan(before);
        expect(dialog()).toContain("“Saved again” goes to Recently deleted.");
        await press("Delete");
        expect(sent("DELETE")).toMatchObject([{ body: { base_version: 3 } }]);
    });
});

describe("after a delete or a restore", () => {
    const frame = (value: object) => act(async () => internals().handleFrame(value as ServerFrame));

    it("shows an open document again once it is restored elsewhere", async () => {
        await show(kept);
        await openRow("Budget");
        const all = docs;
        docs = docs.filter(({ doc_id }) => doc_id !== "budget");
        await frame({ kind: "docs", op: "changed", doc_id: "budget", version: 1, deleted: true });
        expect(paper()).toContain("no longer available");
        docs = all;
        await frame({ kind: "docs", op: "changed", doc_id: "budget", version: 1 });
        await wait();
        expect(paper()).not.toContain("no longer available");
        expect(document.querySelector<HTMLTextAreaElement>('.mn_DocPage [aria-label="Title"]')?.value).toBe("Budget");
    });

    it("keeps what was deleted or restored out of its list when that can't be read again", async () => {
        await show(kept);
        fail.docs = fail.deleted = new TypeError("offline");
        for (const title of ["Budget", "Supplier list"]) {
            await askToDelete(title);
            await press("Delete");
        }
        await press("Recently deleted (2)");
        await press("Restore Spring menu");
        await press("Back to Docs");
        const left = ["Launch plan", "Opening day", "Photo day"];
        const names = () => rows().map((row) => row.split(" | ")[0]);
        expect(names()).toEqual(left);
        await act(async () => root.render(null));
        await act(async () => root.render(<Page />));
        expect(names()).toEqual(left);
        expect(button("Recently deleted (1)")).toBeDefined();
    });
});

describe("small things of the page", () => {
    const escape = () =>
        act(async () =>
            document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })),
        );

    it("gives the keyboard back to the name whose menu was closed", async () => {
        await show(kept);
        const name = button("Budget")!;
        name.focus();
        await act(async () => name.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })));
        expect(menu()).toEqual(["Delete…"]);
        await escape();
        expect(document.activeElement).toBe(name);
    });

    it("keeps the order of the table through a search and an open document", async () => {
        await show(kept);
        const sorted = () => container.querySelector("th[aria-sort]")?.getAttribute("data-column");
        await press("Name");
        await search("nowhere");
        expect(table()).toBeNull();
        await search("");
        expect(sorted()).toBe("name");
        await openRow("Budget");
        await act(async () => client.openTrackerView({ view: "docs" }));
        expect(sorted()).toBe("name");
    });

    it("opens a row's menu after a long press that no click followed", async () => {
        phone();
        await show(kept);
        const row = container.querySelector<HTMLElement>('[data-opens="budget"]')!;
        const touch = (kind: string) => {
            const event = new MouseEvent(kind, { bubbles: true, clientX: 20, clientY: 20 });
            Object.defineProperty(event, "pointerType", { value: "touch" });
            row.dispatchEvent(event);
        };
        jest.useFakeTimers();
        await act(async () => {
            touch("pointerdown");
            await jest.advanceTimersByTimeAsync(510);
            touch("pointerup");
        });
        jest.useRealTimers();
        expect(menu()).toEqual(["Delete…"]);
        await escape();
        expect(menu()).toEqual([]);
        await rightClick("Budget");
        expect(menu()).toEqual(["Delete…"]);
    });

    it("leaves the address of Recently deleted where the journal has none", async () => {
        const turn = () => act(async () => new Promise((done) => setTimeout(done, 30)));
        window.history.replaceState(null, "", "/app/docs/deleted");
        await hello(all);
        const history = new ShellHistory(client);
        const controls = history as unknown as ShellHistoryControls;
        let stop = () => {};
        try {
            await act(async () => {
                stop = history.start();
                root.render(
                    <MoreNavigationContext.Provider value={controls}>
                        <Page />
                    </MoreNavigationContext.Provider>,
                );
            });
            await turn();
            expect(window.location.pathname).toBe("/app/docs");
            const steps = window.history.length;
            expect(container.querySelector("h1")?.textContent).toBe("Docs");
            await hello(kept);
            await press("Recently deleted (2)");
            expect(window.location.pathname).toBe("/app/docs/deleted");
            await hello(all);
            await turn();
            expect(window.location.pathname).toBe("/app/docs");
            expect(container.querySelector(".mn_DocsTrash")).toBeNull();
            expect(window.history.length).toBe(steps + 1);
        } finally {
            stop();
            window.history.replaceState(null, "", "/");
        }
    });
});
