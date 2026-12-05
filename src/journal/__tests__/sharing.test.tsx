/*
Copyright 2026 Matron Contributors.
SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
*/
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MatronJournalClient } from "../client";
import { NewSharingCard } from "../new/sharing/SharingCard";
import { SharingSheet } from "../new/sharing/SharingSheet";
import { parsePeopleCard } from "../people-card";
import { displayAddress } from "../new/sharing/address";
import type { Grant, JournalEvent } from "../types";

const grant: Grant = {
    id: "gr_fixture",
    direction: "in",
    subject_kind: "mission",
    subject_id: "ms_fixture",
    level: "read",
    state: "pending",
    mission: { id: "ms_fixture", num: 1, title: "Release checklist" },
    grantee: { name: "bob", address: "bob@example.test" },
};
const event: JournalEvent = {
    convo_id: "chat-fixture",
    seq: 1,
    ts: 1,
    sender: "system",
    type: "permission_request",
    payload: {
        kind: "mission_share",
        direction: "in",
        grant_id: grant.id,
        level: "read",
        owner: { name: "alice", address: "alice@example.test" },
        mission: { title: "Release checklist" },
    },
};
let root: Root;
let container: HTMLDivElement;
let client: MatronJournalClient;
beforeAll(() => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(() => {
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    client = new MatronJournalClient();
    jest.spyOn(client, "findConsentItemRow").mockResolvedValue(null);
});
afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    jest.restoreAllMocks();
});
const button = (label: string) =>
    Array.from(document.querySelectorAll<HTMLButtonElement>("button")).find((b) => b.textContent === label)!;
