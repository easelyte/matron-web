/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * People in the new look: Settings → People and its sheets follow the Settings look, the
 * person-to-person cards in a chat follow the Chats look, and the accept sheet takes the look of
 * the screen it opens over. Nothing changes under look=current.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { TextEncoder as NodeTextEncoder } from "node:util";

import { JournalApiError } from "../api";
import { loadChatsSkin } from "../chats-look";
import { favoriteStore, MatronJournalClient, pinnedStore, unreadStore } from "../client";
import { MatronApp } from "../components";
import type { Contact, ContactInvite, InviteOpened } from "../contacts";
import { reloadLooks, type LookScreen } from "../look";
import { setTheme } from "../theme";
import type { ClientState, Conversation, JournalEvent, Session } from "../types";

jest.mock("../../../res/matron-logo-simple.svg", () => "matron-logo.svg");

const SESSION: Session = {
    serverUrl: "https://a.example",
    token: "t",
    deviceId: 1,
    userId: 2,
    username: "alice",
};
const CONVERSATION: Conversation = {
    id: "c1",
    title: "One",
    session_state: "idle",
    last_seq: 1,
    unread_count: 0,
    snippet: "",
    created_at: 1,
    read_up_to_seq: 1,
};
const LINK = `matron://contact?v=1&j=b.example&u=bob&t=${"A".repeat(43)}&fp=gs462nr3vwew6cbb2cxzvrtide`;
const BOB: Contact = {
    id: "ct_1",
    address: "bob@b.example",
    peer_user: "bob",
    peer_journal: "b.example",
    display_name: "bob",
    state: "active",
    key_changed: false,
};
const OPEN_INVITE: ContactInvite = {
    id: "inv_1",
    state: "open",
    created_at: Date.UTC(2026, 10, 7),
    expires_at: Date.UTC(2026, 10, 14),
};
const OPENED: InviteOpened = {
    inviter: { address: "bob@b.example", name: "bob", journal: "b.example", fingerprint: "gs46 2nr3" },
    key_changed: false,
    contact: null,
};
const ROOM_CARD: JournalEvent = {
    seq: 1,
    convo_id: "c1",
    ts: Date.UTC(2026, 10, 7, 12),
    sender: "agent:box-a",
    type: "permission_request",
    payload: { kind: "person_room", direction: "out", room_link_id: "rl_1", person: { name: "bob" } },
} as JournalEvent;

function signedInClient(events: JournalEvent[] = []) {
    const client = new MatronJournalClient();
    (client as unknown as { state: ClientState }).state = {
        ...client.getSnapshot(),
        phase: "signed-in",
        session: SESSION,
        conversations: [CONVERSATION],
        selectedConversationId: "c1",
        events,
        pendingMessages: [],
        connection: "online",
        archivedIds: new Set(),
        pinnedIds: pinnedStore.read(SESSION).ids,
        favoriteIds: favoriteStore.read(SESSION).ids,
        unreadOverrideIds: unreadStore.read(SESSION).ids,
    };
    let contacts = [BOB];
    const api = {
        devices: jest.fn(() => Promise.resolve({ devices: [] })),
        defaults: jest.fn(() => new Promise(() => undefined)),
        twoFactorStatus: jest.fn().mockRejectedValue(new JournalApiError("Not found", 404, "not_found")),
        accountEmail: jest.fn().mockRejectedValue(new JournalApiError("Not found", 404, "not_found")),
        contacts: jest.fn(async () => contacts),
        contactAction: jest.fn(async (id: string, action: string) => {
            const row = contacts.find((c) => c.id === id)!;
            const updated = {
                ...row,
                state: action === "block" ? "blocked" : action === "approve" ? "active" : "removed",
            } as Contact;
            contacts = contacts.filter((c) => c.id !== id);
            if (updated.state !== "removed") contacts.push(updated);
            return updated;
        }),
        contactInvites: jest.fn(async () => [OPEN_INVITE]),
        createContactInvite: jest.fn(async () => ({ invite: OPEN_INVITE, link: LINK })),
        openContactInvite: jest.fn(async () => OPENED),
        acceptContactInvite: jest.fn(async () => ({ ...BOB, state: "pending_out" })),
    };
    (client as unknown as { api: typeof api }).api = api;
    jest.spyOn(client, "findConsentItem").mockResolvedValue(31);
    return { client, api };
}

