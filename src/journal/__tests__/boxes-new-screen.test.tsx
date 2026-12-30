/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

import { MatronJournalClient } from "../client";
import { lookStorageKey, reloadLooks } from "../look";
import { BoxesScreen, WAKE_GIVE_UP_MS, WAKE_STORAGE_PREFIX } from "../new/boxes/BoxesScreen";
import { BoxesMount } from "../new/boxes/BoxesMount";
import { ShellHistoryContext } from "../new/shell/HistoryArrows";
import * as model from "../new/boxes/model";
import { boxRow } from "../new/boxes/model";
import { boxSlot } from "../new/chats/model";
import { BoxesPage } from "../new/boxes/BoxesPage";
import type { BoxStatus, ClientState, DeviceDTO } from "../types";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NOW = Date.now();
const GB = 1024 ** 3;

const reportA: BoxStatus = {
    reported_at: NOW - 60_000,
    activity: { live_sessions: 2, last_hour: [] },
    limits: {
        as_of: NOW,
        lines: [
            { id: "week_all", label: "Week (all models)", percent: 85, resets: "in 2 days" },
            {
                id: "codex:codex:secondary",
                label: "Codex · Weekly",
                percent: 6,
                resets_at: new Date(NOW + 2 * 3600000).toISOString(),
            },
        ],
    },
    disk: { free_bytes: 30 * GB, total_bytes: 100 * GB },
    vitals: { cpu_pct: 34, ram_pct: 62, sampled_at_ms: NOW - 60_000 },
};

const boxA: DeviceDTO = {
    device_id: 1,
    kind: "agent",
    name: "box-a",
    connected: true,
    is_self: false,
    status: reportA,
    defaults: { agent: "claude", model: "opus", effort: null },
};
const boxB: DeviceDTO = {
    device_id: 2,
    kind: "agent",
    name: "box-b",
    connected: false,
    wakeable: true,
    is_self: false,
    status: { reported_at: NOW - 3_600_000, disk: { free_bytes: 50 * GB, total_bytes: 200 * GB } },
};
// An older bridge: a report without vitals.
const boxC: DeviceDTO = {
    device_id: 3,
    kind: "agent",
    name: "box-c",
    connected: true,
    is_self: false,
    status: { reported_at: NOW - 60_000, disk: { free_bytes: 10 * GB, total_bytes: 100 * GB } },
};

const rows = [boxA, boxB, boxC].map((d) => boxRow(d, d.status, undefined, NOW));

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
});

afterEach(() => {
    act(() => root.unmount());
    document.body.innerHTML = "";
    window.localStorage.clear();
    window.sessionStorage.clear();
    reloadLooks({ fresh: true });
});

const table = (): HTMLTableElement => container.querySelector("table")!;
const gauge = (kind: string): Element => container.querySelector(`[data-gauge="${kind}"]`)!;

it("renders one table row per box, with headers and the state lines", () => {
    act(() => root.render(<BoxesScreen rows={rows} />));
    expect(container.querySelector("[data-look='new']")).not.toBeNull();
    const headers = [...table().querySelectorAll("thead th")].map((th) => th.textContent);
    expect(headers).toEqual(["Box", "Sessions", "Default", "Vitals", "Usage", "Actions"]);
    const bodyRows = table().querySelectorAll("tbody tr");
    expect(bodyRows).toHaveLength(3);
    expect(bodyRows[0].textContent).toContain("box-a");
    expect(bodyRows[0].textContent).toContain("Online · as of 1m ago · 30 GiB free");
    const pill = bodyRows[0].querySelector<HTMLElement>(".mn_BxNearLimit")!;
    expect(pill.textContent).toBe("Near limit · Week 85%");
    expect(pill.title).toBe("Claude Week at 85%");
    expect(bodyRows[0].textContent).toContain("2 live");
    expect(bodyRows[0].textContent).toContain("Claude Opus");
    expect(bodyRows[1].textContent).toContain("Asleep · last seen 1h ago · 50 GiB free");
    expect(bodyRows[1].textContent).not.toContain("Near limit");
    const meters = [...bodyRows[0].querySelectorAll("[role='meter']")];
    expect(meters.map((m) => m.getAttribute("aria-valuetext"))).toEqual(["34%", "62%", "70%", "85%", "6%"]);
    expect(bodyRows[0].textContent).toContain("resets in 2 days");
    expect(bodyRows[0].textContent).toMatch(/resets \d{1,2}(:\d\d)?[ap]m/);
    // Every meter's name stands on its own: no two "Week"s.
    expect(meters.map((m) => m.getAttribute("aria-label"))).toEqual([
        "CPU",
        "RAM",
        "Disk",
        "Claude Week",
        "Codex Weekly",
    ]);
    // Asleep: CPU and RAM empty, disk still shown but muted and marked as the last report.
    const asleep = [...bodyRows[1].querySelectorAll("[role='meter']")];
    expect(asleep.map((m) => m.getAttribute("aria-valuetext"))).toEqual([
        "not available",
        "not available",
        "75%, last reported 1h ago",
    ]);
    expect(asleep[2].closest(".mn_BxMeter")!.className).toContain("mn_BxLevel_stale");
    expect(bodyRows[1].textContent).toContain("Disk last reported 1h ago");
    // An asleep box has no usage: its "—" says why.
    const dash = bodyRows[1].querySelector<HTMLElement>("td:nth-last-child(2) .mn_BxNa")!;
    expect(dash.title).toBe("Not reported");
    expect(dash.textContent).toBe("—Not reported");
    expect(dash.querySelector("[aria-hidden='true']")!.textContent).toBe("—");
    // Box names are buttons.
    expect(bodyRows[0].querySelector("button")!.textContent).toBe("box-a");
});

