/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

// What the app shows for this browser's passkey: the buttons of a question that needs the approval
// key, the Settings section and the line offered after a new sign-in.

import React, { act } from "react";
import { createRoot } from "react-dom/client";

import { MatronJournalClient } from "../client";
import { MatronApp } from "../components";
import { PasskeyPrompt as DeferredPasskeyPrompt } from "../deferred-ui";
import { PasskeyPrompt } from "../PasskeyPrompt";
import { defaultPasskeyName, PasskeySettings } from "../PasskeySettings";
import { PasskeyCancelled, type PasskeyView } from "../passkeys";
import { ItemDetail } from "../tracker/ItemDetail";
import { APPROVE_ON_DEVICE } from "../tracker/format";
import type { ClientState, TrackerItem } from "../types";
import { fakeSeen, trackerComment, trackerItem } from "./tracker-fixtures";

jest.mock("../../../res/matron-logo-simple.svg", () => "matron-logo.svg");

async function mount(element: React.ReactElement): Promise<HTMLDivElement> {
    const container = document.createElement("div");
    document.body.append(container);
    await act(async () => createRoot(container).render(element));
    return container;
}

const view = (phase: PasskeyView["phase"], over: Partial<PasskeyView> = {}): PasskeyView => ({
    offered: true,
    hasDeviceKey: true,
    journal: "journal.example",
    phase,
    ...(phase === "none"
        ? {}
        : {
              key: {
                  keyId: "7734f909".padEnd(64, "0"),
                  name: "Chrome on Mac",
                  fingerprint: "7734f909",
                  credentialId: "AAEC",
              },
          }),
    ...over,
});

function fakeClient(state: Partial<ClientState> = {}): Record<string, jest.Mock> & { state: Partial<ClientState> } {
    const client = {
        state: { selectedConversationId: "c1", conversations: [], ...state } as Partial<ClientState>,
        seen: fakeSeen(),
        subscribe: jest.fn().mockReturnValue(() => undefined),
        getSnapshot: jest.fn(),
        loadApprovalKeys: jest.fn().mockResolvedValue(undefined),
        commentItem: jest.fn().mockResolvedValue(true),
        tapItem: jest.fn().mockResolvedValue(true),
        attachPasskey: jest.fn().mockResolvedValue(true),
        enrolPasskey: jest.fn().mockResolvedValue(true),
        removePasskey: jest.fn().mockResolvedValue(true),
        forgetPasskey: jest.fn(),
        loadItem: jest.fn().mockResolvedValue(undefined),
        loadMissions: jest.fn().mockResolvedValue(undefined),
        spawnConsentRows: jest.fn().mockResolvedValue({ request: null, outcome: null }),
    };
    client.getSnapshot.mockImplementation(() => client.state);
    return client as unknown as Record<string, jest.Mock> & { state: Partial<ClientState> };
}

const question = (over: Partial<TrackerItem> = {}): TrackerItem =>
    trackerItem({
        id: "it_9",
        num: 9,
        kind: "question",
        title: "Merge the release?",
        actions: ["Merge", "Hold"],
        awaiting: "user",
        step_up: true,
        subject: { op: "merge", commit: "abc1234" },
        ...over,
    });

const find = (container: ParentNode, label: string): HTMLButtonElement | undefined =>
    [...container.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === label);
const note = (container: ParentNode): string | null | undefined =>
    container.querySelector(".mj_TrackerActions_keyNote")?.textContent;

async function detail(
    client: Record<string, unknown>,
    item: TrackerItem,
    passkey?: PasskeyView,
    extra: { refused?: ReadonlySet<string>; comments?: ReturnType<typeof trackerComment>[] } = {},
): Promise<HTMLDivElement> {
    return mount(
        <ItemDetail
            item={item}
            comments={extra.comments ?? []}
            client={client as unknown as MatronJournalClient}
            onBack={jest.fn()}
            passkey={passkey}
            passkeyRefusedItems={extra.refused}
        />,
    );
}

