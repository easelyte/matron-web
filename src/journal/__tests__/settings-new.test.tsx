/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { TextEncoder as NodeTextEncoder } from "node:util";

import { JournalApiError } from "../api";
import { favoriteStore, MatronJournalClient, pinnedStore, unreadStore } from "../client";
import { MatronApp } from "../components";
import { reloadLooks } from "../look";
import { matchGroups, SETTINGS_GROUPS } from "../new/settings/groups";
import { resetSettingsGroup, SettingsLayout } from "../new/settings/SettingsLayout";
import type { ClientState, Conversation, Session } from "../types";

jest.mock("../../../res/matron-logo-simple.svg", () => "matron-logo.svg");

const SESSION: Session = { serverUrl: "https://chat.example", token: "t", deviceId: 85, userId: 2, username: "alice" };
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

const olderJournal = (): jest.Mock => jest.fn().mockRejectedValue(new JournalApiError("Not found", 404, "not_found"));

function signedInClient(api: Record<string, unknown> = {}): MatronJournalClient {
    const client = new MatronJournalClient();
    (client as unknown as { state: ClientState }).state = {
        ...client.getSnapshot(),
        phase: "signed-in",
        session: SESSION,
        conversations: [CONVERSATION],
        selectedConversationId: "c1",
        events: [],
        pendingMessages: [],
        connection: "online",
        archivedIds: new Set(),
        pinnedIds: pinnedStore.read(SESSION).ids,
        favoriteIds: favoriteStore.read(SESSION).ids,
        unreadOverrideIds: unreadStore.read(SESSION).ids,
    };
    (client as unknown as { api: Record<string, unknown> }).api = {
        twoFactorStatus: olderJournal(),
        accountEmail: olderJournal(),
        ...api,
    };
    return client;
}

describe("matchGroups", () => {
    it("lists every group for an empty query, in side-list order", () => {
        expect(matchGroups("  ").map((group) => group.key)).toEqual(SETTINGS_GROUPS.map((group) => group.key));
    });

    it("matches a group's name or a row label, ignoring case", () => {
        expect(matchGroups("COORD").map((group) => group.key)).toEqual(["coordinator"]);
        expect(matchGroups("file transfers").map((group) => group.key)).toEqual(["coordinator"]);
        expect(matchGroups("pin").map((group) => group.key)).toEqual(["newChats"]);
        expect(matchGroups("password").map((group) => group.key)).toEqual(["account"]);
        expect(matchGroups("nothing like this")).toEqual([]);
    });

    it("follows the design's groups: email, password and two-factor in Account, no Security group", () => {
        expect(SETTINGS_GROUPS.map((group) => group.key)).not.toContain("security");
        for (const query of ["security", "two-factor", "account email", "change password"]) {
            expect(matchGroups(query).map((group) => group.key)).toEqual(["account"]);
        }
        expect(matchGroups("synced").map((group) => group.key)).toEqual(["notifications"]);
        expect(matchGroups("needs-me only").map((group) => group.key)).toEqual(["notifications"]);
        expect(matchGroups("qr code").map((group) => group.key)).toEqual(["devices"]);
        expect(matchGroups("coordinator conversation").map((group) => group.key)).toEqual(["coordinator"]);
    });
});