it("colours each box's dot with the box's own colour, whatever its state", () => {
    act(() => root.render(<BoxesScreen rows={rows} />));
    for (const row of rows) {
        const link = table().querySelector<HTMLElement>(`[data-box='${row.id}']`)!;
        expect(link.className).toContain("mn_BxHue");
        expect(link.style.getPropertyValue("--mn-bx-hue")).toBe(`var(--matron-box-${boxSlot(row.name)})`);
    }
    act(() => table().querySelector<HTMLButtonElement>("[data-box='2']")!.click());
    const name = container.querySelector<HTMLElement>(".mn_BxDetail_name")!;
    expect(name.style.getPropertyValue("--mn-bx-hue")).toBe(`var(--matron-box-${boxSlot("box-b")})`);
});

it("puts the tabs in their own bar over the table", () => {
    const loadHistory = jest.fn(() => new Promise<never>(() => undefined));
    act(() => root.render(<BoxesScreen rows={rows} loadHistory={loadHistory} />));
    const bar = container.querySelector(".mn_BxTabsRow")!;
    expect(bar.querySelector("[role='tablist']")).not.toBeNull();
    expect(bar.nextElementSibling!.querySelector("table")).not.toBeNull();
});

it("shows Most spare as a done pill whose reason is said and shown on hover", () => {
    const spare = { ...rows[2], mostSpare: { title: "Claude Week: 70% left, resets in 2 days, about 35% a day" } };
    act(() => root.render(<BoxesScreen rows={[rows[0], rows[1], spare]} />));
    const pill = table().querySelector<HTMLElement>("[data-box-row='3'] .mn_BxMostSpare")!;
    expect(pill.title).toBe("Claude Week: 70% left, resets in 2 days, about 35% a day");
    expect(pill.querySelector(".mn_StatusPill_done")!.textContent).toBe("Most spare");
    expect(pill.querySelector(".mn_BxSrOnly")!.textContent).toBe(pill.title);
    expect(table().querySelectorAll(".mn_BxMostSpare")).toHaveLength(1);
});

it("opens a box's detail with three labelled gauges and goes back", () => {
    act(() => root.render(<BoxesScreen rows={rows} />));
    const link = table().querySelector<HTMLButtonElement>("[data-box='1']")!;
    act(() => link.click());
    expect(table()).toBeNull();
    const detail = container.querySelector("[data-box-detail='1']")!;
    expect(detail).not.toBeNull();
    expect(gauge("cpu").getAttribute("role")).toBe("img");
    expect(gauge("cpu").getAttribute("aria-label")).toBe("CPU 34%");
    expect(gauge("ram").getAttribute("aria-label")).toBe("RAM 62%");
    expect(gauge("disk").getAttribute("aria-label")).toBe("Disk 70%");
    expect(gauge("cpu").className).toContain("mn_BxLevel_ok");
    expect(gauge("ram").className).toContain("mn_BxLevel_warn");
    expect(gauge("cpu").textContent).toContain("busy now");
    expect(gauge("ram").textContent).toContain("in use");
    expect(gauge("disk").textContent).toContain("30 GiB free");
    // Ring: r 40, starts at 12 o'clock.
    const fill = gauge("cpu").querySelector(".mn_BxGauge_fill")!;
    expect(fill.getAttribute("r")).toBe("40");
    expect(fill.getAttribute("transform")).toBe("rotate(-90 50 50)");
    expect(detail.textContent).toContain("30 GiB free of 100 GiB");
    expect(detail.textContent).toContain("Account usage");
    // Back: the page's quiet button, a chevron icon then "Boxes"; the box's name beside it.
    const back = [...detail.querySelectorAll("button")].find((b) => b.textContent === "Boxes")!;
    expect(back.className).toBe("mn_BxBack");
    expect(back.firstElementChild!.tagName.toLowerCase()).toBe("svg");
    expect(back.nextElementSibling!.className).toContain("mn_BxDetail_name");
    expect(document.activeElement).toBe(back);
    act(() => back.click());
    expect(table()).not.toBeNull();
});

