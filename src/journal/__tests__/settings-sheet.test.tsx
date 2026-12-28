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
import { getSnapshot, setTheme } from "../theme";
import type { ClientState, Conversation, DeviceDTO, ServerFrame, Session, UserDefaults } from "../types";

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

/** GET /2fa or /account/email on an older journal: Security shows only Password. */
const olderJournal = (): jest.Mock => jest.fn().mockRejectedValue(new JournalApiError("Not found", 404, "not_found"));

function signedInClient(): MatronJournalClient {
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
    return client;
}

describe("Settings sheet (Mac grouped form)", () => {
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
        reloadLooks({ fresh: true });
        setTheme(null);
        container = document.createElement("div");
        document.body.append(container);
        root = createRoot(container);
    });

    afterEach(async () => {
        await act(async () => root.unmount());
        container.remove();
        jest.restoreAllMocks();
    });

    async function openSettings(client = signedInClient()): Promise<MatronJournalClient> {
        await act(async () => root.render(<MatronApp client={client} />));
        await act(async () => container.querySelector<HTMLButtonElement>(".mj_NavRail_settings")!.click());
        return client;
    }

    const sheet = (): HTMLElement | null => document.querySelector<HTMLElement>('[role="dialog"].mj_SettingsSheet');

    it("persists the pin successor offer preference", async () => {
        const client = signedInClient();
        (client as unknown as { state: ClientState }).state = {
            ...client.getSnapshot(),
            journalPins: [
                {
                    convo_id: "c1",
                    label: "Pinned chat",
                    emoji: "",
                    position: 0,
                    device_id: 7,
                    created_at: 1,
                    updated_at: 1,
                    successor: { convo_id: "c2", title: "New chat", created_at: 2 },
                },
            ],
        };
        const dismiss = jest.spyOn(client, "dismissPinSuccessor").mockResolvedValue();
        await openSettings(client);
        const hint = (): Element | null => container.querySelector(".mj_PinSuccessor");
        const toggle = (): HTMLButtonElement =>
            sheet()!.querySelector<HTMLButtonElement>('[data-setting="pin-successor-hint"]')!;
        expect(toggle().getAttribute("aria-checked")).toBe("false");
        expect(hint()).toBeNull();
        await act(async () => toggle().click());
        expect(toggle().getAttribute("aria-checked")).toBe("true");
        expect(hint()).not.toBeNull();
        expect(dismiss).not.toHaveBeenCalled();
        expect(localStorage.getItem("matron.pinSuccessorHint:https%3A%2F%2Fchat.example:2")).toBe("true");
        await act(async () => toggle().click());
        expect(toggle().getAttribute("aria-checked")).toBe("false");
    });

    it("opens a labelled dialog with Account, Appearance and Sign out", async () => {
        await openSettings();
        const dialog = sheet()!;
        expect(dialog).not.toBeNull();
        expect(dialog.getAttribute("aria-modal")).toBe("true");
        expect(dialog.querySelector("h2")?.textContent).toBe("Settings");
        const text = dialog.textContent ?? "";
        expect(text).toContain("alice");
        expect(text).toContain("https://chat.example");
        expect(text).toContain("85");
        expect([...dialog.querySelectorAll(".mj_SettingsSheet_groupTitle")].map((el) => el.textContent)).toEqual([
            "Account",
            "Appearance",
            "Security",
            "Devices",
            "People",
            "Notifications",
            "Display mode",
            "New chats",
        ]);
        expect(dialog.querySelector('button[data-action="sign-out"]')?.textContent).toBe("Sign out");
    });

    it("sets the theme from the Appearance segmented control", async () => {
        await openSettings();
        const option = (value: string): HTMLButtonElement =>
            sheet()!.querySelector<HTMLButtonElement>(`.mj_SettingsSheet_appearance button[data-theme="${value}"]`)!;
        expect(option("system").getAttribute("aria-pressed")).toBe("true");
        await act(async () => option("dark").click());
        expect(getSnapshot()).toBe("dark");
        expect(option("dark").getAttribute("aria-pressed")).toBe("true");
        await act(async () => option("system").click());
        expect(getSnapshot()).toBeNull();
    });

    it("has no Plain tool cards switch", async () => {
        await openSettings();
        expect(sheet()!.querySelector('[data-setting="plain-tool-cards"]')).toBeNull();
    });

    it("does not offer a look switch in Appearance", async () => {
        await openSettings();
        expect(sheet()!.querySelector('[data-setting="old-look"]')).toBeNull();
        expect(sheet()!.querySelectorAll('[data-setting^="look-"]')).toHaveLength(0);
        expect(sheet()!.textContent).not.toContain("Use the old look");
    });

    it("signs out from the sheet and closes on Escape", async () => {
        const client = signedInClient();
        const logout = jest.spyOn(client, "logout").mockResolvedValue(undefined);
        await openSettings(client);
        await act(async () => sheet()!.querySelector<HTMLButtonElement>('button[data-action="sign-out"]')!.click());
        expect(logout).toHaveBeenCalled();
        await act(async () => root.unmount());
        root = createRoot(container);
        await openSettings();
        await act(async () => {
            document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        });
        expect(sheet()).toBeNull();
    });

    it("closes on Escape without also leaving a subagent conversation", async () => {
        const client = signedInClient();
        const internals = client as unknown as { state: ClientState };
        internals.state = {
            ...internals.state,
            conversations: [CONVERSATION, { ...CONVERSATION, id: "s1", title: "child", parent_convo_id: "c1" }],
            selectedConversationId: "s1",
        };
        const select = jest.spyOn(client, "selectConversation").mockResolvedValue(undefined);
        await openSettings(client);
        await act(async () => {
            document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
        });
        expect(sheet()).toBeNull();
        expect(select).not.toHaveBeenCalled();
    });

    it("traps Tab inside the sheet", async () => {
        await openSettings();
        const buttons = [...sheet()!.querySelectorAll<HTMLButtonElement>("button")];
        buttons[buttons.length - 1].focus();
        await act(async () => {
            document.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }));
        });
        expect(document.activeElement).toBe(buttons[0]);
    });

    it("wraps Shift+Tab from the dialog itself (where focus lands on open) to the last button", async () => {
        await openSettings();
        expect(document.activeElement).toBe(sheet());
        const buttons = [...sheet()!.querySelectorAll<HTMLButtonElement>("button")];
        await act(async () => {
            document.dispatchEvent(
                new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true, cancelable: true }),
            );
        });
        expect(document.activeElement).toBe(buttons[buttons.length - 1]);
    });

    it("closes when signing out so a second press cannot start another logout", async () => {
        const client = signedInClient();
        const logout = jest.spyOn(client, "logout").mockReturnValue(new Promise(() => undefined));
        await openSettings(client);
        await act(async () => sheet()!.querySelector<HTMLButtonElement>('button[data-action="sign-out"]')!.click());
        expect(sheet()).toBeNull();
        expect(logout).toHaveBeenCalledTimes(1);
    });

    it("names the connection state on the Settings button", async () => {
        await act(async () => root.render(<MatronApp client={signedInClient()} />));
        expect(container.querySelector(".mj_NavRail_settings")?.getAttribute("aria-label")).toBe("Settings, connected");
    });

    it("keeps only settings in the rail foot, with the connection dot on it", async () => {
        await act(async () => root.render(<MatronApp client={signedInClient()} />));
        const footer = container.querySelector('[data-testid="nav-rail"] .mj_NavRail_footer')!;
        expect(footer.querySelectorAll("button").length).toBe(1);
        expect(footer.querySelector(".mj_NavRail_settings .mj_NavRail_status_online")).not.toBeNull();
    });

    describe("For you: the notices switch", () => {
        type Api = {
            settings: jest.Mock;
            patchSettings: jest.Mock;
            coordinator: jest.Mock;
            twoFactorStatus: jest.Mock;
            accountEmail: jest.Mock;
        };
        const withApi = (api: Partial<Api>): MatronJournalClient => {
            const client = signedInClient();
            (client as unknown as { api: Partial<Api> }).api = {
                twoFactorStatus: olderJournal(),
                accountEmail: olderJournal(),
                ...api,
            };
            return client;
        };
        const toggle = (): HTMLButtonElement | null =>
            sheet()?.querySelector<HTMLButtonElement>('button[role="switch"][data-setting="notices"]') ?? null;

        it("loads the setting on open and shows the switch with its help text", async () => {
            const settings = jest.fn().mockResolvedValue({ notices: true });
            await openSettings(withApi({ settings }));
            expect(settings).toHaveBeenCalledTimes(1);
            expect(toggle()?.getAttribute("aria-checked")).toBe("true");
            const text = sheet()!.textContent ?? "";
            expect(text).toContain("Send things I need to read to For you");
            expect(text).toContain(
                "Agents file things you should read as items with a Seen button, instead of leaving them in chat.",
            );
        });

        it("saves the home zone and rolls it back on failure", async () => {
            const patchSettings = jest.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue({
                notices: true,
                time_zone: "Asia/Tokyo",
            });
            await openSettings(
                withApi({
                    settings: jest.fn().mockResolvedValue({ notices: true, time_zone: "UTC" }),
                    patchSettings,
                }),
            );
            const select = sheet()!.querySelector<HTMLSelectElement>('select[data-setting="time_zone"]')!;
            expect(select.value).toBe("UTC");
            expect(sheet()!.textContent).toContain("Home time zone");
            const choose = async () => {
                await act(async () => {
                    select.value = "Asia/Tokyo";
                    select.dispatchEvent(new Event("change", { bubbles: true }));
                });
            };
            await choose();
            expect(patchSettings).toHaveBeenCalledWith({ time_zone: "Asia/Tokyo" });
            expect(select.value).toBe("UTC");
            expect(sheet()!.textContent).toContain("offline");
            await choose();
            expect(select.value).toBe("Asia/Tokyo");
            expect(sheet()!.textContent).not.toContain("offline");
        });

        it("accepts a zone by name without a zone list", async () => {
            const list = Intl.supportedValuesOf;
            Object.defineProperty(Intl, "supportedValuesOf", { value: undefined, configurable: true });
            try {
                const patchSettings = jest.fn().mockResolvedValue({ notices: true, time_zone: "UTC" });
                await openSettings(
                    withApi({
                        settings: jest.fn().mockResolvedValue({ notices: true, time_zone: null }),
                        patchSettings,
                    }),
                );
                const field = sheet()!.querySelector<HTMLInputElement>('input[data-setting="time_zone"]')!;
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
                const client = withApi({ settings: jest.fn().mockResolvedValue({ notices: true, time_zone: null }) });
                await openSettings(client);
                const field = () => sheet()!.querySelector<HTMLInputElement>('input[data-setting="time_zone"]')!;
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
                expect(sheet()!.textContent).not.toContain("Enter a time zone name.");
            } finally {
                Object.defineProperty(Intl, "supportedValuesOf", { value: list, configurable: true });
            }
        });

        it("hides the home zone on an older journal", async () => {
            await openSettings(withApi({ settings: jest.fn().mockResolvedValue({ notices: true }) }));
            expect(sheet()!.querySelector('[data-setting="time_zone"]')).toBeNull();
        });

        it("saves a flip with PATCH /settings", async () => {
            const patchSettings = jest.fn().mockResolvedValue({ notices: false });
            await openSettings(withApi({ settings: jest.fn().mockResolvedValue({ notices: true }), patchSettings }));
            await act(async () => toggle()!.click());
            expect(patchSettings).toHaveBeenCalledWith({ notices: false });
            expect(toggle()?.getAttribute("aria-checked")).toBe("false");
        });

        it("follows a settings frame from another device while open", async () => {
            const client = withApi({ settings: jest.fn().mockResolvedValue({ notices: true }) });
            await openSettings(client);
            await act(async () => {
                await (client as unknown as { handleFrame(frame: unknown): Promise<void> }).handleFrame({
                    kind: "control",
                    op: "settings",
                    settings: { notices: false },
                });
            });
            expect(toggle()?.getAttribute("aria-checked")).toBe("false");
        });

        it("hides the switch when the journal has no /settings (404)", async () => {
            const { JournalApiError } = await import("../api");
            const client = withApi({ settings: jest.fn().mockRejectedValue(new JournalApiError("Not found", 404)) });
            // Even a value from hello_ok gives way to the 404.
            (client as unknown as { state: ClientState }).state.userSettings = { notices: true };
            await openSettings(client);
            expect(toggle()).toBeNull();
            // No For you section.
            const titles = [...sheet()!.querySelectorAll(".mj_SettingsSheet_groupTitle")].map((h) => h.textContent);
            expect(titles).not.toContain("For you");
        });

        it("shows the auto-archive choice when the journal has it, and saves a change", async () => {
            const select = (): HTMLSelectElement | null =>
                sheet()?.querySelector<HTMLSelectElement>('select[data-setting="auto_archive_days"]') ?? null;
            const patchSettings = jest.fn().mockResolvedValue({ notices: true, auto_archive_days: 90 });
            await openSettings(
                withApi({
                    settings: jest.fn().mockResolvedValue({ notices: true, auto_archive_days: 30 }),
                    patchSettings,
                }),
            );
            expect(select()?.value).toBe("30");
            expect([...select()!.options].map((o) => o.text)).toEqual([
                "Off",
                "After 14 days",
                "After 30 days",
                "After 90 days",
            ]);
            await act(async () => {
                select()!.value = "90";
                select()!.dispatchEvent(new Event("change", { bubbles: true }));
            });
            expect(patchSettings).toHaveBeenCalledWith({ auto_archive_days: 90 });
            expect(select()?.value).toBe("90");
        });

        it("keeps the auto-archive choice when a settings frame carries only notices", async () => {
            const client = withApi({ settings: jest.fn().mockResolvedValue({ notices: true, auto_archive_days: 30 }) });
            await openSettings(client);
            await act(async () => {
                await (client as unknown as { handleFrame(frame: unknown): Promise<void> }).handleFrame({
                    kind: "control",
                    op: "settings",
                    settings: { notices: false },
                });
            });
            expect(sheet()?.querySelector<HTMLSelectElement>('select[data-setting="auto_archive_days"]')?.value).toBe(
                "30",
            );
        });

        describe("Display mode", () => {
            const radio = (value: string): HTMLInputElement | null =>
                sheet()?.querySelector<HTMLInputElement>(`input[data-setting="display-mode"][value="${value}"]`) ??
                null;
            const checked = (): string[] =>
                [...sheet()!.querySelectorAll<HTMLInputElement>('input[data-setting="display-mode"]')]
                    .filter((input) => input.checked)
                    .map((input) => input.value);

            it("offers the three modes with their descriptions, Quiet when the journal sends none", async () => {
                await openSettings(withApi({ settings: jest.fn().mockResolvedValue({ notices: true }) }));
                expect(
                    [...sheet()!.querySelectorAll<HTMLInputElement>('input[data-setting="display-mode"]')].map(
                        (input) => input.value,
                    ),
                ).toEqual(["quiet", "standard", "developer"]);
                expect(checked()).toEqual(["quiet"]);
                const text = sheet()!.textContent ?? "";
                expect(text).toContain("Answers only. Tool steps and system lines stay folded away.");
                expect(text).toContain("Answers, with a short line for what the agent did.");
                expect(text).toContain("Everything: tool steps, system events and raw details.");
                expect(sheet()!.querySelector('[data-setting="developer-view"]')).toBeNull();
            });

            it("reads an unknown mode as Quiet", async () => {
                await openSettings(
                    withApi({ settings: jest.fn().mockResolvedValue({ notices: true, display_mode: "loud" }) }),
                );
                expect(checked()).toEqual(["quiet"]);
            });

            it("shows the pick at once and saves it with PATCH /settings", async () => {
                let release!: (value: unknown) => void;
                const patchSettings = jest.fn(() => new Promise((resolve) => (release = resolve)));
                await openSettings(
                    withApi({
                        settings: jest.fn().mockResolvedValue({ notices: true, display_mode: "quiet" }),
                        patchSettings,
                    }),
                );
                await act(async () => radio("developer")!.click());
                expect(patchSettings).toHaveBeenCalledWith({ display_mode: "developer" });
                expect(checked()).toEqual(["developer"]);
                await act(async () => release({ notices: true, display_mode: "developer" }));
                expect(checked()).toEqual(["developer"]);
            });

            it("puts the old mode back and says why when the save fails", async () => {
                const patchSettings = jest.fn().mockRejectedValue(new Error("offline"));
                await openSettings(
                    withApi({
                        settings: jest.fn().mockResolvedValue({ notices: true, display_mode: "standard" }),
                        patchSettings,
                    }),
                );
                await act(async () => radio("developer")!.click());
                expect(checked()).toEqual(["standard"]);
                const group = sheet()!.querySelector('section[aria-labelledby="mj-settings-display-mode"]')!;
                expect(group.querySelector('[role="alert"]')?.textContent).toContain("offline");
                // The For you switch keeps its own error line.
                expect(
                    sheet()!.querySelector('section[aria-labelledby="mj-settings-foryou"] [role="alert"]'),
                ).toBeNull();
            });
        });

        it("sends auto-archive picks in order and shows a failure in the Archive group", async () => {
            const sent: number[] = [];
            let release!: () => void;
            const patchSettings = jest.fn(async (body: { auto_archive_days: number }) => {
                sent.push(body.auto_archive_days);
                if (sent.length === 1) await new Promise<void>((resolve) => (release = resolve));
                if (body.auto_archive_days === 90) throw new Error("offline");
                return { notices: true, auto_archive_days: body.auto_archive_days };
            });
            await openSettings(
                withApi({
                    settings: jest.fn().mockResolvedValue({ notices: true, auto_archive_days: 30 }),
                    patchSettings,
                }),
            );
            const select = (): HTMLSelectElement =>
                sheet()!.querySelector<HTMLSelectElement>('select[data-setting="auto_archive_days"]')!;
            await act(async () => {
                select().value = "14";
                select().dispatchEvent(new Event("change", { bubbles: true }));
                select().value = "90";
                select().dispatchEvent(new Event("change", { bubbles: true }));
            });
            expect(sent).toEqual([14]);
            await act(async () => {
                release();
                await new Promise((resolve) => setTimeout(resolve, 0));
            });
            expect(sent).toEqual([14, 90]);
            const group = sheet()!.querySelector('section[aria-labelledby="mj-settings-archive"]')!;
            expect(group.textContent).toContain("Couldn't save: offline");
            expect(select().value).toBe("14");
            expect(sheet()!.querySelector('section[aria-labelledby="mj-settings-foryou"]')!.textContent).not.toContain(
                "Couldn't save",
            );
        });

        const select = (): HTMLSelectElement =>
            sheet()!.querySelector<HTMLSelectElement>('select[data-setting="auto_archive_days"]')!;
        const pick = (value: string): void => {
            select().value = value;
            select().dispatchEvent(new Event("change", { bubbles: true }));
        };
        const frame = (client: MatronJournalClient, settings: unknown): Promise<void> =>
            (client as unknown as { handleFrame(frame: unknown): Promise<void> }).handleFrame({
                kind: "control",
                op: "settings",
                settings,
            });

        it("puts a refused pick back even when a notices-only frame came in meanwhile", async () => {
            let fail!: (e: Error) => void;
            const patchSettings = jest.fn(() => new Promise((_resolve, reject) => (fail = reject)));
            const client = withApi({
                settings: jest.fn().mockResolvedValue({ notices: true, auto_archive_days: 30 }),
                patchSettings,
            });
            await openSettings(client);
            await act(async () => pick("90"));
            await act(async () => frame(client, { notices: false }));
            expect(select().value).toBe("90");
            await act(async () => {
                fail(new Error("offline"));
                await new Promise((resolve) => setTimeout(resolve, 0));
            });
            expect(select().value).toBe("30");
            expect(sheet()!.querySelector('section[aria-labelledby="mj-settings-archive"]')!.textContent).toContain(
                "Couldn't save: offline",
            );
        });

        it("a failed save goes back to a newer frame's value, not an older save's answer", async () => {
            const answers: Array<{ resolve: (v: unknown) => void; reject: (e: Error) => void }> = [];
            const patchSettings = jest.fn(() => new Promise((resolve, reject) => answers.push({ resolve, reject })));
            const client = withApi({
                settings: jest.fn().mockResolvedValue({ notices: true, auto_archive_days: 30 }),
                patchSettings,
            });
            await openSettings(client);
            await act(async () => pick("14"));
            await act(async () => frame(client, { notices: true, auto_archive_days: 0 }));
            await act(async () => pick("90"));
            await act(async () => {
                answers[0].resolve({ notices: true, auto_archive_days: 14 });
                await new Promise((resolve) => setTimeout(resolve, 0));
            });
            await act(async () => {
                answers[1].reject(new Error("offline"));
                await new Promise((resolve) => setTimeout(resolve, 0));
            });
            expect(select().value).toBe("0");
        });

        describe("Coordinator spawn auto-approval", () => {
            const spawnToggle = (): HTMLButtonElement | null =>
                sheet()?.querySelector('button[data-setting="auto_approve_coordinator_spawns"]') ?? null;
            const consent = (on: boolean): jest.Mock => jest.fn().mockResolvedValue({ convo_id: "c9", consent: on });
            const reported = (): jest.Mock =>
                jest.fn().mockResolvedValue({ notices: true, auto_approve_coordinator_spawns: false });

            it("shows the switch off in the Coordinator group, and saves both directions with the exact key", async () => {
                const patchSettings = jest.fn().mockImplementation(async (patch) => ({ notices: true, ...patch }));
                await openSettings(withApi({ settings: reported(), coordinator: consent(true), patchSettings }));
                expect(spawnToggle()?.getAttribute("aria-checked")).toBe("false");
                expect(spawnToggle()?.closest("section")?.textContent).toContain("Coordinator");
                expect(sheet()!.textContent).toContain("Auto-approve spawns and chat invites I ask for");
                await act(async () => spawnToggle()!.click());
                // Turning a switch on carries a signal, so sign-out can call the request off.
                expect(patchSettings).toHaveBeenLastCalledWith(
                    { auto_approve_coordinator_spawns: true },
                    expect.any(AbortSignal),
                );
                expect(spawnToggle()?.getAttribute("aria-checked")).toBe("true");
                await act(async () => spawnToggle()!.click());
                expect(patchSettings).toHaveBeenLastCalledWith({ auto_approve_coordinator_spawns: false });
                expect(spawnToggle()?.getAttribute("aria-checked")).toBe("false");
            });

            it("is disabled while the Coordinator may not approve chats and spawns", async () => {
                await openSettings(withApi({ settings: reported(), coordinator: consent(false) }));
                expect(spawnToggle()?.disabled).toBe(true);
            });

            it("rolls back a failed save and says so", async () => {
                await openSettings(
                    withApi({
                        settings: reported(),
                        coordinator: consent(true),
                        patchSettings: jest.fn().mockRejectedValue(new Error("offline")),
                    }),
                );
                await act(async () => spawnToggle()!.click());
                expect(spawnToggle()?.getAttribute("aria-checked")).toBe("false");
                expect(sheet()!.textContent).toContain("Couldn't save: offline");
            });

            it("is hidden when the journal does not report the setting", async () => {
                await openSettings(
                    withApi({ settings: jest.fn().mockResolvedValue({ notices: true }), coordinator: consent(true) }),
                );
                expect(spawnToggle()).toBeNull();
                expect(sheet()!.textContent).not.toContain("Auto-approve spawns");
            });
        });

        it("hides the auto-archive choice on a journal without it", async () => {
            await openSettings(withApi({ settings: jest.fn().mockResolvedValue({ notices: true }) }));
            expect(sheet()?.querySelector('select[data-setting="auto_archive_days"]')).toBeNull();
        });
    });
});

