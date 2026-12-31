/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";

import { MatronJournalClient } from "../client";
import { MatronApp } from "../components";
import { deferred as lazyDeferred, preloadDeferredUi } from "../lazy";
import { reloadLooks } from "../look";
import { readLastChoices, setRememberLastChoices, type SessionOptions, writeLastChoices } from "../new-session";
import { boxRow, boxRows } from "../new/boxes/model";
import { capacityLine, pickerBoxes } from "../new/newsession/model";
import { NewSessionSheetNew } from "../new/newsession/NewSessionSheetNew";
import type { BoxStatus, ClientState, DeviceDTO, Session } from "../types";

jest.mock("../../../res/matron-logo-simple.svg", () => "matron-logo.svg");

const NOW = 1_800_000_000_000;
const GB = 1024 ** 3;

const device = (id: number, name: string, over: Partial<DeviceDTO> = {}): DeviceDTO => ({
    device_id: id,
    kind: "agent",
    name,
    connected: true,
    is_self: false,
    ...over,
});

const weekly = (percent: number, over: Partial<BoxStatus> = {}): BoxStatus => ({
    reported_at: NOW - 60_000,
    activity: { live_sessions: 2, last_hour: [] },
    limits: {
        as_of: NOW,
        lines: [
            { id: "session", label: "Session", percent: 10 },
            {
                id: "week_all",
                label: "Week (all models)",
                percent,
                resets_at: new Date(NOW + 3 * 86_400_000).toISOString(),
            },
        ],
    },
    disk: { free_bytes: 88 * GB, total_bytes: 466 * GB },
    ...over,
});

describe("new session picker model", () => {
    const rows = (entries: Array<[DeviceDTO, BoxStatus | undefined]>) =>
        pickerBoxes(
            entries.map(([d]) => d),
            (d) => entries.find(([e]) => e.device_id === d.device_id)?.[1],
            () => undefined,
            NOW,
        );

    it("takes state, Near limit and the meters from the Boxes model", () => {
        const [a] = rows([[device(1, "box-a"), weekly(91)]]);
        const expected = boxRow(device(1, "box-a"), weekly(91), undefined, NOW);
        expect(a.row).toEqual(expected);
        expect(a.row.nearLimit?.text).toBe("Week 91%");
        expect(capacityLine(a)).toBe("2 live · 88 GiB free");
    });

    it("drops expired or undated usage without inventing a percentage", () => {
        const status = weekly(91);
        const expired = {
            ...status,
            limits: {
                ...status.limits!,
                lines: [{ id: "week_all", label: "Week", percent: 91, resets_at: new Date(NOW).toISOString() }],
            },
        };
        const undated = { ...status, limits: { ...status.limits!, as_of: 0 } };
        for (const report of [expired, undated]) {
            const [box] = rows([[device(1, "box-a"), report]]);
            expect(box.row.nearLimit).toBeNull();
            expect(capacityLine(box)).toBe("2 live · 88 GiB free");
        }
    });

    it("takes Most spare from the Boxes model, keeping the roster's order", () => {
        const entries: Array<[DeviceDTO, BoxStatus | undefined]> = [
            [device(1, "box-a"), weekly(60)],
            [device(2, "box-b"), weekly(34)],
            [device(3, "box-c", { connected: false }), weekly(5)],
        ];
        const boxes = rows(entries);
        expect(boxes.map((box) => box.row.name)).toEqual(["box-a", "box-b", "box-c"]);
        expect(boxes.map((box) => Boolean(box.row.mostSpare))).toEqual([false, true, false]);
        expect(capacityLine(boxes[1])).toBe("2 live · Week 34% · 88 GiB free");
        const screen = boxRows(
            entries.map(([d]) => d),
            (d) => entries.find(([e]) => e.device_id === d.device_id)?.[1],
            () => undefined,
            NOW,
        );
        for (const box of boxes)
            expect(box.row.mostSpare ?? null).toEqual(screen.find((row) => row.id === box.row.id)?.mostSpare ?? null);
    });

    it("names no Most spare with only one account to compare", () => {
        const boxes = rows([
            [device(1, "box-a"), weekly(20)],
            [device(2, "box-b"), undefined],
        ]);
        expect(boxes.some((box) => box.row.mostSpare)).toBe(false);
    });

    it("leaves the capacity line empty for a box with no report", () => {
        const [a] = rows([[device(1, "box-a", { connected: false }), undefined]]);
        expect(a.row.state).toBe("offline");
        expect(capacityLine(a)).toBe("");
    });
});

const SESSION: Session = {
    serverUrl: "https://journal.example",
    token: "token",
    deviceId: 1,
    userId: 2,
    username: "alice",
};

const OPTIONS: SessionOptions = {
    folders: [
        { path: "/srv/project", last_used: 2 },
        { path: "/home/user/workspace", last_used: 1 },
    ],
    models: [
        { value: "opus", label: "Opus" },
        { value: "sonnet", label: "Sonnet" },
    ],
    defaultModel: "opus",
    agents: ["claude", "codex"],
    defaultAgent: "claude",
    effortOptions: [
        { value: "low", label: "Low" },
        { value: "high", label: "High" },
    ],
};

const BOX_A = device(10, "box-a", { status: weekly(91), wakeable: true });
const BOX_B = device(11, "box-b", { status: weekly(30) });
const BOX_C = device(12, "box-c", { connected: false, status: weekly(10), wakeable: true });
const BOX_D = device(13, "box-d", { status: weekly(60) });

async function render(element: React.ReactElement): Promise<{ container: HTMLDivElement; root: Root }> {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    await act(async () => root.render(element));
    return { container, root };
}

const byText = (scope: ParentNode, selector: string, text: string): HTMLElement => {
    const match = [...scope.querySelectorAll<HTMLElement>(selector)].find((node) => node.textContent?.trim() === text);
    if (!match) throw new Error(`Missing ${selector} "${text}"`);
    return match;
};

const typeInto = (input: HTMLInputElement | HTMLTextAreaElement, value: string): void => {
    const proto = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
};

const modelButton = (dialog: HTMLElement): HTMLButtonElement =>
    dialog.querySelector<HTMLButtonElement>("button.mn_Ns_model")!;
const menu = (): HTMLElement | null => document.querySelector<HTMLElement>('[role="menu"].mn_Ns_menu');
const menuItems = (): HTMLButtonElement[] => [
    ...(menu()?.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]') ?? []),
];
const key = (target: Element, name: string): void => {
    target.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true }));
};

async function pickModel(dialog: HTMLElement, label: string): Promise<void> {
    await act(async () => modelButton(dialog).click());
    await act(async () => byText(menu()!, '[role="menuitemradio"]', label).click());
}

