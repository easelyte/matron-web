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
const receive = (frame: unknown) =>
    (client as unknown as { handleFrame(f: ServerFrame): Promise<void> }).handleFrame(frame as ServerFrame);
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
        "Viewer · Active; Editor requested",
    );
    expect(grantRow({ ...grant, level: "owner" })).toBeNull();
    expect(rowLabel(grantRow({ ...grant, level: "owner", state: "pending" })!)).toBe("Ownership transfer · Pending");
    expect(grantRow({ ...grant, state: "revoked" })).toBeNull();
    const remote = grantRow({ ...grant, level: "contribute", grantee: { address: "alice@example.test" } })!;
    expect(levelChoices(remote)).toEqual(["read", "contribute"]);
    expect(lowerNeedsReshare(remote, "read")).toBe(true);
    expect(lowerNeedsReshare(grantRow({ ...grant, level: "contribute" })!, "read")).toBe(false);
});
it("preserves effective Viewer access during a local raise and can withdraw only the raise", async () => {
    const pending: Grant = { ...grant, pending_level: "contribute", pending_state: "pending" };
    const change = jest.spyOn(client, "changeMissionShare").mockImplementation(async (_id, _grant, level) => {
        const next = level === "contribute" ? pending : grant;
        list.mockResolvedValue([next]);
        return next;
    });
    await render();
    await more();
    await click("Editor");
    expect(change).toHaveBeenCalledWith("fixture", grant.id, "contribute");
    expect(container.textContent).toContain("Viewer · Active; Editor requested");
    await more();
    await click("Withdraw Editor request");
    expect(change).toHaveBeenCalledWith("fixture", grant.id, "read");
    expect(container.textContent).toContain("Viewer · Active");
    expect(container.textContent).not.toContain("requested");
});
it.each(["contribute", "owner"] as const)(
    "describes full removal as the only withdrawal for a remote raise or handover (%s)",
    async (requested) => {
        list.mockResolvedValue([
            {
                ...grant,
                pending_level: requested,
                pending_state: "pending",
                grantee: { name: "alice", address: requested === "owner" ? "alice" : "alice@example.test" },
            },
        ]);
        await render();
        expect(container.textContent).toContain(
            "Viewer · Active; " + levelLabel(requested) + " requested (remove to cancel)",
        );
        await more();
        expect(button("Withdraw Editor request")).toBeUndefined();
        await click("Remove");
        expect(document.body.textContent).toContain(
            "This ends their current access and cancels the outstanding request.",
        );
        const revoke = jest.spyOn(client, "revokeGrant").mockResolvedValue();
        const remove = jest.spyOn(client, "removeMissionShare").mockResolvedValue();
        list.mockResolvedValue([]);
        await click("Stop sharing");
        if (requested === "owner") expect(revoke).toHaveBeenCalledWith(grant.id);
        else expect(remove).toHaveBeenCalledWith("fixture", grant.id);
    },
);
it("lowers an accepted Editor immediately", async () => {
    list.mockResolvedValue([{ ...grant, level: "contribute" }]);
    const change = jest.spyOn(client, "changeMissionShare").mockImplementation(async () => {
        list.mockResolvedValue([grant]);
        return grant;
    });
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
it.each(["project", "mission"] as const)(
    "%s transfer requires a brief and remains withdrawable after POST and refetch",
    async (kind) => {
        list.mockResolvedValue([]);
        const pending: Grant = {
            ...grant,
            subject_kind: kind,
            level: "owner",
            state: "pending",
            contact_id: "ct_bob",
            grantee: { name: "bob", address: "bob" },
        };
        const send = jest.spyOn(client, "shareSubject").mockImplementation(async () => {
            list.mockResolvedValue([pending]);
            return pending;
        });
        const revoke = jest.spyOn(client, "revokeGrant").mockImplementation(async () => {
            list.mockResolvedValue([]);
        });
        await render(kind);
        if (kind === "mission") await click("Share");
        await click("Transfer ownership");
        await act(async () => document.querySelector<HTMLButtonElement>(".mn_SharePerson")!.click());
        expect(button("Viewer")).toBeUndefined();
        const submit = document.querySelector<HTMLButtonElement>(".mn_SharePrimary")!;
        expect(submit.disabled).toBe(true);
        expect(send).not.toHaveBeenCalled();
        const field = document.querySelector<HTMLTextAreaElement>("textarea")!;
        await act(async () => {
            Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(
                field,
                "Example hand-over",
            );
            field.dispatchEvent(new Event("input", { bubbles: true }));
        });
        expect(submit.disabled).toBe(false);
        await act(async () => submit.click());
        expect(send).toHaveBeenCalledWith(kind, "fixture", {
            contact: "ct_bob",
            level: "owner",
            brief: "Example hand-over",
        });
        expect(list).toHaveBeenCalledTimes(3);
        expect(container.textContent).toContain("Ownership transfer · Pending");
        expect(container.textContent).toContain("bob");
        await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="More for bob"]')!.click());
        await click("Withdraw request");
        expect(revoke).not.toHaveBeenCalled();
        expect(document.body.textContent).toContain("Withdraw request to bob?");
        await click("Withdraw request");
        expect(revoke).toHaveBeenCalledWith(pending.id);
        expect(container.textContent).toContain("Not shared");
    },
);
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

it("says why work from a private computer can't be handed over", async () => {
    jest.spyOn(client, "changeMissionShare").mockRejectedValue(
        new JournalApiError("Refused", 409, "conflict", undefined, { blocked_by: "private_mission" }),
    );
    await render();
    await more();
    await click("Editor");
    expect(container.querySelector("[role=alert]")?.textContent).toContain(
        "from a private computer, so it stays with you",
    );
    expect(container.textContent).toContain("Viewer · Active");
});

it.each(["active", "awaiting_user"])(
    "session %s removal describes the actual scope and uses the share ID",
    async (state) => {
        const share = { id: "ss_alice", convo_id: "fixture", title: "Example", contact: "alice", state };
        jest.spyOn(client, "listSessionShares").mockResolvedValue([share]);
        const remove = jest.spyOn(client, "unshareSession").mockResolvedValue();
        await render("session", "info");
        await more();
        await click(state === "active" ? "Remove" : "Withdraw request");
        expect(document.body.textContent).toContain(
            state === "active" ? "Existing rooms are unaffected." : "This cancels the outstanding request.",
        );
        expect(document.body.textContent).not.toContain("They lose access now");
        await click("Cancel");
        expect(remove).not.toHaveBeenCalled();
        await more();
        await click(state === "active" ? "Remove" : "Withdraw request");
        jest.spyOn(client, "listSessionShares").mockResolvedValue([]);
        await click(state === "active" ? "Stop sharing" : "Withdraw request");
        expect(remove).toHaveBeenCalledWith("ss_alice");
        expect(document.body.textContent).toContain("Not shared");
    },
);

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((r) => {
        resolve = r;
    });
    return { promise, resolve };
}

