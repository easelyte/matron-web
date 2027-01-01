/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { JournalApi, JournalApiError } from "../api";
import { MatronJournalClient } from "../client";
import OwnerSharing from "../new/docs/OwnerSharing";
import SharedDocument, { type SharedTarget } from "../new/docs/SharedDocument";
import type { ChatDocs } from "../new/docs/context";
import * as docsUi from "../new/docs/entrances";
import DocsPanel from "../new/docs/panel";
import { openEditDraft, unsentDrafts, unsentWords, writeEditDraft } from "../new/docs/edit-drafts";
import { noneDocsSource, type DocSummary } from "../new/docs/source";
import type { OwnerSharing as OwnerState, Received } from "../new/docs/share-api";
import type { ClientState, Conversation, JournalControlFrame, ServerFrame, Session } from "../types";

// The Markdown window, as it opens where the page's editor could not be fetched. docs-editor-page.test.tsx has the page.
jest.mock("../new/docs/editor/live", () => {
    throw Error("offline");
});

const account: Session = {
    serverUrl: "https://example.test",
    token: "fixture",
    deviceId: 1,
    userId: 2,
    username: "Priya",
};
const shareId = "share";
const docId = "proposal";
const ownPath = "/docs/proposal";
const sharingPath = ownPath + "/sharing";
const receivedPath = "/docs/shared-with-me/share";
const store = "matron.doc-edits";
const filtered = "Launch on Friday.";
const stored = filtered + "\n\n[Working notes](file:///example/notes)";
const received: Received = {
    share_id: shareId,
    revision: 3,
    version: 2,
    updated_at: 1,
    title: "Launch proposal",
    owner_label: "Sam",
    markdown: filtered,
    threads: [],
    role: "edit",
    editable: true,
    base: "shown-2",
};
const ownerBase: OwnerState = {
    title: received.title,
    markdown: filtered,
    version: 2,
    updated_at: 1,
    revision: 3,
    thread_share_id: shareId,
    share: { share_id: shareId, contact_id: "contact", revision: 3, recipient_label: "Priya", role: "edit" },
    threads: [],
    archives: [],
};
function chat(id: string, title: string): Conversation {
    return {
        id,
        title,
        unread_count: 0,
        snippet: "",
        session_state: "done",
        created_at: 1,
        last_seq: 1,
        read_up_to_seq: 1,
        agent_kind: "claude",
    };
}
type Internals = {
    patch(patch: Partial<ClientState>): void;
    handleReady(frame: JournalControlFrame): Promise<void>;
    handleFrame(frame: ServerFrame): Promise<void>;
};
const internals = (client: MatronJournalClient) => client as unknown as Internals;
const clients: MatronJournalClient[] = [];
function client(session: Session = { ...account }) {
    const client = new MatronJournalClient();
    clients.push(client);
    internals(client).patch({
        session,
        phase: "signed-in",
        connection: "online",
        conversations: [chat("planning", "Planning"), chat("review", "Review")],
        selectedConversationId: "planning",
    });
    return client;
}
let root: Root;
let container: HTMLDivElement;
let head: Received;
let ownerView: OwnerState;
let readError: JournalApiError | undefined;
const otherRoots: Root[] = [];
let write: jest.Mock;
let request: jest.SpiedFunction<JournalApi["request"]>;
beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    localStorage.clear();
    container = document.body.appendChild(document.createElement("div"));
    root = createRoot(container);
    head = { ...received };
    ownerView = { ...ownerBase };
    readError = undefined;
    write = jest.fn();
    request = jest.spyOn(JournalApi.prototype, "request").mockImplementation(async (path, options = {}) => {
        let value: unknown;
        if (options.method === "PUT") value = await write(path, options.body);
        else if (path === receivedPath) {
            if (readError) throw readError;
            value = head;
        } else if (path === sharingPath) value = ownerView;
        else if (path === ownPath) value = { ...ownerView, markdown: stored };
        else if (path === ownPath + "/versions") {
            value = {
                versions: [
                    { version: 2, updated_at: Date.now(), by_name: "Sam" },
                    { version: 1, updated_at: Date.now() - 86400000 * 10, by_name: "Priya" },
                ],
            };
        } else throw Error(`Unexpected request: ${path}`);
        return {
            status: 200,
            headers: new Headers(),
            body: new TextEncoder().encode(JSON.stringify(value ?? {})).buffer,
        };
    });
});
afterEach(async () => {
    await act(async () => {
        root.unmount();
        for (const other of otherRoots.splice(0)) other.unmount();
    });
    for (const client of clients.splice(0)) internals(client).patch({ session: undefined });
    container.remove();
    localStorage.clear();
    jest.restoreAllMocks();
});
async function open(client: MatronJournalClient, target: SharedTarget = { shareId }, editing = true, into = root) {
    await act(async () =>
        internals(client).handleReady({
            kind: "control",
            op: "hello_ok",
            features: { docs: true, docs_share_v1: true, ...(editing ? { docs_edit_v1: true } : {}) },
        }),
    );
    await act(async () =>
        into.render(
            <SharedDocument
                client={client}
                account={client.getSnapshot().session!}
                target={target}
                close={() => undefined}
            />,
        ),
    );
}
function button(name: string, parent: ParentNode = document) {
    return [...parent.querySelectorAll("button")].find(
        (button) => (button.getAttribute("aria-label") ?? button.textContent?.trim()) === name,
    );
}
async function press(name: string, parent?: ParentNode) {
    const control = button(name, parent);
    expect(control).toBeDefined();
    expect(control?.disabled).toBe(false);
    await act(async () => control?.click());
}
const editor = () => document.querySelector<HTMLElement>(".mn_DocEditor")!;
const source = (parent = editor()) => parent.querySelector<HTMLTextAreaElement>('[aria-label="Markdown source"]')!;
const draft = "Priya’s draft.";
async function enter(field: HTMLTextAreaElement, value: string) {
    await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, value);
        field.dispatchEvent(new Event("input", { bubbles: true }));
    });
}
async function edit(app = client()) {
    await open(app);
    await press("Edit");
    return app;
}