let root: Root;
let container: HTMLDivElement;

beforeAll(() => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    Object.defineProperty(globalThis, "TextEncoder", { value: NodeTextEncoder, configurable: true });
    Object.defineProperty(window, "matchMedia", {
        configurable: true,
        value: () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }),
    });
});

beforeEach(() => {
    localStorage.clear();
    setTheme(null);
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
});

afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    document.body.innerHTML = "";
    localStorage.clear();
    reloadLooks({ fresh: true });
    jest.restoreAllMocks();
});

async function looks(on: LookScreen[]): Promise<void> {
    for (const screen of on) localStorage.setItem(`matron-look.${screen}`, "new");
    await act(async () => {
        reloadLooks({ fresh: true });
        if (on.includes("chats")) await loadChatsSkin();
    });
}

async function openSettings(client: MatronJournalClient): Promise<void> {
    await act(async () => root.render(<MatronApp client={client} />));
    await act(async () => container.querySelector<HTMLButtonElement>(".mj_NavRail_settings")!.click());
    const people = document.querySelector<HTMLButtonElement>('.mn_SetNav_item[data-group="people"]');
    if (people) await act(async () => people.click());
}

const peopleGroup = (): HTMLElement => document.querySelector<HTMLElement>('[aria-labelledby="mj-settings-people"]')!;
const sheet = (): HTMLElement | null => document.querySelector<HTMLElement>(".mj_DeviceSheet");
const scrimLook = (): string | null => sheet()!.closest(".mj_DeviceSheet_scrim")!.getAttribute("data-look");