const click = async (label: string) => {
    await act(async () => button(label).click());
};
async function renderCard(e = event, readOnly = false): Promise<void> {
    await act(async () =>
        root.render(
            <NewSharingCard client={client} event={e} card={parsePeopleCard(e.payload)!} readOnly={readOnly} />,
        ),
    );
}
it("answers an incoming share on the card and removes the actions", async () => {
    jest.spyOn(client, "loadGrant").mockResolvedValue(grant);
    const answer = jest.spyOn(client, "answerGrant").mockResolvedValue({ ...grant, state: "active" });
    await renderCard();
    await click("Accept");
    expect(answer).toHaveBeenCalledWith(grant.id, { decision: "approve" });
    expect(container.textContent).toContain("Accepted");
    expect(button("Accept")).toBeUndefined();
});
it("declines a session share and does not offer an answer after settlement", async () => {
    const e: JournalEvent = {
        ...event,
        payload: {
            kind: "session_share",
            direction: "out",
            session_share_id: "ss_fixture",
            person: { name: "bob" },
            session_title: "Release checklist",
        },
    };
    jest.spyOn(client, "listSessionShares").mockResolvedValue([
        {
            id: "ss_fixture",
            state: "awaiting_owner",
            contact: "bob",
            convo_id: event.convo_id,
            title: "Release checklist",
        },
    ]);
    const answer = jest.spyOn(client, "answerSessionShare").mockResolvedValue({
        id: "ss_fixture",
        state: "declined",
        contact: "bob",
        convo_id: event.convo_id,
        title: "Release checklist",
    });
    await renderCard(e);
    await click("Decline");
    expect(answer).toHaveBeenCalledWith("ss_fixture", "decline");
    expect(button("Approve")).toBeUndefined();
});
it("does not allow a read-only transcript to answer a room", async () => {
    const e: JournalEvent = {
        ...event,
        payload: {
            kind: "person_room",
            direction: "in",
            room_link_id: "pr_fixture",
            person: { name: "bob" },
            topic: "Release checklist",
        },
    };
    jest.spyOn(client, "loadPersonRoom").mockResolvedValue({
        id: "pr_fixture",
        state: "awaiting_guest",
        role: "guest",
    });
    const answer = jest.spyOn(client, "answerPersonRoom");
    await renderCard(e, true);
    expect(button("Approve")).toBeUndefined();
    expect(answer).not.toHaveBeenCalled();
});
it("submits a room answer", async () => {
    const e: JournalEvent = {
        ...event,
        payload: {
            kind: "person_room",
            direction: "in",
            room_link_id: "pr_fixture",
            person: { name: "bob" },
            topic: "Release checklist",
        },
    };
    jest.spyOn(client, "loadPersonRoom").mockResolvedValue({
        id: "pr_fixture",
        state: "awaiting_guest",
        role: "guest",
    });
    const answer = jest
        .spyOn(client, "answerPersonRoom")
        .mockResolvedValue({ id: "pr_fixture", state: "starting", role: "guest" });
    await renderCard(e);
    await click("Approve");
    expect(answer).toHaveBeenCalledWith("pr_fixture", "approve");
});
it("requires a separate revoke confirmation and reloads the list", async () => {
    const list = jest
        .spyOn(client, "listGrants")
        .mockResolvedValueOnce([{ ...grant, direction: "out" }])
        .mockResolvedValue([]);
    jest.spyOn(client, "listSessionShares").mockResolvedValue([]);
    const revoke = jest.spyOn(client, "revokeGrant").mockResolvedValue(undefined);
    await act(async () => root.render(<SharingSheet client={client} onClose={() => undefined} />));
    await click("Revoke");
    expect(revoke).not.toHaveBeenCalled();
    await click("Cancel");
    expect(revoke).not.toHaveBeenCalled();
    await click("Revoke");
    await click("Revoke access");
    expect(revoke).toHaveBeenCalledWith(grant.id);
    expect(list).toHaveBeenCalledTimes(2);
});
it("creates a mission share with the chosen contact and level", async () => {
    jest.spyOn(client, "listContacts").mockResolvedValue([
        { id: "ct_fixture", address: "bob@example.test", peer_user: "bob", state: "active" },
    ]);
    jest.spyOn(client, "listGrants").mockResolvedValue([]);
    const create = jest.spyOn(client, "shareSubject").mockResolvedValue(grant);
    await act(async () =>
        root.render(
            <SharingSheet
                client={client}
                target={{ kind: "mission", id: "ms_fixture", title: "Release checklist" }}
                onClose={() => undefined}
            />,
        ),
    );
    const [person, level] = Array.from(document.querySelectorAll("select"));
    await act(async () => {
        person.value = "ct_fixture";
        person.dispatchEvent(new Event("change", { bubbles: true }));
        level.value = "contribute";
        level.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await click("Share");
    expect(create).toHaveBeenCalledWith("mission", "ms_fixture", { contact: "ct_fixture", level: "contribute" });
});
it("uses journal addresses for local names and preserves remote names", () => {
    expect(displayAddress("alice", "https://example.test")).toBe("alice@example.test");
    expect(displayAddress("bob@other.test", "https://example.test")).toBe("bob@other.test");
});

it("sends the project hand-over brief and keep level, without offering unsupported read access", async () => {
    jest.spyOn(client, "listContacts").mockResolvedValue([
        { id: "ct_fixture", address: "bob", peer_user: "bob", state: "active" },
    ]);
    jest.spyOn(client, "listGrants").mockResolvedValue([]);
    const create = jest
        .spyOn(client, "shareSubject")
        .mockResolvedValue({ ...grant, level: "owner", subject_kind: "project" });
    await act(async () =>
        root.render(
            <SharingSheet
                client={client}
                target={{ kind: "project", id: "pj_fixture", title: "Release" }}
                onClose={() => undefined}
            />,
        ),
    );
    const selects = Array.from(document.querySelectorAll("select"));
    expect(selects).toHaveLength(1);
    expect(button("Offer hand-over").disabled).toBe(true);
    await act(async () => {
        selects[0].value = "ct_fixture";
        selects[0].dispatchEvent(new Event("change", { bubbles: true }));
        const textarea = document.querySelector("textarea")!;
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(
            textarea,
            "Review the package.",
        );
        textarea.dispatchEvent(new Event("input", { bubbles: true }));
        document.querySelector<HTMLInputElement>('[role="switch"]')!.click();
    });
    await click("Offer hand-over");
    expect(create).toHaveBeenCalledWith("project", "pj_fixture", {
        contact: "ct_fixture",
        level: "owner",
        brief: "Review the package.",
        keep_level: "read",
    });
});
it("creates and removes session shares from the same sheet", async () => {
    jest.spyOn(client, "listContacts").mockResolvedValue([
        { id: "ct_fixture", address: "bob", peer_user: "bob", state: "active" },
    ]);
    const row = {
        id: "ss_fixture",
        state: "active",
        convo_id: "chat-fixture",
        title: "Release checklist",
        contact: "bob",
    };
    jest.spyOn(client, "listSessionShares")
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([row])
        .mockResolvedValue([]);
    const create = jest.spyOn(client, "shareSession").mockResolvedValue(row);
    const revoke = jest.spyOn(client, "unshareSession").mockResolvedValue(undefined);
    await act(async () =>
        root.render(
            <SharingSheet
                client={client}
                target={{ kind: "session", id: "chat-fixture", title: "Release checklist" }}
                onClose={() => undefined}
            />,
        ),
    );
    const select = document.querySelector("select")!;
    await act(async () => {
        select.value = "ct_fixture";
        select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await click("Share");
    expect(create).toHaveBeenCalledWith("chat-fixture", "ct_fixture");
    await click("Revoke");
    await click("Revoke access");
    expect(revoke).toHaveBeenCalledWith(row.id);
});