describe("Settings sheet: Coordinator consent approval", () => {
    let root: Root;
    let container: HTMLDivElement;

    type CoordinatorApi = {
        coordinator: jest.Mock;
        putCoordinatorConsent: jest.Mock;
        putCoordinatorTransferConsent: jest.Mock;
        putCoordinatorOwnBoxTransfers: jest.Mock;
        approvalKeys: jest.Mock;
    };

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
        container = document.createElement("div");
        document.body.append(container);
        root = createRoot(container);
    });

    afterEach(async () => {
        await act(async () => root.unmount());
        container.remove();
    });

    function withApi(api: Partial<CoordinatorApi>): MatronJournalClient {
        const client = signedInClient();
        (
            client as unknown as {
                api: Partial<CoordinatorApi> & { twoFactorStatus: jest.Mock; accountEmail: jest.Mock };
            }
        ).api = {
            twoFactorStatus: olderJournal(),
            accountEmail: olderJournal(),
            // An account without approval keys, unless a test says otherwise.
            approvalKeys: jest
                .fn()
                .mockResolvedValue({ enabled: true, journal: "chat.example", keys: [], requests: [] }),
            ...api,
        };
        return client;
    }

    async function openSettings(client: MatronJournalClient): Promise<void> {
        await act(async () => root.render(<MatronApp client={client} />));
        await act(async () => container.querySelector<HTMLButtonElement>(".mj_NavRail_settings")!.click());
    }

    const toggle = (): HTMLButtonElement | null =>
        document.querySelector<HTMLButtonElement>('.mj_SettingsSheet button[data-setting="coordinator-consent"]');

    it("loads the switch with GET /coordinator and shows it under Coordinator", async () => {
        const coordinator = jest.fn().mockResolvedValue({ convo_id: "c9", consent: true });
        await openSettings(withApi({ coordinator }));

        expect(coordinator).toHaveBeenCalled();
        expect(toggle()?.getAttribute("aria-checked")).toBe("true");
        expect(toggle()?.getAttribute("role")).toBe("switch");
        const group = toggle()!.closest("section")!;
        expect(group.querySelector(".mj_SettingsSheet_groupTitle")?.textContent).toBe("Coordinator");
        expect(group.textContent).toContain("Let the Coordinator approve chats and spawns");
    });

    it("saves a flip with PUT /coordinator {consent}", async () => {
        const putCoordinatorConsent = jest.fn().mockResolvedValue({ convo_id: "c9", consent: false });
        await openSettings(
            withApi({
                coordinator: jest.fn().mockResolvedValue({ convo_id: "c9", consent: true }),
                putCoordinatorConsent,
            }),
        );

        await act(async () => toggle()!.click());
        expect(putCoordinatorConsent).toHaveBeenCalledWith(false);
        expect(toggle()?.getAttribute("aria-checked")).toBe("false");
    });

    it("moves at once, and puts the switch back with an error when the write fails", async () => {
        let reject!: (error: unknown) => void;
        const putCoordinatorConsent = jest.fn().mockReturnValue(new Promise((_, fail) => (reject = fail)));
        await openSettings(
            withApi({
                coordinator: jest.fn().mockResolvedValue({ convo_id: null, consent: true }),
                putCoordinatorConsent,
            }),
        );

        await act(async () => toggle()!.click());
        expect(toggle()?.getAttribute("aria-checked")).toBe("false");

        await act(async () => reject(new JournalApiError("The journal refused the change.", 500)));
        expect(toggle()?.getAttribute("aria-checked")).toBe("true");
        expect(toggle()!.closest("section")!.querySelector('[role="alert"]')?.textContent).toBe(
            "Couldn't save: The journal refused the change.",
        );
    });

    it("sends taps one at a time, so the journal ends on the last one", async () => {
        const answers: Array<(body: unknown) => void> = [];
        const putCoordinatorConsent = jest.fn(() => new Promise((resolve) => answers.push(resolve)));
        await openSettings(
            withApi({
                coordinator: jest.fn().mockResolvedValue({ convo_id: null, consent: true }),
                putCoordinatorConsent,
            }),
        );

        await act(async () => toggle()!.click());
        await act(async () => toggle()!.click());
        expect(putCoordinatorConsent).toHaveBeenCalledTimes(1);
        expect(toggle()?.getAttribute("aria-checked")).toBe("true");

        await act(async () => answers[0]({ convo_id: null, consent: false }));
        // The first answer is not the latest tap's: the switch stays where the user left it.
        expect(toggle()?.getAttribute("aria-checked")).toBe("true");
        expect(putCoordinatorConsent).toHaveBeenLastCalledWith(true, expect.any(AbortSignal));
        await act(async () => answers[1]({ convo_id: null, consent: true }));
        expect(toggle()?.getAttribute("aria-checked")).toBe("true");
    });

    it("hides the switch on a journal that returns no consent", async () => {
        await openSettings(withApi({ coordinator: jest.fn().mockResolvedValue({ convo_id: "c9" }) }));

        expect(toggle()).toBeNull();
        expect(document.querySelector(".mj_SettingsSheet")?.textContent).not.toContain("Let the Coordinator approve");
    });

    const transferToggle = (): HTMLButtonElement | null =>
        document.querySelector<HTMLButtonElement>(
            '.mj_SettingsSheet button[data-setting="coordinator-transfer-consent"]',
        );

    it("shows the file-transfer switch right under the consent switch, from the same GET", async () => {
        const coordinator = jest.fn().mockResolvedValue({ convo_id: "c9", consent: true, transfer_consent: false });
        await openSettings(withApi({ coordinator }));

        expect(coordinator).toHaveBeenCalledTimes(1);
        expect(transferToggle()?.getAttribute("role")).toBe("switch");
        expect(transferToggle()?.getAttribute("aria-checked")).toBe("false");
        const row = transferToggle()!.closest(".mj_SettingsSheet_row")!;
        expect(row.previousElementSibling).toBe(toggle()!.closest(".mj_SettingsSheet_row"));
        expect(row.textContent).toContain("Let the Coordinator approve file transfers");
        expect(row.textContent).toContain(
            "Files it had another session send. Flagged files, user-only boxes and its own sends stay yours.",
        );
    });

    it("saves a transfer flip with PUT {transfer_consent} only, leaving the other switch alone", async () => {
        const putCoordinatorConsent = jest.fn();
        const putCoordinatorTransferConsent = jest
            .fn()
            .mockResolvedValue({ convo_id: "c9", consent: true, transfer_consent: true });
        await openSettings(
            withApi({
                coordinator: jest.fn().mockResolvedValue({ convo_id: "c9", consent: true, transfer_consent: false }),
                putCoordinatorConsent,
                putCoordinatorTransferConsent,
            }),
        );

        await act(async () => transferToggle()!.click());
        expect(putCoordinatorTransferConsent).toHaveBeenCalledWith(true, expect.any(AbortSignal));
        expect(putCoordinatorConsent).not.toHaveBeenCalled();
        expect(transferToggle()?.getAttribute("aria-checked")).toBe("true");
        expect(toggle()?.getAttribute("aria-checked")).toBe("true");
    });

    it("puts the transfer switch back with an error when its write fails", async () => {
        const putCoordinatorTransferConsent = jest
            .fn()
            .mockRejectedValue(new JournalApiError("The journal refused the change.", 400));
        await openSettings(
            withApi({
                coordinator: jest.fn().mockResolvedValue({ convo_id: null, consent: true, transfer_consent: false }),
                putCoordinatorTransferConsent,
            }),
        );

        await act(async () => transferToggle()!.click());
        expect(transferToggle()?.getAttribute("aria-checked")).toBe("false");
        expect(transferToggle()!.closest("section")!.querySelector('[role="alert"]')?.textContent).toBe(
            "Couldn't save: The journal refused the change.",
        );
    });

    const ownBoxToggle = (): HTMLButtonElement | null =>
        document.querySelector<HTMLButtonElement>(
            '.mj_SettingsSheet button[data-setting="coordinator-own-box-transfers"]',
        );

    it("shows the own-box transfer switch, off by default, right under the transfer switch", async () => {
        await openSettings(
            withApi({
                coordinator: jest.fn().mockResolvedValue({
                    convo_id: "c9",
                    consent: true,
                    transfer_consent: false,
                    own_box_transfers: false,
                }),
            }),
        );

        expect(ownBoxToggle()?.getAttribute("role")).toBe("switch");
        expect(ownBoxToggle()?.getAttribute("aria-checked")).toBe("false");
        const row = ownBoxToggle()!.closest(".mj_SettingsSheet_row")!;
        expect(row.previousElementSibling).toBe(transferToggle()!.closest(".mj_SettingsSheet_row"));
        expect(row.textContent).toContain("Let the Coordinator approve file transfers between my own boxes");
        expect(row.textContent).toContain("including ones the Coordinator sends itself");
    });

    it("saves an own-box flip with PUT {own_box_transfers} only", async () => {
        const putCoordinatorConsent = jest.fn();
        const putCoordinatorTransferConsent = jest.fn();
        const putCoordinatorOwnBoxTransfers = jest.fn().mockResolvedValue({
            convo_id: "c9",
            consent: true,
            transfer_consent: false,
            own_box_transfers: true,
        });
        await openSettings(
            withApi({
                coordinator: jest.fn().mockResolvedValue({
                    convo_id: "c9",
                    consent: true,
                    transfer_consent: false,
                    own_box_transfers: false,
                }),
                putCoordinatorConsent,
                putCoordinatorTransferConsent,
                putCoordinatorOwnBoxTransfers,
            }),
        );

        await act(async () => ownBoxToggle()!.click());
        expect(putCoordinatorOwnBoxTransfers).toHaveBeenCalledWith(true);
        expect(putCoordinatorConsent).not.toHaveBeenCalled();
        expect(putCoordinatorTransferConsent).not.toHaveBeenCalled();
        expect(ownBoxToggle()?.getAttribute("aria-checked")).toBe("true");
        expect(transferToggle()?.getAttribute("aria-checked")).toBe("false");
    });

    it("puts the own-box switch back with an error when its write fails", async () => {
        await openSettings(
            withApi({
                coordinator: jest.fn().mockResolvedValue({
                    convo_id: null,
                    consent: true,
                    transfer_consent: false,
                    own_box_transfers: false,
                }),
                putCoordinatorOwnBoxTransfers: jest
                    .fn()
                    .mockRejectedValue(new JournalApiError("The journal refused the change.", 400)),
            }),
        );

        await act(async () => ownBoxToggle()!.click());
        expect(ownBoxToggle()?.getAttribute("aria-checked")).toBe("false");
        expect(ownBoxToggle()!.closest("section")!.querySelector('[role="alert"]')?.textContent).toBe(
            "Couldn't save: The journal refused the change.",
        );
    });

    it("hides the own-box switch on a journal without own_box_transfers", async () => {
        await openSettings(
            withApi({
                coordinator: jest.fn().mockResolvedValue({ convo_id: "c9", consent: true, transfer_consent: false }),
            }),
        );

        expect(transferToggle()).not.toBeNull();
        expect(ownBoxToggle()).toBeNull();
    });

    it("hides only the transfer switch on a journal without transfer_consent", async () => {
        await openSettings(withApi({ coordinator: jest.fn().mockResolvedValue({ convo_id: "c9", consent: true }) }));

        expect(toggle()).not.toBeNull();
        expect(transferToggle()).toBeNull();
        expect(document.querySelector(".mj_SettingsSheet")?.textContent).not.toContain("file transfers");
    });

    it("hides the switch when GET /coordinator fails", async () => {
        await openSettings(
            withApi({ coordinator: jest.fn().mockRejectedValue(new JournalApiError("Not found", 404)) }),
        );

        expect(toggle()).toBeNull();
    });

    const lockStatus = (): Element | null => document.querySelector('.mj_SettingsSheet [data-setting="approval-lock"]');
    // The status region is always mounted; "no note" means it is empty.
    const lockNote = (): Element | null => (lockStatus()?.textContent ? lockStatus() : null);
    const retryButton = (): HTMLButtonElement | null =>
        document.querySelector<HTMLButtonElement>('[data-setting="approval-keys-retry"]');

    it("locks the Coordinator and both switches when the account has an approval key", async () => {
        const putCoordinatorConsent = jest.fn();
        await openSettings(
            withApi({
                coordinator: jest.fn().mockResolvedValue({ convo_id: null, consent: true, transfer_consent: false }),
                approvalKeys: jest.fn().mockResolvedValue({ enabled: true, keys: [{ key_id: "k", revoked_at: null }] }),
                putCoordinatorConsent,
            }),
        );

        expect(toggle()?.disabled).toBe(true);
        expect(transferToggle()?.disabled).toBe(true);
        expect(lockNote()?.textContent).toContain("Change this on your iPhone or Mac.");
        await act(async () => toggle()!.click());
        expect(putCoordinatorConsent).not.toHaveBeenCalled();
    });

    it("keeps the guarded rows disabled, saying Checking…, until the key state is known", async () => {
        await openSettings(
            withApi({
                coordinator: jest.fn().mockResolvedValue({ convo_id: null, consent: true, transfer_consent: false }),
                approvalKeys: jest.fn(() => new Promise(() => undefined)),
            }),
        );

        expect(toggle()?.disabled).toBe(true);
        expect(transferToggle()?.disabled).toBe(true);
        expect(lockNote()?.textContent).toBe("Checking…");
    });

    it("tries a failed key check once more, then says so with a Retry that unlocks on success", async () => {
        const approvalKeys = jest
            .fn()
            .mockRejectedValueOnce(new JournalApiError("Server error", 500))
            .mockRejectedValueOnce(new Error("offline"))
            .mockResolvedValue({ enabled: true, journal: "chat.example", keys: [], requests: [] });
        await openSettings(
            withApi({
                coordinator: jest.fn().mockResolvedValue({ convo_id: null, consent: true, transfer_consent: false }),
                approvalKeys,
            }),
        );

        expect(approvalKeys).toHaveBeenCalledTimes(2);
        expect(toggle()?.disabled).toBe(true);
        expect(retryButton()!.closest('[role="alert"]')?.textContent).toContain("Couldn't check approval keys.");
        await act(async () => retryButton()!.click());
        expect(toggle()?.disabled).toBe(false);
        expect(lockNote()).toBeNull();
    });

    it("shows Checking… again, without the old failure or Retry, while a Retry is in flight", async () => {
        const approvalKeys = jest
            .fn()
            .mockRejectedValueOnce(new Error("offline"))
            .mockRejectedValueOnce(new Error("offline"))
            .mockImplementation(() => new Promise(() => undefined));
        await openSettings(
            withApi({
                coordinator: jest.fn().mockResolvedValue({ convo_id: null, consent: true, transfer_consent: false }),
                approvalKeys,
            }),
        );
        expect(retryButton()).not.toBeNull();

        await act(async () => retryButton()!.click());
        expect(retryButton()).toBeNull();
        expect(document.querySelector(".mj_SettingsSheet")!.textContent).not.toContain("Couldn't check");
        expect(lockNote()?.textContent).toBe("Checking…");
        expect(toggle()?.disabled).toBe(true);
    });

    it("keeps one live region mounted while unlocked, so the lock text is announced when it lands", async () => {
        await openSettings(
            withApi({
                coordinator: jest.fn().mockResolvedValue({ convo_id: null, consent: true, transfer_consent: false }),
                putCoordinatorTransferConsent: jest
                    .fn()
                    .mockRejectedValue(new JournalApiError("needs approval", 403, "approval_required")),
            }),
        );
        const region = lockStatus();
        expect(region?.getAttribute("role")).toBe("status");
        expect(region?.textContent).toBe("");

        await act(async () => transferToggle()!.click());
        expect(lockStatus()).toBe(region);
        expect(region?.textContent).toContain("Change this on your iPhone or Mac.");
    });

    it("reads the key state again when the page is shown again", async () => {
        const approvalKeys = jest
            .fn()
            .mockResolvedValueOnce({ enabled: true, keys: [] })
            .mockResolvedValue({ enabled: true, keys: [{ key_id: "k", revoked_at: null }] });
        await openSettings(
            withApi({
                coordinator: jest.fn().mockResolvedValue({ convo_id: null, consent: true, transfer_consent: false }),
                approvalKeys,
            }),
        );
        expect(toggle()?.disabled).toBe(false);

        Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
        await act(async () => document.dispatchEvent(new Event("visibilitychange")));
        expect(toggle()?.disabled).toBe(true);
        expect(lockNote()?.textContent).toContain("Change this on your iPhone or Mac.");
    });

    it("re-reads the key state after an approval_invalid refusal instead of assuming a lock", async () => {
        const approvalKeys = jest.fn().mockResolvedValue({ enabled: true, keys: [] });
        await openSettings(
            withApi({
                coordinator: jest.fn().mockResolvedValue({ convo_id: null, consent: true, transfer_consent: false }),
                approvalKeys,
                putCoordinatorConsent: jest
                    .fn()
                    .mockRejectedValue(new JournalApiError("Approval didn't check out", 400, "approval_invalid")),
            }),
        );

        await act(async () => toggle()!.click());
        expect(approvalKeys).toHaveBeenCalledTimes(2);
        expect(toggle()?.disabled).toBe(false);
        expect(toggle()!.closest("section")!.querySelector('[role="alert"]')?.textContent).toContain("Couldn't save");
    });

    it("leaves everything editable with only revoked keys", async () => {
        await openSettings(
            withApi({
                coordinator: jest.fn().mockResolvedValue({ convo_id: null, consent: true, transfer_consent: false }),
                approvalKeys: jest.fn().mockResolvedValue({ enabled: true, keys: [{ key_id: "k", revoked_at: 9 }] }),
            }),
        );

        expect(toggle()?.disabled).toBe(false);
        expect(lockNote()).toBeNull();
    });

    it("locks after a write the journal refuses for want of an approval", async () => {
        await openSettings(
            withApi({
                coordinator: jest.fn().mockResolvedValue({ convo_id: null, consent: true, transfer_consent: false }),
                putCoordinatorTransferConsent: jest
                    .fn()
                    .mockRejectedValue(new JournalApiError("needs approval", 403, "approval_required")),
            }),
        );

        await act(async () => transferToggle()!.click());
        expect(transferToggle()?.getAttribute("aria-checked")).toBe("false");
        expect(transferToggle()?.disabled).toBe(true);
        expect(lockNote()?.textContent).toContain("Change this on your iPhone or Mac.");
        expect(transferToggle()!.closest("section")!.textContent).not.toContain("Couldn't save");
    });
});