describe("New session sheet, new look", () => {
    let rendered: { container: HTMLDivElement; root: Root } | undefined;

    beforeAll(() => {
        (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    });

    beforeEach(() => localStorage.clear());

    afterEach(async () => {
        if (rendered) {
            await act(async () => rendered?.root.unmount());
            rendered.container.remove();
            rendered = undefined;
        }
        jest.restoreAllMocks();
        jest.useRealTimers();
    });

    async function open(
        client: MatronJournalClient,
        {
            boxes = [BOX_A, BOX_B, BOX_C, BOX_D],
            onClose = jest.fn(),
            ...props
        }: Partial<React.ComponentProps<typeof NewSessionSheetNew>> & { boxes?: DeviceDTO[] } = {},
    ): Promise<HTMLElement> {
        if (rendered) {
            await act(async () => rendered?.root.unmount());
            rendered.container.remove();
        }
        if (!jest.isMockFunction(client.listAgents)) jest.spyOn(client, "listAgents").mockResolvedValue(boxes);
        if (!jest.isMockFunction(client.sessionOptions))
            jest.spyOn(client, "sessionOptions").mockResolvedValue(OPTIONS);
        rendered = await render(<NewSessionSheetNew {...props} client={client} onClose={onClose} />);
        return document.querySelector<HTMLElement>('.mn_Ns[role="dialog"]')!;
    }

    /** A box's row: its radio and, beside it, its check or Wake. `q` searches both. */
    const boxRowFor = (dialog: HTMLElement, name: string) => {
        const picks = [...dialog.querySelectorAll<HTMLElement>(".mn_Ns_pick")];
        const index = picks.findIndex((pick) => pick.querySelector(".mn_Ns_boxName")?.textContent?.includes(name));
        const pick = picks[index] as HTMLButtonElement;
        const trail = dialog.querySelectorAll<HTMLElement>(".mn_Ns_boxTrail")[index];
        const q = (selector: string): HTMLElement | null =>
            pick.matches(selector)
                ? pick
                : (pick.querySelector<HTMLElement>(selector) ?? trail.querySelector<HTMLElement>(selector));
        return { pick, trail, q };
    };

    it("lays out box, folder, session and first task, with no Remember or Cancel, under the new look", async () => {
        const dialog = await open(new MatronJournalClient());
        expect(dialog.closest('[data-look="new"]')).not.toBeNull();
        expect(dialog.getAttribute("aria-modal")).toBe("true");
        expect([...dialog.querySelectorAll(".mn_Ns_sec")].map((node) => node.textContent)).toEqual([
            "Box",
            "Folder on box-a",
            "Session",
            "First task (optional)",
        ]);
        expect([...dialog.querySelectorAll(".mn_Ns_label")].map((node) => node.textContent)).toEqual([
            "Agent",
            "Model",
            "Effort",
            "Browser tools",
        ]);
        // Not in the design: no "Remember as my defaults" and no Cancel; the × closes the sheet.
        expect(dialog.querySelector('input[type="checkbox"]')).toBeNull();
        expect(dialog.textContent).not.toContain("Remember");
        expect(dialog.querySelector(".mn_Ns_foot")?.textContent).toBe("Start session");
        expect(dialog.querySelector('.mn_Ns_head button[aria-label="Close"]')).not.toBeNull();
        const folders = [...dialog.querySelectorAll('.mn_Ns_folders [role="radio"]')].map((n) => n.textContent);
        expect(folders).toEqual(["/srv/project", "/home/user/workspace", "Other folder…"]);
        // Focus lands on the picked folder, as in the current sheet.
        expect(document.activeElement?.textContent).toBe("/srv/project");
        const effort = [...dialog.querySelectorAll<HTMLElement>(".mn_Ns_seg")][1];
        expect([...effort.querySelectorAll("button")].map((b) => b.textContent)).toEqual([
            "Box default",
            "Low",
            "High",
        ]);
    });

    it("shows each box's state and capacity, Near limit and Most spare, and Wake for a sleeping one", async () => {
        const dialog = await open(new MatronJournalClient());
        const a = boxRowFor(dialog, "box-a");
        const b = boxRowFor(dialog, "box-b");
        const c = boxRowFor(dialog, "box-c");
        expect(a.q(".mn_Ns_state")?.textContent).toBe("Online");
        expect(dialog.querySelector(".mn_BoxChip_dot")).toBeNull();
        expect(a.q(".mn_Ns_tag_near")?.textContent).toBe("Near limit · Week 91%");
        expect(a.q(".mn_Ns_tag_near")?.getAttribute("title")).toBe("Claude Week at 91%");
        expect(a.q(".mn_Ns_meta")?.textContent).toBe("2 live · 88 GiB free");
        expect(a.q('[role="radio"]')?.getAttribute("aria-checked")).toBe("true");
        expect(b.q(".mn_Ns_tag_spare")?.textContent).toBe("Most spare");
        expect(b.q(".mn_Ns_tag_spare")?.getAttribute("title")).toMatch(/^Claude Week: 70% left/);
        expect(c.q(".mn_Ns_state")?.textContent).toBe("Asleep");
        expect(c.pick.disabled).toBe(true);
        expect(c.q('button[aria-label="Wake box-c"]')?.classList.contains("mn_PillButton_outline")).toBe(true);
        expect(a.q('button[aria-label^="Wake"]')).toBeNull();
        expect(dialog.querySelector(".mn_Ns_usage")).toBeNull();
        expect(dialog.querySelector(".mj_NewSessionSheet_usage")).toBeNull();
        expect(dialog.textContent).toContain("New session");
    });

    it("only offers Wake for asleep boxes with an explicit wakeable flag", async () => {
        const client = new MatronJournalClient();
        const probe = jest.spyOn(client, "probeAgent");
        const dialog = await open(client, {
            boxes: [
                BOX_A,
                BOX_C,
                device(20, "false", { connected: false, status: weekly(10), wakeable: false }),
                device(21, "missing", { connected: false, status: weekly(10) }),
                device(22, "offline", { connected: false, wakeable: true }),
            ],
        });
        expect(
            [...dialog.querySelectorAll('button[aria-label^="Wake "]')].map((b) => b.getAttribute("aria-label")),
        ).toEqual(["Wake box-c"]);
        expect(boxRowFor(dialog, "offline").q(".mn_Ns_state")?.textContent).toBe("Offline");
        expect(probe).not.toHaveBeenCalled();
    });

    it("does not suggest waking when all boxes are offline", async () => {
        const dialog = await open(new MatronJournalClient(), {
            boxes: [
                device(20, "offline", { connected: false, wakeable: true }),
                device(21, "offline2", { connected: false }),
            ],
        });
        expect(dialog.querySelector(".mn_Ns_hint")?.textContent).toBe("No box connected");
        expect(dialog.querySelector('button[aria-label^="Wake "]')).toBeNull();
    });

    it("ignores stale and expired usage in the displayed capacity and badge", async () => {
        jest.useFakeTimers().setSystemTime(NOW);
        const status = weekly(91);
        status.limits = {
            as_of: NOW,
            claude: { as_of: NOW - 3_600_001 },
            codex: { as_of: NOW },
            lines: [
                ...status.limits!.lines,
                { id: "codex:secondary", label: "Weekly", percent: 95, resets_at: new Date(NOW).toISOString() },
                { id: "codex:week_other", label: "Week other", percent: 42 },
            ],
        };
        const dialog = await open(new MatronJournalClient(), { boxes: [{ ...BOX_A, status }] });
        const row = boxRowFor(dialog, "box-a");
        expect(row.q(".mn_Ns_meta")?.textContent).not.toMatch(/91%|95%/);
        expect(row.q(".mn_Ns_meta")?.textContent).toContain("42%");
        expect(row.q(".mn_Ns_tag_near")).toBeNull();
    });

    it("loads the other box's folders when another box is picked", async () => {
        const client = new MatronJournalClient();
        const options = jest.spyOn(client, "sessionOptions").mockResolvedValue(OPTIONS);
        const dialog = await open(client);
        await act(async () => boxRowFor(dialog, "box-b").pick.click());
        expect(options).toHaveBeenLastCalledWith(11);
        expect(dialog.querySelector(".mn_Ns_folders")?.closest("section")?.textContent).toContain("Folder on box-b");
    });

    it("starts with the picks and effort, sends the first task and writes no defaults", async () => {
        const client = new MatronJournalClient();
        const start = jest.spyOn(client, "startSessionRpc").mockResolvedValue({ kind: "created", convoId: "new" });
        jest.spyOn(client, "selectConversation").mockResolvedValue(undefined);
        const send = jest.spyOn(client, "sendMessage").mockResolvedValue(true);
        jest.spyOn(client, "getSnapshot").mockReturnValue({
            ...new MatronJournalClient().getSnapshot(),
            conversations: [{ id: "new" } as never],
        });
        const onClose = jest.fn();
        const dialog = await open(client, { onClose });
        await act(async () => byText(dialog, '.mn_Ns_folders [role="radio"]', "/home/user/workspace").click());
        await pickModel(dialog, "Sonnet");
        await act(async () => byText(dialog, ".mn_Ns_segItem", "High").click());
        await act(async () => dialog.querySelector<HTMLButtonElement>('[role="switch"]')!.click());
        await act(async () => typeInto(dialog.querySelector("textarea")!, "Fix the flaky test."));
        await act(async () => byText(dialog, "button", "Start session").click());
        expect(start).toHaveBeenCalledWith(10, "/home/user/workspace", true, {
            model: "sonnet",
            agent: "claude",
            effort: "high",
            idempotencyKey: expect.any(String),
        });
        expect(onClose).toHaveBeenCalledWith(true);
        await act(async () => undefined);
        expect(send).toHaveBeenCalledWith("Fix the flaky test.", "new");
        expect(localStorage.getItem("matron.newSessionDefaults.10")).toBeNull();
        expect(localStorage.getItem("matron.newSessionBox")).toBeNull();
    });

    const accountClient = (): MatronJournalClient => {
        const client = new MatronJournalClient();
        const snapshot = { ...client.getSnapshot(), session: SESSION };
        jest.spyOn(client, "getSnapshot").mockReturnValue(snapshot);
        jest.spyOn(client, "selectConversation").mockResolvedValue(undefined);
        return client;
    };

    const checkedFolder = (dialog: HTMLElement): string | null | undefined =>
        dialog.querySelector('.mn_Ns_folders [aria-checked="true"] .mn_Ns_path')?.textContent;

    it("ignores saved choices and does not replace them while the preference is off", async () => {
        setRememberLastChoices(SESSION, true);
        writeLastChoices(SESSION, 10, { model: "sonnet" });
        setRememberLastChoices(SESSION, false);
        const client = accountClient();
        jest.spyOn(client, "startSessionRpc").mockResolvedValue({ kind: "created", convoId: "new" });
        const dialog = await open(client);
        expect(modelButton(dialog).textContent).toBe("Opus");
        await act(async () => byText(dialog, "button", "Start session").click());
        setRememberLastChoices(SESSION, true);
        expect(readLastChoices(SESSION, 10)).toEqual({ model: "sonnet" });
    });

    it("restores successful choices on the same box, including default effort and no browser tools", async () => {
        setRememberLastChoices(SESSION, true);
        const client = accountClient();
        const start = jest.spyOn(client, "startSessionRpc").mockResolvedValue({ kind: "created", convoId: "new" });
        let dialog = await open(client);
        const folder = OPTIONS.folders[1].path;
        await act(async () => byText(dialog, '.mn_Ns_folders [role="radio"]', folder).click());
        await pickModel(dialog, "Sonnet");
        await act(async () => dialog.querySelector<HTMLButtonElement>('[role="switch"]')!.click());
        await act(async () => byText(dialog, "button", "Start session").click());
        expect(readLastChoices(SESSION, 10)).toEqual({ folder, agent: "claude", model: "sonnet", effort: "" });
        localStorage.setItem("matron.newSessionDefaults.10", JSON.stringify({ effort: "high" }));
        dialog = await open(client);
        expect(checkedFolder(dialog)).toBe(folder);
        expect(modelButton(dialog).textContent).toBe("Sonnet");
        expect(byText(dialog, ".mn_Ns_segItem", "Box default").getAttribute("aria-checked")).toBe("true");
        expect(dialog.querySelector('[role="switch"]')?.getAttribute("aria-checked")).toBe("false");
        await act(async () => boxRowFor(dialog, "box-b").pick.click());
        expect(modelButton(dialog).textContent).toBe("Opus");
        expect(checkedFolder(dialog)).toBe(OPTIONS.folders[0].path);
        expect(start).toHaveBeenCalledTimes(1);
    });

    it("drops choices absent from the box's offer", async () => {
        setRememberLastChoices(SESSION, true);
        writeLastChoices(SESSION, 10, { folder: "/srv/gone", agent: "codex", model: "gone", effort: "gone" });
        const client = accountClient();
        jest.spyOn(client, "sessionOptions").mockResolvedValue({ ...OPTIONS, agents: ["claude"] });
        const start = jest.spyOn(client, "startSessionRpc").mockResolvedValue({ kind: "error", message: "Busy" });
        const dialog = await open(client);
        expect(checkedFolder(dialog)).toBe(OPTIONS.folders[0].path);
        expect(modelButton(dialog).textContent).toBe("Opus");
        expect(byText(dialog, ".mn_Ns_segItem", "Box default").getAttribute("aria-checked")).toBe("true");
        await act(async () => byText(dialog, "button", "Start session").click());
        expect(start).toHaveBeenCalledWith(10, OPTIONS.folders[0].path, false, {
            agent: undefined,
            model: "opus",
            effort: undefined,
            idempotencyKey: expect.any(String),
        });
        expect(readLastChoices(SESSION, 10)?.folder).toBe("/srv/gone");
    });

    it("does not apply a late offer or saved choices for a different box", async () => {
        setRememberLastChoices(SESSION, true);
        writeLastChoices(SESSION, 10, { model: "sonnet", effort: "high" });
        writeLastChoices(SESSION, 11, { model: "default", effort: "low" });
        const client = accountClient();
        let reply!: (offer: SessionOptions) => void;
        jest.spyOn(client, "sessionOptions")
            .mockReturnValueOnce(new Promise((resolve) => (reply = resolve)))
            .mockResolvedValue(OPTIONS);
        const dialog = await open(client);
        await act(async () => boxRowFor(dialog, "box-b").pick.click());
        await act(async () => reply(OPTIONS));
        expect(dialog.textContent).toContain("Folder on box-b");
        expect(modelButton(dialog).textContent).toBe("Default");
        expect(byText(dialog, ".mn_Ns_segItem", "Low").getAttribute("aria-checked")).toBe("true");
    });

    it("pre-fills the remembered effort for the box", async () => {
        localStorage.setItem("matron.newSessionDefaults.10", JSON.stringify({ effort: "low" }));
        const dialog = await open(new MatronJournalClient());
        expect(byText(dialog, ".mn_Ns_segItem", "Low").getAttribute("aria-checked")).toBe("true");
    });

    it("disables model, effort and browser tools for Codex and leaves them off the start", async () => {
        const client = new MatronJournalClient();
        const start = jest.spyOn(client, "startSessionRpc").mockResolvedValue({ kind: "uncertain" });
        const dialog = await open(client);
        await act(async () => byText(dialog, ".mn_Ns_segItem", "High").click());
        await act(async () => byText(dialog, ".mn_Ns_segItem", "Codex").click());
        expect(modelButton(dialog).disabled).toBe(true);
        expect(modelButton(dialog).textContent).toBe("Default");
        expect(byText(dialog, ".mn_Ns_segItem", "High").hasAttribute("disabled")).toBe(true);
        expect(dialog.querySelector<HTMLButtonElement>('[role="switch"]')!.disabled).toBe(true);
        expect(dialog.textContent).toContain("Codex picks its own model");
        expect(dialog.textContent).toContain("Not available for Codex sessions");
        await act(async () => byText(dialog, "button", "Start session").click());
        expect(start).toHaveBeenCalledWith(10, "/srv/project", false, {
            model: undefined,
            agent: "codex",
            effort: undefined,
            idempotencyKey: expect.any(String),
        });
        // Uncertain: says so, and offers Close, or the same start again.
        expect(dialog.textContent).toContain("May have started. Check your list before trying again.");
        expect(dialog.querySelector(".mn_Ns_foot")?.textContent).toBe("Try again");
    });

    it("refuses an empty Other folder, and shows the box's bad-folder error on the field", async () => {
        const client = new MatronJournalClient();
        const start = jest.spyOn(client, "startSessionRpc").mockResolvedValue({
            kind: "error",
            code: "bad_workdir",
            message: "ignored",
        });
        const dialog = await open(client);
        await act(async () => byText(dialog, '.mn_Ns_folders [role="radio"]', "Other folder…").click());
        await act(async () => byText(dialog, "button", "Start session").click());
        expect(start).not.toHaveBeenCalled();
        expect(dialog.querySelector('.mn_Ns_fieldError[role="alert"]')?.textContent).toBe(
            "That folder doesn’t exist on the box.",
        );
        const input = dialog.querySelector<HTMLInputElement>(".mn_Ns_input")!;
        await act(async () => typeInto(input, "/opt/elsewhere"));
        await act(async () => byText(dialog, "button", "Start session").click());
        expect(start).toHaveBeenCalledWith(10, "/opt/elsewhere", false, expect.anything());
        const error = dialog.querySelector('.mn_Ns_fieldError[role="alert"]')!;
        expect(input.getAttribute("aria-describedby")).toBe(error.id);
        expect(input.getAttribute("aria-invalid")).toBe("true");
    });

    it("shows any other start error and keeps the sheet open", async () => {
        const client = new MatronJournalClient();
        jest.spyOn(client, "startSessionRpc").mockResolvedValue({ kind: "error", message: "Box is busy." });
        const onClose = jest.fn();
        const dialog = await open(client, { onClose });
        await act(async () => byText(dialog, "button", "Start session").click());
        expect(dialog.querySelector('.mn_Ns_foot [role="alert"]')?.textContent).toBe("Box is busy.");
        expect(onClose).not.toHaveBeenCalled();
    });

    it("cannot be closed while a start is in flight; Escape and the scrim close it otherwise", async () => {
        const client = new MatronJournalClient();
        let finish!: (value: { kind: "uncertain" }) => void;
        jest.spyOn(client, "startSessionRpc").mockReturnValue(new Promise((resolve) => (finish = resolve)));
        const onClose = jest.fn();
        const dialog = await open(client, { onClose });
        await act(async () => byText(dialog, "button", "Start session").click());
        expect(byText(dialog, "button", "Starting…").hasAttribute("disabled")).toBe(true);
        await act(async () => dialog.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
        expect(onClose).not.toHaveBeenCalled();
        await act(async () => finish({ kind: "uncertain" }));
        await act(async () => dialog.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
        expect(onClose).toHaveBeenCalledWith(false);
        onClose.mockClear();
        await act(async () => dialog.parentElement!.click());
        expect(onClose).toHaveBeenCalledWith(false);
    });

    it("offers Retry when the boxes or a box's options cannot be loaded", async () => {
        const client = new MatronJournalClient();
        const list = jest.spyOn(client, "listAgents").mockRejectedValueOnce(new Error("down"));
        const options = jest.spyOn(client, "sessionOptions").mockRejectedValueOnce(new Error("down"));
        const dialog = await open(client);
        expect(dialog.querySelector('[role="alert"]')?.textContent).toContain("Couldn’t reach the box.");
        expect((byText(dialog, "button", "Start session") as HTMLButtonElement).disabled).toBe(true);
        await act(async () => typeInto(dialog.querySelector("textarea")!, "Review the notes"));
        list.mockResolvedValue([BOX_A]);
        await act(async () => byText(dialog, "button", "Retry").click());
        expect(dialog.querySelector('[role="alert"]')?.textContent).toContain("Couldn’t reach the box.");
        expect(dialog.querySelector(".mn_Ns_boxes")).not.toBeNull();
        options.mockResolvedValue(OPTIONS);
        await act(async () => byText(dialog, "button", "Retry").click());
        expect(dialog.querySelector(".mn_Ns_folders")).not.toBeNull();
        expect((byText(dialog, "button", "Start session") as HTMLButtonElement).disabled).toBe(false);
        expect(dialog.querySelector("textarea")?.value).toBe("Review the notes");
    });

    it("keeps Start disabled while the box list loads, then enables it when the form is ready", async () => {
        const client = new MatronJournalClient();
        let finish!: (boxes: DeviceDTO[]) => void;
        jest.spyOn(client, "listAgents").mockReturnValue(new Promise((resolve) => (finish = resolve)));
        const start = jest.spyOn(client, "startSessionRpc");
        const dialog = await open(client);
        expect(dialog.querySelector('[role="status"]')?.textContent).toContain("Loading…");
        const button = byText(dialog, "button", "Start session") as HTMLButtonElement;
        expect(button.disabled).toBe(true);
        button.click();
        expect(start).not.toHaveBeenCalled();
        await act(async () => finish([BOX_A]));
        expect((byText(dialog, "button", "Start session") as HTMLButtonElement).disabled).toBe(false);
    });

    it("says so when the account has no box", async () => {
        const dialog = await open(new MatronJournalClient(), { boxes: [] });
        expect(dialog.textContent).toContain("No box connected");
        expect((byText(dialog, "button", "Start session") as HTMLButtonElement).disabled).toBe(true);
    });

    it("wakes a sleeping box from its row and picks it when no box was up", async () => {
        jest.useFakeTimers();
        const client = new MatronJournalClient();
        const probe = jest.spyOn(client, "probeAgent").mockResolvedValueOnce("booting").mockResolvedValueOnce("up");
        const options = jest.spyOn(client, "sessionOptions").mockResolvedValue(OPTIONS);
        const dialog = await open(client, { boxes: [BOX_C] });
        expect(dialog.textContent).toContain("Wake a box to start a session on it.");
        expect(options).not.toHaveBeenCalled();
        await act(async () => dialog.querySelector<HTMLButtonElement>('button[aria-label="Wake box-c"]')!.click());
        expect(boxRowFor(dialog, "box-c").q(".mn_Ns_state")?.textContent).toBe("Waking…");
        expect(dialog.querySelector('[aria-label="Waking box-c"]')).not.toBeNull();
        expect(dialog.querySelector('[aria-label="Wake box-c"]')).toBeNull();
        await act(async () => jest.advanceTimersByTimeAsync(3_000));
        expect(probe).toHaveBeenCalledTimes(2);
        expect(boxRowFor(dialog, "box-c").q(".mn_Ns_state")?.textContent).toBe("Online");
        expect(options).toHaveBeenCalledWith(12);
        expect(dialog.querySelector(".mn_Ns_folders")).not.toBeNull();
    });

    it("says a box did not wake and offers to try again", async () => {
        const client = new MatronJournalClient();
        jest.spyOn(client, "probeAgent").mockResolvedValue("failed");
        const dialog = await open(client);
        await act(async () => dialog.querySelector<HTMLButtonElement>('button[aria-label="Wake box-c"]')!.click());
        const row = boxRowFor(dialog, "box-c");
        expect(row.q(".mn_Ns_state")?.textContent).toBe("Didn't wake");
        expect(row.q('button[aria-label="Try again to wake box-c"]')?.textContent).toBe("Try again");
        await act(async () => (row.q('button[aria-label="Try again to wake box-c"]') as HTMLButtonElement).click());
        expect(client.probeAgent).toHaveBeenCalledTimes(2);
        // The box that was picked stays picked.
        expect(boxRowFor(dialog, "box-a").q('[role="radio"]')?.getAttribute("aria-checked")).toBe("true");
    });

    it("drops the Coordinator model on a box without it and retries with the same picks", async () => {
        const client = new MatronJournalClient();
        (client as unknown as { state: ClientState }).state = { ...client.getSnapshot(), session: SESSION };
        setRememberLastChoices(SESSION, true);
        writeLastChoices(SESSION, 11, { model: "sonnet", effort: "high" });
        jest.spyOn(client, "sessionOptions").mockResolvedValue({
            ...OPTIONS,
            models: [{ value: "sonnet", label: "Sonnet" }],
            defaultModel: "sonnet",
        });
        const start = jest.spyOn(client, "startSessionRpc").mockResolvedValue({ kind: "uncertain" });
        const dialog = await open(client, { boxes: [BOX_B], initialModel: "opus", onCreated: jest.fn() });
        expect(modelButton(dialog).textContent).toBe("Default");
        await act(async () => byText(dialog, "button", "Start session").click());
        expect(dialog.textContent).toContain("May have started. Check your list before trying again.");
        await act(async () => byText(dialog, "button", "Try again").click());
        expect(start).toHaveBeenCalledTimes(2);
        expect(start).toHaveBeenCalledWith(11, "/srv/project", false, {
            agent: "claude",
            model: undefined,
            effort: "high",
            idempotencyKey: expect.any(String),
        });
        expect(start.mock.calls[1]).toEqual(start.mock.calls[0]);
    });

    it("wakes Coordinator boxes independently and stops probing when the sheet closes", async () => {
        jest.useFakeTimers();
        const client = new MatronJournalClient();
        let answer!: (result: "up") => void;
        const firstWake = new Promise<"up">((resolve) => (answer = resolve));
        const probe = jest
            .spyOn(client, "probeAgent")
            .mockImplementation((id) => (id === 12 ? firstWake : Promise.resolve("booting")));
        const onClose = jest.fn();
        const dialog = await open(client, {
            boxes: [BOX_A, { ...BOX_C, wakeable: undefined }, { ...BOX_D, connected: false }],
            onClose,
            onCreated: jest.fn(),
        });
        await act(async () => dialog.querySelector<HTMLButtonElement>('[aria-label="Wake box-c"]')!.click());
        await act(async () => dialog.querySelector<HTMLButtonElement>('[aria-label="Wake box-d"]')!.click());
        expect(probe.mock.calls).toEqual([[12], [13]]);
        await act(async () => answer("up"));
        expect(boxRowFor(dialog, "box-c").q(".mn_Ns_state")?.textContent).toBe("Online");
        expect(boxRowFor(dialog, "box-d").q(".mn_Ns_state")?.textContent).toBe("Waking…");
        expect(boxRowFor(dialog, "box-a").pick.getAttribute("aria-checked")).toBe("true");
        await act(async () => dialog.querySelector<HTMLButtonElement>('[aria-label="Close"]')!.click());
        await act(async () => jest.advanceTimersByTimeAsync(30_000));
        expect(onClose).toHaveBeenCalledWith(false);
        expect(probe).toHaveBeenCalledTimes(2);
    });

    describe("while a start is in flight", () => {
        it("freezes every pick, keeps focus where it is, and lands the outcome on the same box", async () => {
            const client = new MatronJournalClient();
            let finish!: (value: { kind: "error"; message: string }) => void;
            jest.spyOn(client, "startSessionRpc").mockReturnValue(new Promise((resolve) => (finish = resolve)));
            const options = jest.spyOn(client, "sessionOptions").mockResolvedValue(OPTIONS);
            const dialog = await open(client);
            await act(async () => byText(dialog, "button", "Start session").click());
            const second = byText(dialog, '.mn_Ns_folders [role="radio"]', "/home/user/workspace");
            expect(second.getAttribute("aria-disabled")).toBe("true");
            expect(second.hasAttribute("disabled")).toBe(false);
            second.focus();
            await act(async () => second.click());
            expect(second.getAttribute("aria-checked")).toBe("false");
            expect(document.activeElement).toBe(second);
            await act(async () => boxRowFor(dialog, "box-b").pick.click());
            expect(options).toHaveBeenCalledTimes(1);
            await act(async () => byText(dialog, ".mn_Ns_segItem", "Codex").click());
            expect(byText(dialog, ".mn_Ns_segItem", "Claude").getAttribute("aria-checked")).toBe("true");
            await act(async () => byText(dialog, ".mn_Ns_segItem", "High").click());
            expect(byText(dialog, ".mn_Ns_segItem", "High").getAttribute("aria-checked")).toBe("false");
            await act(async () => modelButton(dialog).click());
            expect(menu()).toBeNull();
            expect(modelButton(dialog).textContent).toBe("Opus");
            await act(async () => dialog.querySelector<HTMLButtonElement>('[role="switch"]')!.click());
            expect(dialog.querySelector('[role="switch"]')!.getAttribute("aria-checked")).toBe("false");
            expect(dialog.querySelector<HTMLTextAreaElement>("textarea")!.readOnly).toBe(true);
            await act(async () => finish({ kind: "error", message: "Box is busy." }));
            expect(dialog.querySelector(".mn_Ns_folders")?.closest("section")?.textContent).toContain(
                "Folder on box-a",
            );
            expect(dialog.querySelector('.mn_Ns_foot [role="alert"]')?.textContent).toBe("Box is busy.");
            // Unfrozen again.
            await act(async () => second.click());
            expect(second.getAttribute("aria-checked")).toBe("true");
        });
    });

    describe("box state while the sheet is open", () => {
        it("turns a box Online when it sends a new report", async () => {
            const client = new MatronJournalClient();
            const dialog = await open(client);
            expect(boxRowFor(dialog, "box-c").pick.disabled).toBe(true);
            await act(async () =>
                (client as unknown as { handleFrame(frame: unknown): Promise<void> }).handleFrame({
                    kind: "box_status",
                    device_id: BOX_C.device_id,
                    reported_at: Date.now() + 1_000,
                    activity: { live_sessions: 0, last_hour: [] },
                }),
            );
            const c = boxRowFor(dialog, "box-c");
            expect(c.q(".mn_Ns_state")?.textContent).toBe("Online");
            expect(c.pick.disabled).toBe(false);
            expect(c.q('button[aria-label="Wake box-c"]')).toBeNull();
        });

        it("marks a box down when it can't be reached for its options", async () => {
            const client = new MatronJournalClient();
            jest.spyOn(client, "sessionOptions").mockRejectedValue(
                Object.assign(new Error("agent_unreachable"), { reach: true }),
            );
            const dialog = await open(client);
            const a = boxRowFor(dialog, "box-a");
            expect(a.q(".mn_Ns_state")?.textContent).toBe("Asleep");
            expect(a.q('button[aria-label="Wake box-a"]')).not.toBeNull();
            expect(dialog.querySelector('[role="alert"]')?.textContent).toContain("Couldn’t reach the box.");
        });

        it("keeps a box up when the box itself refused the ask", async () => {
            const client = new MatronJournalClient();
            jest.spyOn(client, "sessionOptions").mockRejectedValue(
                Object.assign(new Error("bad_request"), { reach: false }),
            );
            const dialog = await open(client);
            expect(boxRowFor(dialog, "box-a").q(".mn_Ns_state")?.textContent).toBe("Online");
        });

        it("marks a box down when a start can't reach it", async () => {
            const client = new MatronJournalClient();
            jest.spyOn(client, "startSessionRpc").mockResolvedValue({
                kind: "error",
                reach: true,
                message: "Couldn't reach that box — try again.",
            });
            const dialog = await open(client);
            await act(async () => byText(dialog, "button", "Start session").click());
            expect(boxRowFor(dialog, "box-a").q('button[aria-label="Wake box-a"]')).not.toBeNull();
            expect(dialog.querySelector('.mn_Ns_foot [role="alert"]')?.textContent).toBe(
                "Couldn't reach that box — try again.",
            );
        });
    });

    it("uses a new start key once the picks change or after a refusal", async () => {
        const client = new MatronJournalClient();
        const start = jest.spyOn(client, "startSessionRpc").mockResolvedValue({ kind: "error", message: "No." });
        const dialog = await open(client);
        const key = (call: number): string => (start.mock.calls[call][3] as { idempotencyKey: string }).idempotencyKey;
        await act(async () => byText(dialog, "button", "Start session").click());
        await act(async () => byText(dialog, "button", "Start session").click());
        await act(async () => byText(dialog, '.mn_Ns_folders [role="radio"]', "/home/user/workspace").click());
        await act(async () => byText(dialog, "button", "Start session").click());
        await act(async () => byText(dialog, ".mn_Ns_segItem", "High").click());
        await act(async () => byText(dialog, "button", "Start session").click());
        await act(async () => dialog.querySelector<HTMLButtonElement>('[role="switch"]')!.click());
        await act(async () => byText(dialog, "button", "Start session").click());
        const keys = [0, 1, 2, 3, 4].map(key);
        expect(new Set(keys).size).toBe(5);
    });

    it("keeps the start key for an identical retry after an uncertain start", async () => {
        const client = new MatronJournalClient();
        const start = jest
            .spyOn(client, "startSessionRpc")
            .mockResolvedValueOnce({ kind: "uncertain" })
            .mockResolvedValueOnce({ kind: "created", convoId: "new" });
        jest.spyOn(client, "selectConversation").mockResolvedValue(undefined);
        const onClose = jest.fn();
        const dialog = await open(client, { onClose });
        await act(async () => byText(dialog, "button", "Start session").click());
        await act(async () => byText(dialog, "button", "Try again").click());
        expect(start).toHaveBeenCalledTimes(2);
        expect(start.mock.calls[1]).toEqual(start.mock.calls[0]);
        expect(onClose).toHaveBeenCalledWith(true);
    });

    it("pre-fills the stored defaults and leaves them as they were after a start", async () => {
        const stored = JSON.stringify({
            folder: "/home/user/workspace",
            agent: "claude",
            model: "sonnet",
            effort: "high",
        });
        localStorage.setItem("matron.newSessionDefaults.10", stored);
        const client = new MatronJournalClient();
        const start = jest.spyOn(client, "startSessionRpc").mockResolvedValue({ kind: "created", convoId: "new" });
        jest.spyOn(client, "selectConversation").mockResolvedValue(undefined);
        const dialog = await open(client);
        // The stored folder is the picked one, tagged default.
        const storedFolder = byText(dialog, '.mn_Ns_folders [role="radio"]', "/home/user/workspacedefault");
        expect(storedFolder.getAttribute("aria-checked")).toBe("true");
        expect(modelButton(dialog).textContent).toBe("Sonnet");
        expect(byText(dialog, ".mn_Ns_segItem", "High").getAttribute("aria-checked")).toBe("true");
        await act(async () => byText(dialog, '.mn_Ns_folders [role="radio"]', "/srv/project").click());
        await act(async () => byText(dialog, ".mn_Ns_segItem", "Codex").click());
        await act(async () => byText(dialog, "button", "Start session").click());
        expect(start).toHaveBeenCalledWith(10, "/srv/project", false, expect.objectContaining({ agent: "codex" }));
        expect(localStorage.getItem("matron.newSessionDefaults.10")).toBe(stored);
    });

    it("closes by its ×, returning focus to the opener", async () => {
        const opener = document.createElement("button");
        document.body.append(opener);
        opener.focus();
        const onClose = jest.fn();
        const client = new MatronJournalClient();
        const dialog = await open(client, { onClose });
        expect(document.activeElement).not.toBe(opener);
        await act(async () =>
            dialog.querySelector<HTMLButtonElement>('.mn_Ns_head button[aria-label="Close"]')!.click(),
        );
        expect(onClose).toHaveBeenCalledWith(false);
        await act(async () => rendered?.root.unmount());
        rendered!.container.remove();
        rendered = undefined;
        expect(document.activeElement).toBe(opener);
        opener.remove();
    });

    it("names the box's default effort and resets the effort when the model changes", async () => {
        const client = new MatronJournalClient();
        jest.spyOn(client, "sessionOptions").mockResolvedValue({ ...OPTIONS, defaultEffort: "high" });
        const dialog = await open(client);
        expect(byText(dialog, ".mn_Ns_segItem", "Box default (high)").getAttribute("aria-checked")).toBe("true");
        await act(async () => byText(dialog, ".mn_Ns_segItem", "Low").click());
        await pickModel(dialog, "Sonnet");
        expect(byText(dialog, ".mn_Ns_segItem", "Box default (high)").getAttribute("aria-checked")).toBe("true");
    });

    it("moves through a segmented control with the arrow keys, one tab stop per group", async () => {
        const dialog = await open(new MatronJournalClient());
        const agent = dialog.querySelector<HTMLElement>(".mn_Ns_seg")!;
        const tabbable = (group: Element): string[] =>
            [...group.querySelectorAll<HTMLElement>('[role="radio"]')]
                .filter((radio) => radio.tabIndex === 0)
                .map((radio) => radio.textContent!);
        expect(tabbable(agent)).toEqual(["Claude"]);
        byText(agent, "button", "Claude").focus();
        await act(async () => agent.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })));
        expect(byText(agent, "button", "Codex").getAttribute("aria-checked")).toBe("true");
        expect(document.activeElement?.textContent).toBe("Codex");
        expect(tabbable(agent)).toEqual(["Codex"]);
        await act(async () => agent.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true })));
        expect(byText(agent, "button", "Claude").getAttribute("aria-checked")).toBe("true");
        // The box group holds the radios only; Wake is a button beside it.
        const boxes = dialog.querySelector('.mn_Ns_boxes[role="radiogroup"]')!;
        expect(boxes.querySelector("button:not([role='radio'])")).toBeNull();
        expect(tabbable(boxes)).toEqual([expect.stringContaining("box-a")]);
    });

    it("shows the model as a menu button in place of a select", async () => {
        const dialog = await open(new MatronJournalClient());
        expect(dialog.querySelector("select")).toBeNull();
        const button = modelButton(dialog);
        expect(button.textContent).toBe("Opus");
        expect(button.getAttribute("aria-haspopup")).toBe("menu");
        expect(button.getAttribute("aria-expanded")).toBe("false");
        const labelled = button
            .getAttribute("aria-labelledby")!
            .split(" ")
            .map((id) => document.getElementById(id));
        expect(labelled.map((node) => node?.textContent)).toEqual(["Model", "Opus"]);
    });

    it("lists the box's models in the menu, the box default named, the current one checked", async () => {
        const dialog = await open(new MatronJournalClient());
        await act(async () => modelButton(dialog).click());
        expect(modelButton(dialog).getAttribute("aria-expanded")).toBe("true");
        expect(menu()?.getAttribute("aria-label")).toBe("Model");
        expect(menuItems().map((item) => item.textContent)).toEqual(["Opus (box default)", "Sonnet"]);
        expect(menuItems().map((item) => item.getAttribute("aria-checked"))).toEqual(["true", "false"]);
        expect(menuItems()[0].querySelector("svg")).not.toBeNull();
        expect(menuItems()[1].querySelector("svg")).toBeNull();
    });

    it("offers Default first when the box names no default model, and starts on it with no model", async () => {
        const client = new MatronJournalClient();
        jest.spyOn(client, "sessionOptions").mockResolvedValue({ ...OPTIONS, defaultModel: undefined });
        const start = jest.spyOn(client, "startSessionRpc").mockResolvedValue({ kind: "uncertain" });
        const dialog = await open(client);
        expect(modelButton(dialog).textContent).toBe("Default");
        await act(async () => modelButton(dialog).click());
        expect(menuItems().map((item) => item.textContent)).toEqual(["Default", "Opus", "Sonnet"]);
        expect(menuItems()[0].getAttribute("aria-checked")).toBe("true");
        await act(async () => key(menu()!, "Escape"));
        await act(async () => byText(dialog, "button", "Start session").click());
        expect(start).toHaveBeenCalledWith(10, "/srv/project", false, expect.objectContaining({ model: undefined }));
    });

    it("sends the model chosen from the menu with the start", async () => {
        const client = new MatronJournalClient();
        const start = jest.spyOn(client, "startSessionRpc").mockResolvedValue({ kind: "uncertain" });
        const dialog = await open(client);
        await pickModel(dialog, "Sonnet");
        expect(menu()).toBeNull();
        expect(modelButton(dialog).textContent).toBe("Sonnet");
        await act(async () => byText(dialog, "button", "Start session").click());
        expect(start).toHaveBeenCalledWith(10, "/srv/project", false, {
            model: "sonnet",
            agent: "claude",
            effort: undefined,
            idempotencyKey: expect.any(String),
        });
    });

    it("works from the keyboard: arrows, Enter to choose, Escape closes and gives focus back", async () => {
        const onClose = jest.fn();
        const dialog = await open(new MatronJournalClient(), { onClose });
        const button = modelButton(dialog);
        button.focus();
        await act(async () => key(button, "ArrowDown"));
        expect(button.getAttribute("aria-expanded")).toBe("true");
        // Focus starts on the checked model.
        expect(document.activeElement).toBe(menuItems()[0]);
        await act(async () => key(menu()!, "ArrowDown"));
        expect(document.activeElement).toBe(menuItems()[1]);
        await act(async () => key(menu()!, "ArrowDown"));
        expect(document.activeElement).toBe(menuItems()[0]);
        await act(async () => key(menu()!, "ArrowUp"));
        expect(document.activeElement).toBe(menuItems()[1]);
        // Escape closes the menu only, not the sheet.
        await act(async () => key(menu()!, "Escape"));
        expect(menu()).toBeNull();
        expect(onClose).not.toHaveBeenCalled();
        expect(document.activeElement).toBe(button);
        expect(button.getAttribute("aria-expanded")).toBe("false");
        // Enter on the button opens it (a native button click); Enter on an item chooses it.
        await act(async () => button.click());
        await act(async () => key(menu()!, "ArrowDown"));
        // A focused button's Enter is its click.
        await act(async () => (document.activeElement as HTMLButtonElement).click());
        expect(menu()).toBeNull();
        expect(button.textContent).toBe("Sonnet");
        expect(document.activeElement).toBe(button);
    });

    it("closes the menu on a press outside, and toggles from its button", async () => {
        const dialog = await open(new MatronJournalClient());
        await act(async () => modelButton(dialog).click());
        expect(menu()).not.toBeNull();
        await act(async () => {
            modelButton(dialog).dispatchEvent(new Event("pointerdown", { bubbles: true }));
            modelButton(dialog).click();
        });
        expect(menu()).toBeNull();
        await act(async () => modelButton(dialog).click());
        await act(async () => {
            dialog.dispatchEvent(new Event("pointerdown", { bubbles: true }));
        });
        expect(menu()).toBeNull();
    });

    it("resets the model when the agent changes, as the current sheet does", async () => {
        const client = new MatronJournalClient();
        const start = jest.spyOn(client, "startSessionRpc").mockResolvedValue({ kind: "uncertain" });
        const dialog = await open(client);
        await pickModel(dialog, "Sonnet");
        await act(async () => modelButton(dialog).click());
        expect(menu()).not.toBeNull();
        await act(async () => byText(dialog, ".mn_Ns_segItem", "Codex").click());
        // Codex picks its own model: the menu closes, the button shows Default and is off.
        expect(menu()).toBeNull();
        expect(modelButton(dialog).textContent).toBe("Default");
        expect(modelButton(dialog).disabled).toBe(true);
        await act(async () => byText(dialog, "button", "Start session").click());
        expect(start).toHaveBeenLastCalledWith(
            10,
            "/srv/project",
            false,
            expect.objectContaining({ model: undefined }),
        );
    });
});

