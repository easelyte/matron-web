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
        name: "Browser",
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

    describe.each<[Look, boolean]>([
        ["new", true],
        ["current", false],
    ])("in the %s look", (look, fresh) => {
        it(`Security ${fresh ? "uses" : "keeps"} its row buttons and two-factor actions`, async () => {
            await open(look, "security");

            const email = find('[data-action="account-email"]')!;
            const password = find('[data-action="change-password"]')!;
            expect(email.textContent).toBe("Change…");
            expect(password.textContent).toBe("Change Password…");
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
            const footer = find('[data-action="add-agent"]')!.parentElement!;
            expect(footer.classList.contains("mn_SetFooter")).toBe(fresh);
            expect(footer.classList.contains("mj_DevicesList_footer")).toBe(!fresh);
            expect(find('[data-action="devices-refresh"]')!.classList.contains("mn_SetPlain")).toBe(fresh);
        });

        it(`Notifications ${fresh ? "shows the mode as segments" : "keeps the mode rows"}, with the same radios`, async () => {
            const update = jest
                .spyOn(JournalApi.prototype, "updateNotify")
                .mockResolvedValue({ ...NOTIFY, mode: "all" });
            await open(look, "notifications");

            const group = find('[role="radiogroup"]')!;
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
                    "All of the above",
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

        it(`Coordinator ${fresh ? "marks" : "leaves"} the approval-key notes, with the same states`, async () => {
            const lock = (): HTMLElement | null => find('[data-setting="approval-lock"]');
            const approvalKeys = jest
                .fn()
                .mockRejectedValueOnce(new JournalApiError("Server error", 500))
                .mockRejectedValueOnce(new Error("offline"))
                .mockResolvedValue({ enabled: true, keys: [{ key_id: "k", revoked_at: null }] });
            await open(look, "coordinator", settingsClient({ approvalKeys }));

            expect(lock()!.textContent).toContain("Couldn't check approval keys.");
            expect(lock()!.getAttribute("role")).toBe("alert");
            expect(lock()!.classList.contains("mj_SettingsSheet_lockNote_retry")).toBe(true);
            expect(lock()!.classList.contains("mn_SetNote")).toBe(fresh);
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
});
