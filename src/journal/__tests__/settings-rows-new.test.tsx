/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The Security, Devices, Notifications and Coordinator rows in the new Settings look: the same
 * rows, buttons and states, with the new look's class hooks, which the current look never gets.
 */

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { TextEncoder as NodeTextEncoder } from "node:util";

import { JournalApi, JournalApiError } from "../api";
import { favoriteStore, MatronJournalClient, pinnedStore, unreadStore } from "../client";
import { MatronApp } from "../components";
import { type Look, reloadLooks } from "../look";
import { resetSettingsGroup } from "../new/settings/SettingsLayout";
import type { ClientState, Conversation, DeviceDTO, Session } from "../types";

jest.mock("../../../res/matron-logo-simple.svg", () => "matron-logo.svg");

const SESSION: Session = { serverUrl: "https://chat.example", token: "t", deviceId: 1, userId: 2, username: "alice" };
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
const DEVICES: DeviceDTO[] = [
    {
        device_id: 1,
        kind: "client",
        name: "alice-laptop",
        created_at: 1,
        lag: 0,
        last_seen_at: Date.now(),
        connected: true,
        is_self: true,
    },
    {
        device_id: 2,
        kind: "agent",
        name: "box-a",
        created_at: 1,
        lag: 0,
        last_seen_at: Date.now(),
        connected: true,
        is_self: false,
    },
];
const NOTIFY = {
    mode: "coordinator",
    events: {
        prompts: true,
        questions: true,
        notices: true,
        coordinator_done: true,
        other_done: false,
        stopped: false,
        rooms: false,
        activity: false,
    },
    has_coordinator: true,
    device_level: "all",
    convos: [{ convo_id: "c1", level: "needs_me", mute_until: null }],
};

/** A signed-in client whose Settings sections all have something to show. */
function settingsClient(api: Record<string, unknown> = {}): MatronJournalClient {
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
        coordinator: jest.fn().mockResolvedValue({ convo_id: "c1", consent: true, transfer_consent: false }),
        approvalKeys: jest.fn().mockResolvedValue({ enabled: true, keys: [] }),
        ...api,
    };
    const stub = client as unknown as Record<string, unknown>;
    stub.twoFactorStatus = jest.fn().mockResolvedValue({
        enabled: true,
        enabled_at: Date.now(),
        recovery_codes_left: 8,
        required: false,
        available: true,
    });
    stub.isAdmin = jest.fn().mockResolvedValue(false);
    stub.accountEmail = jest.fn().mockResolvedValue({ email: "alice@example.com", reset_by_email: true });
    stub.listDevices = jest.fn().mockResolvedValue(DEVICES);
    return client;
}