beforeAll(() => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
    document.body.innerHTML = "";
    localStorage.clear();
});

describe("a question that needs the approval key", () => {
    it("is answered here once the passkey is ready, signed by the client", async () => {
        const client = fakeClient();
        const item = question();
        const container = await detail(client, item, view("ready"));
        const merge = find(container, "Merge")!;
        expect(merge.disabled).toBe(false);
        expect(merge.title).toBe("");
        expect(note(container)).toBe("This needs your approval key. Tapping a button asks for your passkey.");
        await act(async () => merge.click());
        expect(client.tapItem).toHaveBeenCalledWith(
            { item, comment: null, label: "Merge" },
            expect.any(String),
            expect.any(AbortSignal),
            expect.any(Function),
        );
        expect(client.commentItem).not.toHaveBeenCalled();
    });

    it("puts the buttons back with the passkey's own message when the prompt is closed", async () => {
        const client = fakeClient();
        client.tapItem.mockRejectedValue(new PasskeyCancelled());
        const container = await detail(client, question(), view("ready"));
        await act(async () => find(container, "Merge")!.click());
        expect(find(container, "Merge")!.disabled).toBe(false);
        expect(find(container, "Hold")!.disabled).toBe(false);
        expect(container.textContent).toContain("The passkey prompt was closed, so nothing was sent.");
        expect(container.textContent).not.toContain("Didn't send.");
    });

    it("answers a step-up follow-up question the same way", async () => {
        const client = fakeClient();
        const comment = trackerComment({
            id: "c_q",
            author: "agent",
            body: "Deploy now?",
            actions: ["Deploy", "Wait"],
            step_up: true,
            subject: { op: "deploy" },
        });
        const item = question({ step_up: false, subject: null, actions: [] });
        const container = await detail(client, item, view("ready"), { comments: [comment] });
        const deploy = find(container, "Deploy")!;
        expect(deploy.disabled).toBe(false);
        await act(async () => deploy.click());
        expect(client.tapItem).toHaveBeenCalledWith({ item, comment, label: "Deploy" }, expect.any(String));
    });

    it("stays as it was with no passkey, and on a journal that offers none", async () => {
        const plain = "This needs your approval key. Answer it on your iPhone or Mac.";
        const without = await detail(fakeClient(), question());
        expect(find(without, "Merge")!.disabled).toBe(true);
        expect(find(without, "Merge")!.title).toBe(APPROVE_ON_DEVICE);
        expect(note(without)).toBe(plain);
        const old = await detail(fakeClient(), question(), view("none", { offered: false }));
        expect(note(old)).toBe(plain);
        const offered = await detail(fakeClient(), question(), view("none"));
        expect(find(offered, "Merge")!.disabled).toBe(true);
        expect(note(offered)).toBe(`${plain} You can add a passkey for this browser in Settings.`);
    });

    it("offers to set the passkey up on this sign-in, and waits for the phone or Mac", async () => {
        const client = fakeClient();
        const container = await detail(client, question(), view("needs_attach"));
        expect(find(container, "Merge")!.disabled).toBe(true);
        await act(async () => find(container, "Use passkey")!.click());
        expect(client.attachPasskey).toHaveBeenCalledTimes(1);
        const waiting = await detail(fakeClient(), question(), view("awaiting_attach"));
        expect(find(waiting, "Merge")!.disabled).toBe(true);
        expect(note(waiting)).toBe(
            "Approve this browser's passkey on your iPhone or Mac, then answer here. Fingerprint 7734f909.",
        );
    });

    it("says a suspended passkey is suspended", async () => {
        const container = await detail(fakeClient(), question(), view("suspended"));
        expect(find(container, "Merge")!.disabled).toBe(true);
        expect(note(container)).toContain("Your passkey is suspended");
    });

    it.each([
        [
            "a tap that shows a secret",
            question({ subject: { op: "view_secret", box: "box-a", secret: "s1" } }),
            undefined,
        ],
        ["an item whose box checks approvals itself", question(), new Set(["it_9"])],
    ])("never offers the passkey for %s", async (_what, item, refused) => {
        const client = fakeClient();
        const container = await detail(client, item, view("ready"), { refused });
        const merge = find(container, "Merge")!;
        expect(merge.disabled).toBe(true);
        expect(merge.title).toBe(APPROVE_ON_DEVICE);
        expect(note(container)).toBe("This needs your approval key. Answer it on your iPhone or Mac.");
        await act(async () => merge.click());
        expect(client.tapItem).not.toHaveBeenCalled();
    });

    it("keeps a consent request's Approve on the iPhone or Mac, and its Decline here", async () => {
        const client = fakeClient();
        const ask = question({ consent: "chat", actions: ["Approve", "Decline"], subject: { op: "chat" } });
        const container = await detail(client, ask, view("ready"));
        expect(find(container, "Approve")!.disabled).toBe(true);
        expect(find(container, "Decline")!.disabled).toBe(false);
        await act(async () => find(container, "Decline")!.click());
        expect(client.commentItem).toHaveBeenCalled();
        expect(client.tapItem).not.toHaveBeenCalled();
    });
});