it("shows dashes and no fill for a box that does not report CPU and RAM", () => {
    act(() => root.render(<BoxesScreen rows={rows} initialSelectedId={3} />));
    expect(gauge("cpu").getAttribute("aria-label")).toBe("CPU not available");
    expect(gauge("cpu").querySelector(".mn_BxGauge_fill")).toBeNull();
    expect(gauge("cpu").textContent).toContain("—");
    expect(gauge("disk").getAttribute("aria-label")).toBe("Disk 90%");
    expect(gauge("disk").className).toContain("mn_BxLevel_critical");
    expect(container.textContent).toContain("does not report CPU and RAM");
});

it("an asleep box's detail has no account usage and says why CPU and RAM are empty", () => {
    act(() => root.render(<BoxesScreen rows={rows} initialSelectedId={2} />));
    expect(gauge("cpu").textContent).toContain("asleep");
    expect(gauge("disk").className).toContain("mn_BxLevel_stale");
    expect(gauge("disk").textContent).toContain("last reported 1h ago");
    expect(gauge("disk").getAttribute("aria-label")).toBe("Disk 75%, last reported 1h ago");
    expect(container.textContent).toContain("Asleep · last seen 1h ago");
    expect(container.textContent).not.toContain("Account usage");
    expect(container.textContent).toContain("CPU and RAM show while the box is online");
});

describe("usage resets", () => {
    const withLines = (lines: NonNullable<BoxStatus["limits"]>["lines"]) =>
        boxRow(
            { ...boxA, status: { ...reportA, limits: { as_of: NOW, lines } } },
            { ...reportA, limits: { as_of: NOW, lines } },
            undefined,
            NOW,
        );

    it("puts each account's reset on its heading once, and drops a model meter's matching reset", () => {
        const row = withLines([
            { id: "week_all", label: "Week (all models)", percent: 44, resets: "Sat 4am" },
            { id: "week_fable", label: "Week · Fable", percent: 0, resets: "Sat 4am" },
            { id: "codex:codex:secondary", label: "Codex · Weekly", percent: 0, resets: "Tue 3pm" },
        ]);
        expect(row.usage.map((group) => [group.label, group.reset])).toEqual([
            ["Claude", "Sat 4am"],
            ["Codex", "Tue 3pm"],
        ]);
        expect(row.usage.flatMap((group) => group.meters.map((meter) => meter.reset))).toEqual([
            undefined,
            undefined,
            undefined,
        ]);
    });

    it("keeps a model meter's reset when it differs from the week's", () => {
        const row = withLines([
            { id: "week_all", label: "Week (all models)", percent: 44, resets: "Sat 4am" },
            { id: "week_fable", label: "Week · Fable", percent: 0, resets: "Mon 9am" },
        ]);
        expect(row.usage[0].reset).toBe("Sat 4am");
        expect(row.usage[0].meters.map((meter) => meter.reset)).toEqual([undefined, "Mon 9am"]);
    });
});