describe("New session in the app", () => {
    let rendered: { container: HTMLDivElement; root: Root } | undefined;

    beforeAll(() => {
        (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    });

    afterEach(async () => {
        if (rendered) {
            await act(async () => rendered?.root.unmount());
            rendered.container.remove();
            rendered = undefined;
        }
        localStorage.clear();
        reloadLooks({ fresh: true });
        jest.restoreAllMocks();
    });

    async function app(): Promise<HTMLDivElement> {
        const client = new MatronJournalClient();
        (client as unknown as { state: ClientState }).state = {
            ...client.getSnapshot(),
            phase: "signed-in",
            session: SESSION,
            connection: "online",
        };
        jest.spyOn(client, "listAgents").mockResolvedValue([BOX_A]);
        jest.spyOn(client, "sessionOptions").mockResolvedValue(OPTIONS);
        rendered = await render(<MatronApp client={client} />);
        await act(async () =>
            rendered!.container.querySelector<HTMLButtonElement>('button[aria-label="New session"]')!.click(),
        );
        // The new look's chunk resolves on a later tick.
        for (let i = 0; i < 5; i += 1) await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
        return rendered.container;
    }

    it("opens the new sheet", async () => {
        await app();
        expect(document.querySelector('[data-look="new"].mn_NsScrim .mn_Ns[role="dialog"]')).not.toBeNull();
        expect(document.querySelector(".mj_FolderList")).toBeNull();
    });

    it("closes New session when Settings opens and closes Settings when New session opens", async () => {
        const container = await app();
        await act(async () => container.querySelector<HTMLButtonElement>(".mj_NavRail_settings")!.click());
        expect(document.querySelector(".mn_Ns")).toBeNull();
        expect(container.querySelector(".mj_SettingsSheet")).not.toBeNull();

        await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="New session"]')!.click());
        expect(container.querySelector(".mj_SettingsSheet")).toBeNull();
        expect(document.querySelector(".mn_Ns")).not.toBeNull();
    });

    it("does not fetch the new look in the idle preload", async () => {
        const load = jest.fn(() => Promise.resolve(() => <p />));
        lazyDeferred(load, () => null, false);
        const cancel = preloadDeferredUi();
        await new Promise((resolve) => setTimeout(resolve, 1100));
        cancel();
        expect(load).not.toHaveBeenCalled();
    });
});
