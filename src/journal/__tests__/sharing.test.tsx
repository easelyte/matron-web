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
    expect(container.textContent).toContain("Sharing projects is off");
});

it("offers to open an accepted project from its card", async () => {
    setLook("projects", "new");
    jest.spyOn(client, "getSnapshot").mockReturnValue({ ...client.getSnapshot(), projectShareEnabled: true });
    jest.spyOn(client, "loadGrant").mockResolvedValue({ ...grant, subject_kind: "project" });
    jest.spyOn(client, "answerGrant").mockResolvedValue({ ...grant, subject_kind: "project", state: "active" });
    const open = jest.spyOn(client, "openShare").mockImplementation(() => undefined);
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

it("opens an accepted mission from its card", async () => {
    setLook("projects", "new");
    jest.spyOn(client, "loadGrant").mockResolvedValue({ ...grant, state: "active" });
    const open = jest.spyOn(client, "openShare").mockImplementation(() => undefined);
    await renderCard();
    await click("Open mission");
    expect(open).toHaveBeenCalledWith(grant.id);
    localStorage.clear();
});

it("looks for the item filed for this card, not for an earlier share of the same thing", async () => {
    jest.spyOn(client, "loadGrant").mockResolvedValue(grant);
    await renderCard({
        ...event,
        ts: 5000,
        payload: { ...event.payload, grant_id: grant.id },
    });
    expect(client.findConsentItemRow).toHaveBeenCalledWith(event.convo_id, expect.any(String), 5000);
});

it("keeps a settled card settled when the same share is asked again", async () => {
    jest.mocked(client.findConsentItemRow).mockResolvedValue({
        state: "closed",
        resolution: "decided",
        closed_at: 10_000,
    } as never);
    jest.spyOn(client, "loadGrant").mockResolvedValue({ ...grant, updated_at: 60_000 });
    await renderCard();
    expect(container.textContent).toContain("Answered");
    expect(button("Accept")).toBeUndefined();
});

it("updates an open card when its share was answered elsewhere", async () => {
    jest.useFakeTimers();
    const load = jest.spyOn(client, "loadGrant").mockResolvedValue(grant);
    await renderCard();
    expect(button("Accept")).toBeTruthy();
    load.mockResolvedValue({ ...grant, state: "active" });
    await act(async () => {
        (client as unknown as { emitLive(call: (l: { frame?(f: object): void }) => void): void }).emitLive((l) =>
            l.frame?.({ kind: "people", event: "changed", grant_id: grant.id }),
        );
        jest.advanceTimersByTime(200);
    });
    expect(button("Accept")).toBeUndefined();
    expect(container.textContent).toContain("Accepted");
    jest.useRealTimers();
});

it.each([
    ["mission", "Mission"],
    ["project", "Project"],
])("calls a shared %s a %s on the card", (kind, word) => {
    const card = parsePeopleCard({ ...event.payload, subject: { kind, title: "Release checklist" } })!;
    expect([card.label, card.headline, card.topicLabel]).toEqual([
        `Sharing a ${kind}`,
        `alice wants to share a ${kind} with you`,
        word,
    ]);
});

it("finds a card's own item among the asks filed under one link", async () => {
    const real = new MatronJournalClient();
    const url = "matron://consent/share/gr_fixture";
    const rows = [1000, 9000, 5001].map((created_at) => ({ created_at, links: [{ url }] }));
    Object.assign(real, { api: { items: async () => ({ items: rows, next_cursor: null }) } });
    expect((await real.findConsentItemRow("chat", url, 5000))?.created_at).toBe(5001);
});

it("opens what was shared when Accept is tapped on the item", async () => {
    setLook("projects", "new");
    const real = new MatronJournalClient();
    const item = { id: "it_1", num: 4, consent: "share", links: [{ url: "matron://consent/share/gr_fixture" }] };
    Object.assign(real, { api: { postItemComment: async () => ({ item }) } });
    const stub = real as unknown as Record<string, unknown>;
    stub.applyWrittenItem = jest.fn();
    stub.bumpTrackerItemRevision = jest.fn();
    const open = jest.spyOn(real, "openShare").mockImplementation(() => undefined);
    await real.postTrackerComment(4, { action: "Decline" });
    expect(open).not.toHaveBeenCalled();
    await real.postTrackerComment(4, { action: "Accept" });
    expect(open).toHaveBeenCalledWith("gr_fixture");
    localStorage.clear();
});