describe("Settings → Passkey", () => {
    const settings = (client: unknown): Promise<HTMLDivElement> =>
        mount(<PasskeySettings client={client as MatronJournalClient} />);

    it("is not shown until the journal offers passkeys", async () => {
        expect((await settings(fakeClient())).innerHTML).toBe("");
        expect((await settings(fakeClient({ passkey: view("none", { offered: false }) }))).innerHTML).toBe("");
    });

    it("adds a passkey under a name the user can change", async () => {
        const client = fakeClient({ passkey: view("none") });
        const container = await settings(client);
        await act(async () => find(container, "Add Passkey…")!.click());
        const input = container.querySelector<HTMLInputElement>('[data-setting="passkey-name"]')!;
        expect(input.value).toBe(defaultPasskeyName());
        await act(async () => find(container, "Create")!.click());
        expect(client.enrolPasskey).toHaveBeenCalledWith(defaultPasskeyName());
    });

    it("asks for a key on a phone or Mac first when the account has none", async () => {
        const container = await settings(fakeClient({ passkey: view("none", { hasDeviceKey: false }) }));
        expect(find(container, "Add Passkey…")).toBeUndefined();
        expect(container.textContent).toContain("Add one there first.");
    });

    it("shows the fingerprint to compare while the phone or Mac has yet to approve", async () => {
        const client = fakeClient({ passkey: view("awaiting_enrol") });
        const container = await settings(client);
        expect(container.querySelector("[data-passkey-fingerprint]")?.textContent).toBe("7734f909");
        expect(container.textContent).toContain("Approve this passkey on your iPhone or Mac.");
        await act(async () => find(container, "Cancel")!.click());
        expect(client.forgetPasskey).toHaveBeenCalled();
    });

    it("sets the passkey up on this sign-in", async () => {
        const client = fakeClient({ passkey: view("needs_attach") });
        const container = await settings(client);
        await act(async () => find(container, "Use Passkey")!.click());
        expect(client.attachPasskey).toHaveBeenCalled();
    });

    it("removes a ready passkey only after a second tap, and shows a failed step", async () => {
        const client = fakeClient({ passkey: view("ready"), passkeyError: "That took too long. Tap again." });
        const container = await settings(client);
        expect(container.querySelector("[data-passkey-error]")?.textContent).toBe("That took too long. Tap again.");
        await act(async () => find(container, "Remove…")!.click());
        expect(client.removePasskey).not.toHaveBeenCalled();
        await act(async () => find(container, "Remove")!.click());
        expect(client.removePasskey).toHaveBeenCalledTimes(1);
    });

    it("offers no removal for a suspended passkey: that is for the phone or Mac", async () => {
        const container = await settings(fakeClient({ passkey: view("suspended") }));
        expect(container.querySelectorAll("button")).toHaveLength(0);
        expect(container.textContent).toContain("Confirm or remove it on your iPhone or Mac.");
    });
});