describe("Settings sheet: New chats defaults", () => {
    let root: Root;
    let container: HTMLDivElement;

    type DefaultsApi = {
        defaults: jest.Mock<Promise<UserDefaults>, []>;
        putDefaults: jest.Mock<Promise<UserDefaults>, [Partial<UserDefaults>]>;
        devices: jest.Mock;
        twoFactorStatus: jest.Mock;
        accountEmail: jest.Mock;
    };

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
        reloadLooks({ fresh: true });
        setTheme(null);
        container = document.createElement("div");
        document.body.append(container);
        root = createRoot(container);
    });

    afterEach(async () => {
        await act(async () => root.unmount());
        container.remove();
        jest.restoreAllMocks();
    });

    function clientWithDefaults(stored: UserDefaults): { client: MatronJournalClient; api: DefaultsApi } {
        const client = signedInClient();
        const api: DefaultsApi = {
            defaults: jest.fn().mockResolvedValue(stored),
            putDefaults: jest.fn((body: Partial<UserDefaults>) => Promise.resolve({ ...stored, ...body })),
            devices: jest.fn().mockResolvedValue({ devices: [] }),
            // An older journal: no two-factor rows.
            twoFactorStatus: olderJournal(),
            accountEmail: olderJournal(),
        };
        (client as unknown as { api: DefaultsApi }).api = api;
        return { client, api };
    }

    async function openSettings(client: MatronJournalClient): Promise<void> {
        await act(async () => root.render(<MatronApp client={client} />));
        await act(async () => container.querySelector<HTMLButtonElement>(".mj_NavRail_settings")!.click());
    }

    const select = (key: string): HTMLSelectElement =>
        document.querySelector<HTMLSelectElement>(`.mj_SettingsSheet select[data-setting="${key}"]`)!;
    const optionValues = (key: string): string[] => [...select(key).options].map((option) => option.value);

    async function choose(key: string, value: string): Promise<void> {
        await act(async () => {
            select(key).value = value;
            select(key).dispatchEvent(new Event("change", { bubbles: true }));
        });
    }

    it("loads the stored defaults with GET /defaults when the sheet opens", async () => {
        const { client, api } = clientWithDefaults({ default_model: "sonnet", default_effort: null });
        await openSettings(client);

        expect(api.defaults).toHaveBeenCalledTimes(1);
        expect(select("default_model").value).toBe("sonnet");
        expect(select("default_model").disabled).toBe(false);
        expect(select("default_effort").value).toBe("");
        expect(select("default_effort").selectedOptions[0].textContent).toBe("Box default");
        expect(optionValues("default_model")).toEqual(["", "opus", "sonnet", "haiku", "opusplan", "fable"]);
        expect(optionValues("default_effort")).toEqual(["", "low", "medium", "high", "xhigh", "max"]);
        expect(document.querySelector(".mj_SettingsSheet")!.textContent).toContain(
            "Used when a new chat starts without a choice of its own. Box default uses each box's setting.",
        );
    });

    it("shows the selects disabled until the defaults load", async () => {
        const { client, api } = clientWithDefaults({ default_model: null, default_effort: null });
        api.defaults.mockReturnValue(new Promise(() => undefined));
        await openSettings(client);

        expect(select("default_model").disabled).toBe(true);
        expect(select("default_model").selectedOptions[0].textContent).toBe("Loading…");
    });

    it("PUTs only the changed key, with null for Box default", async () => {
        const { client, api } = clientWithDefaults({ default_model: "opus", default_effort: "high" });
        await openSettings(client);

        await choose("default_model", "sonnet");
        expect(api.putDefaults).toHaveBeenLastCalledWith({ default_model: "sonnet" });
        expect(select("default_model").value).toBe("sonnet");

        await choose("default_effort", "xhigh");
        expect(api.putDefaults).toHaveBeenLastCalledWith({ default_effort: "xhigh" });

        await choose("default_model", "");
        expect(api.putDefaults).toHaveBeenLastCalledWith({ default_model: null });
        expect(select("default_model").value).toBe("");
        expect(api.putDefaults).toHaveBeenCalledTimes(3);
    });

    it("shows the change at once, then reverts it with an error when the journal refuses", async () => {
        const { client, api } = clientWithDefaults({ default_model: "sonnet", default_effort: "low" });
        let reject!: (error: unknown) => void;
        api.putDefaults.mockReturnValue(new Promise((_, fail) => (reject = fail)));
        await openSettings(client);

        await choose("default_model", "haiku");
        expect(select("default_model").value).toBe("haiku");

        await act(async () => reject(new JournalApiError("The journal did not accept that model.", 400, "bad_model")));
        expect(select("default_model").value).toBe("sonnet");
        expect(select("default_effort").value).toBe("low");
        expect(document.querySelector('.mj_SettingsSheet [role="alert"]')?.textContent).toBe(
            "Couldn't save the default model: The journal did not accept that model.",
        );
    });

    it("applies a live defaults frame from another device", async () => {
        const { client } = clientWithDefaults({ default_model: null, default_effort: null });
        await openSettings(client);

        await act(async () => {
            await (client as unknown as { handleFrame(frame: ServerFrame): Promise<void> }).handleFrame({
                kind: "defaults",
                default_model: "fable",
                default_effort: "max",
            });
        });
        expect(select("default_model").value).toBe("fable");
        expect(select("default_effort").value).toBe("max");
    });

    it("keeps a stored 1M model, which the list no longer offers, under its readable name", async () => {
        const { client } = clientWithDefaults({ default_model: "opus[1m]", default_effort: null });
        await openSettings(client);

        expect(select("default_model").value).toBe("opus[1m]");
        expect(select("default_model").selectedOptions[0].textContent).toBe("Opus 1M");
        expect(optionValues("default_model")).not.toContain("sonnet[1m]");
    });

    it("shows a stored model outside the list as an extra option", async () => {
        const { client } = clientWithDefaults({ default_model: "claude-opus-5-5", default_effort: null });
        await openSettings(client);

        expect(optionValues("default_model")).toContain("claude-opus-5-5");
        expect(select("default_model").value).toBe("claude-opus-5-5");
        expect(select("default_model").selectedOptions[0].textContent).toBe("claude-opus-5-5");
    });

    it("says the journal predates defaults when GET /defaults is a 404", async () => {
        const { client, api } = clientWithDefaults({ default_model: null, default_effort: null });
        api.defaults.mockRejectedValue(new JournalApiError("The requested item was not found.", 404, "not_found"));
        await openSettings(client);

        expect(document.querySelector(".mj_SettingsSheet select")).toBeNull();
        expect(document.querySelector(".mj_SettingsSheet")!.textContent).toContain(
            "This journal does not support default settings yet.",
        );
    });

    it("counts the selects as sheet controls, so Tab from one is not pulled back to the top", async () => {
        const { client } = clientWithDefaults({ default_model: null, default_effort: null });
        await openSettings(client);
        select("default_effort").focus();
        await act(async () => {
            document.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }));
        });
        // Not the last control: the trap leaves Tab to the browser (jsdom moves nothing).
        expect(document.activeElement).toBe(select("default_effort"));
    });
});