it.each([true, false])(
    "reconciles authoritative list regardless of PATCH/list response order (PATCH first: %s)",
    async (patchFirst) => {
        const patch = deferred<Grant>();
        const liveList = deferred<Grant[]>();
        const pending: Grant = { ...grant, pending_level: "contribute", pending_state: "pending" };
        const accepted: Grant = { ...grant, level: "contribute" };
        jest.spyOn(client, "changeMissionShare").mockReturnValue(patch.promise);
        await render();
        await more();
        await click("Editor");
        list.mockReturnValueOnce(liveList.promise).mockResolvedValue([accepted]);
        await act(async () => receive({ kind: "people", event: "changed" }));
        if (patchFirst) {
            await act(async () => patch.resolve(pending));
            await act(async () => liveList.resolve([pending]));
        } else {
            await act(async () => liveList.resolve([accepted]));
            await act(async () => patch.resolve(pending));
        }
        expect(list).toHaveBeenCalledTimes(3);
        expect(container.textContent).toContain("Editor · Active");
        expect(container.textContent).not.toContain("requested");
        await more();
        expect(button("Viewer")).toBeDefined();
    },
);

it("reconciles missed share and contact notifications on the real welcome handler", async () => {
    await render();
    await click("Share");
    expect(document.body.textContent).toContain("bob");
    list.mockResolvedValue([{ ...grant, level: "contribute" }]);
    jest.spyOn(client, "listContacts").mockResolvedValue([
        { id: "ct_carol", address: "carol", peer_user: "carol", state: "active" },
    ]);
    await act(async () =>
        (client as unknown as { handleReady(frame: ServerFrame): Promise<void> }).handleReady({
            kind: "control",
            op: "hello_ok",
        }),
    );
    expect(container.textContent).toContain("Editor · Active");
    expect(document.querySelector(".mn_SharePeople")?.textContent).toContain("carol");
    expect(document.querySelector(".mn_SharePeople")?.textContent).not.toContain("bob");
});