describe("the offer after a new sign-in", () => {
    const session = { serverUrl: "https://journal.example", token: "t", deviceId: 12, userId: 4, username: "alice" };
    const prompt = (client: unknown): Promise<HTMLDivElement> =>
        mount(<PasskeyPrompt client={client as MatronJournalClient} />);

    it("offers the passkey once per sign-in", async () => {
        const client = fakeClient({ session, passkey: view("needs_attach") });
        const container = await prompt(client);
        await act(async () => find(container, "Use Passkey")!.click());
        expect(client.attachPasskey).toHaveBeenCalled();
        await act(async () => find(container, "Not Now")!.click());
        expect(container.innerHTML).toBe("");
        // Not offered again on this sign-in, but offered on the next one.
        expect((await prompt(client)).innerHTML).toBe("");
        const next = fakeClient({ session: { ...session, deviceId: 13 }, passkey: view("needs_attach") });
        expect(find(await prompt(next), "Use Passkey")).toBeDefined();
    });

    it("shows the fingerprint while the phone or Mac has yet to approve, and nothing once ready", async () => {
        const waiting = await prompt(fakeClient({ session, passkey: view("awaiting_attach") }));
        expect(waiting.textContent).toBe("Approve this browser's passkey on your iPhone or Mac. Fingerprint 7734f909");
        expect((await prompt(fakeClient({ session, passkey: view("ready") }))).innerHTML).toBe("");
        expect((await prompt(fakeClient({ session, passkey: view("none") }))).innerHTML).toBe("");
        expect((await prompt(fakeClient({ session }))).innerHTML).toBe("");
    });
});

describe("defaultPasskeyName", () => {
    it("names the browser and the system", () => {
        expect(defaultPasskeyName("Mozilla/5.0 Chrome/140.0 Safari/537.36", "MacIntel")).toBe("Chrome on Mac");
        expect(defaultPasskeyName("Mozilla/5.0 Version/19.0 Safari/605.1.15", "MacIntel")).toBe("Safari on Mac");
        expect(defaultPasskeyName("Mozilla/5.0 Firefox/140.0", "Linux x86_64")).toBe("Firefox on Linux");
        expect(defaultPasskeyName("Mozilla/5.0 Chrome/140.0 Edg/140.0", "Win32")).toBe("Edge on Windows");
        expect(defaultPasskeyName("x", "")).toBe("Browser");
    });
});

describe("the offer in the app, which loads on demand", () => {
    const session = { serverUrl: "https://journal.example", token: "t", deviceId: 12, userId: 4, username: "alice" };

    async function app(passkey: PasskeyView): Promise<HTMLDivElement> {
        const client = new MatronJournalClient();
        (client as unknown as { state: ClientState }).state = {
            ...client.getSnapshot(),
            phase: "signed-in",
            session,
            connection: "online",
            passkey,
        };
        await act(async () => void (await DeferredPasskeyPrompt.preload()));
        return mount(<MatronApp client={client} />);
    }

    beforeEach(() => localStorage.clear());

    it("shows the offer while the passkey waits to be set up on this sign-in", async () => {
        expect(find(await app(view("needs_attach")), "Use Passkey")).toBeDefined();
        expect((await app(view("awaiting_attach"))).querySelector('[data-passkey="awaiting-attach"]')).not.toBeNull();
    });

    it("mounts nothing for a passkey that is ready or absent", async () => {
        expect((await app(view("ready"))).querySelector(".mj_PasskeyPrompt")).toBeNull();
        expect((await app(view("none"))).querySelector(".mj_PasskeyPrompt")).toBeNull();
    });
});