describe("wake", () => {
    const button = (name: string): HTMLButtonElement | undefined =>
        [...container.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === name);

    it("has no Wake button on an asleep box the journal doesn't mark wakeable", () => {
        const unwakeable = boxRow({ ...boxB, wakeable: undefined }, boxB.status, undefined, NOW);
        expect(unwakeable.state).toBe("asleep");
        act(() => root.render(<BoxesScreen rows={[rows[0], unwakeable, rows[2]]} onWake={jest.fn()} now={NOW} />));
        expect(button("Wake")).toBeUndefined();
    });

    it("has no Wake button without onWake, and none on an online box", () => {
        act(() => root.render(<BoxesScreen rows={rows} />));
        expect(button("Wake")).toBeUndefined();
        act(() => root.render(<BoxesScreen rows={rows} onWake={jest.fn()} />));
        const wakes = [...container.querySelectorAll<HTMLButtonElement>("button")].filter(
            (b) => b.textContent === "Wake",
        );
        expect(wakes).toHaveLength(1);
        expect(wakes[0].closest("tr")!.getAttribute("data-box-row")).toBe("2");
        expect(wakes[0].getAttribute("aria-label")).toBe("Wake box-b");
    });

    it("asks once, says Waking… until the box is online, and clears when it is", async () => {
        const onWake = jest.fn().mockResolvedValue("booting");
        act(() => root.render(<BoxesScreen rows={rows} onWake={onWake} now={NOW} />));
        await act(async () => button("Wake")!.click());
        expect(onWake).toHaveBeenCalledTimes(1);
        expect(onWake).toHaveBeenCalledWith(2);
        expect(button("Wake")).toBeUndefined();
        expect(container.querySelector("[role='status']")!.textContent).toBe("Waking… (up to 5 min)");
        // The roster now says it is online: no Wake, no Waking….
        const up = boxRow({ ...boxB, connected: true }, boxB.status, undefined, NOW);
        act(() => root.render(<BoxesScreen rows={[rows[0], up, rows[2]]} onWake={onWake} now={NOW} />));
        expect(container.textContent).not.toContain("Waking…");
        // Asleep again later: a fresh Wake, not a leftover state.
        act(() => root.render(<BoxesScreen rows={rows} onWake={onWake} now={NOW} />));
        expect(button("Wake")).toBeDefined();
    });

    it("says Didn't wake when the request fails, or when the box never comes", async () => {
        const failing = jest.fn().mockResolvedValue("failed");
        act(() => root.render(<BoxesScreen rows={rows} onWake={failing} now={Date.now()} />));
        await act(async () => button("Wake")!.click());
        expect(container.textContent).toContain("Didn't wake");
        expect(button("Try again")?.getAttribute("aria-label")).toBe("Try again to wake box-b");

        const booting = jest.fn().mockResolvedValue("booting");
        act(() => root.render(<BoxesScreen rows={rows} onWake={booting} now={Date.now()} />));
        await act(async () => button("Try again")!.click());
        expect(container.textContent).toContain("Waking…");
        // The page clock moves past the give-up time with the box still asleep.
        act(() => root.render(<BoxesScreen rows={rows} onWake={booting} now={Date.now() + WAKE_GIVE_UP_MS} />));
        expect(container.textContent).toContain("Didn't wake");
        expect(button("Try again")).toBeDefined();
    });

    it("keeps a pending wake across a reload, and forgets it once the box is online", async () => {
        const onWake = jest.fn().mockResolvedValue("booting");
        act(() => root.render(<BoxesScreen rows={rows} onWake={onWake} now={Date.now()} />));
        await act(async () => button("Wake")!.click());
        expect(Number(window.sessionStorage.getItem(`${WAKE_STORAGE_PREFIX}2`))).toBeGreaterThan(0);
        // A page reload: a new screen, same tab.
        act(() => root.unmount());
        root = createRoot(container);
        act(() => root.render(<BoxesScreen rows={rows} onWake={onWake} now={Date.now()} />));
        expect(container.textContent).toContain("Waking… (up to 5 min)");
        expect(button("Wake")).toBeUndefined();
        const up = boxRow({ ...boxB, connected: true }, boxB.status, undefined, NOW);
        act(() => root.render(<BoxesScreen rows={[rows[0], up, rows[2]]} onWake={onWake} now={Date.now()} />));
        expect(window.sessionStorage.getItem(`${WAKE_STORAGE_PREFIX}2`)).toBeNull();
    });

    it("drops a stored wake past the give-up time, and a failed one", async () => {
        window.sessionStorage.setItem(`${WAKE_STORAGE_PREFIX}2`, String(Date.now() - WAKE_GIVE_UP_MS - 1));
        act(() => root.render(<BoxesScreen rows={rows} onWake={jest.fn().mockResolvedValue("failed")} />));
        expect(button("Wake")).toBeDefined();
        expect(window.sessionStorage.getItem(`${WAKE_STORAGE_PREFIX}2`)).toBeNull();
        await act(async () => button("Wake")!.click());
        expect(container.textContent).toContain("Didn't wake");
        expect(window.sessionStorage.getItem(`${WAKE_STORAGE_PREFIX}2`)).toBeNull();
    });

    it("re-reads the roster on each clock tick while a wake is pending, and stops after", async () => {
        const onRefresh = jest.fn();
        const onWake = jest.fn().mockResolvedValue("booting");
        const t = Date.now();
        const render = (now: number, list = rows): void =>
            act(() => root.render(<BoxesScreen rows={list} onWake={onWake} onRefresh={onRefresh} now={now} />));
        render(t);
        expect(onRefresh).not.toHaveBeenCalled();
        await act(async () => button("Wake")!.click());
        // No new timer: nothing until the page clock ticks.
        expect(onRefresh).not.toHaveBeenCalled();
        render(t + 15_000);
        render(t + 30_000);
        expect(onRefresh).toHaveBeenCalledTimes(2);
        // Re-rendering on the same tick does not re-read.
        render(t + 30_000);
        expect(onRefresh).toHaveBeenCalledTimes(2);
        // Online: no wake pending, no more reads.
        const up = boxRow({ ...boxB, connected: true }, boxB.status, undefined, NOW);
        render(t + 45_000, [rows[0], up, rows[2]]);
        render(t + 60_000, [rows[0], up, rows[2]]);
        expect(onRefresh).toHaveBeenCalledTimes(2);
    });

    it("stops re-reading once a wake is given up", async () => {
        const onRefresh = jest.fn();
        const onWake = jest.fn().mockResolvedValue("booting");
        const t = Date.now();
        act(() => root.render(<BoxesScreen rows={rows} onWake={onWake} onRefresh={onRefresh} now={t} />));
        await act(async () => button("Wake")!.click());
        act(() =>
            root.render(
                <BoxesScreen rows={rows} onWake={onWake} onRefresh={onRefresh} now={t + WAKE_GIVE_UP_MS + 1000} />,
            ),
        );
        expect(onRefresh).not.toHaveBeenCalled();
    });

    it("the mount re-reads the roster on the page's ticks while a wake is pending", async () => {
        const reload = jest.fn();
        const probe = jest.fn().mockResolvedValue("booting");
        const t = Date.now();
        const state = { boxStatuses: {} } as unknown as ClientState;
        const render = (now: number): void =>
            act(() =>
                root.render(
                    <BoxesMount
                        devices={[boxA, boxB]}
                        error={null}
                        state={state}
                        now={now}
                        probe={probe}
                        reload={reload}
                    />,
                ),
            );
        render(t);
        await act(async () => button("Wake")!.click());
        expect(reload).not.toHaveBeenCalled();
        render(t + 15_000);
        expect(reload).toHaveBeenCalledTimes(1);
    });

    it("offers Wake in an asleep box's detail", async () => {
        const onWake = jest.fn().mockResolvedValue("booting");
        act(() => root.render(<BoxesScreen rows={rows} onWake={onWake} initialSelectedId={2} />));
        expect(container.textContent).toContain("Wake it to see live CPU and RAM");
        // The disk hint sits under the Wake row's label, not under the gauges.
        const hint = container.querySelector(".mn_BxRow dt small")!;
        expect(hint.textContent).toBe("Disk shows the last reported value.");
        expect(hint.parentElement!.textContent).toContain("Wake it to see live CPU and RAM");
        expect(container.querySelector(".mn_BxSection > .mn_BxNote")).toBeNull();
        await act(async () => button("Wake")!.click());
        expect(onWake).toHaveBeenCalledWith(2);
        expect(container.textContent).toContain("Waking…");
    });
});

