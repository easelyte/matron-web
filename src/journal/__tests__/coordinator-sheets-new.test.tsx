/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The Coordinator sheets and pin dialogs in the new look (look.shell = new): they render from
 * client state, every action reaches the same client call as the current sheets, validation and
 * errors show, and with the shell look off the current sheets open unchanged.
 */

import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { TextEncoder as NodeTextEncoder } from "node:util";

import { JournalApiError } from "../api";
import { favoriteStore, MatronJournalClient, pinnedStore, unreadStore } from "../client";
import { MatronApp } from "../components";
import { PinDialog } from "../deferred-ui";
import { reloadLooks, setLook } from "../look";
import { ROUTINES_UNSUPPORTED } from "../routines";
import type { ClientState, ConvoPin, Conversation, Session } from "../types";

jest.mock("../../../res/matron-logo-simple.svg", () => "matron-logo.svg");

const SESSION: Session = { serverUrl: "https://chat.example", token: "t", deviceId: 85, userId: 2, username: "alice" };

const convo = (id: string, title: string, over: Partial<Conversation> = {}): Conversation => ({
    id,
    title,
    session_state: "idle",
    last_seq: 1,
    unread_count: 0,
    snippet: "",
    created_at: 1,
    read_up_to_seq: 1,
    ...over,
});

const CONVERSATIONS = [
    convo("c1", "Release notes"),
    convo("c_coord", "Coordinator desk"),
    convo("c2", "Weekly review"),
];

type ApiMock = Record<string, jest.Mock>;

function signedInClient(api: ApiMock, over: Partial<ClientState> = {}): MatronJournalClient {
    const client = new MatronJournalClient();
    const internals = client as unknown as { state: ClientState; api: ApiMock };
    internals.state = {
        ...client.getSnapshot(),
        phase: "signed-in",
        session: SESSION,
        conversations: CONVERSATIONS,
        selectedConversationId: "c1",
        events: [],
        pendingMessages: [],
        connection: "online",
        archivedIds: new Set(),
        pinnedIds: pinnedStore.read(SESSION).ids,
        favoriteIds: favoriteStore.read(SESSION).ids,
        unreadOverrideIds: unreadStore.read(SESSION).ids,
        ...over,
    };
    internals.api = { approvalKeys: jest.fn().mockResolvedValue({ enabled: true, keys: [] }), ...api };
    return client;
}

function routineRow(over: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        id: "rt_1",
        name: "daily-sweep",
        title: "Daily sweep",
        schedule: "5 7 * * *",
        trigger: null,
        tz: "Europe/London",
        prompt: "Run the daily sweep.",
        enabled: true,
        origin: "seed",
        next_at: null,
        last_fired_at: null,
        last_outcome: null,
        created_at: 1,
        updated_at: 2,
        ...over,
    };
}

const PIN: ConvoPin = {
    convo_id: "c1",
    label: "Release",
    emoji: "",
    position: 0,
    device_id: null,
    created_at: 1,
    updated_at: 1,
};