it("keeps contact failure and Retry when changing to transfer mode", async () => {
    const contacts = jest.spyOn(client, "listContacts").mockRejectedValue(new Error("offline"));
    await render();
    await click("Share");
    await click("Transfer ownership");
    expect(document.body.textContent).toContain("Unable to load contacts");
    expect(document.body.textContent).not.toContain("Loading contacts");
    contacts.mockResolvedValue([{ id: "ct_bob", address: "bob", peer_user: "bob", state: "active" }]);
    await click("Retry");
    expect(document.body.textContent).not.toContain("Unable to load contacts");
    expect(document.querySelector(".mn_SharePerson")?.textContent).toContain("bob");
});

it("fails closed during and after a live contact refresh failure, then recovers after Retry", async () => {
    const send = jest.spyOn(client, "shareSubject");
    const contacts = jest.spyOn(client, "listContacts");
    await render();
    await click("Share");
    const person = document.querySelector<HTMLButtonElement>(".mn_SharePerson")!;
    await act(async () => person.click());
    const submit = document.querySelector<HTMLButtonElement>(".mn_SharePrimary")!;
    expect(submit.disabled).toBe(false);
    let failRefresh!: (error: Error) => void;
    contacts.mockReturnValueOnce(
        new Promise((_resolve, reject) => {
            failRefresh = reject;
        }),
    );
    await act(async () => receive({ kind: "people", event: "changed" }));
    expect(person.disabled).toBe(true);
    expect(submit.disabled).toBe(true);
    await act(async () => failRefresh(new Error("offline")));
    expect(person.disabled).toBe(true);
    expect(submit.disabled).toBe(true);
    await act(async () => submit.click());
    expect(send).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain("Unable to load contacts");
    await click("Retry");
    expect(submit.disabled).toBe(false);
    expect(person.disabled).toBe(false);
    expect(document.body.textContent).not.toContain("Unable to load contacts");
});

it("reports the journal's private-session refusal without claiming a share succeeded", async () => {
    jest.spyOn(client, "shareSession").mockRejectedValue(
        new JournalApiError("conflict", 409, "conflict", undefined, { blocked_by: "private_session" }),
    );
    await render("session", "pick");
    await act(async () => document.querySelector<HTMLButtonElement>(".mn_SharePerson")!.click());
    await click("Share");
    expect(document.body.textContent).toContain("Private-box sessions cannot be shared.");
    expect(document.body.textContent).not.toContain("Session shared");
});

it("can decline an ownership raise still awaiting the owner's approval without revoking access", async () => {
    list.mockResolvedValue([{ ...grant, pending_level: "owner", pending_state: "awaiting_owner" }]);
    const answer = jest.spyOn(client, "answerGrant").mockImplementation(async () => {
        list.mockResolvedValue([grant]);
        return grant;
    });
    await render();
    expect(container.textContent).toContain("Viewer · Active; Ownership transfer awaiting approval");
    await more();
    await click("Decline request");
    expect(answer).toHaveBeenCalledWith(grant.id, { decision: "decline", level: "owner" });
    expect(container.textContent).toContain("Viewer · Active");
    expect(container.textContent).not.toContain("Ownership transfer");
});

