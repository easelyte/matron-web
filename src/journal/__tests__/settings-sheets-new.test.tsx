/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The Settings sheets (Change Password, the email address, Rename, Tag, Revoke, Link a Device,
 * Add Agent) open over the page, outside the Settings sheet. In the new Settings look they carry
 * the look themselves: data-look="new" on the scrim and the mn_DeviceSheet hook on the sheet. In
 * Link a Device places Deny before Approve in both looks.
 */

import { act } from "react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createRoot, type Root } from "react-dom/client";
import { TextEncoder as NodeTextEncoder } from "node:util";

import { favoriteStore, MatronJournalClient, pinnedStore, unreadStore } from "../client";
import { MatronApp } from "../components";
import { LINK_POLL_MS } from "../DevicesSettings";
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
    { device_id: 1, kind: "client", name: "Browser", created_at: 1, lag: 0, connected: true, is_self: true },
    { device_id: 2, kind: "agent", name: "box-a", created_at: 1, lag: 0, connected: true, is_self: false },
];

function settingsClient(): { client: MatronJournalClient; api: Record<string, jest.Mock> } {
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
    const api: Record<string, jest.Mock> = {
        devices: jest.fn(async () => ({ devices: DEVICES })),
        defaults: jest.fn(() => new Promise(() => undefined)),
        twoFactorStatus: jest.fn().mockResolvedValue({
            enabled: false,
            enabled_at: null,
            recovery_codes_left: 0,
            required: false,
            available: true,
        }),
        accountEmail: jest.fn().mockResolvedValue({ email: "alice@example.com", reset_by_email: true }),
        linkStart: jest.fn().mockResolvedValue({ link_code: "KTNM-3VQ8", expires_in: 300 }),
        linkStatus: jest.fn().mockResolvedValue({
            status: "claimed",
            device_name: "Laptop",
            requester_ip: "laptop.example.com",
            expires_in: 280,
        }),
        linkApprove: jest.fn(async () => undefined),
        linkDeny: jest.fn(async () => undefined),
    };
    (client as unknown as { api: typeof api }).api = api;
    return { client, api };
}

describe("Settings sheets in each look", () => {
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
        jest.useRealTimers();
        jest.restoreAllMocks();
    });

    async function openGroup(look: Look, group: string, client: MatronJournalClient): Promise<void> {
        localStorage.setItem("matron-look.settings", look);
        reloadLooks({ fresh: true });
        await act(async () => root.render(<MatronApp client={client} />));
        await act(async () => container.querySelector<HTMLButtonElement>(".mj_NavRail_settings")!.click());
        if (look === "new") {
            await act(async () =>
                document.querySelector<HTMLButtonElement>(`.mn_SetNav_item[data-group="${group}"]`)!.click(),
            );
        }
    }

    const sheet = (): HTMLElement => document.querySelector<HTMLElement>(".mj_DeviceSheet")!;
    const click = async (selector: string): Promise<void> =>
        act(async () => document.querySelector<HTMLButtonElement>(selector)!.click());

    describe.each<[Look, boolean]>([
        ["new", true],
        ["current", false],
    ])("in the %s look", (look, fresh) => {
        it.each<[string, string, string]>([
            ["account", '[data-action="change-password"]', "Change Password"],
            ["account", '[data-action="account-email"]', "Change Email Address"],
            ["account", '[data-action="two-factor-setup"]', "Set Up Two-Factor"],
            ["devices", '[data-device="1"] [data-device-action="revoke"]', "Sign out this device?"],
            ["devices", '[data-device="2"] [data-device-action="rename"]', "Rename device"],
            ["devices", '[data-device="2"] [data-device-action="tag"]', "Tag character"],
            ["devices", '[data-device="2"] [data-device-action="revoke"]', "Revoke “box-a”?"],
            ["devices", '[data-action="add-agent"]', "Add Agent"],
            ["devices", '[data-action="link-device"]', "Link a Device"],
        ])(`opens the %s sheet from %s ${fresh ? "in" : "outside"} the new look`, async (group, opener, title) => {
            const { client } = settingsClient();
            await openGroup(look, fresh || group !== "account" ? group : "security", client);
            document.querySelector<HTMLButtonElement>(opener)!.focus();
            await click(opener);

            expect(sheet().querySelector("h2, .mj_UploadConfirm_title")!.textContent).toBe(title);
            const scrim = sheet().closest(".mj_DeviceSheet_scrim")!;
            // Outside the Settings sheet, in <body>.
            expect(scrim.closest(".mj_SettingsSheet")).toBeNull();
            expect(scrim.getAttribute("data-look")).toBe(fresh ? "new" : null);
            expect(sheet().classList.contains("mn_DeviceSheet")).toBe(fresh);
            const actions = [...sheet().querySelectorAll<HTMLButtonElement>(".mj_UploadConfirm_actions button")];
            const primary = actions.find((button) =>
                button.matches(".mj_UploadConfirm_send, .mj_DeviceSheet_destructive"),
            );
            const cancel = actions.find((button) => button.textContent === "Cancel");
            if (primary && cancel && !["Add Agent", "Link a Device"].includes(title)) {
                expect(actions.indexOf(cancel)).toBeLessThan(actions.indexOf(primary));
            }
            expect(Boolean(sheet().querySelector('[aria-label="Close"]'))).toBe(!fresh);
            // Without a head X, a visible Cancel or Close is the way out.
            if (fresh)
                expect(actions.some((button) => ["Cancel", "Close"].includes(button.textContent ?? ""))).toBe(true);
            const first = sheet().querySelector("[data-autofocus]");
            if (first) expect(document.activeElement).toBe(first);
            await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })));
            expect(sheet()).toBeNull();
            expect(document.activeElement).toBe(document.querySelector(opener));
        });

        it("puts Deny before Approve when a device asks to link", async () => {
            jest.useFakeTimers();
            const { client, api } = settingsClient();
            await openGroup(look, "devices", client);
            await click('[data-action="link-device"]');
            await act(async () => {
                await jest.advanceTimersByTimeAsync(LINK_POLL_MS);
            });

            const answers = [...sheet().querySelectorAll<HTMLButtonElement>(".mj_LinkDeviceSheet_decide button")];
            expect(answers.map((button) => button.textContent)).toEqual(["Deny", "Approve"]);
            await act(async () => answers.find((button) => button.textContent === "Approve")!.click());
            expect(api.linkApprove).toHaveBeenCalledWith("KTNM-3VQ8");
        });
    });
});

it("uses the shared sheet title and outlined destructive styling in the new look", () => {
    const css = readFileSync(resolve(__dirname, "../new/settings/sheets.pcss"), "utf8");
    const shared = readFileSync(resolve(__dirname, "../new/primitives/primitives.pcss"), "utf8");
    expect(shared).toMatch(/\.mn_DeviceSheet \.mj_UploadConfirm_title,[\s\S]*?font-size: var\(--matron-type-bar\)/);
    expect(shared).toMatch(
        /@media \(width < 600px\) \{[\s\S]*?\.mn_DeviceSheet \.mj_UploadConfirm_title,[\s\S]*?font-size: var\(--matron-type-row-title\)/,
    );
    expect(css).toMatch(
        /button\.mj_DeviceSheet_destructive:hover:not\(:disabled\) \{[^}]*border-color: var\(--matron-status-failed\);[^}]*background: var\(--matron-surface-card\);[^}]*color: var\(--matron-status-failed\)/,
    );
});