describe("Coordinator sheets and pin dialogs, new look", () => {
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
        setLook("shell", "new");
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

    /** The new look's chunk resolves on a later tick. */
    async function settle(): Promise<void> {
        for (let i = 0; i < 5; i += 1) await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    }

    async function render(element: React.ReactElement): Promise<void> {
        await act(async () => root.render(element));
        await settle();
    }

    async function click(element: Element | null | undefined): Promise<void> {
        expect(element).toBeTruthy();
        await act(async () => (element as HTMLElement).click());
        await settle();
    }

    async function type(element: Element | null, value: string): Promise<void> {
        expect(element).toBeTruthy();
        const proto =
            element instanceof HTMLTextAreaElement
                ? HTMLTextAreaElement
                : element instanceof HTMLSelectElement
                  ? HTMLSelectElement
                  : HTMLInputElement;
        await act(async () => {
            Object.getOwnPropertyDescriptor(proto.prototype, "value")!.set!.call(element, value);
            element!.dispatchEvent(
                new Event(element instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }),
            );
        });
    }

    const railCoordinator = (): HTMLButtonElement =>
        container.querySelector<HTMLButtonElement>('[data-testid="nav-rail"] button[data-nav="coordinator"]')!;
    const chooser = (): HTMLElement | null => document.querySelector('[data-testid="coordinator-chooser"]');
    const routinesSheet = (): HTMLElement | null => document.querySelector('[data-testid="routines-sheet"]');
    const settingsSheet = (): HTMLElement | null => document.querySelector(".mj_SettingsSheet");
    const button = (scope: ParentNode, text: string): HTMLButtonElement | undefined =>
        [...scope.querySelectorAll<HTMLButtonElement>("button")].find((el) => el.textContent?.trim() === text);
    const newDialog = (): HTMLElement | null => document.querySelector('[data-look="new"].mn_CsScrim .mn_Cs');

    async function openRoutines(client: MatronJournalClient): Promise<HTMLElement> {
        await render(<MatronApp client={client} />);
        await click(container.querySelector(".mj_NavRail_settings"));
        await click(settingsSheet()!.querySelector('button[data-setting="routines"]'));
        return routinesSheet()!;
    }

    // ── Chooser ──

    it("opens the chooser in the new look, filters, and stores the pick through setCoordinator", async () => {
        const putCoordinator = jest.fn().mockResolvedValue({ convo_id: "c1", consent: true });
        const client = signedInClient(
            { coordinator: jest.fn().mockResolvedValue({ convo_id: null, consent: true }), putCoordinator },
            { coordinatorConvoId: null },
        );
        const setCoordinator = jest.spyOn(client, "setCoordinator");
        await render(<MatronApp client={client} />);
        await click(railCoordinator());
        expect(chooser()).not.toBeNull();
        expect(chooser()!.classList.contains("mn_Cs")).toBe(true);
        expect(chooser()!.closest('[data-look="new"]')).not.toBeNull();
        expect(document.querySelector(".mj_PinSheet")).toBeNull();
        expect(chooser()!.textContent).toContain("Pick the conversation that hands out your work as missions");
        expect(chooser()!.textContent).toContain("New coordinator chat…");
        expect(chooser()!.querySelector("h3")?.textContent).toBe("No Coordinator yet");
        expect(chooser()!.querySelector('[aria-label="Close"]')).toBeNull();
        expect(chooser()!.querySelector('[role="list"]')?.firstElementChild?.textContent).toBe("New coordinator chat…");
        // No current Coordinator: nothing to release.
        expect(chooser()!.querySelector('[data-action="release-coordinator"]')).toBeNull();

        await type(chooser()!.querySelector("input"), "release");
        const rows = [...chooser()!.querySelectorAll<HTMLButtonElement>("button[data-convo]")];
        expect(rows.map((row) => row.dataset.convo)).toEqual(["c1"]);
        await click(rows[0]);
        expect(setCoordinator).toHaveBeenCalledWith("c1");
        expect(putCoordinator).toHaveBeenCalledWith("c1");
        expect(chooser()).toBeNull();
    });

    it("marks the current Coordinator, shows a failed pick, and offers no Release (the prototype has it elsewhere)", async () => {
        const putCoordinator = jest.fn().mockRejectedValue(new Error("offline"));
        const client = signedInClient(
            { coordinator: jest.fn().mockResolvedValue({ convo_id: "c_coord", consent: true }), putCoordinator },
            { coordinatorConvoId: "c_coord" },
        );
        await render(<MatronApp client={client} />);
        await click(container.querySelector(".mj_NavRail_settings"));
        await click(button(settingsSheet()!.querySelector('[data-setting="coordinator"]')!, "Change…"));
        const sheet = chooser()!;
        const current = sheet.querySelector('button[data-convo="c_coord"]')!;
        expect(current.getAttribute("aria-current")).toBe("true");
        expect(current.textContent).toContain("Current Coordinator");
        expect(button(sheet, "Release")).toBeUndefined();

        await click(sheet.querySelector('button[data-convo="c1"]'));
        expect(putCoordinator).toHaveBeenCalledWith("c1");
        expect(sheet.querySelector('[role="alert"]')!.textContent).toContain("Couldn't change the Coordinator");
        expect(client.getSnapshot().coordinatorConvoId).toBe("c_coord");

        // Cancel goes back to Settings, as in the current look.
        await click(button(sheet, "Cancel"));
        expect(chooser()).toBeNull();
        expect(settingsSheet()).not.toBeNull();
    });

    it("hands New coordinator chat… to the same new-session sheet and comes back on close", async () => {
        const client = signedInClient(
            { coordinator: jest.fn().mockResolvedValue({ convo_id: null, consent: true }) },
            { coordinatorConvoId: null },
        );
        jest.spyOn(client, "listAgents").mockResolvedValue([]);
        await render(<MatronApp client={client} />);
        await click(railCoordinator());
        await click(button(chooser()!, "New coordinator chat…"));
        expect(chooser()).toBeNull();
        const title = document.querySelector("#mj-new-session-title");
        expect(title?.textContent).toBe("New coordinator chat");
        await click(title!.closest(".mj_NewSessionSheet")!.querySelector('button[aria-label="Close"]'));
        expect(chooser()).not.toBeNull();
        expect(newDialog()).toBe(chooser());
    });

    // ── Routines ──

    it("lists routines from client state with words, pauses one and runs one", async () => {
        const today = new Date();
        const next = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1, 7, 5).getTime();
        const routines = jest.fn().mockResolvedValue({
            routines: [
                routineRow({ next_at: next, last_fired_at: Date.now() - 3_600_000, last_outcome: "applied now" }),
                routineRow({
                    id: "rt_2",
                    name: "disk-low",
                    title: "Disk low",
                    schedule: null,
                    trigger: { kind: "disk_under", pct: 20 },
                    last_fired_at: Date.now() - 60_000,
                    last_outcome: "failed agent_unreachable",
                }),
            ],
        });
        const patchRoutine = jest.fn().mockResolvedValue({ routine: routineRow({ enabled: false, next_at: null }) });
        const runRoutine = jest.fn().mockResolvedValue({ delivered: false, reason: "no_coordinator" });
        const client = signedInClient({
            coordinator: jest.fn().mockResolvedValue({ convo_id: "c_coord", consent: true }),
            routines,
            patchRoutine,
            runRoutine,
        });
        const setEnabled = jest.spyOn(client, "setRoutineEnabled");
        const run = jest.spyOn(client, "runRoutine");
        const sheet = await openRoutines(client);
        expect(sheet.classList.contains("mn_Cs")).toBe(true);
        expect(document.querySelector(".mj_RoutinesSheet")).toBeNull();

        const rows = [...sheet.querySelectorAll<HTMLElement>(".mn_CsRoutine")];
        expect(rows.map((row) => row.dataset.routine)).toEqual(["daily-sweep", "disk-low"]);
        expect(rows[0].textContent).toContain("Every day at 07:05 (Europe/London)");
        expect(rows[0].textContent).toContain("Next: tomorrow at");
        expect(rows[0].textContent).toContain("Last: 1h ago · Delivered");
        expect(rows[1].textContent).toContain("When a box drops under 20% free disk");
        expect(rows[1].querySelector(".mn_CsRoutine_failed")?.textContent).toBe("Failed: agent_unreachable");

        await click(rows[0].querySelector('[role="switch"]'));
        expect(setEnabled).toHaveBeenCalledWith("rt_1", false);
        expect(patchRoutine).toHaveBeenCalledWith("rt_1", { enabled: false });
        const paused = sheet.querySelector<HTMLElement>('[data-routine="daily-sweep"]')!;
        expect(paused.querySelector(".mn_CsRoutine_paused")?.textContent).toBe("Paused");
        expect(paused.querySelector('[role="switch"]')!.getAttribute("aria-checked")).toBe("false");

        await click(button(paused, "Run now"));
        expect(run).toHaveBeenCalledWith("rt_1");
        expect(document.querySelector(".mn_Toast")?.getAttribute("role")).toBe("alert");
        expect(document.querySelector(".mn_Toast_text")?.textContent).toBe(
            "Not sent: there is no Coordinator to run it.",
        );

        await click(button(sheet, "Done"));
        expect(routinesSheet()).toBeNull();
        expect(settingsSheet()).not.toBeNull();
    });

    it("shows the load error with Try again, then the empty state", async () => {
        const routines = jest.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue({ routines: [] });
        const client = signedInClient({
            coordinator: jest.fn().mockResolvedValue({ convo_id: "c_coord", consent: true }),
            routines,
        });
        const sheet = await openRoutines(client);
        expect(sheet.querySelector('[role="alert"]')!.textContent).toContain("Couldn't load routines");
        await click(button(sheet, "Try again"));
        expect(routines).toHaveBeenCalledTimes(2);
        expect(sheet.textContent).toContain("No routines yet.");
    });

    it("says when the journal has no routines", async () => {
        const error = new JournalApiError("not found", 404);
        const client = signedInClient({
            coordinator: jest.fn().mockResolvedValue({ convo_id: "c_coord", consent: true }),
            routines: jest.fn().mockRejectedValue(error),
        });
        const sheet = await openRoutines(client);
        expect(sheet.textContent).toContain(ROUTINES_UNSUPPORTED);
        expect(sheet.querySelector(".mn_CsRoutine")).toBeNull();
        expect(sheet.querySelector('[data-action="new-routine"]')).toBeNull();
    });

    it("creates a routine through saveRoutine, refusing a bad schedule first", async () => {
        const createRoutine = jest.fn().mockResolvedValue({
            routine: routineRow({ id: "rt_9", name: "weekly", title: "Weekly", schedule: "0 9 * * 1-5" }),
        });
        const client = signedInClient(
            {
                coordinator: jest.fn().mockResolvedValue({ convo_id: "c_coord", consent: true }),
                routines: jest.fn().mockResolvedValue({ routines: [] }),
                createRoutine,
            },
            { userSettings: { notices: true, time_zone: "Asia/Tokyo" } },
        );
        const save = jest.spyOn(client, "saveRoutine");
        const sheet = await openRoutines(client);
        await click(sheet.querySelector('button[data-action="new-routine"]'));
        expect(sheet.querySelector("h2")!.textContent).toBe("New routine");
        const zone = sheet.querySelector<HTMLInputElement>("#mj-routine-tz")!;
        expect(zone.value).toBe("Asia/Tokyo");
        expect(zone.placeholder).toBe("Asia/Tokyo");
        await type(sheet.querySelector("#mj-routine-name"), "weekly");
        await type(sheet.querySelector("#mj-routine-title"), "Weekly");
        await type(sheet.querySelector("#mj-routine-prompt"), "Review the week.");
        expect(sheet.querySelector('[data-testid="routine-schedule-preview"]')?.textContent).toBe(
            "Monday to Friday at 09:00",
        );
        const minute = sheet.querySelector<HTMLInputElement>('input[aria-label="Minute"]')!;
        await type(minute, "*/5");
        expect(sheet.querySelector('[data-testid="routine-schedule-preview"]')?.textContent).toBe(
            "A routine fires at most every 15 minutes.",
        );
        await click(sheet.querySelector('button[data-action="save-routine"]'));
        expect(createRoutine).not.toHaveBeenCalled();
        expect(sheet.querySelector('[role="alert"]')?.textContent).toBe("A routine fires at most every 15 minutes.");

        // Active is a switch here; off sends enabled: false, as the current look's checkbox does.
        await click(sheet.querySelector('[role="switch"][aria-label="Active"]'));
        await type(minute, "0");
        await click(sheet.querySelector('button[data-action="save-routine"]'));
        expect(save).toHaveBeenLastCalledWith(undefined, "weekly", {
            title: "Weekly",
            prompt: "Review the week.",
            tz: "Asia/Tokyo",
            schedule: "0 9 * * 1-5",
            enabled: false,
        });
        expect(createRoutine).toHaveBeenCalledWith({
            name: "weekly",
            title: "Weekly",
            prompt: "Review the week.",
            schedule: "0 9 * * 1-5",
            tz: "Asia/Tokyo",
            enabled: false,
        });
        expect(sheet.querySelector('[data-routine="weekly"]')).not.toBeNull();
    });

    it("edits, runs and deletes (after the confirmation) from the editor, focus back on the row", async () => {
        const deleteRoutine = jest.fn().mockResolvedValue({ ok: true });
        const patchRoutine = jest.fn().mockResolvedValue({ routine: routineRow({ title: "Morning sweep" }) });
        const runRoutine = jest.fn().mockResolvedValue({ accepted: true });
        const client = signedInClient({
            coordinator: jest.fn().mockResolvedValue({ convo_id: "c_coord", consent: true }),
            routines: jest.fn().mockResolvedValue({
                routines: [routineRow(), routineRow({ id: "rt_2", name: "unseen-digest", title: "Unseen digest" })],
            }),
            deleteRoutine,
            patchRoutine,
            runRoutine,
        });
        const save = jest.spyOn(client, "saveRoutine");
        const sheet = await openRoutines(client);
        expect(sheet.contains(document.activeElement)).toBe(true);
        const main = (name: string): HTMLButtonElement =>
            sheet.querySelector<HTMLButtonElement>(`[data-routine="${name}"] .mn_CsRoutine_main`)!;

        await click(main("unseen-digest"));
        expect(sheet.querySelector("h2")!.textContent).toBe("Edit routine");
        expect(sheet.querySelector("#mj-routine-name")).toBeNull();
        await click(button(sheet, "Cancel"));
        expect(document.activeElement).toBe(main("unseen-digest"));

        await click(main("daily-sweep"));
        await type(sheet.querySelector("#mj-routine-title"), "Morning sweep");
        await click(sheet.querySelector('button[data-action="run-routine"]'));
        expect(runRoutine).toHaveBeenCalledWith("rt_1");
        expect(document.querySelector(".mn_Toast_text")?.textContent).toBe("Sent to the Coordinator.");
        await click(sheet.querySelector('button[data-action="save-routine"]'));
        expect(save).toHaveBeenLastCalledWith("rt_1", "daily-sweep", {
            title: "Morning sweep",
            prompt: "Run the daily sweep.",
            tz: "Europe/London",
            schedule: "5 7 * * *",
        });

        await click(main("daily-sweep"));
        await click(sheet.querySelector('button[data-action="delete-routine"]'));
        expect(deleteRoutine).not.toHaveBeenCalled();
        expect(sheet.textContent).toContain("Delete this routine?");
        await click(button(sheet, "Cancel"));
        expect(deleteRoutine).not.toHaveBeenCalled();
        await click(sheet.querySelector('button[data-action="delete-routine"]'));
        await click(sheet.querySelector('button[data-action="confirm-delete"]'));
        expect(deleteRoutine).toHaveBeenCalledWith("rt_1");
        expect([...sheet.querySelectorAll<HTMLElement>(".mn_CsRoutine")].map((row) => row.dataset.routine)).toEqual([
            "unseen-digest",
        ]);
    });

    it("Escape steps out of the editor before closing the sheet", async () => {
        const client = signedInClient({
            coordinator: jest.fn().mockResolvedValue({ convo_id: "c_coord", consent: true }),
            routines: jest.fn().mockResolvedValue({ routines: [routineRow()] }),
        });
        const sheet = await openRoutines(client);
        await click(sheet.querySelector('[data-routine="daily-sweep"] .mn_CsRoutine_main'));
        expect(sheet.querySelector("form")).not.toBeNull();
        // As in the current look, the editor has no close button: Cancel and Escape step back.
        expect(sheet.querySelector('.mn_Cs_head button[aria-label="Close"]')).toBeNull();
        await act(async () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
        expect(routinesSheet()).not.toBeNull();
        expect(sheet.querySelector("form")).toBeNull();
        await act(async () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
        expect(routinesSheet()).toBeNull();
    });

    it("edits tiers and a threshold off the arrows' step for a triggered routine", async () => {
        const createRoutine = jest.fn().mockResolvedValue({
            routine: routineRow({
                id: "rt_10",
                name: "spare",
                schedule: null,
                trigger: { kind: "disk_under", pct: 20 },
            }),
        });
        const client = signedInClient({
            coordinator: jest.fn().mockResolvedValue({ convo_id: "c_coord", consent: true }),
            routines: jest.fn().mockResolvedValue({ routines: [] }),
            createRoutine,
        });
        const sheet = await openRoutines(client);
        await click(sheet.querySelector('button[data-action="new-routine"]'));
        await type(sheet.querySelector("#mj-routine-name"), "spare");
        await type(sheet.querySelector("#mj-routine-title"), "Spare");
        await type(sheet.querySelector("#mj-routine-prompt"), "Spend it.");
        await click(button(sheet, "When something happens"));
        expect(sheet.querySelector<HTMLFormElement>("form")!.noValidate).toBe(true);
        await type(sheet.querySelector('input[aria-label="Percent"]'), "42");
        expect(sheet.textContent).toContain("42");
        await type(sheet.querySelector("#mj-routine-trigger"), "allowance_expiring");
        expect(sheet.querySelector('input[aria-label="Percent"]')).toBeNull();
        expect(sheet.textContent).toContain(
            "When a weekly limit has 50% unused with 12 h left or 25% unused with 2 h left",
        );
        await type(sheet.querySelector('input[aria-label="Tier 2 hours left"]'), "3");
        await click(button(sheet, "Add tier"));
        await type(sheet.querySelector('input[aria-label="Tier 3 unused percent"]'), "10");
        await type(sheet.querySelector('input[aria-label="Tier 3 hours left"]'), "1");
        await click(sheet.querySelector('button[aria-label="Remove tier 1"]'));
        await click(sheet.querySelector('button[data-action="save-routine"]'));
        expect(createRoutine).toHaveBeenCalledWith({
            name: "spare",
            title: "Spare",
            prompt: "Spend it.",
            trigger: {
                kind: "allowance_expiring",
                tiers: [
                    { unused_pct: 25, hours_left: 3 },
                    { unused_pct: 10, hours_left: 1 },
                ],
            },
            tz: new Intl.DateTimeFormat().resolvedOptions().timeZone,
            enabled: true,
        });
    });

    // ── Pin dialogs ──
    const pinDialog = (): HTMLElement | null => document.querySelector('[data-look="new"] .mn_DeviceSheet.mn_PinSheet');

    it("pins a conversation through savePin, refusing an empty label, and shows a failure", async () => {
        const client = signedInClient({}, { journalPins: [] });
        const savePin = jest
            .spyOn(client, "savePin")
            .mockResolvedValueOnce("Couldn't pin: the journal is unreachable.")
            .mockResolvedValue(undefined);
        const onClose = jest.fn();
        await render(
            <PinDialog
                client={client}
                state={client.getSnapshot()}
                target={{ kind: "edit", convoId: "c2" }}
                onClose={onClose}
            />,
        );
        const sheet = pinDialog()!;
        expect(sheet.querySelector("h2")!.textContent).toBe("Pin to sidebar");
        expect(sheet.querySelector<HTMLInputElement>("#mj-pin-label")!.value).toBe("Weekly review");
        expect(document.activeElement).toBe(sheet.querySelector("#mj-pin-label"));
        expect(sheet.querySelector('[data-action="unpin"]')).toBeNull();
        expect(sheet.querySelector('.mj_NewSessionSheet_head [data-action="save-pin"]')!.textContent).toBe("Pin");

        await type(sheet.querySelector("#mj-pin-label"), "   ");
        expect(button(sheet, "Pin")!.disabled).toBe(true);

        await type(sheet.querySelector("#mj-pin-label"), "Review");
        await type(sheet.querySelector('[aria-label="Search emoji"]'), "zzzz");
        expect(sheet.querySelector(".mn_PinPicker_none")!.textContent).toBe("Nothing matches “zzzz”.");
        await type(sheet.querySelector('[aria-label="Search emoji"]'), "📌");
        // A search hides the first-letter tile and leaves the matches only.
        expect(sheet.querySelector('[aria-label="Use first letter"]')).toBeNull();
        const pin = sheet.querySelector<HTMLButtonElement>('[aria-label="pin"]')!;
        await act(async () => pin.focus());
        await act(async () => pin.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })));
        expect(document.activeElement).toBe(pin);
        await act(async () => pin.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
        await act(async () => pin.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
        expect(sheet.querySelector('[aria-label="Emoji picker"]')).toBeNull();
        expect(onClose).not.toHaveBeenCalled();
        await click(button(sheet, "Use first letter"));
        expect(sheet.querySelector(".mn_PinSheet_glyph")!.textContent).toBe("R");
        await click(button(sheet, "Emoji"));
        await click(sheet.querySelector('[aria-label="pin"]'));
        expect(sheet.querySelector(".mn_PinSheet_glyph")!.textContent).toBe("📌");
        await click(button(sheet, "Pin"));
        expect(savePin).toHaveBeenCalledWith("c2", { label: "Review", emoji: "📌" });
        expect(sheet.querySelector('[role="alert"]')!.textContent).toBe("Couldn't pin: the journal is unreachable.");
        expect(onClose).not.toHaveBeenCalled();
        await click(button(sheet, "Pin"));
        expect(onClose).toHaveBeenCalled();
    });

    it("groups browse options and searches across groups", async () => {
        const client = signedInClient({}, { journalPins: [] });
        await render(
            <PinDialog
                client={client}
                state={client.getSnapshot()}
                target={{ kind: "edit", convoId: "c2" }}
                onClose={jest.fn()}
            />,
        );
        const sheet = pinDialog()!;
        const picker = sheet.querySelector('[aria-label="Emoji picker"]')!;
        const search = sheet.querySelector('[aria-label="Search emoji"]');
        expect(Array.from(picker.querySelectorAll("h3"), (heading) => heading.textContent)).toEqual([
            "Work",
            "People & faces",
            "Animals & nature",
            "Food",
            "Places & travel",
            "Objects",
            "Symbols",
        ]);
        expect(picker.querySelector("button")?.getAttribute("aria-label")).toBe("Use first letter");
        const lastWork = picker.querySelector<HTMLButtonElement>('[aria-label="idea"]')!;
        await act(async () => lastWork.focus());
        await act(async () =>
            lastWork.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })),
        );
        expect(document.activeElement?.textContent).toBe("😀");

        await type(search, " COMPUTER ");
        expect(picker.querySelectorAll("h3")).toHaveLength(0);
        expect(Array.from(picker.querySelectorAll("button"), (tile) => tile.textContent)).toEqual(["👩‍💻", "💻"]);
        await type(search, "");
        expect(picker.querySelector("h3")?.textContent).toBe("Work");
        expect(picker.querySelector("button")?.tabIndex).toBe(0);
    });

    it("offers a pasted emoji, rejects arbitrary text, and saves the full glyph", async () => {
        const custom = "👩🏿‍❤️‍💋‍👨🏻";
        const putPin = jest.fn().mockResolvedValue({ pins: [{ ...PIN, emoji: custom }], limit: 5 });
        const client = signedInClient({ putPin }, { journalPins: [PIN] });
        const onClose = jest.fn();
        await render(
            <PinDialog
                client={client}
                state={client.getSnapshot()}
                target={{ kind: "edit", convoId: "c1" }}
                onClose={onClose}
            />,
        );
        const sheet = pinDialog()!;
        const picker = sheet.querySelector('[aria-label="Emoji picker"]')!;
        const search = sheet.querySelector('[aria-label="Search emoji"]');
        for (const invalid of ["arbitrary text", "7", "🐬 text", "🐬🐬", "🐬‍"]) {
            await type(search, invalid);
            expect(picker.querySelector("button")).toBeNull();
        }
        await type(search, "👩");
        expect(Array.from(picker.querySelectorAll("button"), (tile) => tile.textContent)).toEqual(["👩", "👩‍💻"]);
        for (const glyph of ["🇨🇦", "7️⃣", "👍🏽", "🏽", custom]) {
            await type(search, glyph);
            expect(picker.querySelector("button")?.textContent).toBe(glyph);
        }
        await click(picker.querySelector("button"));
        expect(sheet.querySelector(".mn_PinSheet_glyph")?.textContent).toBe(custom);
        await click(button(sheet, "Save"));
        expect(putPin).toHaveBeenCalledWith("c1", { label: "Release", emoji: custom });
        expect(client.getSnapshot().journalPins?.[0].emoji).toBe(custom);
        expect(onClose).toHaveBeenCalled();
    });

    it("edits an existing pin with Save in the head, before the close button, and offers no Unpin or Move pin inside it", async () => {
        const client = signedInClient({}, { journalPins: [PIN] });
        const savePin = jest.spyOn(client, "savePin").mockResolvedValue(undefined);
        const onClose = jest.fn();
        await render(
            <PinDialog
                client={client}
                state={client.getSnapshot()}
                target={{ kind: "edit", convoId: "c1" }}
                onClose={onClose}
            />,
        );
        const sheet = pinDialog()!;
        expect(sheet.querySelector("h2")!.textContent).toBe("Edit pin");
        expect(sheet.querySelector('.mj_NewSessionSheet_head [data-action="save-pin"]')!.textContent).toBe("Save");
        expect(sheet.querySelector<HTMLInputElement>("#mj-pin-label")!.value).toBe("Release");
        expect(sheet.textContent).toContain("The name shows in place of the chat's title.");
        expect(button(sheet, "Unpin")).toBeUndefined();
        expect(button(sheet, "Move pin…")).toBeUndefined();
        expect(button(sheet, "Cancel")).toBeUndefined();
        expect(sheet.querySelector('[aria-label="Close"]')).not.toBeNull();
        await type(sheet.querySelector("#mj-pin-label"), "Desk");
        await act(async () => (sheet as HTMLFormElement).requestSubmit());
        await settle();
        expect(savePin).toHaveBeenCalledWith("c1", { label: "Desk", emoji: "" });
        expect(onClose).toHaveBeenCalled();
    });

    it("moves a pin through movePin and hands focus back to the menu item that opened it", async () => {
        const client = signedInClient({}, { journalPins: [PIN] });
        const movePin = jest.spyOn(client, "movePin").mockResolvedValue(undefined);
        function Host(): React.ReactElement {
            const [open, setOpen] = React.useState(false);
            return (
                <>
                    <button type="button" data-testid="opener" onClick={() => setOpen(true)}>
                        Move pin…
                    </button>
                    {open && (
                        <PinDialog
                            client={client}
                            state={client.getSnapshot()}
                            target={{ kind: "move", convoId: "c1" }}
                            onClose={() => setOpen(false)}
                        />
                    )}
                </>
            );
        }
        await render(<Host />);
        const opener = container.querySelector<HTMLButtonElement>('[data-testid="opener"]')!;
        opener.focus();
        await click(opener);
        const sheet = pinDialog()!;
        expect(sheet.querySelector("h2")!.textContent).toBe("Move pin");
        expect(sheet.querySelector('[aria-label="Close"]')).toBeNull();
        expect(document.activeElement).toBe(sheet.querySelector("input"));
        // The pinned conversation itself is not a target.
        const rows = [...sheet.querySelectorAll<HTMLButtonElement>("button[data-convo]")];
        expect(rows.map((row) => row.dataset.convo)).toEqual(["c_coord", "c2"]);
        await act(async () => {
            sheet
                .querySelector("input")!
                .dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
        });
        expect(document.activeElement).toBe(rows[0]);
        await act(async () => {
            rows[0].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
        });
        expect(document.activeElement).toBe(rows[1]);
        await click(rows[1]);
        expect(movePin).toHaveBeenCalledWith("c1", "c2");
        expect(pinDialog()).toBeNull();
        expect(document.activeElement).toBe(opener);
        await click(opener);
        const reopened = pinDialog()!;
        await act(async () =>
            reopened
                .querySelector("input")!
                .dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })),
        );
        expect(pinDialog()).toBeNull();
        expect(document.activeElement).toBe(opener);
        await click(opener);
        const search = pinDialog()!.querySelector("input")!;
        await type(search, "weekly");
        await act(async () => search.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
        expect(movePin).toHaveBeenCalledTimes(2);
        expect(movePin).toHaveBeenLastCalledWith("c1", "c2");
        expect(document.activeElement).toBe(opener);
    });

    it("keeps the move sheet open with the error when movePin fails", async () => {
        const client = signedInClient({}, { journalPins: [PIN] });
        jest.spyOn(client, "movePin").mockResolvedValue("That conversation can't be pinned.");
        const onClose = jest.fn();
        await render(
            <PinDialog
                client={client}
                state={client.getSnapshot()}
                target={{ kind: "move", convoId: "c1" }}
                onClose={onClose}
            />,
        );
        const sheet = pinDialog()!;
        expect(sheet.textContent).toContain("“Release” at another conversation");
        await click(sheet.querySelector('button[data-convo="c2"]'));
        expect(sheet.querySelector('[role="alert"]')!.textContent).toBe("That conversation can't be pinned.");
        expect(onClose).not.toHaveBeenCalled();
    });

    // ── Shell look off ──

    describe("with the shell look off", () => {
        beforeEach(() => {
            localStorage.clear();
            reloadLooks({ fresh: true });
        });

        it("opens the current chooser and Routines sheet, unchanged", async () => {
            const client = signedInClient(
                {
                    coordinator: jest.fn().mockResolvedValue({ convo_id: null, consent: true }),
                    routines: jest.fn().mockResolvedValue({ routines: [routineRow()] }),
                },
                { coordinatorConvoId: null },
            );
            await render(<MatronApp client={client} />);
            await click(railCoordinator());
            expect(chooser()!.classList.contains("mj_PinSheet")).toBe(true);
            expect(document.querySelector('[data-look="new"].mn_CsScrim')).toBeNull();
            await click(button(chooser()!, "Cancel"));

            await click(container.querySelector(".mj_NavRail_settings"));
            await click(settingsSheet()!.querySelector('button[data-setting="routines"]'));
            expect(routinesSheet()!.classList.contains("mj_RoutinesSheet")).toBe(true);
            expect(routinesSheet()!.querySelector(".mj_RoutineRow")).not.toBeNull();
            expect(document.querySelector(".mn_Cs")).toBeNull();
        });

        it("opens the current pin dialog", async () => {
            const client = signedInClient({}, { journalPins: [PIN] });
            await render(
                <PinDialog
                    client={client}
                    state={client.getSnapshot()}
                    target={{ kind: "edit", convoId: "c1" }}
                    onClose={() => undefined}
                />,
            );
            expect(document.querySelector(".mj_PinSheet #mj-pin-label")).not.toBeNull();
            expect(document.querySelector(".mn_Cs")).toBeNull();
        });
    });
});
