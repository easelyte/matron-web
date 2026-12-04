/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

import type { MatronJournalClient } from "../client";
import { LOOK_SCREENS, reloadLooks, setLook } from "../look";
import { sectionStateFromReply, type OpsSection } from "../ops/model";
import { OpsPane } from "../ops/OpsPane";
import type { ClientState, DeviceDTO } from "../types";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Counts how often the skin chunk is evaluated, so the current look can prove it never loads it.
const mockSkinLoads = jest.fn();
jest.mock("../new/ops/skin", () => {
    mockSkinLoads();
    return { OPS_SKIN: true };
});

const NOW = Date.now();
const box: DeviceDTO = {
    device_id: 1,
    kind: "agent",
    name: "box-a",
    connected: true,
    is_self: false,
    last_seen_at: NOW,
    status: {
        reported_at: NOW - 60_000,
        limits: { as_of: NOW, lines: [{ id: "week", label: "Week", percent: 40 }] },
        disk: { free_bytes: 40, total_bytes: 100 },
        vitals: { cpu_pct: 23, ram_pct: 61, sampled_at_ms: NOW },
    },
};

function fakeClient() {
    return {
        listAgents: jest.fn().mockResolvedValue([box]),
        journalMetrics: jest.fn().mockResolvedValue(null),
        opsSnapshot: jest.fn(async (_id: number, section: OpsSection) =>
            sectionStateFromReply(section, { ok: true, result: { section, generated_ms: NOW, data: null } }),
        ),
        closeOpsView: jest.fn(),
        probeAgent: jest.fn().mockResolvedValue("up"),
        usageHistory: jest.fn().mockResolvedValue(null),
    };
}

let container: HTMLDivElement;
let root: Root | undefined;

async function mountOps(client = fakeClient()): Promise<HTMLElement> {
    container = document.createElement("div");
    document.body.append(container);
    await act(async () => {
        root = createRoot(container);
        root.render(
            <OpsPane
                client={client as unknown as MatronJournalClient}
                state={{ opsView: { open: true }, boxStatuses: {} } as unknown as ClientState}
            />,
        );
    });
    for (let i = 0; i < 3; i++)
        await act(async () => {
            await new Promise((r) => setTimeout(r, 0));
        });
    return container.querySelector<HTMLElement>('[data-spec="ops.pane"]')!;
}

afterEach(() => {
    if (root) act(() => root!.unmount());
    root = undefined;
    document.body.innerHTML = "";
    window.localStorage.clear();
    reloadLooks({ fresh: true });
});

it("has its own look switch", () => {
    expect(LOOK_SCREENS).toContain("ops");
});

it("keeps the current look by default and never fetches the skin", async () => {
    const pane = await mountOps();
    expect(pane.hasAttribute("data-look")).toBe(false);
    expect(pane.classList.contains("mn_OpsHost")).toBe(false);
    expect(container.querySelector('[data-spec="ops.boxes"]')).not.toBeNull();
    expect(mockSkinLoads).not.toHaveBeenCalled();
});

it("loads the skin and scopes the page under the new look when look.ops is new", async () => {
    setLook("ops", "new");
    const pane = await mountOps();
    expect(mockSkinLoads).toHaveBeenCalledTimes(1);
    expect(pane.getAttribute("data-look")).toBe("new");
    expect(pane.classList.contains("mn_OpsHost")).toBe(true);
    // Boxes is the new Boxes screen; every other section is still there.
    expect(container.querySelector('[data-spec="ops.boxes"]')).toBeNull();
    expect(container.querySelector('[data-spec="boxes"]')).not.toBeNull();
    for (const spec of [
        "ops.summary",
        "ops.host",
        "ops.alerts",
        "ops.timers",
        "ops.usage",
        "ops.posture",
        "ops.journal",
    ])
        expect(container.querySelector(`[data-spec="${spec}"]`)).not.toBeNull();
});

it("asks for exactly the same data in both looks", async () => {
    const current = fakeClient();
    await mountOps(current);
    act(() => root!.unmount());
    root = undefined;
    setLook("ops", "new");
    const fresh = fakeClient();
    await mountOps(fresh);
    expect(fresh.listAgents.mock.calls).toEqual(current.listAgents.mock.calls);
    expect(fresh.journalMetrics.mock.calls).toEqual(current.journalMetrics.mock.calls);
    expect(fresh.opsSnapshot.mock.calls).toEqual(current.opsSnapshot.mock.calls);
});

it("keeps the skin out of the current look's code: no static import", () => {
    for (const file of ["../ops/OpsPane.tsx", "../ops/ops-look.ts"]) {
        const source = readFileSync(join(__dirname, file), "utf8");
        expect(source).not.toMatch(/^import[^;]*from "\.\.\/new\/ops\//m);
    }
    expect(readFileSync(join(__dirname, "../ops/ops-look.ts"), "utf8")).toMatch(
        /import\([^)]*"\.\.\/new\/ops\/skin"\)/,
    );
});
