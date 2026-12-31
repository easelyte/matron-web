/*
Copyright 2026 Matron Contributors.
SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
*/
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MatronJournalClient } from "../client";
import { setLook } from "../look";
import { JournalApiError } from "../api";
import { NewSharingCard } from "../new/sharing/SharingCard";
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
    expect(answer).toHaveBeenCalledWith(grant.id, { decision: "approve", level: "read" });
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
it("uses journal addresses for local names and preserves remote names", () => {
    expect(displayAddress("alice", "https://example.test")).toBe("alice@example.test");
    expect(displayAddress("bob@other.test", "https://example.test")).toBe("bob@other.test");
});

it("names an incoming whole project and its future missions when supported", async () => {
    jest.spyOn(client, "getSnapshot").mockReturnValue({ ...client.getSnapshot(), projectShareEnabled: true });
    jest.spyOn(client, "loadGrant").mockResolvedValue({ ...grant, subject_kind: "project" });
    await renderCard({
        ...event,
        payload: {
            ...event.payload,
            owner: { name: "Sam" },
            subject: { kind: "project", title: "Release checklist", num: 1 },
            preview: { missions: 12, finished: 5 },
        },
    });
    expect(container.querySelector(".mn_SharingHeadline")?.textContent).toBe(
        "Sam wants to share the whole project “Release checklist” with you. You will see its 12 missions, and new ones as they are added.",
    );
    expect(button("Accept")).toBeTruthy();
    expect(button("Decline")).toBeTruthy();
});

it("retires the card when the displayed offer has been replaced", async () => {
    jest.spyOn(client, "loadGrant").mockResolvedValue(grant);
    const answer = jest
        .spyOn(client, "answerGrant")
        .mockRejectedValue(new JournalApiError("Conflict", 409, "offer_changed", undefined, { level: "contribute" }));
    await renderCard();
    await click("Accept");
    expect(answer).toHaveBeenCalledWith(grant.id, { decision: "approve", level: "read" });
    expect(button("Accept")).toBeUndefined();
    expect(container.textContent).toContain("No longer available");
});

it.each([
    ["read", "mission", "Viewer"],
    ["contribute", "mission", "Editor"],
    ["read", "project", "Viewer"],
    ["contribute", "project", "Editor"],
])("says the one access a %s share of a %s gives", async (level, kind, word) => {
    jest.spyOn(client, "loadGrant").mockResolvedValue({ ...grant, level: level as "read" });
    await renderCard({
        ...event,
        payload: { ...event.payload, level, subject: { kind, title: "Release checklist", num: 1 } },
    });
    const access = [...container.querySelectorAll("dt")].find((dt) => dt.textContent === "Access")!;
    expect(access.nextElementSibling?.textContent).toBe(word);
    expect(container.textContent).not.toContain("Gives it to you");
});

it("offers only Decline on a waiting project offer once sharing projects is off", async () => {
    jest.spyOn(client, "loadGrant").mockResolvedValue({ ...grant, subject_kind: "project" });
    await renderCard({
        ...event,
        payload: { ...event.payload, subject: { kind: "project", title: "Community orchard", num: 1 } },
    });
    expect(container.querySelector(".mn_SharingHeadline")?.textContent).toContain(
        "the whole project “Community orchard”",
    );
    expect(button("Accept")).toBeUndefined();
    expect(button("Decline")).toBeTruthy();
    expect(container.textContent).toContain("Sharing whole projects is off");
});

it("offers to open an accepted project from its card", async () => {
    setLook("projects", "new");
    jest.spyOn(client, "getSnapshot").mockReturnValue({ ...client.getSnapshot(), projectShareEnabled: true });
    jest.spyOn(client, "loadGrant").mockResolvedValue({ ...grant, subject_kind: "project" });
    jest.spyOn(client, "answerGrant").mockResolvedValue({ ...grant, subject_kind: "project", state: "active" });
    const open = jest.spyOn(client, "openSharedProject").mockImplementation(() => undefined);
    await renderCard({
        ...event,
        payload: { ...event.payload, subject: { kind: "project", title: "Release checklist", num: 1 } },
    });
    expect(button("Open project")).toBeUndefined();
    await click("Accept");
    await click("Open project");
    expect(open).toHaveBeenCalledWith(grant.id);
    localStorage.clear();
});

it("says what a raise changes", async () => {
    jest.spyOn(client, "getSnapshot").mockReturnValue({ ...client.getSnapshot(), projectShareEnabled: true });
    jest.spyOn(client, "loadGrant").mockResolvedValue({
        ...grant,
        subject_kind: "project",
        state: "active",
        level: "read",
        pending_level: "contribute",
        pending_state: "pending",
    });
    await renderCard({
        ...event,
        payload: {
            ...event.payload,
            level: "contribute",
            raise: true,
            from_level: "read",
            subject: { kind: "project", title: "Community orchard", num: 1 },
        },
    });
    expect(container.querySelector(".mn_SharingHeadline")?.textContent).toBe(
        "alice wants to share the whole project “Community orchard” with you. You’re a Viewer now. This makes you an Editor.",
    );
});