it.each([true, false])("reconciles a pending mission withdrawal with live acceptance (cancel: %s)", async (cancel) => {
    list.mockResolvedValue([{ ...grant, state: "pending" }]);
    const remove = jest.spyOn(client, "removeMissionShare").mockResolvedValue();
    await render();
    await more();
    await click("Withdraw request");
    expect(document.body.textContent).toContain("If already accepted, it ends their access.");
    const live = deferred<Grant[]>();
    list.mockReturnValueOnce(live.promise);
    await act(async () => receive({ kind: "people", event: "changed" }));
    expect(button("Withdraw request").disabled).toBe(true);
    await act(async () => live.resolve([grant]));
    expect(document.querySelector("[role=dialog]")?.textContent).toContain("Stop sharing with alice?");
    expect(document.body.textContent).toContain("They lose access now.");
    expect(button("Withdraw request")).toBeUndefined();
    if (cancel) {
        await click("Cancel");
        expect(remove).not.toHaveBeenCalled();
        expect(container.textContent).toContain("Viewer · Active");
    } else {
        list.mockResolvedValue([]);
        await click("Stop sharing");
        expect(remove).toHaveBeenCalledWith("fixture", grant.id);
        expect(container.textContent).toContain("Not shared");
    }
});

it("does not confirm a transfer which disappeared during a live refresh", async () => {
    list.mockResolvedValue([{ ...grant, level: "owner", state: "pending" }]);
    const revoke = jest.spyOn(client, "revokeGrant").mockResolvedValue();
    await render();
    await more();
    await click("Withdraw request");
    expect(document.body.textContent).toContain("A completed handover cannot be undone.");
    list.mockResolvedValue([]);
    await act(async () => receive({ kind: "people", event: "changed" }));
    expect(document.body.textContent).toContain("This recipient is no longer in the sharing list.");
    expect(button("Withdraw request").disabled).toBe(true);
    await click("Withdraw request");
    expect(revoke).not.toHaveBeenCalled();
});

it.each([true, false])(
    "keeps a successful transfer busy until the superseding live list settles (older first: %s)",
    async (olderFirst) => {
        const pending: Grant = {
            ...grant,
            level: "owner",
            state: "pending",
            contact_id: "ct_bob",
            grantee: { name: "bob", address: "bob" },
        };
        const postList = deferred<Grant[]>();
        const liveList = deferred<Grant[]>();
        list.mockResolvedValue([]);
        const send = jest.spyOn(client, "shareSubject").mockImplementation(async () => {
            list.mockReturnValueOnce(postList.promise).mockReturnValueOnce(liveList.promise);
            return pending;
        });
        await render();
        await click("Share");
        await click("Transfer ownership");
        await act(async () => document.querySelector<HTMLButtonElement>(".mn_SharePerson")!.click());
        const brief = document.querySelector<HTMLTextAreaElement>("textarea")!;
        await act(async () => {
            Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(
                brief,
                "Example handover",
            );
            brief.dispatchEvent(new Event("input", { bubbles: true }));
        });
        const submit = document.querySelector<HTMLButtonElement>(".mn_SharePrimary")!;
        await act(async () => submit.click());
        await act(async () => receive({ kind: "people", event: "changed" }));
        if (olderFirst) await act(async () => postList.resolve([]));
        expect(container.textContent).toContain("Updating sharing…");
        expect(container.textContent).not.toContain("Not shared");
        expect(container.textContent).not.toContain("Request sent");
        expect(container.querySelector<HTMLButtonElement>(".mn_ShareButton")!.disabled).toBe(true);
        expect(submit.isConnected).toBe(true);
        expect(submit.disabled).toBe(true);
        await act(async () => submit.click());
        expect(send).toHaveBeenCalledTimes(1);
        await act(async () => liveList.resolve([pending]));
        expect(document.querySelector("[role=dialog]")).toBeNull();
        if (!olderFirst) await act(async () => postList.resolve([]));
        expect(container.textContent).toContain("Ownership transfer · Pending");
        expect(container.textContent).toContain("Request sent");
        list.mockResolvedValue([pending]);
        await click("Share");
        await click("Transfer ownership");
        expect(document.querySelector(".mn_SharePerson")).toBeNull();
        expect(document.querySelector<HTMLButtonElement>(".mn_SharePrimary")!.disabled).toBe(true);
    },
);