describe("Settings sheet: Boxes defaults", () => {
    let root: Root;
    let container: HTMLDivElement;

    type BoxPut = Record<string, string | null>;
    type BoxApi = {
        defaults: jest.Mock<Promise<UserDefaults>, []>;
        putDefaults: jest.Mock;
        devices: jest.Mock<Promise<{ devices: DeviceDTO[] }>, []>;
        twoFactorStatus: jest.Mock;
        accountEmail: jest.Mock;
        putBoxDefaults: jest.Mock<Promise<Record<string, unknown>>, [number, BoxPut]>;
    };

    const ELM: DeviceDTO = {
        device_id: 10,
        kind: "agent",
        name: "elm",
        connected: true,
        is_self: false,
        defaults: { agent: "codex", model: "gpt-5.1-codex", effort: "high" },
    };
    const MAPLE: DeviceDTO = {
        device_id: 11,
        kind: "agent",
        name: "maple",
        connected: true,
        is_self: false,
        defaults: { agent: "claude", model: "opus", effort: null },
    };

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
        reloadLooks({ fresh: true });
        setTheme(null);
        container = document.createElement("div");
        document.body.append(container);
        root = createRoot(container);
    });

    afterEach(async () => {
        await act(async () => root.unmount());
        container.remove();
        jest.restoreAllMocks();
    });

    function clientWithBoxes(devices: DeviceDTO[]): { client: MatronJournalClient; api: BoxApi } {
        const client = signedInClient();
        const api: BoxApi = {
            defaults: jest.fn().mockResolvedValue({ default_model: null, default_effort: null }),
            putDefaults: jest.fn(),
            devices: jest.fn().mockResolvedValue({ devices }),
            twoFactorStatus: olderJournal(),
            accountEmail: olderJournal(),
            putBoxDefaults: jest.fn((deviceId: number, body: BoxPut) => {
                const current = devices.find((device) => device.device_id === deviceId)!.defaults!;
                return Promise.resolve({
                    device_id: deviceId,
                    default_agent: "default_agent" in body ? body.default_agent : current.agent,
                    default_model: "default_model" in body ? body.default_model : current.model,
                    default_effort: "default_effort" in body ? body.default_effort : current.effort,
                });
            }),
        };
        (client as unknown as { api: BoxApi }).api = api;
        return { client, api };
    }

    async function openSettings(client: MatronJournalClient): Promise<void> {
        await act(async () => root.render(<MatronApp client={client} />));
        await act(async () => container.querySelector<HTMLButtonElement>(".mj_NavRail_settings")!.click());
    }

    const box = (id: number): HTMLElement =>
        document.querySelector<HTMLElement>(`.mj_SettingsSheet [data-box="${id}"]`)!;
    const field = <T extends HTMLElement = HTMLSelectElement>(id: number, key: string): T =>
        box(id).querySelector<T>(`[data-box-setting="${key}"]`)!;
    const optionValues = (id: number, key: string): string[] =>
        [...field(id, key).options].map((option) => option.value);

    async function choose(id: number, key: string, value: string): Promise<void> {
        await act(async () => {
            field(id, key).value = value;
            field(id, key).dispatchEvent(new Event("change", { bubbles: true }));
        });
    }

    it("lists each agent box under Boxes with its agent, model and effort", async () => {
        const { client, api } = clientWithBoxes([ELM, MAPLE]);
        await openSettings(client);

        expect(api.devices).toHaveBeenCalled();
        expect(
            [...document.querySelectorAll(".mj_SettingsSheet .mj_SettingsSheet_groupTitle")].map(
                (el) => el.textContent,
            ),
        ).toEqual([
            "Account",
            "Appearance",
            "Security",
            "Devices",
            "People",
            "Notifications",
            "Display mode",
            "New chats",
            "Boxes",
        ]);
        expect(box(10).querySelector(".mj_SettingsSheet_boxName")?.textContent).toBe("elm");
        expect(optionValues(10, "agent")).toEqual(["", "claude", "codex"]);
        expect([...field(10, "agent").options].map((option) => option.textContent)).toEqual([
            "Box default",
            "Claude",
            "Codex",
        ]);
        expect(field(10, "agent").value).toBe("codex");
        expect(field(11, "agent").value).toBe("claude");
    });

    it("offers the Claude models and efforts on a Claude box", async () => {
        const { client } = clientWithBoxes([MAPLE]);
        await openSettings(client);

        expect(field(11, "model").tagName).toBe("SELECT");
        expect(optionValues(11, "model")).toEqual(["", "opus", "sonnet", "haiku", "opusplan", "fable"]);
        expect(field(11, "model").value).toBe("opus");
        expect(optionValues(11, "effort")).toEqual(["", "low", "medium", "high", "xhigh", "max"]);
        expect(field(11, "effort").value).toBe("");
    });

    it("offers a free-text model and the Codex efforts on a Codex box", async () => {
        const { client } = clientWithBoxes([ELM]);
        await openSettings(client);

        const model = field<HTMLInputElement>(10, "model");
        expect(model.tagName).toBe("INPUT");
        expect(model.value).toBe("gpt-5.1-codex");
        expect(model.placeholder).toBe("Codex default");
        expect(optionValues(10, "effort")).toEqual(["", "minimal", "low", "medium", "high", "xhigh"]);
        expect(field(10, "effort").value).toBe("high");
    });

    it("PUTs an agent change, which clears the model", async () => {
        const { client, api } = clientWithBoxes([MAPLE]);
        await openSettings(client);

        await choose(11, "agent", "codex");

        expect(api.putBoxDefaults).toHaveBeenLastCalledWith(11, { default_agent: "codex", default_model: null });
        expect(field<HTMLInputElement>(11, "model").tagName).toBe("INPUT");
        expect(field<HTMLInputElement>(11, "model").value).toBe("");
    });

    it("PUTs a model and an effort pick, with null for the default", async () => {
        const { client, api } = clientWithBoxes([MAPLE]);
        await openSettings(client);

        await choose(11, "model", "fable");
        expect(api.putBoxDefaults).toHaveBeenLastCalledWith(11, { default_model: "fable" });
        await choose(11, "effort", "max");
        expect(api.putBoxDefaults).toHaveBeenLastCalledWith(11, { default_effort: "max" });
        await choose(11, "model", "");
        expect(api.putBoxDefaults).toHaveBeenLastCalledWith(11, { default_model: null });
    });

    it("saves a typed Codex model on Enter and clears it when emptied", async () => {
        const { client, api } = clientWithBoxes([ELM]);
        await openSettings(client);
        const model = (): HTMLInputElement => field<HTMLInputElement>(10, "model");
        const type = async (text: string): Promise<void> => {
            await act(async () => {
                const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
                setter.call(model(), text);
                model().dispatchEvent(new Event("input", { bubbles: true }));
            });
        };

        await type(" gpt-5.2 ");
        expect(api.putBoxDefaults).not.toHaveBeenCalled();
        await act(async () => {
            model().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
        });
        expect(api.putBoxDefaults).toHaveBeenLastCalledWith(10, { default_model: "gpt-5.2" });

        await type("");
        await act(async () => {
            model().dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
        });
        expect(api.putBoxDefaults).toHaveBeenLastCalledWith(10, { default_model: null });
        expect(api.putBoxDefaults).toHaveBeenCalledTimes(2);
    });

    it("shows the error and the journal's value when a save is refused", async () => {
        const { client, api } = clientWithBoxes([MAPLE]);
        api.putBoxDefaults.mockRejectedValueOnce(
            new JournalApiError("The journal did not accept that effort level.", 400, "bad_effort"),
        );
        await openSettings(client);

        await choose(11, "effort", "low");

        expect(field(11, "effort").value).toBe("");
        expect(document.querySelector('.mj_SettingsSheet [role="alert"]')?.textContent).toBe(
            "Couldn't save maple's defaults: The journal did not accept that effort level.",
        );
    });

    it("applies a live box_defaults frame", async () => {
        const { client } = clientWithBoxes([MAPLE]);
        await openSettings(client);

        await act(async () => {
            await (client as unknown as { handleFrame(frame: ServerFrame): Promise<void> }).handleFrame({
                kind: "box_defaults",
                device_id: 11,
                default_agent: "claude",
                default_model: "sonnet",
                default_effort: "xhigh",
            } as unknown as ServerFrame);
        });

        expect(field(11, "model").value).toBe("sonnet");
        expect(field(11, "effort").value).toBe("xhigh");
    });

    it("shows the group with the error when the first load fails", async () => {
        const { client, api } = clientWithBoxes([MAPLE]);
        api.devices.mockRejectedValue(new JournalApiError("The journal server returned HTTP 500.", 500));
        await openSettings(client);

        expect(
            [...document.querySelectorAll(".mj_SettingsSheet .mj_SettingsSheet_groupTitle")].map(
                (el) => el.textContent,
            ),
        ).toContain("Boxes");
        expect(
            document.querySelector('.mj_SettingsSheet [aria-labelledby="mj-settings-boxes"] [role="alert"]')
                ?.textContent,
        ).toBe("Couldn't load the box defaults: The journal server returned HTTP 500.");
    });

    it("hides the group on a journal without per-box defaults", async () => {
        const { client } = clientWithBoxes([{ ...ELM, defaults: undefined }]);
        await openSettings(client);

        expect(
            [...document.querySelectorAll(".mj_SettingsSheet .mj_SettingsSheet_groupTitle")].map(
                (el) => el.textContent,
            ),
        ).not.toContain("Boxes");
        expect(document.querySelector(".mj_SettingsSheet [data-box]")).toBeNull();
    });
});