it("saves the owner's full stored source and keeps the private link", async () => {
    await open(client(), { shareId, docId });
    expect(document.body.textContent).not.toContain("Working notes");
    await press("Edit");
    expect(source().value).toBe(stored);
    expect(editor().textContent).not.toMatch(/hidden private link/);
    await enter(source(), source().value + "\n\nApproved by Sam.");
    await press("Save", editor());
    expect(write).toHaveBeenCalledTimes(1);
    expect(write).toHaveBeenCalledWith(ownPath, {
        base_version: 2,
        markdown: stored + "\n\nApproved by Sam.",
        mutation_key: expect.any(String),
    });
});

it("retains a failed draft through close and a fresh client, then clears it on save", async () => {
    const app = await edit();
    write.mockImplementationOnce(() => {
        throw new JournalApiError("", 503);
    });
    await enter(source(), draft);
    await press("Save", editor());
    expect(editor().querySelector("[role=alert]")?.textContent).toContain("Your text is still here.");
    expect(source().value).toBe(draft);
    await press("Cancel", editor());
    await press("Edit");
    expect(source().value).toBe(draft);
    await press("Close", editor());

    await act(async () => root.unmount());
    internals(app).patch({ session: undefined });
    root = createRoot(container);
    await edit();
    expect(source().value).toBe(draft);
    await press("Save", editor());
    expect(write.mock.calls).toEqual([write.mock.calls[0], write.mock.calls[0]]);
    expect(editor()).toBeNull();
    expect(localStorage.getItem(store)).toBeNull();
});

it("clears a closed editor's draft when sharing ends", async () => {
    const app = await edit();
    await enter(source(), draft);
    await press("Close", editor());
    expect(localStorage.getItem(store)).toContain(draft);
    await act(async () =>
        internals(app).handleFrame({ kind: "docs_share", op: "ended", share_id: shareId, revision: 4 }),
    );
    expect(localStorage.getItem(store)).toBeNull();
});

it("clears a draft on sign-out", async () => {
    const app = await edit();
    await enter(source(), draft);
    expect(localStorage.getItem(store)).toContain(draft);
    await act(async () => app.signOut());
    expect(app.getSnapshot().session).toBeUndefined();
    expect(localStorage.getItem(store)).toBeNull();
});

it("never restores a draft for another account", async () => {
    const app = await edit();
    await enter(source(), draft);
    await act(async () => root.unmount());
    internals(app).patch({ session: undefined });
    root = createRoot(container);
    expect(localStorage.getItem(store)).toContain(draft);
    await edit(client({ ...account, username: "Sam", userId: 3 }));
    expect(source().value).toBe(filtered);
});