it("blocks stale list actions during a live read and after its failure", async () => {
    const pending = deferred<Grant[]>();
    await render();
    await more();
    list.mockReturnValueOnce(pending.promise);
    await act(async () => receive({ kind: "people", event: "changed" }));
    expect(document.querySelector("[role=menu]")).toBeNull();
    expect(container.textContent).toContain("Updating sharing…");
    expect(button("Share").disabled).toBe(true);
    await act(async () => pending.resolve([grant]));
    await click("Share");
    await act(async () => document.querySelector<HTMLButtonElement>(".mn_SharePerson")!.click());
    const submit = document.querySelector<HTMLButtonElement>(".mn_SharePrimary")!;
    expect(submit.disabled).toBe(false);
    list.mockRejectedValueOnce(new Error("offline"));
    await act(async () => receive({ kind: "people", event: "changed" }));
    expect(submit.disabled).toBe(true);
    expect(document.body.textContent).toContain("Unable to load sharing");
    const retry = document.querySelector<HTMLButtonElement>("[role=dialog] [role=alert] button")!;
    await act(async () => retry.click());
    expect(submit.disabled).toBe(false);
});

it("previews future project access and disables contacts on another server", async () => {
    const preview = { missions: 12, finished: 5, kept_out: 2, private_items: 3 };
    jest.spyOn(client, "projectShares").mockResolvedValue({ grants: [], preview });
    jest.spyOn(client, "listContacts").mockResolvedValue([
        { id: "ct_sam", address: "sam", peer_user: "sam", display_name: "Sam", state: "active" },
        { id: "ct_priya", address: "priya@example.com", peer_user: "priya", state: "active" },
    ]);
    const offer = jest.spyOn(client, "shareSubject").mockResolvedValue({ ...grant, subject_kind: "project" });
    await act(async () => root.render(<ShareSurface client={client} kind="project" id="fixture" projectShare />));
    await click("Share");
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
    const people = [...dialog.querySelectorAll<HTMLButtonElement>(".mn_SharePerson")];
    expect(people.find((person) => person.textContent?.includes("priya"))?.disabled).toBe(true);
    await act(async () => people.find((person) => person.textContent?.includes("Sam"))!.click());
    expect(dialog.querySelector("strong")?.textContent).toBe(
        "Anything you or your agent adds to this project later is shared too, without asking you again.",
    );
    expect(dialog.textContent).toContain("12 now, 5 of them finished");
    expect(dialog.textContent).toContain("2 missions that are kept out");
    expect(dialog.textContent).not.toContain("3 private items");
    await click("Editor");
    await act(async () => [...dialog.querySelectorAll("button")].find((b) => b.textContent === "Share")!.click());
    expect(offer).toHaveBeenCalledWith("project", "fixture", { contact: "ct_sam", level: "contribute" });
    expect(container.textContent).toContain("Sent. Waiting for Sam to accept.");
});

it("changes and stops a project grant on the project route", async () => {
    const read = jest.spyOn(client, "projectShares").mockResolvedValue({
        grants: [{ ...grant, subject_kind: "project" }],
        preview: { missions: 0, finished: 0 },
    });
    const change = jest.spyOn(client, "changeMissionShare").mockResolvedValue(grant);
    const stop = jest.spyOn(client, "removeMissionShare").mockImplementation(async () => {
        read.mockResolvedValue({ grants: [], preview: { missions: 0, finished: 0 } });
    });
    await act(async () =>
        root.render(<ShareSurface client={client} kind="project" id="fixture" projectShare="manage" />),
    );
    await more();
    await click("Editor");
    expect(change).toHaveBeenCalledWith("fixture", grant.id, "contribute", "project");
    await more();
    await click("Stop sharing");
    expect(document.body.textContent).toContain("They lose this project now.");
    await click("Stop sharing");
    expect(stop).toHaveBeenCalledWith("fixture", grant.id, "project");
    expect(document.body.textContent).toContain("Not shared");
});

const projectSheet = async (projectShare?: "manage" | "pick", transfer?: boolean) =>
    act(async () =>
        root.render(
            <ShareSurface
                client={client}
                kind="project"
                id="fixture"
                projectShare={projectShare}
                transfer={transfer}
                projectMissionIds={["ms_fixture"]}
            />,
        ),
    );