describe("stale vitals", () => {
    const stale: DeviceDTO = {
        ...boxA,
        device_id: 4,
        name: "box-d",
        status: { ...reportA, vitals: { cpu_pct: 34, ram_pct: 92, sampled_at_ms: NOW - 2 * 3_600_000 } },
    };
    const staleRows = [boxRow(stale, stale.status, undefined, NOW)];

    it("mutes old CPU and RAM in the list, with their age, instead of a threshold colour", () => {
        act(() => root.render(<BoxesScreen rows={staleRows} />));
        const meters = [...table().querySelectorAll("[role='meter']")];
        expect(meters[0].getAttribute("aria-valuetext")).toBe("34%, sampled 2h ago");
        expect(meters[1].getAttribute("aria-valuetext")).toBe("92%, sampled 2h ago");
        expect(meters[1].closest(".mn_BxMeter")!.className).toContain("mn_BxLevel_stale");
        expect(meters[1].closest(".mn_BxMeter")!.className).not.toContain("mn_BxLevel_critical");
        // Disk is from a fresh report: still coloured.
        expect(meters[2].closest(".mn_BxMeter")!.className).toContain("mn_BxLevel_warn");
        expect(table().textContent).toContain("CPU and RAM sampled 2h ago");
    });

    it("mutes the detail gauges and puts the age under them", () => {
        act(() => root.render(<BoxesScreen rows={staleRows} initialSelectedId={4} />));
        expect(gauge("ram").className).toContain("mn_BxLevel_stale");
        expect(gauge("ram").textContent).toContain("sampled 2h ago");
        expect(gauge("ram").textContent).not.toContain("in use");
        expect(gauge("cpu").getAttribute("aria-label")).toBe("CPU 34%, sampled 2h ago");
    });
});