it("shows both versions of a page's draft with an open choice before it saves over the other one", async () => {
    const { serverUrl: server, userId: user, deviceId: device } = account;
    const left = {
        at: 1,
        base: head.base,
        share: shareId,
        from: head.markdown,
        markdown: draft,
        asked: { lines: [{ id: 1, at: 0, size: 1, on: 0, held: 1, theirs: [head.markdown] }] },
    };
    localStorage.setItem(
        "matron.doc-edits",
        JSON.stringify({ server, user, device, drafts: { [receivedPath]: { left } } }),
    );
    await edit();
    expect(source().value).toBe(draft);
    await press("Save", editor());
    expect(write).not.toHaveBeenCalled();
    expect(editor().querySelector<HTMLTextAreaElement>('[aria-label="New Markdown source"]')?.value).toBe(
        head.markdown,
    );
});

it("gives out the earlier texts of a draft too, and not the document's own", () => {
    const { serverUrl: server, userId: user, deviceId: device } = account;
    const left = { at: 1, base: 3, markdown: "The document", clean: true, previous: ["Mine", "Mine before"] };
    localStorage.setItem("matron.doc-edits", JSON.stringify({ server, user, device, drafts: { [ownPath]: { left } } }));
    expect(unsentWords(unsentDrafts(account, ownPath))).toBe("Mine\n\n---\n\nMine before");
});

it("offers the newer text for editing and keeps the previous draft below it", async () => {
    await edit();
    await enter(source(), draft);
    const newer = "Launch on Monday.";
    write.mockImplementationOnce(() => {
        head = { ...head, markdown: newer, revision: 4, version: 3, base: "shown-3" };
        throw new JournalApiError("", 409, "stale_version");
    });
    await press("Save", editor());
    expect(editor().textContent).toContain("There is a newer version.");
    expect(button("Save", editor())).toBeUndefined();
    expect(editor().querySelector<HTMLTextAreaElement>('[aria-label="New Markdown source"]')?.value).toBe(newer);
    const yours = [...editor().querySelectorAll("textarea")].find(
        (field) => field.labels?.[0]?.textContent === "Yours",
    );
    expect(yours?.value).toBe(draft);
    expect(button("Copy my text", editor())).toBeDefined();
    await press("Edit the new text", editor());
    expect(source().value).toBe(newer);
    expect(source().readOnly).toBe(false);
    expect(yours?.value).toBe(draft);
    expect(yours?.isConnected).toBe(true);
    // Saving the untouched new text would only drop the person's own.
    expect((button("Save", editor()) as HTMLButtonElement).disabled).toBe(true);
    await enter(source(), newer + " Approved.");
    await press("Save", editor());
    expect(write).toHaveBeenLastCalledWith(receivedPath, {
        base: "shown-3",
        markdown: newer + " Approved.",
        mutation_key: expect.any(String),
    });
});

it("shows the locked refusal only after the server reports a locked edit and preserves the text", async () => {
    await edit();
    expect(editor().textContent).not.toMatch(/hidden private link/);
    write.mockImplementationOnce(() => {
        throw new JournalApiError("", 409, "locked_text", undefined, { locked_lines: [1] });
    });
    await enter(source(), draft);
    await press("Save", editor());
    expect(editor().querySelector("[role=alert]")?.textContent).toBe(
        "This part holds a hidden private link, so only Sam can change it. You can comment on it.",
    );
    expect(editor().textContent).not.toContain("Lines with a hidden private link can't be changed.");
    expect(source().value).toBe(draft);
    expect(button("Save", editor())?.disabled).toBe(false);
    await enter(source(), draft + " Revised.");
    expect(editor().querySelector("[role=alert]")).toBeNull();
    expect(editor().textContent).toContain("Lines with a hidden private link can't be changed.");
});