it("dismisses a project picker when capability is lost", async () => {
    jest.spyOn(client, "projectShares").mockResolvedValue({ grants: [], preview: { missions: 0, finished: 0 } });
    await projectSheet("pick");
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    await projectSheet();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
});

it("ignores an overlap count from a cancelled recipient confirmation and restores focus", async () => {
    const sam = {
        ...grant,
        id: "gr_sam",
        contact_id: "ct_sam",
        subject_kind: "project" as const,
        grantee: { name: "Sam" },
    };
    jest.spyOn(client, "projectShares").mockResolvedValue({
        grants: [{ ...grant, subject_kind: "project" }, sam],
        preview: { missions: 1, finished: 0 },
    });
    let finish!: (grants: Grant[]) => void;
    jest.spyOn(client, "listGrants")
        .mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)))
        .mockResolvedValue([]);
    await projectSheet("manage");
    await more();
    await click("Stop sharing");
    await click("Cancel");
    const focus = document.activeElement?.getAttribute("aria-label");
    await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="More for Sam"]')!.click());
    await click("Stop sharing");
    await act(async () => finish([{ ...grant, subject_id: "ms_fixture" }]));
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Any missions");
    expect(focus).toBe("More for alice");
});

it("disables sharing a private project and transfer to an active recipient", async () => {
    const eligible = jest.spyOn(client, "projectShares").mockResolvedValue({
        grants: [],
        preview: { missions: 0, finished: 0, can_share: false, reason: "private_box" },
    });
    await projectSheet("pick");
    const person = () => document.querySelector<HTMLButtonElement>(".mn_SharePerson")!;
    expect(person().disabled).toBe(true);
    expect(document.querySelector('[role="dialog"]')?.textContent).toMatch(/private computer/i);
    eligible.mockResolvedValue({
        grants: [{ ...grant, contact_id: "ct_bob", subject_kind: "project" }],
        preview: { missions: 0, finished: 0, blocked_owner_ids: ["ct_bob"] },
    });
    await projectSheet("pick", true);
    expect(person().disabled).toBe(true);
});

it("does not refresh owner reads for incoming shared mission updates", async () => {
    const projects = jest
        .spyOn(client, "projectShares")
        .mockResolvedValue({ grants: [], preview: { missions: 0, finished: 0 } });
    await projectSheet("pick");
    projects.mockClear();
    const contacts = jest.mocked(client.listContacts).mockClear();
    await act(async () => receive({ kind: "shared", event: "mission_updated", mission_id: "ms_sample" }));
    expect(projects).not.toHaveBeenCalled();
    expect(contacts).not.toHaveBeenCalled();
});

it("explains why a closed project cannot offer Editor and still allows lowering access", async () => {
    const bob = { ...grant, id: "gr_bob", grantee: { name: "bob" }, level: "contribute" } as const;
    jest.spyOn(client, "projectShares").mockResolvedValue({
        grants: [
            { ...grant, subject_kind: "project" },
            { ...bob, subject_kind: "project" },
        ],
        preview: { missions: 0, finished: 0, can_share: false, reason: "closed" },
    });
    const change = jest.spyOn(client, "changeMissionShare").mockResolvedValue(grant);
    await projectSheet("manage");
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("This project is closed.");
    await more();
    expect(document.querySelector('[role="menu"]')?.textContent).not.toContain("Editor");
    await more();
    await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="More for bob"]')!.click());
    await act(async () => document.querySelector<HTMLButtonElement>('[role="menuitemradio"]')!.click());
    expect(change).toHaveBeenCalledWith("fixture", bob.id, "read", "project");
});

it("says in one line what a Viewer and an Editor of a single mission can do", async () => {
    list.mockResolvedValue([]);
    await render("mission", "pick");
    await act(async () => document.querySelector<HTMLButtonElement>(".mn_SharePerson")!.click());
    expect(document.body.textContent).toContain("bob can read, but not change anything.");
    await click("Editor");
    expect(document.body.textContent).toContain(
        "bob and bob's assistant can also add steps, tasks and comments, close tasks, and set its status.",
    );
});