describe("Settings → People", () => {
    it("keeps the current markup under look=current, even with the Chats look on", async () => {
        await looks(["chats"]);
        const { client } = signedInClient();
        await openSettings(client);
        expect(peopleGroup().classList.contains("mn_People")).toBe(false);
        expect(peopleGroup().querySelector(".mn_PeopleActions")).toBeNull();
        expect(peopleGroup().querySelector('.mj_PeopleList_footer [data-action="invite-remote"]')!.textContent).toBe(
            "Invite someone on another Matron",
        );
        await act(async () => peopleGroup().querySelector<HTMLButtonElement>('[data-action="invite-remote"]')!.click());
        expect(sheet()!.classList.contains("mn_PeopleSheet")).toBe(false);
        expect(scrimLook()).toBeNull();
    });

    it("lists the ways in as rows with their own button under the Settings look", async () => {
        await looks(["settings"]);
        const { client, api } = signedInClient();
        await openSettings(client);
        expect(peopleGroup().closest("[data-look]")!.getAttribute("data-look")).toBe("new");
        expect(peopleGroup().classList.contains("mn_People")).toBe(true);
        expect(peopleGroup().querySelector(".mj_PeopleList_footer")).toBeNull();
        const rows = [...peopleGroup().querySelectorAll(".mn_PeopleActions .mn_People_row")];
        expect(rows.map((row) => row.querySelector("span")!.textContent)).toEqual([
            "Make an open invite link",
            "Open an invite link",
        ]);
        const invite = peopleGroup().querySelector<HTMLButtonElement>('[data-action="invite-remote"]')!;
        expect(invite.textContent).toBe("Make link");
        // The button keeps the row's words as its name.
        expect(document.getElementById(invite.getAttribute("aria-labelledby")!)!.textContent).toBe(
            "Make an open invite link",
        );
        // Contacts and open invites are listed as before.
        expect(peopleGroup().querySelector('[data-contact="bob@b.example"]')).not.toBeNull();
        expect(peopleGroup().querySelector('[data-invite="inv_1"]')).not.toBeNull();

        // Its sheets open in the same look, and mint as before.
        await act(async () => invite.click());
        expect(api.createContactInvite).not.toHaveBeenCalled();
        await act(async () => sheet()!.querySelector<HTMLButtonElement>(".mj_UploadConfirm_send")!.click());
        expect(api.createContactInvite).toHaveBeenCalledTimes(1);
        expect(sheet()!.classList.contains("mn_PeopleSheet")).toBe(true);
        expect(sheet()!.querySelector('[aria-label="Close"]')).not.toBeNull();
        expect(scrimLook()).toBe("new");
        expect(sheet()!.querySelector("[data-invite-link]")!.textContent).toBe(LINK);
    });

    it("blocks, unblocks and removes contacts from their menu", async () => {
        await looks(["settings"]);
        const { client, api } = signedInClient();
        await openSettings(client);
        const action = async (label: string) => {
            await act(async () => peopleGroup().querySelector<HTMLButtonElement>(".mn_People_more")!.click());
            const button = [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(
                (b) => b.textContent === label,
            )!;
            await act(async () => button.click());
        };
        await action("Block");
        expect(api.contactAction).toHaveBeenCalledTimes(1);
        expect(sheet()).toBeNull();
        expect(api.contactAction).toHaveBeenCalledWith(BOB.id, "block");
        expect(peopleGroup().querySelector('[data-state="blocked"]')).not.toBeNull();
        await action("Unblock");
        expect(api.contactAction).toHaveBeenCalledTimes(2);
        expect(sheet()).toBeNull();
        expect(api.contactAction).toHaveBeenCalledWith(BOB.id, "unblock");
        expect(peopleGroup().textContent).toContain("No contacts yet");
    });

    async function askRemove(): Promise<HTMLButtonElement> {
        const more = peopleGroup().querySelector<HTMLButtonElement>(".mn_People_more")!;
        await act(async () => more.click());
        const remove = [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(
            (b) => b.textContent === "Remove",
        )!;
        await act(async () => remove.click());
        return more;
    }

    it.each(["Cancel", "Escape"])("opens a removal confirmation and cancels with %s", async (dismiss) => {
        await looks(["settings"]);
        const { client, api } = signedInClient();
        await openSettings(client);
        const more = await askRemove();
        const dialog = document.querySelector('[role="alertdialog"]')!;
        expect(document.getElementById(dialog.getAttribute("aria-labelledby")!)!.textContent).toBe("Remove bob?");
        expect(document.getElementById(dialog.getAttribute("aria-describedby")!)!.textContent).toBe(
            "You'll need a new invite to reconnect.",
        );
        const cancel = sheet()!.querySelector<HTMLButtonElement>("[data-autofocus]")!;
        expect(cancel.textContent).toBe("Cancel");
        expect(sheet()!.querySelector('[aria-label="Close"]')).toBeNull();
        expect(document.activeElement).toBe(cancel);
        expect(scrimLook()).toBe("new");
        expect(api.contactAction).not.toHaveBeenCalled();
        await act(async () => {
            if (dismiss === "Cancel") cancel.click();
            else window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        });
        expect(sheet()).toBeNull();
        expect(document.activeElement).toBe(more);
        expect(api.contactAction).not.toHaveBeenCalled();
    });

    it("removes a contact only after confirmation", async () => {
        await looks(["settings"]);
        const { client, api } = signedInClient();
        api.contacts.mockResolvedValueOnce([{ ...BOB, display_name: " " }]);
        await openSettings(client);
        await askRemove();
        expect(sheet()!.textContent).toContain("Remove bob@b.example?");
        expect(api.contactAction).not.toHaveBeenCalled();
        const remove = sheet()!.querySelector<HTMLButtonElement>(".mj_DeviceSheet_destructive")!;
        expect(remove.textContent).toBe("Remove");
        await act(async () => remove.click());
        expect(api.contactAction).toHaveBeenCalledTimes(1);
        expect(api.contactAction).toHaveBeenCalledWith(BOB.id, "remove");
        expect(sheet()).toBeNull();
        expect(peopleGroup().textContent).toContain("No contacts yet");
    });

    it("shows removal errors in the People page as before", async () => {
        await looks(["settings"]);
        const { client, api } = signedInClient();
        api.contactAction.mockRejectedValueOnce(new Error("failed"));
        await openSettings(client);
        await askRemove();
        await act(async () => sheet()!.querySelector<HTMLButtonElement>(".mj_DeviceSheet_destructive")!.click());
        expect(sheet()).toBeNull();
        expect(peopleGroup().querySelector('[role="alert"]')!.textContent).toBe("Something went wrong. Try again.");
    });

    it.each(["Accept", "Decline"])("answers a pending request with %s", async (label) => {
        await looks(["settings"]);
        const { client, api } = signedInClient();
        api.contacts.mockResolvedValue([{ ...BOB, state: "pending_in" }]);
        await openSettings(client);
        await act(async () => peopleGroup().querySelector<HTMLButtonElement>(".mn_People_review")!.click());
        const button = [...sheet()!.querySelectorAll<HTMLButtonElement>("button")].find(
            (b) => b.textContent === label,
        )!;
        await act(async () => button.click());
        expect(api.contactAction).toHaveBeenCalledWith(BOB.id, label === "Accept" ? "approve" : "decline");
        expect(sheet()).toBeNull();
    });

    it("opens the paste sheet in the Settings look", async () => {
        await looks(["settings"]);
        const { client } = signedInClient();
        await openSettings(client);
        await act(async () => peopleGroup().querySelector<HTMLButtonElement>('[data-action="paste-invite"]')!.click());
        expect(sheet()!.querySelector("input")).not.toBeNull();
        expect(scrimLook()).toBe("new");
    });
});

describe("The accept sheet", () => {
    it("stays in the current look when neither screen is new", async () => {
        const { client } = signedInClient();
        await act(async () => root.render(<MatronApp client={client} />));
        await act(async () => client.openContactInvite(LINK));
        expect(sheet()!.classList.contains("mj_AcceptInvite")).toBe(true);
        expect(sheet()!.classList.contains("mn_PeopleSheet")).toBe(false);
        expect(scrimLook()).toBeNull();
    });

    it("follows the Chats look over the chats, not the Settings look", async () => {
        await looks(["settings"]);
        const { client } = signedInClient();
        await act(async () => root.render(<MatronApp client={client} />));
        await act(async () => client.openContactInvite(LINK));
        expect(scrimLook()).toBeNull();
        await act(async () => root.unmount());
        root = createRoot(container);

        localStorage.clear();
        await looks(["chats"]);
        await act(async () => root.render(<MatronApp client={client} />));
        expect(sheet()!.classList.contains("mn_PeopleSheet")).toBe(true);
        expect(sheet()!.querySelector('[aria-label="Close"]')).not.toBeNull();
        expect(scrimLook()).toBe("new");
    });

    it.each<[LookScreen[], string[]]>([
        [["chats"], ["accept-invite", "cancel"]],
        [[], ["cancel", "accept-invite"]],
    ])("puts the filled Accept first only in the new look (%j new)", async (on, order) => {
        await looks(on);
        const { client } = signedInClient();
        await act(async () => root.render(<MatronApp client={client} />));
        await act(async () => client.openContactInvite(LINK));
        const actions = [...sheet()!.querySelectorAll<HTMLButtonElement>(".mj_UploadConfirm_actions button")];
        expect(
            actions.map((button) => button.getAttribute("data-action") ?? button.textContent!.toLowerCase()),
        ).toEqual(order);
    });

    it("follows the Settings look when it opens over Settings", async () => {
        await looks(["chats"]);
        const { client } = signedInClient();
        await openSettings(client);
        await act(async () => client.openContactInvite(LINK));
        expect(sheet()!.classList.contains("mj_AcceptInvite")).toBe(true);
        expect(scrimLook()).toBeNull();
    });
});

describe("A person-to-person card in a chat", () => {
    const card = (): HTMLElement => container.querySelector<HTMLElement>(".mj_PeopleCard")!;

    it("takes the Chats look, not the Settings look", async () => {
        await looks(["settings"]);
        const { client } = signedInClient([ROOM_CARD]);
        await act(async () => root.render(<MatronApp client={client} />));
        expect(card().closest('[data-look="new"]')).toBeNull();
        await act(async () => root.unmount());
        root = createRoot(container);

        localStorage.clear();
        await looks(["chats"]);
        await act(async () => root.render(<MatronApp client={client} />));
        expect(card().closest('[data-look="new"]')).not.toBeNull();
        // The flow is the same: the card still opens its item.
        expect(card().querySelector(".mj_PeopleCard_open")!.textContent).toBe("Answer in the tracker");
    });

    it("gets its new-look styles with the Chats skin's chunk", () => {
        const skin = readFileSync(join(__dirname, "../new/chats/skin.ts"), "utf8");
        expect(skin).toContain('import "../people/people-card.pcss";');
    });
});
