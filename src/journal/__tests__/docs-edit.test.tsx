/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { JournalApi, JournalApiError } from "../api";
import { MatronJournalClient } from "../client";
import SharedDocument, { type SharedTarget } from "../new/docs/SharedDocument";
import type { Received } from "../new/docs/share-api";
import type { ClientState, Conversation, JournalControlFrame, ServerFrame, Session } from "../types";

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
const ownerView = {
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
let write: jest.Mock;
let request: jest.SpiedFunction<JournalApi["request"]>;
beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    localStorage.clear();
    container = document.body.appendChild(document.createElement("div"));
    root = createRoot(container);
    head = { ...received };
    write = jest.fn();
    request = jest.spyOn(JournalApi.prototype, "request").mockImplementation(async (path, options = {}) => {
        let value: unknown;
        if (options.method === "PUT") value = write(path, options.body);
        else if (path === receivedPath) value = head;
        else if (path === sharingPath) value = ownerView;
        else if (path === ownPath) value = { ...ownerView, markdown: stored };
        else throw Error(`Unexpected request: ${path}`);
        return {
            status: 200,
            headers: new Headers(),
            body: new TextEncoder().encode(JSON.stringify(value ?? {})).buffer,
        };
    });
});
afterEach(async () => {
    await act(async () => root.unmount());
    for (const client of clients.splice(0)) internals(client).patch({ session: undefined });
    container.remove();
    localStorage.clear();
    jest.restoreAllMocks();
});
async function open(client: MatronJournalClient, target: SharedTarget = { shareId }, editing = true) {
    await act(async () =>
        internals(client).handleReady({
            kind: "control",
            op: "hello_ok",
            features: { docs: true, docs_share_v1: true, ...(editing ? { docs_edit_v1: true } : {}) },
        }),
    );
    await act(async () =>
        root.render(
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
const source = () => editor().querySelector<HTMLTextAreaElement>('[aria-label="Markdown source"]')!;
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

it("gives a Can comment recipient the question box without Edit", async () => {
    head = { ...head, role: "comment" };
    await open(client());
    expect(document.querySelector('[aria-label="Ask Claude about this…"]')).not.toBeNull();
    expect(button("Edit")).toBeUndefined();
});
