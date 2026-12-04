/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

import type { MatronJournalClient } from "../client";
import { reloadLooks, setLook } from "../look";
import { BoxesScreen } from "../new/boxes/BoxesScreen";
import { boxRow } from "../new/boxes/model";
import { sectionStateFromReply } from "../ops/model";
import { OpsPane } from "../ops/OpsPane";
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
            { id: "week_all", label: "Week (all models)", percent: 85 },
            { id: "codex:codex:secondary", label: "Codex · Weekly", percent: 6 },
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
    reloadLooks({ fresh: true });
});

const table = (): HTMLTableElement => container.querySelector("table")!;
const gauge = (kind: string): Element => container.querySelector(`[data-gauge="${kind}"]`)!;

it("renders one table row per box, with headers and the state lines", () => {
    act(() => root.render(<BoxesScreen rows={rows} />));
    expect(container.querySelector("[data-look='new']")).not.toBeNull();
    const headers = [...table().querySelectorAll("thead th")].map((th) => th.textContent);
    expect(headers).toEqual(["Box", "Sessions", "Default", "Vitals", "Usage"]);
    const bodyRows = table().querySelectorAll("tbody tr");
    expect(bodyRows).toHaveLength(3);
    expect(bodyRows[0].textContent).toContain("box-a");
    expect(bodyRows[0].textContent).toContain("Online · as of 1m ago · 30 GB free");
    expect(bodyRows[0].textContent).toContain("Near limit");
    expect(bodyRows[0].textContent).toContain("2 live");
    expect(bodyRows[0].textContent).toContain("Claude Opus");
    expect(bodyRows[1].textContent).toContain("Asleep · 50 GB free");
    expect(bodyRows[1].textContent).not.toContain("Near limit");
    const meters = [...bodyRows[0].querySelectorAll("[role='meter']")].map((m) => m.getAttribute("aria-valuetext"));
    expect(meters).toEqual(["34%", "62%", "70%", "85%", "6%"]);
    // Asleep: CPU and RAM empty, disk still shown.
    const asleep = [...bodyRows[1].querySelectorAll("[role='meter']")].map((m) => m.getAttribute("aria-valuetext"));
    expect(asleep).toEqual(["not available", "not available", "75%"]);
    // Box names are buttons.
    expect(bodyRows[0].querySelector("button")!.textContent).toBe("box-a");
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
    expect(gauge("disk").textContent).toContain("30 GB free");
    // Ring: r 40, starts at 12 o'clock.
    const fill = gauge("cpu").querySelector(".mn_BxGauge_fill")!;
    expect(fill.getAttribute("r")).toBe("40");
    expect(fill.getAttribute("transform")).toBe("rotate(-90 50 50)");
    expect(detail.textContent).toContain("30 GB free of 100 GB");
    expect(detail.textContent).toContain("Account usage");
    const back = [...detail.querySelectorAll("button")].find((b) => b.textContent === "‹ Boxes")!;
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
    expect(container.textContent).not.toContain("Account usage");
    expect(container.textContent).toContain("CPU and RAM show while the box is online");
});

describe("on the Ops page", () => {
    function fakeClient(devices: DeviceDTO[]) {
        return {
            listAgents: jest.fn().mockResolvedValue(devices),
            journalMetrics: jest.fn().mockResolvedValue(null),
            opsSnapshot: jest.fn(async (_id: number, section: "host") =>
                sectionStateFromReply(section, { ok: false, code: "unknown_method" }),
            ),
            closeOpsView: jest.fn(),
        };
    }

    async function mountOps(): Promise<void> {
        const client = fakeClient([boxA, boxB]);
        await act(async () => {
            root.render(
                <OpsPane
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

    it("keeps the box cards in the current look", async () => {
        await mountOps();
        expect(container.querySelector('[data-spec="ops.boxes"]')).not.toBeNull();
        expect(container.querySelector('[data-spec="boxes"]')).toBeNull();
    });

    it("puts the new Boxes screen in place of the box cards, other sections kept", async () => {
        setLook("boxes", "new");
        await mountOps();
        expect(container.querySelector('[data-spec="ops.boxes"]')).toBeNull();
        expect(container.querySelectorAll('[data-spec="ops.box"]')).toHaveLength(0);
        const screen = container.querySelector('[data-spec="boxes"]')!;
        expect(screen.getAttribute("data-look")).toBe("new");
        expect(screen.querySelectorAll("tbody tr")).toHaveLength(2);
        expect(container.querySelector('[data-spec="ops.journal"]')).not.toBeNull();
    });
});