describe("layout by width", () => {
    type Callback = (entries: { contentRect: { width: number } }[]) => void;
    let observers: Callback[] = [];

    beforeEach(() => {
        observers = [];
        (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
            private readonly callback: Callback;
            public constructor(callback: Callback) {
                this.callback = callback;
            }
            public observe(): void {
                observers.push(this.callback);
            }
            public disconnect(): void {
                observers = observers.filter((c) => c !== this.callback);
            }
        };
    });

    afterEach(() => {
        delete (globalThis as unknown as { ResizeObserver?: unknown }).ResizeObserver;
    });

    const resize = (width: number): void => act(() => observers.forEach((c) => c([{ contentRect: { width } }])));

    it("renders the table alone before the first measurement and without ResizeObserver", () => {
        act(() => root.render(<BoxesScreen rows={rows} />));
        expect(table()).not.toBeNull();
        expect(container.querySelector(".mn_BxPhone")).toBeNull();
    });

    it("renders only the narrow rows under 560px, and only the table from 560px", () => {
        act(() => root.render(<BoxesScreen rows={rows} />));
        resize(559);
        expect(table()).toBeNull();
        expect(container.querySelectorAll(".mn_BxPhone li")).toHaveLength(3);
        expect(container.querySelector("[data-layout]")!.getAttribute("data-layout")).toBe("narrow");
        // Narrow meters carry the same unambiguous names.
        const names = [...container.querySelectorAll("[data-box-row='1'] [role='meter']")].map((m) =>
            m.getAttribute("aria-label"),
        );
        expect(names).toEqual(["Claude Week", "Codex Weekly", "CPU", "RAM", "Disk"]);
        expect(container.querySelector("[data-box-row='1']")!.textContent).toContain("resets in 2 days");
        expect(container.querySelector("[data-box-row='1']")!.textContent).toMatch(/resets \d{1,2}(:\d\d)?[ap]m/);
        // A "Boxes" label over the rows; no Most spare banner when no box has the most to spare.
        expect(container.querySelector(".mn_BxListLabel")!.nextElementSibling!.className).toBe("mn_BxPhone");
        expect(container.querySelector("[data-spare-banner]")).toBeNull();
        resize(560);
        expect(table()).not.toBeNull();
        expect(container.querySelector(".mn_BxPhone")).toBeNull();
        expect(container.querySelector(".mn_BxListLabel")).toBeNull();
        // A hidden container (0 wide) keeps the last layout.
        resize(0);
        expect(table()).not.toBeNull();
    });

    it.each([1440, 390])("shows each login status once with the box name at %ipx", (width) => {
        const status: BoxStatus = {
            ...reportA,
            logins: {
                claude: { state: "ok", checked_at: NOW },
                codex: { state: "expired", checked_at: NOW },
            },
        };
        act(() => root.render(<BoxesScreen rows={[boxRow(boxA, status, undefined, NOW)]} />));
        resize(width);

        const logins = [...container.querySelectorAll(".mn_BxLogin")];
        expect(logins.map((login) => login.textContent)).toEqual(["Claude login: OK", "Codex login: expired"]);
        expect(logins[0].classList.contains("mn_BxLogin_broken")).toBe(false);
        expect(logins[1].classList.contains("mn_BxLogin_broken")).toBe(true);
        const name = container.querySelector("[data-box='1']")!;
        if (width >= 560) {
            const firstCell = table().tBodies[0].rows[0].cells[0];
            expect(firstCell.contains(name)).toBe(true);
            expect(logins.every((login) => firstCell.contains(login))).toBe(true);
        } else {
            const header = name.closest(".mn_BxPhoneRow_line")!;
            expect(logins.every((login) => header.nextElementSibling?.contains(login))).toBe(true);
            expect(header.nextElementSibling?.nextElementSibling?.className).toBe("mn_BxGrid");
        }
    });
});

describe("narrow Most spare banner", () => {
    type Callback = (entries: { contentRect: { width: number } }[]) => void;
    let observers: Callback[] = [];
    beforeEach(() => {
        observers = [];
        (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
            private readonly callback: Callback;
            public constructor(callback: Callback) {
                this.callback = callback;
            }
            public observe(): void {
                observers.push(this.callback);
            }
            public disconnect(): void {
                observers = observers.filter((c) => c !== this.callback);
            }
        };
    });
    afterEach(() => {
        delete (globalThis as unknown as { ResizeObserver?: unknown }).ResizeObserver;
    });

    it("names the box with the most to spare over the tabs, on narrow widths only", () => {
        const title = "Claude Week: 70% left, resets in 2 days, about 35% a day";
        const spare = [rows[0], rows[1], { ...rows[2], mostSpare: { title } }];
        const loadHistory = jest.fn(() => new Promise<never>(() => undefined));
        act(() => root.render(<BoxesScreen rows={spare} loadHistory={loadHistory} />));
        expect(container.querySelector("[data-spare-banner]")).toBeNull();
        act(() => observers.forEach((c) => c([{ contentRect: { width: 400 } }])));
        const banner = container.querySelector("[data-spare-banner]")!;
        expect(banner.querySelector(".mn_BxSpare_title")!.textContent).toBe("Most spare per day");
        expect(banner.querySelector(".mn_BxSpare_line")!.textContent).toBe(`box-c · ${title}`);
        expect(banner.nextElementSibling!.className).toBe("mn_BxTabsRow");
    });
});