describe("Settings in the new look", () => {
    let root: Root;
    let container: HTMLDivElement;

    beforeAll(() => {
        (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
        Object.defineProperty(globalThis, "TextEncoder", { value: NodeTextEncoder, configurable: true });
        Object.defineProperty(window, "matchMedia", {
            configurable: true,
            writable: true,
            value: () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }),
        });
    });

    beforeEach(() => {
        localStorage.clear();
        localStorage.setItem("matron-look.settings", "new");
        reloadLooks({ fresh: true });
        resetSettingsGroup();
        container = document.createElement("div");
        document.body.append(container);
        root = createRoot(container);
    });

    afterEach(async () => {
        await act(async () => root.unmount());
        container.remove();
        localStorage.clear();
        reloadLooks({ fresh: true });
        jest.restoreAllMocks();
    });

    async function openSettings(client = signedInClient()): Promise<MatronJournalClient> {
        await act(async () => root.render(<MatronApp client={client} />));
        await act(async () => container.querySelector<HTMLButtonElement>(".mj_NavRail_settings")!.click());
        return client;
    }

    const sheet = (): HTMLElement => document.querySelector<HTMLElement>('[role="dialog"].mj_SettingsSheet')!;
    const navItem = (key: string): HTMLButtonElement =>
        sheet().querySelector<HTMLButtonElement>(`.mn_SetNav_item[data-group="${key}"]`)!;
    const shownGroups = (): string[] =>
        [...sheet().querySelectorAll<HTMLElement>(".mn_SetGroup")].map((group) => group.dataset.group ?? "");
    const search = async (text: string): Promise<void> => {
        const input = sheet().querySelector<HTMLInputElement>('input[type="search"]')!;
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
        await act(async () => {
            setter.call(input, text);
            input.dispatchEvent(new Event("input", { bubbles: true }));
        });
    };

    it("persists the pin successor offer preference", async () => {
        await openSettings();
        await act(async () => navItem("newChats").click());
        const toggle = (): HTMLButtonElement =>
            sheet()!.querySelector<HTMLButtonElement>('[data-setting="pin-successor-hint"]')!;
        expect(toggle().getAttribute("aria-checked")).toBe("false");
        await act(async () => toggle().click());
        expect(toggle().getAttribute("aria-checked")).toBe("true");
        expect(localStorage.getItem("matron.pinSuccessorHint:https%3A%2F%2Fchat.example:2")).toBe("true");
        await act(async () => toggle().click());
        expect(toggle().getAttribute("aria-checked")).toBe("false");
    });

    it("finds the last choices switch in New chats and persists an opt-in", async () => {
        await openSettings();
        await search("remember my last choices");
        expect(sheet().querySelectorAll(".mn_SetNav_item")).toHaveLength(1);
        await act(async () => navItem("newChats").click());
        const toggle = sheet().querySelector<HTMLButtonElement>('[data-setting="remember-last-choices"]')!;
        expect(toggle.getAttribute("aria-checked")).toBe("false");
        await act(async () => toggle.click());
        expect(toggle.getAttribute("aria-checked")).toBe("true");
        expect(localStorage.getItem("matron.lastChoices:https%3A%2F%2Fchat.example:2")).toBe("true");
    });

    it("opens the dialog in the new look on Account, with every group in the side list", async () => {
        await openSettings();

        expect(sheet().getAttribute("data-look")).toBe("new");
        expect(sheet().getAttribute("aria-labelledby")).toBe("mj-settings-title");
        expect(sheet().querySelector("#mj-settings-title")?.textContent).toBe("Settings");
        const labels = [...sheet().querySelectorAll(".mn_SetNav_label")].map((label) => label.textContent);
        expect(labels).toEqual(SETTINGS_GROUPS.map((group) => group.label));
        expect(navItem("account").getAttribute("aria-current")).toBe("page");
        expect(shownGroups()).toEqual(["account"]);
        expect(sheet().textContent).toContain("alice");
        expect(sheet().querySelector('[data-action="sign-out"]')?.textContent).toBe("Sign out");
    });

    it("shows a group when its side-list entry is chosen, and runs the same switches", async () => {
        const putCoordinatorConsent = jest.fn().mockResolvedValue({ convo_id: null, consent: false });
        const putCoordinatorTransferConsent = jest.fn().mockResolvedValue({ transfer_consent: true });
        await openSettings(
            signedInClient({
                coordinator: jest.fn().mockResolvedValue({ convo_id: null, consent: true, transfer_consent: false }),
                approvalKeys: jest.fn().mockResolvedValue({ enabled: true, keys: [] }),
                putCoordinatorConsent,
                putCoordinatorTransferConsent,
            }),
        );

        await act(async () => navItem("coordinator").click());
        expect(shownGroups()).toEqual(["coordinator"]);
        expect(navItem("coordinator").getAttribute("aria-current")).toBe("page");
        const consent = sheet().querySelector<HTMLButtonElement>('button[data-setting="coordinator-consent"]')!;
        expect(consent.getAttribute("aria-checked")).toBe("true");
        await act(async () => consent.click());
        expect(putCoordinatorConsent).toHaveBeenCalledWith(false);
        const transfer = sheet().querySelector<HTMLButtonElement>(
            'button[data-setting="coordinator-transfer-consent"]',
        )!;
        expect(transfer.getAttribute("role")).toBe("switch");
        expect(transfer.getAttribute("aria-checked")).toBe("false");
        expect(transfer.closest(".mj_SettingsSheet_row")?.previousElementSibling).toBe(
            consent.closest(".mj_SettingsSheet_row"),
        );
        await act(async () => transfer.click());
        expect(putCoordinatorTransferConsent).toHaveBeenCalledWith(true, expect.any(AbortSignal));
        expect(putCoordinatorConsent).toHaveBeenCalledTimes(1);
        expect(transfer.getAttribute("aria-checked")).toBe("true");
        expect(consent.getAttribute("aria-checked")).toBe("false");
    });

    it("locks the Coordinator switches and says where to change them when the account has an approval key", async () => {
        await openSettings(
            signedInClient({
                coordinator: jest.fn().mockResolvedValue({ convo_id: null, consent: false, transfer_consent: false }),
                approvalKeys: jest.fn().mockResolvedValue({ enabled: true, keys: [{ key_id: "k", revoked_at: null }] }),
            }),
        );

        await act(async () => navItem("coordinator").click());
        expect(
            sheet().querySelector<HTMLButtonElement>('button[data-setting="coordinator-transfer-consent"]')?.disabled,
        ).toBe(true);
        expect(sheet().querySelector('[data-setting="approval-lock"]')?.textContent).toContain(
            "Change this on your iPhone or Mac.",
        );
    });

    it("searches group names and row labels, stacking every match", async () => {
        await openSettings();

        await search("transfers");
        expect(shownGroups()).toEqual(["coordinator"]);
        expect(sheet().querySelector(".mn_Settings")?.getAttribute("data-page")).toBe("group");

        await search("use the old look");
        expect(shownGroups()).toEqual([]);
        expect(sheet().textContent).toContain("No settings match.");

        await search("zzzz");
        expect(shownGroups()).toEqual([]);
        expect(sheet().querySelector(".mn_EmptyState")?.textContent).toBe("No settings match.");
        expect(sheet().querySelector('.mn_EmptyState svg[data-empty-icon="search"]')).not.toBeNull();
    });

    it("lists the groups a broad search matches instead of mounting them all", async () => {
        await openSettings();

        await search("e");
        expect(shownGroups()).toEqual([]);
        const results = [...sheet().querySelectorAll<HTMLButtonElement>(".mn_SetResult")];
        expect(results.length).toBeGreaterThan(3);
        await act(async () =>
            sheet().querySelector<HTMLButtonElement>('.mn_SetResult[data-result="devices"]')!.click(),
        );
        expect(shownGroups()).toEqual(["devices"]);
        expect(sheet().querySelector<HTMLInputElement>('input[type="search"]')!.value).toBe("");
    });

    it("reopens on the group it was left on", async () => {
        await openSettings();
        await act(async () => navItem("coordinator").click());
        await act(async () => sheet().querySelector<HTMLButtonElement>(".mn_SetDone")!.click());

        await act(async () => container.querySelector<HTMLButtonElement>(".mj_NavRail_settings")!.click());
        expect(shownGroups()).toEqual(["coordinator"]);
        expect(navItem("coordinator").getAttribute("aria-current")).toBe("page");
    });

    it("moves focus to the opened group's heading, and back to its entry on Back", async () => {
        await openSettings();

        await act(async () => navItem("account").click());
        expect(document.activeElement?.textContent).toBe("Account");
        expect(document.activeElement?.tagName).toBe("H3");
        await act(async () => sheet().querySelector<HTMLButtonElement>(".mn_SetBack")!.click());
        expect(document.activeElement).toBe(navItem("account"));
    });

    it("says so for a group this server has nothing for", async () => {
        await openSettings();

        await act(async () => navItem("forYou").click());
        const group = sheet().querySelector<HTMLElement>('.mn_SetGroup[data-group="forYou"]')!;
        expect(group.childElementCount).toBe(0);
        expect(group.nextElementSibling?.querySelector(".mn_EmptyState")?.textContent).toBe(
            "Nothing to set here on this server.",
        );
        expect(group.nextElementSibling?.querySelector('.mn_EmptyState svg[data-empty-icon="file"]')).not.toBeNull();
    });

    it("goes back to the list from a group (the narrow layout's back button)", async () => {
        await openSettings();

        await act(async () => navItem("devices").click());
        expect(sheet().querySelector(".mn_Settings")?.getAttribute("data-page")).toBe("group");
        await act(async () => sheet().querySelector<HTMLButtonElement>(".mn_SetBack")!.click());
        expect(sheet().querySelector(".mn_Settings")?.getAttribute("data-page")).toBe("list");
    });

    it("uses the same routed phone header and Back button for People as other groups", async () => {
        jest.spyOn(window, "matchMedia").mockImplementation((media) => ({
            matches: true,
            media,
            onchange: null,
            addListener: () => undefined,
            removeListener: () => undefined,
            addEventListener: () => undefined,
            removeEventListener: () => undefined,
            dispatchEvent: () => true,
        }));
        const groups = Object.fromEntries(
            SETTINGS_GROUPS.map(({ key, label }) => [key, <h3 key={key}>{label}</h3>]),
        ) as Parameters<typeof SettingsLayout>[0]["groups"];
        const onClose = jest.fn();
        await act(async () =>
            root.render(<SettingsLayout groups={groups} fullscreen onClose={onClose} onSignOut={jest.fn()} />),
        );
        const header = container.querySelector(".mn_SetHead")!;
        const back = header.querySelector<HTMLButtonElement>(".mn_SetScreenBack.mn_Glass")!;
        const title = header.querySelector("#mj-settings-title")!;
        for (const [key, label] of [
            ["coordinator", "Coordinator"],
            ["people", "People"],
        ]) {
            await act(async () =>
                container.querySelector<HTMLButtonElement>(`.mn_SetNav_item[data-group="${key}"]`)!.click(),
            );
            expect(container.querySelector(".mn_SetHead")).toBe(header);
            expect(header.querySelector(".mn_SetScreenBack")).toBe(back);
            expect(title.textContent).toBe(label);
            expect(back.getAttribute("aria-label")).toBe("Back to Settings");
            expect(container.querySelector(".mn_SetPeopleHead")).toBeNull();
            await act(async () => back.click());
            expect(title.textContent).toBe("Settings");
            expect(container.querySelector(".mn_Settings")?.getAttribute("data-page")).toBe("list");
            expect(onClose).not.toHaveBeenCalled();
        }
    });

    it("shows a phone page's only caption to readers alone when the header says the same", async () => {
        jest.spyOn(window, "matchMedia").mockImplementation((media) => ({
            matches: true,
            media,
            onchange: null,
            addListener: () => undefined,
            removeListener: () => undefined,
            addEventListener: () => undefined,
            removeEventListener: () => undefined,
            dispatchEvent: () => true,
        }));
        const title = (text: string): React.ReactElement => (
            <h3 key={text} className="mj_SettingsSheet_groupTitle">
                {text}
            </h3>
        );
        const groups = {
            ...Object.fromEntries(SETTINGS_GROUPS.map(({ key, label }) => [key, title(label)])),
            notifications: [title("Notifications"), title("Events")],
            boxes: title("Box defaults"),
        } as unknown as Parameters<typeof SettingsLayout>[0]["groups"];
        await act(async () =>
            root.render(<SettingsLayout groups={groups} fullscreen onClose={jest.fn()} onSignOut={jest.fn()} />),
        );
        const hidden = async (key: string): Promise<boolean[]> => {
            await act(async () =>
                container.querySelector<HTMLButtonElement>(`.mn_SetNav_item[data-group="${key}"]`)!.click(),
            );
            const seen = [...container.querySelectorAll(".mn_SetGroup h3")].map((h) =>
                h.classList.contains("mj_SrOnly"),
            );
            await act(async () => container.querySelector<HTMLButtonElement>(".mn_SetScreenBack")!.click());
            return seen;
        };
        expect(await hidden("devices")).toEqual([true]);
        expect(await hidden("notifications")).toEqual([false, false]);
        expect(await hidden("boxes")).toEqual([false]);
    });

    it("does not offer a look switch in Appearance", async () => {
        await openSettings();
        await act(async () => navItem("appearance").click());
        expect(sheet().querySelector('[data-setting="old-look"]')).toBeNull();
        expect(sheet().querySelectorAll('[data-setting^="look-"]')).toHaveLength(0);
        expect(sheet().textContent).not.toContain("Use the old look");
    });

    it("closes on Done", async () => {
        await openSettings();

        await act(async () => sheet().querySelector<HTMLButtonElement>(".mn_SetDone")!.click());
        expect(document.querySelector('[role="dialog"].mj_SettingsSheet')).toBeNull();
    });

    describe("Sign out", () => {
        const action = (name: string): HTMLButtonElement | null =>
            sheet().querySelector<HTMLButtonElement>(`[data-action="${name}"]`);
        const askToSignOut = async (): Promise<MatronJournalClient> => {
            const client = await openSettings();
            jest.spyOn(client, "signOut").mockResolvedValue(undefined);
            await act(async () => action("sign-out")!.click());
            return client;
        };

        it("asks before signing out, with focus on Cancel", async () => {
            const client = await askToSignOut();

            expect(client.signOut).not.toHaveBeenCalled();
            expect(action("sign-out")).toBeNull();
            expect(sheet().querySelector(".mn_SetConfirm")?.textContent).toContain("Sign out of this device?");
            expect(document.activeElement).toBe(action("sign-out-cancel"));
        });

        it("Cancel puts the button back and focus on it", async () => {
            const client = await askToSignOut();

            await act(async () => action("sign-out-cancel")!.click());
            expect(sheet().querySelector(".mn_SetConfirm")).toBeNull();
            expect(document.activeElement).toBe(action("sign-out"));
            expect(client.signOut).not.toHaveBeenCalled();
        });

        it("Escape cancels the question and keeps Settings open", async () => {
            const client = await askToSignOut();

            await act(async () => {
                document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
            });
            expect(sheet()).not.toBeNull();
            expect(sheet().querySelector(".mn_SetConfirm")).toBeNull();
            expect(document.activeElement).toBe(action("sign-out"));
            expect(client.signOut).not.toHaveBeenCalled();

            // A second Escape, with no question open, closes Settings as before.
            await act(async () => {
                document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
            });
            expect(document.querySelector('[role="dialog"].mj_SettingsSheet')).toBeNull();
        });

        it("signs out once confirmed", async () => {
            const client = await askToSignOut();

            await act(async () => action("sign-out-confirm")!.click());
            expect(client.signOut).toHaveBeenCalledTimes(1);
        });
    });
});
