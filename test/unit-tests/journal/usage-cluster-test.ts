/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";

import { buildUsageMeters, UsageCluster } from "../../../src/journal/components";
import { worstLimit } from "../../../src/journal/status";
import { type SessionStatus } from "../../../src/journal/types";

jest.mock("../../../res/matron-logo-simple.svg", () => "matron-logo.svg");

type Limits = NonNullable<SessionStatus["limits"]>;

let container: HTMLDivElement;
let root: Root;

async function renderUsage(limits: Limits, now?: number): Promise<void> {
    await act(async () => root.render(React.createElement(UsageCluster, { limits, now })));
}

beforeAll(() => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

beforeEach(() => {
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
});

afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    jest.restoreAllMocks();
});

describe("UsageCluster", () => {
    it("shows each limit's reset time beside its bar, and none for meters without one", async () => {
        const now = Date.parse("2026-07-15T08:00:00Z");
        await renderUsage(
            [
                { id: "context", label: "context", percent: 40, used: 80_000, limit: 200_000 },
                { id: "session", label: "Session", percent: 41, resets_at: "2026-07-15T11:20:00Z" },
                { id: "week_all", label: "Week (all models)", percent: 63, resets: "Jul 18" },
            ],
            now,
        );

        const rows = container.querySelectorAll(".mj_UsageRow");
        expect(rows[0].querySelector(".mj_UsageReset")).toBeNull();
        expect(rows[1].querySelector(".mj_UsageReset")?.textContent).toBe("11:20am");
        expect(rows[1].getAttribute("title")?.replace(/\s/g, " ")).toBe("resets Wed Jul 15, 11:20 AM UTC");
        // No parseable timestamp: the raw text the bridge scraped, as the Mac shows it.
        expect(rows[2].querySelector(".mj_UsageReset")?.textContent).toBe("Jul 18");
        // Visible only; the progressbar already announces it.
        expect(rows[1].querySelector(".mj_UsageReset")?.getAttribute("aria-hidden")).toBe("true");
    });

    it("renders all non-blank limits with visible percentages and progressbar ARIA", async () => {
        const limits = Array.from({ length: 12 }, (_, index) => ({
            label: `Limit ${index + 1}`,
            percent: index + 0.4,
            resets: "soon",
        }));
        limits.splice(4, 0, { label: "   ", percent: 99, resets: "soon" });

        await renderUsage(limits);

        const rows = container.querySelectorAll(".mj_UsageRow");
        expect(rows).toHaveLength(12);
        expect(container.querySelectorAll('[role="progressbar"]')).toHaveLength(12);
        expect(rows[0].querySelector(".mj_UsagePercent")?.textContent).toBe("0%");
        expect(rows[0].querySelector('[role="progressbar"]')?.getAttribute("aria-valuenow")).toBe("0.4");
        expect(rows[0].querySelector('[role="progressbar"]')?.getAttribute("aria-valuetext")).toBe(
            "0.4% used, resets soon",
        );
        expect(container.textContent).not.toContain("99%");
    });

    it("renders non-finite usage as unknown and excludes it from worst-limit selection", async () => {
        const limits = [
            { label: "5h", percent: NaN },
            { label: "Week", percent: 10 },
        ];

        await renderUsage(limits);

        const unknownRow = container.querySelectorAll(".mj_UsageRow")[0];
        const progressbar = unknownRow.querySelector('[role="progressbar"]');
        expect(unknownRow.querySelector(".mj_UsageFill_unknown")).not.toBeNull();
        expect(unknownRow.querySelector(".mj_UsagePercent")?.textContent).toBe("—");
        expect(progressbar?.getAttribute("aria-valuetext")).toBe("usage unknown");
        expect(progressbar?.hasAttribute("aria-valuenow")).toBe(false);
        expect(worstLimit(limits)).toBe(limits[1]);
    });

    it("renders id-driven short tags and long accessible names (ctx/5h/fbl/wk/cpu/ram)", async () => {
        await renderUsage([
            { id: "context", label: "context", percent: 72, used: 144_000, limit: 200_000 },
            { id: "session", label: "Session", percent: 41 },
            { id: "week_fable", label: "Week (Fable)", percent: 22 },
            { id: "week_all", label: "Week (all models)", percent: 63 },
            { id: "host_cpu", label: "Host CPU", percent: 34 },
            { id: "host_ram", label: "Host RAM", percent: 55 },
        ]);

        const rows = container.querySelectorAll(".mj_UsageRow");
        expect(rows).toHaveLength(6);
        expect([...container.querySelectorAll(".mj_UsageLabel")].map((n) => n.textContent)).toEqual([
            "ctx",
            "5h",
            "fbl",
            "wk",
            "cpu",
            "ram",
        ]);
        expect(
            [...container.querySelectorAll('[role="progressbar"]')].map((n) => n.getAttribute("aria-label")),
        ).toEqual(["context", "5-hour session", "weekly, Fable", "weekly, all models", "host CPU", "host RAM"]);
    });

    it("shows the ctx PERCENT as the visible figure and keeps the raw pair for a11y only", async () => {
        // Operator: the ctx bar's visible number must be its percent (like every other bar),
        // NOT the raw 144k/200k pair. Raw survives only in aria-valuetext + the hover title.
        await renderUsage([{ id: "context", label: "context", percent: 72, used: 144_000, limit: 200_000 }]);

        const row = container.querySelector(".mj_UsageRow")!;
        // No visible raw element / row modifier anymore.
        expect(row.classList.contains("mj_UsageRow_raw")).toBe(false);
        expect(row.querySelector(".mj_UsageRaw")).toBeNull();
        // Visible figure is the percent.
        expect(row.querySelector(".mj_UsagePercent")?.textContent).toBe("72%");
        // Raw pair still reachable: accessible valuetext + hover title.
        expect(row.querySelector('[role="progressbar"]')?.getAttribute("aria-valuetext")).toBe("72% used, 144k/200k");
        expect(row.getAttribute("title")).toBe("144k/200k");
    });

    it("omits the raw pair for meters without used/limit", async () => {
        await renderUsage([{ id: "session", label: "Session", percent: 41 }]);
        const row = container.querySelector(".mj_UsageRow")!;
        expect(row.classList.contains("mj_UsageRow_raw")).toBe(false);
        expect(row.querySelector(".mj_UsageRaw")).toBeNull();
        expect(row.querySelector(".mj_UsagePercent")?.textContent).toBe("41%");
        // No used/limit → no raw in valuetext, and no title (no reset here either).
        expect(row.querySelector('[role="progressbar"]')?.getAttribute("aria-valuetext")).toBe("41% used");
        expect(row.getAttribute("title")).toBeNull();
    });

    it("renders a host vital with a FRESH sampled_at_ms normally (no stale state)", async () => {
        const now = 1_000_000_000_000;
        await renderUsage([{ id: "host_cpu", label: "Host CPU", percent: 34, sampled_at_ms: now - 10_000 }], now);

        const row = container.querySelector(".mj_UsageRow")!;
        expect(row.classList.contains("mj_UsageRow_stale")).toBe(false);
        // Accessible name is the plain long label; no "last sampled" suffix, no title.
        expect(row.querySelector('[role="progressbar"]')?.getAttribute("aria-label")).toBe("host CPU");
        expect(row.getAttribute("title")).toBeNull();
        expect(row.querySelector(".mj_UsagePercent")?.textContent).toBe("34%");
    });

    it("dims a host vital with a STALE sampled_at_ms and surfaces the age in aria + title", async () => {
        const now = 1_000_000_000_000;
        // 4 minutes old → past HOST_VITALS_STALE_MS (60s).
        await renderUsage([{ id: "host_cpu", label: "Host CPU", percent: 34, sampled_at_ms: now - 240_000 }], now);

        const row = container.querySelector(".mj_UsageRow")!;
        expect(row.classList.contains("mj_UsageRow_stale")).toBe(true);
        expect(row.querySelector('[role="progressbar"]')?.getAttribute("aria-label")).toBe(
            "host CPU, last sampled 4m ago",
        );
        expect(row.getAttribute("title")).toBe("host CPU, last sampled 4m ago");
        // Still shows the value (no layout shift / hard removal), just dimmed via the class.
        expect(row.querySelector(".mj_UsagePercent")?.textContent).toBe("34%");
    });

    it("never applies stale logic to meters WITHOUT sampled_at_ms (ctx/5h/wk/fbl unaffected)", async () => {
        const now = 1_000_000_000_000;
        await renderUsage(
            [
                { id: "session", label: "Session", percent: 41 },
                { id: "week_all", label: "Week (all models)", percent: 63 },
            ],
            now,
        );

        for (const row of container.querySelectorAll(".mj_UsageRow")) {
            expect(row.classList.contains("mj_UsageRow_stale")).toBe(false);
        }
        expect(container.querySelector('[role="progressbar"]')?.getAttribute("aria-label")).toBe("5-hour session");
    });

    it("uses duplicate-safe row keys", async () => {
        const consoleError = jest.spyOn(console, "error").mockImplementation(() => undefined);

        await renderUsage([
            { label: "Session", percent: 20 },
            { label: "Session", percent: 80 },
        ]);

        expect(container.querySelectorAll(".mj_UsageRow")).toHaveLength(2);
        expect(consoleError.mock.calls.some(([message]) => String(message).includes("same key"))).toBe(false);
    });
});