it("does not re-render a row whose content is unchanged on a clock tick", () => {
    act(() => root.render(<BoxesScreen rows={rows} />));
    // foldText runs once per table row render.
    const renders = jest.spyOn(model, "foldText");
    const same = [boxA, boxB, boxC].map((d) => boxRow(d, d.status, undefined, NOW));
    expect(same[0]).not.toBe(rows[0]);
    act(() => root.render(<BoxesScreen rows={same} />));
    expect(renders).not.toHaveBeenCalled();
    // Two minutes later the online rows' "as of" text changes, so they re-render; the asleep
    // row still reads "last seen 1h ago" and does not.
    const later = [boxA, boxB, boxC].map((d) => boxRow(d, d.status, undefined, NOW + 120_000));
    act(() => root.render(<BoxesScreen rows={later} />));
    expect(renders.mock.calls.map(([row]) => row.id).sort()).toEqual([1, 3]);
    renders.mockRestore();
});

it("shows a box picture in the list and details and removes it from the picker", async () => {
    const client = new MatronJournalClient();
    const update = (boxAvatars: ClientState["boxAvatars"]): void =>
        (client as unknown as { patch(update: Partial<ClientState>): void }).patch({ boxAvatars });
    update({ 1: "picture-1", 2: null });
    jest.spyOn(client, "avatarPreviewStore").mockReturnValue({
        acquire: () => ({ ready: Promise.resolve("blob:picture-1"), release: jest.fn() }),
        clear: jest.fn(),
    });
    const setPicture = jest.spyOn(client, "setBoxAvatar").mockImplementation(async () => update({ 1: null, 2: null }));
    await act(async () =>
        root.render(
            <BoxesMount
                client={client}
                devices={[boxA, boxB, boxC]}
                state={{ boxStatuses: {} }}
                error={null}
                now={NOW}
            />,
        ),
    );
    expect(table().querySelector<HTMLImageElement>('[data-box="1"] img')?.src).toBe("blob:picture-1");
    expect(table().querySelector('[data-box="2"] img')).toBeNull();
    expect(table().querySelector('[data-box="2"] .mn_BoxChip')?.textContent).toBe("box-b");
    await act(async () => table().querySelector<HTMLButtonElement>('[data-box="3"]')!.click());
    expect(container.querySelector('[aria-label="Picture"]')).toBeNull();

    await act(async () => container.querySelector<HTMLButtonElement>(".mn_BxBack")!.click());
    await act(async () => table().querySelector<HTMLButtonElement>('[data-box="1"]')!.click());
    expect(container.querySelector<HTMLImageElement>(".mn_BxDetail_name img")?.src).toBe("blob:picture-1");
    const picker = container.querySelector('[aria-label="Picture"]')!;
    const buttons = () => [...picker.querySelectorAll("button")];
    expect(buttons().map((button) => button.textContent)).toEqual(["Choose…", "Remove"]);
    expect(picker.querySelector("input")?.accept).toBe("image/png,image/jpeg,image/webp");
    await act(async () => buttons()[1].click());
    expect(setPicture).toHaveBeenCalledWith(1, null);
    expect(container.querySelector(".mn_BxDetail_name img")).toBeNull();
    expect(buttons().map((button) => button.textContent)).toEqual(["Choose…"]);
});

