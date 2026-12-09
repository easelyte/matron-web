/*
Copyright 2026 Matron Contributors.
SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
*/
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MatronJournalClient } from "../client";
import { JournalApiError } from "../api";
import type { Grant, ServerFrame } from "../types";
import { ShareSurface } from "../new/sharing/ShareSurface";
import { grantRow, levelChoices, levelLabel, lowerNeedsReshare, rowLabel } from "../new/sharing/share-model";

const grant: Grant = {
    id: "gr_alice",
    contact_id: "ct_alice",
    direction: "out",
    subject_kind: "mission",
    level: "read",
    state: "active",
    grantee: { name: "alice", address: "alice" },
};
let root: Root;
let container: HTMLDivElement;
let client: MatronJournalClient;
let list: jest.SpiedFunction<MatronJournalClient["listSubjectShares"]>;
beforeAll(() => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(() => {
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    client = new MatronJournalClient();
    list = jest.spyOn(client, "listSubjectShares").mockResolvedValue([grant]);
    jest.spyOn(client, "listSessionShares").mockResolvedValue([]);
    jest.spyOn(client, "listContacts").mockResolvedValue([
        { id: "ct_bob", address: "bob", peer_user: "bob", state: "active" },
    ]);
});
afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    jest.restoreAllMocks();
});
const buttons = (): HTMLButtonElement[] => Array.from(document.querySelectorAll("button"));
const button = (label: string): HTMLButtonElement => buttons().find((b) => b.textContent === label)!;
const click = async (label: string): Promise<void> => {
    await act(async () => button(label).click());
};
const more = async (): Promise<void> => {
    await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="More for alice"]')!.click());
};
const render = async (
    kind: "mission" | "project" | "session" = "mission",
    initial?: "info" | "pick",
): Promise<void> => {
    await act(async () => root.render(<ShareSurface client={client} kind={kind} id="fixture" initial={initial} />));
};
it("maps Viewer and Editor and all pending states, and hides owner/history", () => {
    expect(levelLabel("read")).toBe("Viewer");
    expect(levelLabel("contribute")).toBe("Editor");
    for (const state of ["pending", "awaiting_owner"] as const)
        expect(rowLabel(grantRow({ ...grant, state })!)).toBe("Viewer · Pending");
    expect(rowLabel(grantRow({ ...grant, pending_level: "contribute", pending_state: "pending" })!)).toBe(
        "Editor · Pending",
    );
    expect(grantRow({ ...grant, level: "owner" })).toBeNull();
    expect(grantRow({ ...grant, state: "revoked" })).toBeNull();
    const remote = grantRow({ ...grant, level: "contribute", grantee: { address: "alice@example.test" } })!;
    expect(levelChoices(remote)).toEqual(["read", "contribute"]);
    expect(lowerNeedsReshare(remote, "read")).toBe(true);
    expect(lowerNeedsReshare(grantRow({ ...grant, level: "contribute" })!, "read")).toBe(false);
});
it("raises from the returned grant, without inventing access", async () => {
    const change = jest
        .spyOn(client, "changeMissionShare")
        .mockResolvedValueOnce({ ...grant, pending_level: "contribute", pending_state: "pending" });
    await render();
    await more();
    await click("Editor");
    expect(change).toHaveBeenCalledWith("fixture", grant.id, "contribute");
    expect(container.textContent).toContain("Editor · Pending");
    await more();
    expect(button("Viewer")).toBeUndefined();
});
it("lowers an accepted Editor immediately", async () => {
    list.mockResolvedValue([{ ...grant, level: "contribute" }]);
    const change = jest.spyOn(client, "changeMissionShare").mockResolvedValue(grant);
    await render();
    await more();
    await click("Viewer");
    expect(change).toHaveBeenCalledWith("fixture", grant.id, "read");
    expect(container.textContent).toContain("Viewer · Active");
});
it("confirms removal before DELETE", async () => {
    const remove = jest.spyOn(client, "removeMissionShare").mockResolvedValue();
    await render();
    await more();
    await click("Remove");
    expect(document.querySelector("[role=dialog]")?.textContent).toContain("Stop sharing with alice?");
    expect(remove).not.toHaveBeenCalled();
    await click("Cancel");
    expect(remove).not.toHaveBeenCalled();
    await more();
    await click("Remove");
    list.mockResolvedValue([]);
    await click("Stop sharing");
    expect(remove).toHaveBeenCalledWith("fixture", grant.id);
    expect(container.textContent).toContain("Not shared");
});
it("session has no levels, and its row menu has only Remove", async () => {
    const share = { id: "ss_alice", convo_id: "fixture", title: "Example", contact: "alice", state: "active" };
    const send = jest.spyOn(client, "shareSession").mockResolvedValue(share);
    await render("session", "pick");
    expect(document.body.textContent).toContain("Their agents can ask to talk to this session");
    expect(button("Viewer")).toBeUndefined();
    expect(button("Share").disabled).toBe(true);
    await act(async () => document.querySelector<HTMLButtonElement>(".mn_SharePerson")!.click());
    jest.spyOn(client, "listSessionShares").mockResolvedValue([share]);
    await click("Share");
    expect(send).toHaveBeenCalledWith("fixture", "ct_bob");
    await more();
    expect(Array.from(document.querySelectorAll("[role=menuitem]")).map((e) => e.textContent)).toEqual(["Remove"]);
});
it("project is transfer only and requires a nonblank brief", async () => {
    list.mockResolvedValue([]);
    const send = jest.spyOn(client, "shareSubject").mockResolvedValue({ ...grant, level: "owner" });
    await render("project");
    await click("Transfer ownership");
    await act(async () => document.querySelector<HTMLButtonElement>(".mn_SharePerson")!.click());
    expect(button("Viewer")).toBeUndefined();
    const submit = document.querySelector<HTMLButtonElement>(".mn_SharePrimary")!;
    expect(submit.disabled).toBe(true);
    expect(send).not.toHaveBeenCalled();
    const field = document.querySelector<HTMLTextAreaElement>("textarea")!;
    await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, "Example hand-over");
        field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(submit.disabled).toBe(false);
    await act(async () => submit.click());
    expect(send).toHaveBeenCalledWith("project", "fixture", {
        contact: "ct_bob",
        level: "owner",
        brief: "Example hand-over",
    });
});
it("offers remove and share again to lower a remote contact", async () => {
    list.mockResolvedValue([
        { ...grant, level: "contribute", grantee: { name: "alice", address: "alice@example.test" } },
    ]);
    const change = jest.spyOn(client, "changeMissionShare");
    await render();
    await more();
    await click("Viewer");
    expect(change).not.toHaveBeenCalled();
    const note = document.querySelector(".mn_ShareReshare");
    expect(note?.textContent).toContain("To make them a Viewer, remove them and share again as Viewer.");
    expect(document.querySelector("[role=alert]")).toBeNull();
    await act(async () => (note!.querySelector("button") as HTMLButtonElement).click());
    expect(document.body.textContent).toContain("Stop sharing with alice?");
});
it("shows the same way out when the server refuses a lower level", async () => {
    list.mockResolvedValue([{ ...grant, level: "contribute" }]);
    const change = jest
        .spyOn(client, "changeMissionShare")
        .mockRejectedValue(
            new JournalApiError("Unavailable", 409, "conflict", undefined, { blocked_by: "level_unavailable" }),
        );
    await render();
    await more();
    await click("Viewer");
    expect(change).toHaveBeenCalled();
    expect(document.querySelector(".mn_ShareReshare")?.textContent).toContain("remove them and share again");
    expect(document.querySelector("[role=alert]")).toBeNull();
});
it("refreshes opened lists on both sharing websocket notifications", async () => {
    await render();
    expect(list).toHaveBeenCalledTimes(1);
    const receive = (frame: unknown) =>
        (client as unknown as { handleFrame(f: ServerFrame): Promise<void> }).handleFrame(frame as ServerFrame);
    await act(async () => receive({ kind: "people", event: "changed" }));
    await act(async () => receive({ kind: "shared" }));
    expect(list).toHaveBeenCalledTimes(3);
});

it("shows a plain error if the journal has no subject sharing route", async () => {
    list.mockRejectedValue(new JournalApiError("Not found", 404));
    await render();
    expect(container.querySelector("[role=alert]")?.textContent).toContain("Unable to load sharing");
    await click("Share");
    await act(async () => document.querySelector<HTMLButtonElement>(".mn_SharePerson")!.click());
    expect(document.querySelector<HTMLButtonElement>(".mn_SharePrimary")!.disabled).toBe(true);
});

it("shows a plain error if the contact route is unavailable", async () => {
    jest.spyOn(client, "listContacts").mockRejectedValue(new JournalApiError("Not found", 404));
    await render("session", "pick");
    expect(document.querySelector("[role=alert]")?.textContent).toContain("Unable to load contacts");
    expect(button("Share").disabled).toBe(true);
});

it("keeps access unchanged when a sharing mutation is unavailable", async () => {
    jest.spyOn(client, "changeMissionShare").mockRejectedValue(new JournalApiError("Not found", 404));
    await render();
    await more();
    await click("Editor");
    expect(container.querySelector("[role=alert]")?.textContent).toContain("Unable to update sharing");
    expect(container.textContent).toContain("Viewer · Active");
});
