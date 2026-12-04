/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { boxRow, defaultLabel, diskOf, foldText, gaugeLabel, gaugeSub, levelOf, percentOf } from "../new/boxes/model";
import type { BoxStatus, DeviceDTO } from "../types";

const NOW = 1_800_000_000_000;
const GB = 1024 ** 3;

const device = (over: Partial<DeviceDTO> = {}): DeviceDTO => ({
    device_id: 1,
    kind: "agent",
    name: "box-a",
    connected: true,
    is_self: false,
    ...over,
});

const status = (over: Partial<BoxStatus> = {}): BoxStatus => ({
    reported_at: NOW - 5 * 60_000,
    activity: { live_sessions: 3, last_hour: [] },
    limits: {
        as_of: NOW,
        lines: [
            { id: "session", label: "Session", percent: 40 },
            { id: "week_all", label: "Week (all models)", percent: 62 },
            { id: "week_fable", label: "Week (Fable)", percent: 18 },
            { id: "codex:codex:primary", label: "Codex · 5-hour", percent: 90 },
            { id: "codex:codex:secondary", label: "Codex · Weekly", percent: 6 },
        ],
    },
    disk: { free_bytes: 42 * GB, total_bytes: 466 * GB },
    vitals: { cpu_pct: 34, ram_pct: 62.4, sampled_at_ms: NOW - 60_000 },
    ...over,
});

describe("thresholds", () => {
    it("uses <50 ok, 50–79 warn, ≥80 critical", () => {
        expect(levelOf(0)).toBe("ok");
        expect(levelOf(49)).toBe("ok");
        expect(levelOf(50)).toBe("warn");
        expect(levelOf(79)).toBe("warn");
        expect(levelOf(80)).toBe("critical");
        expect(levelOf(100)).toBe("critical");
    });

    it("rounds and clamps before the level, so colour matches the number", () => {
        expect(percentOf(79.6)).toBe(80);
        expect(percentOf(-3)).toBe(0);
        expect(percentOf(140)).toBe(100);
        expect(percentOf(Number.NaN)).toBeNull();
        expect(percentOf(undefined)).toBeNull();
    });
});

describe("boxRow", () => {
    it("maps an online box with vitals, disk, defaults and weekly usage", () => {
        const row = boxRow(device(), status(), { agent: "claude", model: "opus", effort: null }, NOW);
        expect(row.state).toBe("online");
        expect(row.stateText).toBe("Online · as of 1m ago");
        expect(row.sessionsText).toBe("3 live");
        expect(row.defaultText).toBe("Claude Opus");
        expect(row.cpu).toBe(34);
        expect(row.ram).toBe(62);
        expect(row.reportsVitals).toBe(true);
        expect(row.disk).toEqual({ usedPercent: 91, free: "42 GB", total: "466 GB" });
        expect(row.usage).toEqual([
            {
                account: "claude",
                label: "Claude",
                meters: [
                    { key: "week_all", label: "Week", percent: 62 },
                    { key: "week_fable", label: "Fable", percent: 18 },
                ],
            },
            {
                account: "codex",
                label: "Codex",
                meters: [{ key: "codex:codex:secondary", label: "Weekly", percent: 6 }],
            },
        ]);
        // Any limit line at 80% or more, the 5-hour one included.
        expect(row.nearLimit).toBe(true);
        expect(foldText(row)).toBe("3 live · Claude Opus");
        expect(gaugeSub("cpu", row)).toBe("busy now");
        expect(gaugeSub("ram", row)).toBe("in use");
        expect(gaugeSub("disk", row)).toBe("42 GB free");
    });

    it("leaves CPU and RAM empty for a box that does not report vitals", () => {
        const row = boxRow(device(), status({ vitals: undefined }), undefined, NOW);
        expect(row.cpu).toBeNull();
        expect(row.ram).toBeNull();
        expect(row.reportsVitals).toBe(false);
        expect(row.disk?.usedPercent).toBe(91);
        expect(gaugeSub("cpu", row)).toBe("not reported");
        expect(row.stateText).toBe("Online · as of 5m ago");
    });

    it("an asleep box keeps its disk but has no CPU, RAM, sessions or usage", () => {
        const row = boxRow(device({ connected: false }), status(), undefined, NOW);
        expect(row.state).toBe("asleep");
        expect(row.stateText).toBe("Asleep");
        expect(row.cpu).toBeNull();
        expect(row.ram).toBeNull();
        expect(row.live).toBeNull();
        expect(row.sessionsText).toBe("—");
        expect(row.usage).toEqual([]);
        expect(row.nearLimit).toBe(false);
        expect(row.disk?.free).toBe("42 GB");
        expect(gaugeSub("cpu", row)).toBe("asleep");
    });

    it("a disconnected agent with no box report is offline", () => {
        const row = boxRow(device({ connected: false, name: "  " }), undefined, undefined, NOW);
        expect(row.state).toBe("offline");
        expect(row.stateText).toBe("Offline");
        expect(row.name).toBe("Box 1");
        expect(row.reported).toBe(false);
        expect(row.disk).toBeNull();
        expect(row.defaultText).toBeNull();
    });

    it("zero live sessions reads as a dash, and the fold line says so", () => {
        const row = boxRow(
            device(),
            status({ activity: { live_sessions: 0, last_hour: [] } }),
            { agent: "codex", model: null, effort: null },
            NOW,
        );
        expect(row.sessionsText).toBe("—");
        expect(foldText(row)).toBe("No live sessions · Codex");
    });

    it("falls back to the roster's own defaults", () => {
        const row = boxRow(
            device({ defaults: { agent: null, model: "sonnet", effort: null } }),
            status(),
            undefined,
            NOW,
        );
        expect(row.defaultText).toBe("Sonnet");
    });
});

describe("disk maths", () => {
    it("derives used percent and formats free and total", () => {
        expect(diskOf({ free_bytes: 25 * GB, total_bytes: 100 * GB })).toEqual({
            usedPercent: 75,
            free: "25 GB",
            total: "100 GB",
        });
    });

    it("clamps a free value outside 0..total and refuses a zero total", () => {
        expect(diskOf({ free_bytes: 200 * GB, total_bytes: 100 * GB })?.usedPercent).toBe(0);
        expect(diskOf({ free_bytes: -1, total_bytes: 100 * GB })?.usedPercent).toBe(100);
        expect(diskOf({ free_bytes: 0, total_bytes: 0 })).toBeNull();
        expect(diskOf(undefined)).toBeNull();
    });
});

describe("labels", () => {
    it("names the default agent and model", () => {
        expect(defaultLabel({ agent: null, model: null, effort: null })).toBe("Box default");
        expect(defaultLabel({ agent: "codex", model: "gpt-x", effort: null })).toBe("Codex gpt-x");
        expect(defaultLabel(undefined)).toBeNull();
    });

    it("gives gauges a spoken value", () => {
        expect(gaugeLabel("cpu", 34)).toBe("CPU 34%");
        expect(gaugeLabel("ram", null)).toBe("RAM not available");
    });
});