describe("on the Ops page", () => {
    function fakeClient(devices: DeviceDTO[]) {
        return {
            listAgents: jest.fn().mockResolvedValue(devices),
            usageTokens: jest.fn().mockResolvedValue({ by_model_7d: [], by_machine_7d: [], by_day_machine_model: [] }),
            addLiveListener: jest.fn(() => () => {}),
            closeOpsView: jest.fn(),
            probeAgent: jest.fn().mockResolvedValue("up"),
        };
    }

    async function mountOps(client = fakeClient([boxA, boxB])): Promise<void> {
        await act(async () => {
            root.render(
                <BoxesPage
                    client={client as unknown as MatronJournalClient}
                    state={{ opsView: { open: true }, boxStatuses: {} } as unknown as ClientState}
                />,
            );
        });
        for (let i = 0; i < 2; i++)
            await act(async () => {
                await new Promise((r) => setTimeout(r, 0));
            });
    }

    it("keeps the Boxes page deferred from the main shell", () => {
        const source = readFileSync("src/journal/deferred-ui.tsx", "utf8");
        expect(source).toMatch(/import\("\.\/new\/boxes\/BoxesPage"\)/);
    });

    it("has one title in the new shell: the screen's own head, and no top bar above it", async () => {
        window.localStorage.setItem(lookStorageKey("shell"), "new");
        reloadLooks();
        await mountOps();
        expect(container.querySelectorAll("h1, h2")).toHaveLength(1);
        expect(container.querySelector(".mn_Boxes_title")?.textContent).toContain("Boxes");
        expect(container.querySelector(".mj_BoxesPage_top")).toBeNull();
    });

    it("carries the installed window's Back and Forward in the title row, not a bar of their own", async () => {
        window.localStorage.setItem(lookStorageKey("shell"), "new");
        reloadLooks();
        const controls = { canBack: true, canForward: false, back: () => {}, forward: () => {} };
        await act(async () => {
            root.render(
                <ShellHistoryContext.Provider value={{ controls, slot: "ops", phone: false }}>
                    <BoxesPage
                        client={fakeClient([boxA, boxB]) as unknown as MatronJournalClient}
                        state={{ opsView: { open: true }, boxStatuses: {} } as unknown as ClientState}
                    />
                </ShellHistoryContext.Provider>,
            );
        });
        for (let i = 0; i < 2; i++)
            await act(async () => {
                await new Promise((r) => setTimeout(r, 0));
            });
        const head = container.querySelector(".mn_Boxes_head")!;
        expect(head.querySelector(".mn_Boxes_title")?.textContent).toContain("Boxes");
        expect(head.querySelector(".mn_Boxes_count")?.textContent).toBe("2 boxes");
        expect(head.querySelectorAll(".mn_ShellHistory")).toHaveLength(1);
        expect(container.querySelectorAll(".mn_ShellHistory")).toHaveLength(1);
        expect(container.querySelector("#mn-boxes-title")?.textContent).not.toContain("Back");
        expect(container.querySelector(".mj_BoxesPage_top")).toBeNull();
    });

    it("keeps the arrows in the title row of the loading fallback, and keeps the row fixed above the scroll", async () => {
        window.localStorage.setItem(lookStorageKey("shell"), "new");
        reloadLooks();
        const controls = { canBack: true, canForward: false, back: () => {}, forward: () => {} };
        const { BoxesPage: Deferred } = await import("../deferred-ui");
        act(() => {
            root.render(
                <ShellHistoryContext.Provider value={{ controls, slot: "ops", phone: false }}>
                    <Deferred
                        client={fakeClient([boxA, boxB]) as unknown as MatronJournalClient}
                        state={{ opsView: { open: true }, boxStatuses: {} } as unknown as ClientState}
                    />
                </ShellHistoryContext.Provider>,
            );
        });
        // Still the fallback (busy), and the row with the arrows is already there.
        expect(container.querySelector('.mj_BoxesPage[aria-busy="true"]')).not.toBeNull();
        expect(container.querySelectorAll(".mn_Boxes_head .mn_ShellHistory")).toHaveLength(1);
        expect(container.querySelector(".mj_BoxesPage_top")).toBeNull();
        const css = readFileSync("src/journal/new/boxes/boxes-page.pcss", "utf8");
        expect(css).toMatch(/\.mj_BoxesPage_column \.mn_Boxes_head \{[^}]*position: sticky;[^}]*top: 0;/);
    });

    it("keeps the bar's title and close in the old look", async () => {
        window.localStorage.setItem(lookStorageKey("shell"), "current");
        reloadLooks();
        await mountOps();
        expect(container.querySelector(".mj_BoxesPage_top .mj_TrackerPane_title")?.textContent).toBe("Ops");
        expect(container.querySelector(".mj_BoxesPage_top .mj_TrackerPane_close")).not.toBeNull();
    });

    it("shows the Boxes screen, without server sections", async () => {
        await mountOps();
        expect(container.querySelector('[data-spec="ops.boxes"]')).toBeNull();
        expect(container.querySelectorAll('[data-spec="ops.box"]')).toHaveLength(0);
        const screen = container.querySelector('[data-spec="boxes"]')!;
        expect(screen.getAttribute("data-look")).toBe("new");
        expect(screen.querySelectorAll("tbody tr")).toHaveLength(2);
        for (const section of ["host", "alerts", "timers", "posture", "journal"]) {
            expect(container.querySelector(`[data-spec="ops.${section}"]`)).toBeNull();
        }
        expect(container.querySelector('[aria-label="Box"]')).toBeNull();
        expect(container.textContent).not.toContain("All quiet");
        expect(container.textContent).not.toContain("Refresh");
    });

    it("wakes a box with one request, and re-reads the roster when it was awake already", async () => {
        const client = fakeClient([boxA, boxB]);
        await mountOps(client);
        const loads = client.listAgents.mock.calls.length;
        const wake = container.querySelector<HTMLButtonElement>("[aria-label='Wake box-b']")!;
        await act(async () => wake.click());
        expect(client.probeAgent).toHaveBeenCalledTimes(1);
        expect(client.probeAgent).toHaveBeenCalledWith(2);
        expect(client.listAgents.mock.calls.length).toBe(loads + 1);
    });
});