describe("buildUsageMeters host vitals", () => {
    const sampledAt = 1_000_000_000_000;

    it("synthesizes host_cpu/host_ram meters from top-level status.vitals", () => {
        const meters = buildUsageMeters({ vitals: { cpu_pct: 34, ram_pct: 55, sampled_at_ms: sampledAt } }, undefined);
        const cpu = meters.find((m) => m.id === "host_cpu");
        const ram = meters.find((m) => m.id === "host_ram");
        expect(cpu).toMatchObject({ id: "host_cpu", percent: 34, sampled_at_ms: sampledAt });
        expect(ram).toMatchObject({ id: "host_ram", percent: 55, sampled_at_ms: sampledAt });
    });

    it("carries sampled_at_ms through so the staleness muting can fire on host meters", () => {
        const meters = buildUsageMeters({ vitals: { cpu_pct: 12, ram_pct: 90, sampled_at_ms: sampledAt } }, undefined);
        for (const meter of meters) expect(meter.sampled_at_ms).toBe(sampledAt);
    });

    it("renders nothing extra when status.vitals is absent (graceful degradation)", () => {
        const meters = buildUsageMeters({ context: { tokens: 1, window: 2, pct: 50 } }, undefined);
        expect(meters.some((m) => m.id === "host_cpu" || m.id === "host_ram")).toBe(false);
    });

    it("prefers the box's own vitals, and falls back to status.vitals when the box has none or older ones", () => {
        const box = { cpu_pct: 80, ram_pct: 40, sampled_at_ms: sampledAt };
        const session = { cpu_pct: 10, ram_pct: 20, sampled_at_ms: sampledAt };
        const cpu = (status: Parameters<typeof buildUsageMeters>[0], vitals?: typeof box) =>
            buildUsageMeters(status, undefined, vitals).find((m) => m.id === "host_cpu")?.percent;
        expect(cpu({ vitals: session }, box)).toBe(80);
        expect(cpu({ vitals: session }, undefined)).toBe(10);
        expect(cpu(undefined, box)).toBe(80);
        expect(cpu({ vitals: { ...session, sampled_at_ms: sampledAt + 1 } }, box)).toBe(10);
    });

    it("skips a non-finite vital reading individually", () => {
        const meters = buildUsageMeters(
            { vitals: { cpu_pct: Number.NaN, ram_pct: 55, sampled_at_ms: sampledAt } },
            undefined,
        );
        expect(meters.some((m) => m.id === "host_cpu")).toBe(false);
        expect(meters.some((m) => m.id === "host_ram")).toBe(true);
    });
});