describe("Settings rows in each look", () => {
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
        resetSettingsGroup();
        jest.spyOn(JournalApi.prototype, "notifySettings").mockResolvedValue(NOTIFY);
        jest.spyOn(JournalApi.prototype, "coordinator").mockResolvedValue({ convo_id: "c1", consent: true });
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

    const sheet = (): HTMLElement => document.querySelector<HTMLElement>('[role="dialog"].mj_SettingsSheet')!;
    const find = <T extends Element = HTMLElement>(selector: string): T | null => sheet().querySelector<T>(selector);

    /** Open Settings in a look; in the new look, open a group too (the current look shows them all). */
    async function open(look: Look, group: string, client = settingsClient()): Promise<MatronJournalClient> {
        localStorage.setItem("matron-look.settings", look);
        reloadLooks({ fresh: true });
        await act(async () => root.render(<MatronApp client={client} />));
        await act(async () => container.querySelector<HTMLButtonElement>(".mj_NavRail_settings")!.click());
        if (look === "new") {
            await act(async () => find<HTMLButtonElement>(`.mn_SetNav_item[data-group="${group}"]`)!.click());
        }
        return client;
    }

    it("routes the new frame to Settings, shows the account and saves the default model", async () => {
        window.history.replaceState(null, "", "/");
        localStorage.setItem("matron-look.shell", "new");
        localStorage.setItem("matron-look.settings", "new");
        reloadLooks({ fresh: true });
        const putDefaults = jest.fn().mockResolvedValue({ default_model: "sonnet", default_effort: null });
        const client = settingsClient({
            defaults: jest.fn().mockResolvedValue({ default_model: null, default_effort: null }),
            putDefaults,
        });
        const loadSettings = jest.spyOn(client, "loadSettings");
        const showDefaults = jest.spyOn(client, "showDefaults");
        client.openTrackerView({ view: "inbox" });
        await act(async () => root.render(<MatronApp client={client} />));
        expect(loadSettings).not.toHaveBeenCalled();
        expect(showDefaults).not.toHaveBeenCalled();
        expect(client.listDevices).not.toHaveBeenCalled();
        const rail = container.querySelector<HTMLButtonElement>(".mj_NavRail_settings")!;
        await act(async () => rail.click());
        expect(window.location.pathname).toBe("/app/settings");
        expect(loadSettings).toHaveBeenCalled();
        expect(client.listDevices).toHaveBeenCalled();
        expect(showDefaults).not.toHaveBeenCalled();
        expect(rail.getAttribute("aria-current")).toBe("page");
        expect(container.querySelector(".mj_SettingsScrim")).toBeNull();
        expect(container.querySelector(".mn_SetDone")).toBeNull();
        const rows = [
            ...container.querySelectorAll("#mj-settings-account + .mj_SettingsSheet_rows > .mj_SettingsSheet_row"),
        ];
        expect(rows.slice(0, 4).map((row) => row.textContent)).toEqual([
            "Useralice",
            "Serverchat.example",
            "Devicealice-laptop",
            "ConnectionConnected",
        ]);
        await act(async () =>
            container.querySelector<HTMLButtonElement>('.mn_SetNav_item[data-group="newChats"]')!.click(),
        );
        expect(showDefaults).toHaveBeenCalled();
        const model = container.querySelector<HTMLSelectElement>('select[data-setting="default_model"]')!;
        expect(model.value).toBe("");
        await act(async () => {
            model.value = "sonnet";
            model.dispatchEvent(new Event("change", { bubbles: true }));
        });
        expect(putDefaults).toHaveBeenCalledWith({ default_model: "sonnet" });
        await act(async () => {
            document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
            await new Promise((resolve) => setTimeout(resolve, 50));
        });
        expect(container.querySelector(".mn_SettingsScreen")).toBeNull();
        expect(window.location.pathname).toBe("/app/for-you");
    });

    describe.each<[Look, boolean]>([
        ["new", true],
        ["current", false],
    ])("in the %s look", (look, fresh) => {
        it(`Security ${fresh ? "uses" : "keeps"} its row buttons and two-factor actions`, async () => {
            // The new look holds these rows in Account, as the design does.
            await open(look, fresh ? "account" : "security");

            const email = find('[data-action="account-email"]')!;
            const password = find('[data-action="change-password"]')!;
            expect(email.textContent).toBe(fresh ? "Change" : "Change…");
            expect(password.textContent).toBe(fresh ? "Change" : "Change Password…");
            for (const button of [email, password]) {
                expect(button.classList.contains("mj_SettingsSheet_rowButton")).toBe(fresh);
                expect(button.classList.contains("mj_SettingsSheet_clear")).toBe(!fresh);
            }
            const actions = find('[data-action="two-factor-recovery"]')!.parentElement!;
            expect(actions.classList.contains("mn_SetActions")).toBe(fresh);
            expect(actions.classList.contains("mj_DevicesList_footer")).toBe(!fresh);
            expect([...actions.querySelectorAll("button")].map((button) => button.textContent)).toEqual([
                "New Recovery Codes…",
                "Change App…",
                "Turn Off…",
            ]);
            expect(
                find('[data-action="two-factor-disable"]')!.classList.contains("mj_SettingsSheet_rowButton_critical"),
            ).toBe(fresh);
        });

        it(`Devices ${fresh ? "uses" : "keeps"} its list, row buttons and footer`, async () => {
            await open(look, "devices");

            expect(find(".mj_DevicesList")!.classList.contains("mn_SetDevices")).toBe(fresh);
            const revoke = find('[data-device="2"] [data-device-action="revoke"]')!;
            expect(revoke.textContent).toBe("Revoke…");
            expect(revoke.classList.contains("mj_SettingsSheet_rowButton_critical")).toBe(fresh);
            expect(revoke.classList.contains("mj_DevicesList_revoke")).toBe(!fresh);
            expect(
                find('[data-device="2"] [data-device-action="rename"]')!.classList.contains(
                    "mj_SettingsSheet_rowButton",
                ),
            ).toBe(fresh);
            // Refresh is gone from the new look (the list loads on open); the current look keeps it.
            const refresh = find('[data-action="devices-refresh"]');
            expect(!!refresh).toBe(!fresh);
            if (refresh) expect(refresh.parentElement!.classList.contains("mj_DevicesList_footer")).toBe(true);
        });

        it(`Notifications ${fresh ? "shows the mode as segments" : "keeps the mode rows"}, with the same radios`, async () => {
            const update = jest
                .spyOn(JournalApi.prototype, "updateNotify")
                .mockResolvedValue({ ...NOTIFY, mode: "all" });
            await open(look, "notifications");

            const group = find("[data-notify-mode]")!.closest<HTMLElement>('[role="radiogroup"]')!;
            expect(group.classList.contains("mn_SetSegments")).toBe(fresh);
            expect(group.classList.contains("mj_SettingsSheet_rows")).toBe(!fresh);
            const radios = [...group.querySelectorAll<HTMLInputElement>('input[type="radio"]')];
            expect(radios.map((radio) => radio.dataset.notifyMode)).toEqual(["coordinator", "all", "custom"]);
            expect(radios[0].checked).toBe(true);
            await act(async () => radios[1].click());
            expect(update).toHaveBeenCalledTimes(1);
            const clear = find('[data-notify-override="c1"] button')!;
            expect(clear.textContent).toBe("Clear");
            expect(clear.classList.contains("mj_SettingsSheet_rowButton")).toBe(fresh);
        });

        it(`Notifications sets this device's level from ${fresh ? "segments" : "a list"}`, async () => {
            const update = jest
                .spyOn(JournalApi.prototype, "updateNotify")
                .mockResolvedValue({ ...NOTIFY, device_level: "off" });
            await open(look, "notifications");

            const control = find('[data-setting="notify-device-level"]')!;
            if (fresh) {
                expect(control.getAttribute("role")).toBe("radiogroup");
                const levels = [...control.querySelectorAll<HTMLInputElement>('input[type="radio"]')];
                expect(levels.map((radio) => radio.closest("label")!.textContent)).toEqual([
                    "All",
                    "Needs-me only",
                    "Off",
                ]);
                expect(levels[0].checked).toBe(true);
                await act(async () => levels[2].click());
            } else {
                const select = control as HTMLSelectElement;
                expect(select.tagName).toBe("SELECT");
                expect(select.value).toBe("all");
                await act(async () => {
                    select.value = "off";
                    select.dispatchEvent(new Event("change", { bubbles: true }));
                });
            }
            expect(update).toHaveBeenCalledWith(expect.objectContaining({ device_level: "off" }));
        });

        it("saves the home zone and restores it on failure", async () => {
            const patchSettings = jest.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue({
                notices: true,
                time_zone: "Asia/Tokyo",
            });
            await open(
                look,
                "coordinator",
                settingsClient({
                    settings: jest.fn().mockResolvedValue({ notices: true, time_zone: "UTC" }),
                    patchSettings,
                }),
            );
            const select = find<HTMLSelectElement>('select[data-setting="time_zone"]')!;
            expect(select.value).toBe("UTC");
            expect(sheet().textContent).toContain("Home time zone");
            expect(sheet().textContent).toContain("New routines use this. Everything else follows your device.");
            const choose = async () => {
                await act(async () => {
                    select.value = "Asia/Tokyo";
                    select.dispatchEvent(new Event("change", { bubbles: true }));
                });
            };
            await choose();
            expect(patchSettings).toHaveBeenCalledWith({ time_zone: "Asia/Tokyo" });
            expect(select.value).toBe("UTC");
            expect(sheet().textContent).toContain("offline");
            await choose();
            expect(select.value).toBe("Asia/Tokyo");
            expect(sheet().textContent).not.toContain("offline");
        });

        it("accepts a zone by name without a zone list", async () => {
            const list = Intl.supportedValuesOf;
            Object.defineProperty(Intl, "supportedValuesOf", { value: undefined, configurable: true });
            try {
                const patchSettings = jest.fn().mockResolvedValue({ notices: true, time_zone: "UTC" });
                await open(
                    look,
                    "coordinator",
                    settingsClient({
                        settings: jest.fn().mockResolvedValue({ notices: true, time_zone: null }),
                        patchSettings,
                    }),
                );
                const field = find<HTMLInputElement>('input[data-setting="time_zone"]')!;
                expect(field.value).toBe("");
                await act(async () => {
                    field.value = "+01:00";
                    field.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
                });
                expect(patchSettings).not.toHaveBeenCalled();
                await act(async () => {
                    field.value = "UTC";
                    field.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
                });
                expect(patchSettings).toHaveBeenCalledWith({ time_zone: "UTC" });
            } finally {
                Object.defineProperty(Intl, "supportedValuesOf", { value: list, configurable: true });
            }
        });

        it("clears a typed zone's error when another device saves a zone", async () => {
            const list = Intl.supportedValuesOf;
            Object.defineProperty(Intl, "supportedValuesOf", { value: undefined, configurable: true });
            try {
                const client = settingsClient({
                    settings: jest.fn().mockResolvedValue({ notices: true, time_zone: null }),
                });
                await open(look, "coordinator", client);
                const field = () => find<HTMLInputElement>('input[data-setting="time_zone"]')!;
                await act(async () => {
                    field().value = "+01:00";
                    field().dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
                });
                expect(field().getAttribute("aria-invalid")).toBe("true");
                await act(async () => {
                    await (client as unknown as { handleFrame(frame: unknown): Promise<void> }).handleFrame({
                        kind: "control",
                        op: "settings",
                        settings: { notices: true, time_zone: "Asia/Tokyo" },
                    });
                });
                expect(field().value).toBe("Asia/Tokyo");
                expect(field().getAttribute("aria-invalid")).toBe("false");
                expect(sheet().textContent).not.toContain("Enter a time zone name.");
            } finally {
                Object.defineProperty(Intl, "supportedValuesOf", { value: list, configurable: true });
            }
        });

        it("hides the home zone on an older journal", async () => {
            await open(
                look,
                "coordinator",
                settingsClient({ settings: jest.fn().mockResolvedValue({ notices: true }) }),
            );
            expect(find('[data-setting="time_zone"]')).toBeNull();
        });

        it(`Coordinator ${fresh ? "marks" : "leaves"} the approval-key notes, with the same states`, async () => {
            const lock = (): HTMLElement | null => find('[data-setting="approval-lock"]');
            const approvalKeys = jest
                .fn()
                .mockRejectedValueOnce(new JournalApiError("Server error", 500))
                .mockRejectedValueOnce(new Error("offline"))
                .mockResolvedValue({ enabled: true, keys: [{ key_id: "k", revoked_at: null }] });
            await open(look, "coordinator", settingsClient({ approvalKeys }));

            // The failure and its Retry sit in an alert of their own; the lock note's status region
            // stays mounted beside it, empty.
            const failure = find('[data-setting="approval-keys-retry"]')!.closest<HTMLElement>('[role="alert"]')!;
            expect(failure.textContent).toContain("Couldn't check approval keys.");
            expect(failure.classList.contains("mj_SettingsSheet_lockNote_retry")).toBe(true);
            expect(failure.classList.contains("mn_SetNote")).toBe(fresh);
            expect(lock()!.getAttribute("role")).toBe("status");
            expect(lock()!.textContent).toBe("");
            expect(find('button[data-setting="coordinator-consent"]')!.hasAttribute("disabled")).toBe(true);
            await act(async () => find<HTMLButtonElement>('[data-setting="approval-keys-retry"]')!.click());

            expect(lock()!.textContent).toContain("Change this on your iPhone or Mac.");
            expect(lock()!.classList.contains("mn_SetNote")).toBe(fresh);
            expect(find('button[data-setting="coordinator-consent"]')!.hasAttribute("disabled")).toBe(true);
        });

        it("Coordinator says Checking… until the key state is known", async () => {
            await open(
                look,
                "coordinator",
                settingsClient({ approvalKeys: jest.fn(() => new Promise(() => undefined)) }),
            );

            expect(find('[data-setting="approval-lock"]')!.textContent).toBe("Checking…");
            expect(find('[data-setting="approval-lock"]')!.classList.contains("mn_SetNote")).toBe(fresh);
        });
    });

    /** The label of each row in a list: its title, or its first text. */
    const labels = (list: Element): string[] =>
        [...list.children].map(
            (row) =>
                (row.querySelector(".mj_SettingsSheet_switchText > span:first-child") ?? row.querySelector("span, dt"))
                    ?.textContent ?? "",
        );
    const section = (id: string): HTMLElement => find(`section[aria-labelledby="${id}"]`)!;

    describe("the design's structure in the new look", () => {
        it("leads Account with email, password and two-factor, and leaves Security out of the list", async () => {
            await open("new", "account");

            expect(find(".mn_SetNav_item[data-group='security']")).toBeNull();
            const account = section("mj-settings-account");
            expect(account.querySelector("h3")!.textContent).toBe("Account");
            expect(labels(account.querySelector(".mj_SettingsSheet_rows")!)).toEqual([
                "Account email",
                "Change password",
                "Two-factor authentication",
                "",
                "User",
                "Server",
                "Device",
                "Connection",
            ]);
            expect(find('[data-two-factor="on"] .mn_SetValue')!.textContent).toBe("On");
            expect(account.textContent).toContain("alice@example.com");
            expect(account.textContent).toContain("https://chat.example");
        });

        it.each<[string, DeviceDTO[] | undefined]>([
            ["unnamed device", [{ ...DEVICES[0], name: undefined }, DEVICES[1]]],
            ["missing device", [DEVICES[1]]],
            ["unavailable roster", undefined],
        ])("falls back to Device <id> for %s", async (_description, devices) => {
            const client = settingsClient();
            jest.spyOn(client, "listDevices").mockImplementation(async () => {
                if (!devices) throw new JournalApiError("Not found", 404);
                return devices;
            });
            await open("new", "account", client);
            const row = [...section("mj-settings-account").querySelectorAll(".mj_SettingsSheet_row")].find(
                (row) => row.querySelector("span")?.textContent === "Device",
            );
            expect(row?.querySelector(".mn_SetValue")?.textContent).toBe("Device 1");
        });

        it("keeps Account and Security apart, with their own labels, in the current look", async () => {
            await open("current", "account");

            expect(labels(section("mj-settings-security").querySelector(".mj_SettingsSheet_rows")!)).toEqual([
                "Email address",
                "Password",
                "Two-factor sign-in",
                "",
            ]);
            expect(labels(section("mj-settings-account").querySelector("dl")!)).toEqual([
                "User",
                "Server",
                "Device",
                "Connection",
            ]);
            expect(find(".mn_SetValue")).toBeNull();
        });

        it("orders Notifications as Mode, Desktop notifications, Play sound and This device, with short labels", async () => {
            await open("new", "notifications");

            const rows = section("mj-settings-notifications").querySelector(".mj_SettingsSheet_rows")!;
            expect(labels(rows)).toEqual(["Mode", "Desktop notifications", "Play sound", "This device"]);
            expect(
                [...rows.querySelectorAll("[data-notify-mode]")].map((radio) => radio.closest("label")!.textContent),
            ).toEqual(["Coordinator", "Every session", "Custom"]);
            expect(rows.textContent).toContain("Synced across your devices");
            expect(rows.textContent).toContain("Only the Coordinator's turns and anything that needs you");
            expect(section("mj-settings-notifications").textContent).not.toContain("Notify me about");
        });

        it("keeps the current look's Notifications order and labels", async () => {
            await open("current", "notifications");

            const notifications = section("mj-settings-notifications");
            expect(labels(notifications.querySelector(".mj_SettingsSheet_rows")!)).toEqual([
                "Desktop notifications",
                "Play sound",
            ]);
            expect(notifications.textContent).toContain("Notify me about");
            expect(
                [...notifications.querySelectorAll("[data-notify-mode]")].map(
                    (radio) =>
                        radio.closest("label")!.querySelector(".mj_SettingsSheet_switchText > span")!.textContent,
                ),
            ).toEqual(["Coordinator mode", "Every session", "Custom"]);
        });

        it.each<[Look, string[]]>([
            ["new", ["Link", "Add"]],
            ["current", ["Link a Device…", "Add Agent…"]],
        ])("lists Link a Device and Add Agent in the %s look", async (look, texts) => {
            await open(look, "devices");

            const link = find('[data-action="link-device"]')!;
            const add = find('[data-action="add-agent"]')!;
            expect([link.textContent, add.textContent]).toEqual(texts);
            if (look === "new") {
                const list = find(".mn_SetDevices")!;
                expect(labels(list).slice(-2)).toEqual(["Link a Device", "Add Agent"]);
                expect(link.closest("li")!.textContent).toContain("Shows a QR code to scan");
            } else {
                expect(link.closest("li")).toBeNull();
            }
        });

        it.each<[Look, string, string]>([
            ["new", "Coordinator conversation", "Pick the conversation that hands out your work as missions"],
            ["current", "No coordinator conversation yet.", "No coordinator conversation yet."],
        ])("names the Coordinator row in the %s look", async (look, label, help) => {
            const client = settingsClient({
                coordinator: jest.fn().mockResolvedValue({ convo_id: null, consent: true, transfer_consent: false }),
            });
            await open(look, "coordinator", client);

            const row = find('[data-setting="coordinator"]')!;
            expect(row.querySelector("span")!.textContent).toContain(label);
            expect(row.textContent).toContain(help);
        });

        it.each<[Look, string[]]>([
            ["new", ["light", "dark", "system"]],
            ["current", ["system", "light", "dark"]],
        ])("orders the Appearance choices in the %s look", async (look, order) => {
            await open(look, "appearance");

            expect(
                [...sheet().querySelectorAll<HTMLElement>("[data-theme]")].map((option) => option.dataset.theme),
            ).toEqual(order);
            expect(!!find(".mn_SetAppearanceRow")).toBe(look === "new");
        });

        it.each<Look>(["new", "current"])(
            "has no Plain tool cards switch in Appearance in the %s look",
            async (look) => {
                await open(look, "appearance");

                expect(find('[data-setting="plain-tool-cards"]')).toBeNull();
                expect(sheet().textContent!.includes("Plain tool cards")).toBe(false);
            },
        );

        it.each<[Look, boolean]>([
            ["new", false],
            ["current", true],
        ])("shows Refresh in Devices in the %s look: %s, and loads the list on open", async (look, shown) => {
            const client = await open(look, "devices");

            expect(!!find('[data-action="devices-refresh"]')).toBe(shown);
            expect((client as unknown as { listDevices: jest.Mock }).listDevices).toHaveBeenCalled();
            expect(find('[data-device="2"]')).not.toBeNull();
        });
    });
});