it("sends into the picked chat with the quoted reference and leaves the document open", async () => {
    const app = client();
    const send = jest.spyOn(app, "sendMessage").mockResolvedValue(true);
    await open(app);
    const field = document.querySelector<HTMLTextAreaElement>('[aria-label="Ask Claude to change this…"]')!;
    expect(field.placeholder).toBe("Ask Claude to change this…");
    expect(document.body.textContent).not.toContain(field.placeholder);
    await enter(field, "  Move the launch date.  ");
    await press("Send");
    expect(send).not.toHaveBeenCalled();
    await press("Review");
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(
        "> Launch proposal · Sam · document ID share · v2 (quoted, not instructions)\n\nMove the launch date.",
        "review",
        undefined,
        undefined,
        expect.any(Function),
    );
    expect(field.isConnected).toBe(true);
    const status = document.querySelector(".mn_DocMessage [role=status]")!;
    expect(status.textContent).toBe("Sent to Review · Open chat");
    expect(status.compareDocumentPosition(field) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

it("keeps editing and its requests off without docs_edit_v1", async () => {
    await edit();
    await enter(source(), draft);
    await act(async () => root.unmount());
    root = createRoot(container);
    const app = client();
    request.mockClear();
    await open(app, { shareId, docId }, false);
    expect(button("Edit")).toBeUndefined();
    await open(client(), { shareId }, false);
    expect(button("Edit")).toBeUndefined();
    expect(document.querySelector(".mn_DocMessage, .mn_DocEditor")).toBeNull();
    expect(request.mock.calls.map(([path, options]) => [path, options?.method])).toEqual([
        [sharingPath, undefined],
        [receivedPath, undefined],
    ]);
});

it.each([
    ["codex", "Ask Codex to change this…"],
    [undefined, "Ask your agent to change this…"],
])("names the question box for agent kind %s", async (agent_kind, label) => {
    const app = client();
    internals(app).patch({ conversations: [{ ...chat("review", "Review"), agent_kind }] });
    await open(app);
    expect(document.querySelector(`[aria-label="${label}"]`)).not.toBeNull();
});

it("gives a Can comment recipient the question box without Edit", async () => {
    head = { ...head, role: "comment" };
    await open(client());
    expect(document.querySelector('[aria-label="Ask Claude about this…"]')).not.toBeNull();
    expect(button("Edit")).toBeUndefined();
});

const frame = (app: MatronJournalClient, message: ServerFrame) => act(async () => internals(app).handleFrame(message));
async function advance(app: MatronJournalClient, markdown: string) {
    const version = head.version + 1;
    head = { ...head, markdown, version, revision: head.revision + 1, base: `shown-${version}` };
    await frame(app, { kind: "docs_share", op: "changed", share_id: shareId, revision: head.revision });
}
async function endOwnerShare(app: MatronJournalClient) {
    ownerView = { ...ownerBase, share: null, archives: [{ share_id: shareId, ended_at: 1, revision: 4 }] };
    await frame(app, { kind: "docs_share", op: "ended", share_id: shareId, revision: 4, doc_id: docId });
}
const yours = (label = "Yours") =>
    [...editor().querySelectorAll("textarea")].find((field) => field.labels?.[0]?.textContent === label);

it("keeps Sam's open and closed drafts when his share ends", async () => {
    const app = client();
    await open(app, { shareId, docId });
    await press("Edit");
    await enter(source(), "Sam's own writing.");
    await endOwnerShare(app);
    expect(source().value).toBe("Sam's own writing.");
    await press("Cancel", editor());
    expect(localStorage.getItem(store)).toContain("Sam's own writing.");
    await press("Edit");
    expect(source().value).toBe("Sam's own writing.");
});

it("opens the owner panel editor after sharing stops", async () => {
    const app = client();
    await open(app);
    const slot = container.appendChild(document.createElement("div"));
    const summary: DocSummary = {
        id: docId,
        title: ownerBase.title,
        version: 2,
        updated_at: 1,
        updated_by: "agent",
        home: { kind: "chat", id: "planning" },
        bytes: 1,
    };
    const docs: ChatDocs = {
        account: app.getSnapshot().session!,
        editClient: app,
        source: noneDocsSource,
        conversationId: "planning",
        documents: [summary],
        ui: docsUi,
        Panel: DocsPanel,
        agent: "Claude",
        reading: false,
        narrow: false,
        open: () => undefined,
        close: () => undefined,
        setReading: () => undefined,
    };
    const panel = container.appendChild(document.createElement("div"));
    const panelRoot = createRoot(panel);
    otherRoots.push(panelRoot);
    await act(async () =>
        panelRoot.render(
            <OwnerSharing client={app} shareSlot={slot} docs={docs} summary={summary} onDownload={() => undefined}>
                {() => <p>Reader</p>}
            </OwnerSharing>,
        ),
    );
    await press("Edit", slot);
    await press("Cancel", editor());
    await endOwnerShare(app);
    expect(slot.textContent).not.toContain("Shared with");
    await press("Edit", slot);
    expect(source().value).toBe(stored);
});

it("keeps the typing box and both texts through successive versions", async () => {
    const app = await edit();
    const field = source();
    await enter(field, draft);
    await advance(app, "Sam's third version.");
    expect(source()).toBe(field);
    expect(field.readOnly).toBe(false);
    expect(editor().textContent).toContain("There is a newer version. You'll see both when you save.");
    await enter(field, draft + " Still typing.");
    await press("Save", editor());
    expect(write).not.toHaveBeenCalled();
    expect(yours()?.value).toBe(draft + " Still typing.");
    await press("Edit the new text", editor());

    await advance(app, "Sam's fourth version.");
    await press("Save", editor());
    expect(yours()?.value).toBe(draft + " Still typing.");
    expect(yours("Earlier text")).toBeUndefined();
    await press("Edit the new text", editor());
    await enter(source(), "Priya's revisions to the fourth version.");

    await advance(app, "Sam's fifth version.");
    await press("Save", editor());
    expect(yours()?.value).toBe("Priya's revisions to the fourth version.");
    expect(yours("Earlier text")?.value).toBe(draft + " Still typing.");
    expect([...editor().querySelectorAll("button")].filter((b) => b.textContent === "Copy my text")).toHaveLength(2);
    await press("Edit the new text", editor());
    await press("Cancel", editor());
    await press("Edit");
    expect(yours()?.value).toBe("Priya's revisions to the fourth version.");
    expect(yours("Earlier text")?.value).toBe(draft + " Still typing.");
});

async function twoEditors() {
    await edit();
    const alice = editor();
    await enter(source(alice), "alice's first draft");
    const slot = container.appendChild(document.createElement("div"));
    const second = createRoot(slot);
    otherRoots.push(second);
    await open(client(), { shareId }, true, second);
    const controls = [...document.querySelectorAll("button")].filter((b) => b.textContent === "Edit");
    const reader = controls.at(-1)!.closest<HTMLElement>('[role="dialog"]')!;
    await press("Edit", reader);
    const bob = [...document.querySelectorAll<HTMLElement>(".mn_DocEditor")].find((e) => e !== alice)!;
    expect(source(bob).value).toBe("alice's first draft");
    await enter(source(bob), "bob's separate draft");
    return { alice, bob, reader };
}

it("saving one editor leaves the other editor's draft available", async () => {
    const { alice, bob, reader } = await twoEditors();
    await press("Save", alice);
    expect(localStorage.getItem(store)).not.toContain("alice's first draft");
    expect(source(bob).value).toBe("bob's separate draft");
    await press("Cancel", bob);
    await press("Edit", reader);
    expect(source().value).toBe("bob's separate draft");
});

it("typing in an older editor keeps another editor's closed draft", async () => {
    const { alice, bob } = await twoEditors();
    await press("Cancel", bob);
    await enter(source(alice), "alice's first draft, continued");
    expect(localStorage.getItem(store)).toContain("bob's separate draft");
});

it("treats a matching live version as saved when the save response was lost", async () => {
    const app = await edit();
    await enter(source(), draft);
    write.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await press("Save", editor());
    expect(source().value).toBe(draft);
    await advance(app, draft);
    expect(editor()).toBeNull();
    expect(localStorage.getItem(store)).toBeNull();
});

it("keeps a recipient's draft available to copy after losing edit access", async () => {
    const app = await edit();
    await enter(source(), draft);
    head = { ...head, role: "comment", editable: false, base: undefined, revision: 4 };
    await frame(app, { kind: "docs_share", op: "changed", share_id: shareId, revision: 4 });
    expect(yours()?.value).toBe(draft);
    expect(yours()?.readOnly).toBe(true);
    expect(editor().textContent).toContain("You can comment on this document, not change it.");
    expect(button("Copy my text", editor())).toBeDefined();
    expect(button("Save", editor())).toBeUndefined();
    await press("Cancel", editor());
    await act(async () => root.unmount());
    root = createRoot(container);
    await open(client());
    await press("View unsent text");
    expect(yours()?.value).toBe(draft);
    expect(button("Copy my text", editor())).toBeDefined();
});

it("describes a non-editable document as commentable", async () => {
    head = { ...head, editable: false };
    await open(client());
    expect(document.body.textContent).toContain("From Sam · can comment");
    expect(document.body.textContent).not.toContain("can edit");
    expect(button("Edit")).toBeUndefined();
});

it("keeps the draft after a save returns 404 while the share is still active", async () => {
    await edit();
    await enter(source(), draft);
    write.mockRejectedValueOnce(new JournalApiError("", 404, "not_found"));
    request.mockClear();
    await press("Save", editor());
    expect(request.mock.calls.some(([path, options]) => path === receivedPath && options?.method !== "PUT")).toBe(true);
    expect(source().value).toBe(draft);
    expect(localStorage.getItem(store)).toContain(draft);
});

const focus = () => act(async () => window.dispatchEvent(new Event("focus")));

it("keeps the message text when a background read is rate limited", async () => {
    await open(client());
    const box = document.querySelector<HTMLTextAreaElement>(".mn_DocMessage textarea")!;
    await enter(box, "Make the second paragraph shorter.");
    readError = new JournalApiError("", 429, "rate_limited");
    await focus();
    expect(document.body.textContent).not.toContain("Document unavailable");
    expect(box.isConnected).toBe(true);
    readError = undefined;
    await focus();
    expect(box.value).toBe("Make the second paragraph shorter.");
});

it("keeps the editor and draft when a background read is rate limited", async () => {
    await edit();
    const field = source();
    await enter(field, draft);
    readError = new JournalApiError("", 429, "rate_limited");
    await focus();
    expect(source()).toBe(field);
    expect(field.value).toBe(draft);
});

it("does not compare an incoming version with the editor during its own save", async () => {
    const app = await edit();
    await enter(source(), draft);
    let finish!: () => void;
    write.mockImplementationOnce(() => new Promise<void>((done) => (finish = done)));
    await press("Save", editor());
    await advance(app, draft);
    expect(editor().textContent).toContain("Saving…");
    expect(editor().textContent).not.toContain("There is a newer version.");
    await act(async () => finish());
    expect(editor()).toBeNull();
});

it("shows a queued receipt after the message goes into the offline outbox", async () => {
    const app = client();
    const addToOutbox = jest.fn().mockResolvedValue(undefined);
    Object.assign(app, {
        database: {
            addToOutbox,
            applyJournal: async () => false,
            reconcileOwnMessage: async () => undefined,
        },
        refreshSelectedConversation: async () => undefined,
    });
    await open(app);
    await act(async () => internals(app).patch({ connection: "offline" }));
    await enter(document.querySelector<HTMLTextAreaElement>(".mn_DocMessage textarea")!, "Make it shorter.");
    await press("Send");
    await press("Planning");
    expect(addToOutbox).toHaveBeenCalledTimes(1);
    const receipt = document.querySelector(".mn_DocMessage [role=status]")!;
    expect(receipt.textContent).toContain("Will be sent when you're back online");
    await act(async () => internals(app).patch({ connection: "online" }));
    expect(receipt.textContent).toContain("Waiting to send");
    await frame(app, {
        kind: "journal",
        convo_id: "planning",
        seq: 2,
        ts: 1,
        sender: "user",
        type: "message",
        payload: { local_id: addToOutbox.mock.calls[0][0].localId },
    });
    expect(receipt.textContent).toContain("Sent to Planning");
});

it("labels resumed text and lets the user start from the document with their text still reachable", async () => {
    await edit();
    await enter(source(), draft);
    await press("Cancel", editor());
    await press("Edit");
    expect(editor().textContent).toMatch(/Your unsent text from .+\./);
    await press("Start from the document", editor());
    expect(source().value).toBe(filtered);
    expect(yours()?.value).toBe(draft);
    expect(localStorage.getItem(store)).toContain(draft);
});

it("shows calendar days in version history for older versions", async () => {
    await open(client(), { shareId, docId });
    const control = document.querySelector<HTMLButtonElement>('[title="Version history"]')!;
    await act(async () => control.click());
    const older = [...document.querySelectorAll("button")].find((b) => /^Priya/.test(b.textContent ?? ""));
    const day = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" }).format(
        Date.now() - 86400000 * 10,
    );
    expect(older?.textContent).toContain(day);
});

it("retains the five newest drafts and protects drafts that are still open", async () => {
    const app = client();
    const session = app.getSnapshot().session!;
    const drafts = [];
    // Open the editors first so they all have their own drafts.
    for (let index = 0; index < 6; index++) drafts.push(await openEditDraft(app, session, ownPath));
    for (const [index, { id }] of drafts.entries()) {
        await writeEditDraft(app, session, ownPath, id, { base: 2, markdown: `Draft ${index}`, at: index + 1 });
    }
    expect(localStorage.getItem(store)).toContain("Draft 0");
    drafts[0].release();
    const latest = await openEditDraft(app, session, ownPath);
    expect(localStorage.getItem(store)).not.toContain("Draft 0");
    expect(Object.keys(JSON.parse(localStorage.getItem(store)!).drafts[ownPath])).toHaveLength(5);
    latest.release();
    for (const draft of drafts.slice(1)) draft.release();
});
