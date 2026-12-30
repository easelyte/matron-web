/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { JournalApi, parseBoxStatus } from "../api";
import { dateTimeFormat, formatShortDate } from "../date-format";
import {
    boxRow,
    boxRows,
    defaultLabel,
    diskOf,
    foldText,
    gaugeLabel,
    gaugeSub,
    levelOf,
    nearLimitOf,
    percentOf,
    SPARE_LIMITS_MAX_AGE_MS,
    spareOf,
    vitalStale,
} from "../new/boxes/model";
import { HOST_VITALS_STALE_MS } from "../status";
import type { BoxStatus, DeviceDTO } from "../types";

const NOW = 1_800_000_000_000;
const GB = 1024 ** 3;
const H = 3_600_000;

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
            { id: "session", label: "Session", percent: 40, resets_at: new Date(NOW + H).toISOString() },
            { id: "week_all", label: "Week (all models)", percent: 62 },
            { id: "week_fable", label: "Week (Fable)", percent: 18 },
            {
                id: "codex:codex:primary",
                label: "Codex · 5-hour",
                percent: 90,
                resets_at: new Date(NOW + 2 * H).toISOString(),
            },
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
    it("maps an online box and puts Claude Session and Codex 5-hour before their weekly meters", () => {
        const row = boxRow(device(), status(), { agent: "claude", model: "opus", effort: null }, NOW);
        expect(row.state).toBe("online");
        expect(row.stateText).toBe("Online · as of 1m ago");
        expect(row.sessionsText).toBe("3 live");
        expect(row.defaultText).toBe("Claude Opus");
        expect(row.cpu).toBe(34);
        expect(row.ram).toBe(62);
        expect(row.reportsVitals).toBe(true);
        expect(row.disk).toEqual({ usedPercent: 91, free: "42 GiB", total: "466 GiB" });
        expect(row.usage).toEqual([
            {
                account: "claude",
                label: "Claude",
                meters: [
                    {
                        key: "session",
                        label: "5-hour",
                        name: "Claude 5-hour",
                        percent: 40,
                        weekly: false,
                        reset: "9am",
                        resetTitle: expect.stringContaining("Fri Jan 15, 9:00"),
                    },
                    { key: "week_all", label: "Week", name: "Claude Week", percent: 62, weekly: true },
                    { key: "week_fable", label: "Fable", name: "Claude Fable", percent: 18, weekly: true },
                ],
            },
            {
                account: "codex",
                label: "Codex",
                meters: [
                    {
                        key: "codex:5-hour",
                        label: "5-hour",
                        name: "Codex 5-hour",
                        percent: 90,
                        weekly: false,
                        reset: "10am",
                        resetTitle: expect.stringContaining("Fri Jan 15, 10:00"),
                    },
                    { key: "codex:codex:secondary", label: "Weekly", name: "Codex Weekly", percent: 6, weekly: true },
                ],
            },
        ]);
        // The pill rates weekly usage so this 90% 5-hour reading keeps the same Most spare eligibility.
        expect(row.nearLimit).toBeNull();
        expect(row.vitalsStale).toBe(false);
        expect(row.vitalsAge).toBeNull();
        expect(row.diskStale).toBe(false);
        expect(foldText(row)).toBe("3 live · Claude Opus");
        expect(gaugeSub("cpu", row)).toBe("busy now");
        expect(gaugeSub("ram", row)).toBe("in use");
        expect(gaugeSub("disk", row)).toBe("42 GiB free");
    });

    it.each(["primary", "secondary"])("flags a Codex weekly-only %s slot as having no 5-hour limit", (slot) => {
        const report = status({
            codex_account: { id: "pro", plan: "pro" },
            limits: {
                as_of: NOW,
                lines: [{ id: `codex:codex:${slot}`, label: "Codex · Weekly", percent: 22, resets: "Tue 3pm" }],
            },
        });
        expect(boxRow(device(), report, undefined, NOW).usage).toEqual([
            {
                account: "codex",
                label: "Codex",
                reset: "Tue 3pm",
                meters: [
                    {
                        key: `codex:codex:${slot}`,
                        label: "Weekly",
                        name: "Codex Weekly",
                        percent: 22,
                        weekly: true,
                    },
                ],
            },
        ]);
    });

    it("omits 5-hour windows at and after reset, and excludes context and host lines", () => {
        const report = status();
        report.limits!.lines.push(
            { id: "context", label: "Context", percent: 50 },
            { id: "host_cpu", label: "CPU", percent: 10 },
        );
        const labelsAt = (now: number) =>
            boxRow(device(), report, undefined, now).usage.map((g) => g.meters.map((m) => m.label));
        expect(labelsAt(NOW + H - 1)).toEqual([
            ["5-hour", "Week", "Fable"],
            ["5-hour", "Weekly"],
        ]);
        expect(labelsAt(NOW + H)).toEqual([
            ["Week", "Fable"],
            ["5-hour", "Weekly"],
        ]);
        expect(labelsAt(NOW + 2 * H + 1)).toEqual([["Week", "Fable"], ["Weekly"]]);
    });

    it("shows additional account windows with their own labels and resets", () => {
        const report = status({
            limits: {
                as_of: NOW,
                lines: [
                    { id: "day", label: "Day", percent: 32, resets: "11pm" },
                    { id: "codex:codex:primary", label: "Codex · Weekly", percent: 22, resets: "Tue 3pm" },
                    { id: "codex:codex:secondary", label: "Codex · 5-hour", percent: 17, resets: "3h" },
                    { id: "codex:special:secondary", label: "Special · 30-minute", percent: 5, resets: "20m" },
                ],
            },
        });
        const [claude, codex] = boxRow(device(), report, undefined, NOW).usage;
        expect(claude.meters[0]).toMatchObject({ label: "Day", percent: 32, reset: "11pm" });
        expect(codex.reset).toBe("Tue 3pm");
        expect(codex.meters.map(({ label, reset }) => [label, reset])).toEqual([
            ["5-hour", "3h"],
            ["Weekly", undefined],
            ["Special · 30-minute", "20m"],
        ]);
    });

    it("takes the freshest 5-hour reading for the same login across slot changes", () => {
        const report = (id: string, slot: string, percent: number, asOf: number): BoxStatus =>
            status({
                codex_account: { id },
                limits: {
                    as_of: NOW - 2 * H,
                    codex: { as_of: asOf },
                    lines: [
                        {
                            id: `codex:codex:${slot}`,
                            label: "Codex · 5-hour",
                            percent,
                            resets_at: new Date(NOW + H).toISOString(),
                        },
                    ],
                },
            });
        const reports = [
            report("shared", "primary", 80, NOW - H),
            report("shared", "secondary", 40, NOW - 1),
            report("other", "primary", 10, NOW),
        ];
        const devices = reports.map((status, i) => device({ device_id: i + 1, status }));
        const rows = boxRows(
            devices,
            (d) => d.status,
            () => undefined,
            NOW,
        );
        expect(rows.map((row) => row.usage[0].meters.map((m) => m.percent))).toEqual([[40], [40], [10]]);
    });

    it("keeps a stale 5-hour reading from muting a fresh week", () => {
        const account = { email: "same@example.com" };
        const old = status({
            account,
            limits: { as_of: NOW - 2 * H, lines: [{ id: "session", label: "Session", percent: 90 }] },
        });
        const fresh = status({
            account,
            limits: { as_of: NOW, lines: [{ id: "week_all", label: "Week", percent: 85 }] },
        });
        const devices = [old, fresh].map((status, i) => device({ device_id: i + 1, status }));
        const rows = boxRows(
            devices,
            (d) => d.status,
            () => undefined,
            NOW,
        );
        for (const row of rows) {
            expect(row.usage[0].stale).toBeUndefined();
            expect(row.usage[0].meters.map((m) => m.stale)).toEqual(["read 2h ago", undefined]);
            expect(row.nearLimit?.text).toBe("Week 85%");
        }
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

    it("an asleep box keeps its disk, muted and aged, but has no CPU, RAM, sessions or usage", () => {
        const row = boxRow(device({ connected: false }), status(), undefined, NOW);
        expect(row.wakeable).toBe(false);
        expect(boxRow(device({ connected: false, wakeable: true }), status(), undefined, NOW).wakeable).toBe(true);
        // A stale flag on a connected box never counts.
        expect(boxRow(device({ connected: true, wakeable: true }), status(), undefined, NOW).wakeable).toBe(false);
        expect(row.state).toBe("asleep");
        // No last_seen_at: the age comes from the last report.
        expect(row.stateText).toBe("Asleep · last seen 5m ago");
        expect(row.diskStale).toBe(true);
        expect(row.diskAge).toBe("last reported 5m ago");
        expect(vitalStale("disk", row)).toBe(true);
        expect(gaugeSub("disk", row)).toBe("last reported 5m ago");
        expect(row.cpu).toBeNull();
        expect(row.ram).toBeNull();
        expect(row.live).toBeNull();
        expect(row.sessionsText).toBe("—");
        expect(row.usage).toEqual([]);
        expect(row.nearLimit).toBeNull();
        expect(row.disk?.free).toBe("42 GiB");
        expect(gaugeSub("cpu", row)).toBe("asleep");
    });

    it("an asleep box's age prefers the journal's last-seen time", () => {
        const row = boxRow(device({ connected: false, last_seen_at: NOW - 3 * 24 * H }), status(), undefined, NOW);
        expect(row.stateText).toBe("Asleep · last seen 3d ago");
        expect(row.diskAge).toBe("last reported 5m ago");
    });

    it("CPU and RAM sampled past the stale threshold are kept but marked stale with their age", () => {
        const sampled = NOW - 2 * H;
        const row = boxRow(
            device(),
            status({ reported_at: NOW - 30_000, vitals: { cpu_pct: 34, ram_pct: 62, sampled_at_ms: sampled } }),
            undefined,
            NOW,
        );
        expect(row.cpu).toBe(34);
        expect(row.vitalsStale).toBe(true);
        expect(row.vitalsAge).toBe("sampled 2h ago");
        expect(vitalStale("cpu", row)).toBe(true);
        expect(vitalStale("disk", row)).toBe(false);
        expect(gaugeSub("cpu", row)).toBe("sampled 2h ago");
        expect(gaugeSub("ram", row)).toBe("sampled 2h ago");
        // A fresh full report does not make an old CPU reading live.
        expect(row.stateText).toBe("Online · as of just now");
    });

    it("vitals right at the threshold are still live", () => {
        const row = boxRow(
            device(),
            status({ vitals: { cpu_pct: 1, ram_pct: 2, sampled_at_ms: NOW - HOST_VITALS_STALE_MS } }),
            undefined,
            NOW,
        );
        expect(row.vitalsStale).toBe(false);
        expect(gaugeSub("cpu", row)).toBe("busy now");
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

describe("near limit", () => {
    const withLines = (lines: { id: string; label: string; percent: number }[]): BoxStatus =>
        status({ limits: { as_of: NOW, lines } });

    it("names the fullest shown weekly meter", () => {
        const row = boxRow(
            device(),
            withLines([
                { id: "week_all", label: "Week (all models)", percent: 85 },
                { id: "week_fable", label: "Week (Fable)", percent: 92 },
                { id: "codex:codex:secondary", label: "Codex · Weekly", percent: 88 },
            ]),
            undefined,
            NOW,
        );
        expect(row.nearLimit).toEqual({ text: "Fable 92%", title: "Claude Fable at 92%" });
    });

    it("keeps the Near limit pill based on weekly usage", () => {
        const row = boxRow(
            device(),
            withLines([
                { id: "session", label: "Session", percent: 99 },
                { id: "codex:codex:primary", label: "Codex · 5-hour", percent: 95 },
                { id: "week_all", label: "Week (all models)", percent: 10 },
            ]),
            undefined,
            NOW,
        );
        expect(row.nearLimit).toBeNull();
    });

    it("starts at 80%", () => {
        const group = (percent: number) => [
            {
                account: "claude" as const,
                label: "Claude",
                meters: [{ key: "w", label: "Week", name: "Claude Week", percent, weekly: true }],
            },
        ];
        expect(nearLimitOf(group(79))).toBeNull();
        expect(nearLimitOf(group(80))?.text).toBe("Week 80%");
    });

    it("sorts near-limit boxes first and keeps the roster order otherwise", () => {
        const near = withLines([{ id: "week_all", label: "Week (all models)", percent: 90 }]);
        const calm = withLines([{ id: "week_all", label: "Week (all models)", percent: 10 }]);
        const devices = [1, 2, 3, 4, 5].map((id) => device({ device_id: id, name: `box-${id}` }));
        const statuses: Record<number, BoxStatus> = { 1: calm, 2: near, 3: calm, 4: near, 5: calm };
        const rows = boxRows(
            devices,
            (d) => statuses[d.device_id],
            () => undefined,
            NOW,
        );
        expect(rows.map((r) => r.id)).toEqual([2, 4, 1, 3, 5]);
    });
});

describe("disk maths", () => {
    it("derives used percent and formats free and total", () => {
        expect(diskOf({ free_bytes: 25 * GB, total_bytes: 100 * GB })).toEqual({
            usedPercent: 75,
            free: "25 GiB",
            total: "100 GiB",
        });
    });

    it("names its 1024-based sizes GiB", () => {
        expect(diskOf({ free_bytes: 3.4 * GB, total_bytes: 2048 * GB })).toMatchObject({
            free: "3.4 GiB",
            total: "2.0 TiB",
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
        expect(gaugeLabel("cpu", 34, "sampled 2h ago")).toBe("CPU 34%, sampled 2h ago");
        expect(gaugeLabel("cpu", null, "sampled 2h ago")).toBe("CPU not available");
    });
});

describe("most spare", () => {
    const D = 24 * H;
    const iso = (ms: number): string => new Date(ms).toISOString();
    const week = (
        percent: number,
        resetIn: number,
        email?: string,
        codex?: { percent: number; resetIn: number },
        asOf = NOW,
    ) =>
        status({
            limits: {
                as_of: asOf,
                lines: [
                    { id: "week_all", label: "Week (all models)", percent, resets_at: iso(NOW + resetIn) },
                    ...(codex
                        ? [
                              {
                                  id: "codex:codex:secondary",
                                  label: "Codex · Weekly",
                                  percent: codex.percent,
                                  resets_at: iso(NOW + codex.resetIn),
                              },
                          ]
                        : []),
                ],
            },
            ...(email ? { account: { email } } : {}),
        });
    const rowsOf = (statuses: Record<number, BoxStatus | undefined>, offline: number[] = []) =>
        boxRows(
            Object.keys(statuses).map((id) =>
                device({ device_id: Number(id), name: `box-${id}`, connected: !offline.includes(Number(id)) }),
            ),
            (d) => statuses[d.device_id],
            () => undefined,
            NOW,
        );
    const spare = (rows: ReturnType<typeof rowsOf>) => rows.filter((r) => r.mostSpare).map((r) => r.id);

    it("reads each account's all-models weekly meter, left per remaining day", () => {
        const [claude, codex] = spareOf(7, week(40, 3 * D, "Alice@Example.com", { percent: 10, resetIn: 12 * H }), NOW);
        expect(claude).toMatchObject({ account: "claude:alice@example.com", name: "Claude Week", left: 60, days: 3 });
        expect(claude.perDay).toBeCloseTo(20);
        // A part day counts as a whole one, so a reset in an hour does not rank as infinite spare.
        expect(codex).toMatchObject({ account: "codex:box:7", name: "Codex Weekly", left: 90, perDay: 90 });
    });

    it("skips lines without a future reset, and per-model weeks", () => {
        const s = status({
            limits: {
                as_of: NOW,
                lines: [
                    { id: "week_all", label: "Week (all models)", percent: 10 },
                    { id: "week_fable", label: "Week (Fable)", percent: 1, resets_at: iso(NOW + D) },
                    { id: "codex:codex:secondary", label: "Codex · Weekly", percent: 5, resets_at: iso(NOW - H) },
                ],
            },
        });
        expect(spareOf(1, s, NOW)).toEqual([]);
        expect(spareOf(1, undefined, NOW)).toEqual([]);
    });

    it("marks the box whose account has the most left per day, not the most left", () => {
        // box-1: 70% left over 7 days = 10/day. box-2: 40% left over 2 days = 20/day.
        const rows = rowsOf({ 1: week(30, 7 * D, "alice@example.com"), 2: week(60, 2 * D, "bob@example.com") });
        expect(spare(rows)).toEqual([2]);
        expect(rows.find((r) => r.id === 2)?.mostSpare?.title).toBe(
            "Claude Week: 40% left, resets in 2 days, about 20% a day",
        );
    });

    it("marks every box on the winning login", () => {
        const rows = rowsOf({
            1: week(10, 5 * D, "alice@example.com"),
            2: week(10, 5 * D, "alice@example.com"),
            3: week(70, 5 * D, "bob@example.com"),
        });
        expect(spare(rows)).toEqual([1, 2]);
    });

    it("needs two accounts, an online box and no Near limit", () => {
        // One login on every box: nothing to compare.
        expect(spare(rowsOf({ 1: week(10, D, "alice@example.com"), 2: week(20, D, "alice@example.com") }))).toEqual([]);
        // The roomier account's box is asleep: it does not compete.
        expect(spare(rowsOf({ 1: week(10, D, "alice@example.com"), 2: week(50, D, "bob@example.com") }, [1]))).toEqual(
            [],
        );
        // A Near limit box (its Codex at 90%) never gets the pill, even with Claude room to spare.
        const rows = rowsOf({
            1: week(5, D, "alice@example.com", { percent: 90, resetIn: D }),
            2: week(50, D, "bob@example.com"),
            3: week(60, D, "carol@example.com"),
        });
        expect(spare(rows)).toEqual([2]);
    });

    it("ignores limits older than six hours", () => {
        expect(SPARE_LIMITS_MAX_AGE_MS).toBe(6 * H);
        expect(spareOf(1, week(10, D, "alice@example.com", undefined, NOW - 6 * H), NOW)).toHaveLength(1);
        expect(spareOf(1, week(10, D, "alice@example.com", undefined, NOW - 6 * H - 1), NOW)).toEqual([]);
        // The roomiest account's reading is a day old: it does not compete, and two fresh ones remain.
        const rows = rowsOf({
            1: week(0, D, "alice@example.com", undefined, NOW - 24 * H),
            2: week(50, D, "bob@example.com"),
            3: week(60, D, "carol@example.com"),
        });
        expect(spare(rows)).toEqual([2]);
        // With only one fresh account left, there is nothing to compare.
        expect(
            spare(
                rowsOf({
                    1: week(0, D, "alice@example.com", undefined, NOW - 24 * H),
                    2: week(50, D, "bob@example.com"),
                }),
            ),
        ).toEqual([]);
    });

    it("uses each account's newest report, not its roomiest", () => {
        // alice: box-1 read 0% used an hour ago, box-2 read 90% used just now. bob: 50%.
        const rows = rowsOf({
            1: week(0, D, "alice@example.com", undefined, NOW - H),
            2: week(90, D, "alice@example.com"),
            3: week(50, D, "bob@example.com"),
        });
        expect(spare(rows)).toEqual([3]);
    });

    it("counts accounts before leaving out Near limit boxes", () => {
        // Two Claude accounts report; alice's box is Near limit (Codex at 90%), so bob wins
        // although he is the only account left to mark.
        const rows = rowsOf({
            1: week(5, D, "alice@example.com", { percent: 90, resetIn: D }),
            2: week(50, D, "bob@example.com"),
        });
        expect(spare(rows)).toEqual([2]);
    });

    it("ranks Claude against Claude and Codex against Codex, one winner each", () => {
        // Codex lines carry no login: each box is its own Codex account.
        const rows = rowsOf({
            1: week(10, D, "alice@example.com", { percent: 70, resetIn: D }),
            2: week(60, D, "bob@example.com", { percent: 10, resetIn: D }),
        });
        const marked = rows.filter((r) => r.mostSpare);
        expect(marked.map((r) => [r.id, r.mostSpare!.title])).toEqual([
            [1, "Claude Week: 90% left, resets tomorrow 8am, about 90% a day"],
            [2, "Codex Weekly: 90% left, resets tomorrow 8am, about 90% a day"],
        ]);
        // A Codex reading does not let a single Claude account be "most".
        expect(
            spare(
                rowsOf({
                    1: week(10, D, "alice@example.com", { percent: 70, resetIn: D }),
                    2: week(60, D, "alice@example.com"),
                }),
            ),
        ).toEqual([]);
    });

    it("names both when one box wins for both agents", () => {
        const rows = rowsOf({
            1: week(10, D, "alice@example.com", { percent: 10, resetIn: D }),
            2: week(60, D, "bob@example.com", { percent: 60, resetIn: D }),
        });
        expect(rows.find((r) => r.id === 1)?.mostSpare?.title).toBe(
            "Claude Week: 90% left, resets tomorrow 8am, about 90% a day; Codex Weekly: 90% left, resets tomorrow 8am, about 90% a day",
        );
        expect(spare(rows)).toEqual([1]);
    });

    it.each([
        { state: "expired" as const, checked_at: NOW - 3 * H },
        { state: "logged_out" as const, checked_at: NOW },
        { state: "ok" as const, checked_at: NOW, expires_at: NOW },
    ])("vetoes only the box's own broken Claude login (%j)", (claude) => {
        const broken = { ...week(10, D, "alice@example.com", { percent: 10, resetIn: D }), logins: { claude } };
        const healthy = {
            ...week(10, D, "alice@example.com"),
            logins: { claude: { state: "ok" as const, checked_at: NOW } },
        };
        const other = week(60, D, "bob@example.com", { percent: 60, resetIn: D });
        const shared = rowsOf({ 1: broken, 2: healthy, 3: other });
        expect(shared.find((r) => r.id === 1)?.mostSpare?.title).toMatch(/^Codex Weekly:/);
        expect(shared.find((r) => r.id === 2)?.mostSpare?.title).toMatch(/^Claude Week:/);
        expect(shared.find((r) => r.id === 3)?.mostSpare).toBeUndefined();
        const separate = rowsOf({ 1: broken, 3: other });
        expect(separate.find((r) => r.id === 3)?.mostSpare?.title).toMatch(/^Claude Week:/);
        expect(spare(rowsOf({ 1: { ...broken, logins: undefined }, 3: other }))).toEqual([1]);
    });

    it.each(["expired", "logged_out"] as const)("vetoes broken Codex (%s) without affecting Claude", (state) => {
        const rows = rowsOf({
            1: {
                ...week(10, D, "alice@example.com", { percent: 10, resetIn: D }),
                logins: { codex: { state, checked_at: NOW } },
            },
            2: week(60, D, "bob@example.com", { percent: 60, resetIn: D }),
        });
        expect(rows.find((r) => r.id === 1)?.mostSpare?.title).toMatch(/^Claude Week:[^;]+$/);
        expect(rows.find((r) => r.id === 2)?.mostSpare?.title).toMatch(/^Codex Weekly:/);
    });

    it("does not set it on a row built alone", () => {
        expect(boxRow(device(), week(10, D, "alice@example.com"), undefined, NOW).mostSpare).toBeUndefined();
    });
});

describe("GET /devices wakeable", () => {
    it("keeps wakeable only when the journal sends true", async () => {
        const body = {
            devices: [
                { device_id: 1, kind: "agent", name: "box-a", connected: false, is_self: false, wakeable: true },
                { device_id: 2, kind: "agent", name: "box-b", connected: false, is_self: false, wakeable: "yes" },
                { device_id: 3, kind: "agent", name: "box-c", connected: false, is_self: false },
            ],
        };
        const bytes = new TextEncoder().encode(JSON.stringify(body));
        const fetchMock = jest
            .fn()
            .mockResolvedValue({ status: 200, headers: new Headers(), arrayBuffer: async () => bytes.buffer });
        Object.defineProperty(globalThis, "fetch", { value: fetchMock, configurable: true, writable: true });
        const { devices } = await new JournalApi("https://chat.example.com", "token").devices();
        expect(devices.map((d) => d.wakeable)).toEqual([true, undefined, undefined]);
    });
});

describe("box login health", () => {
    const now = new Date(2026, 11, 9, 15, 0).getTime();
    const today = new Date(2026, 11, 9, 14, 2).getTime();
    const yesterday = new Date(2026, 11, 8, 14, 2).getTime();
    const clock = (at: number) =>
        dateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(at);
    const row = (logins?: unknown) =>
        boxRow(
            device(),
            parseBoxStatus({
                ...status({ limits: undefined, reported_at: now }),
                logins,
            }),
            undefined,
            now,
        );

    it("shows OK and a nearby Claude expiry", () => {
        expect(
            row({ claude: { state: "ok", checked_at: now }, codex: { state: "ok", checked_at: now } }).usage.map(
                (g) => g.login,
            ),
        ).toEqual([
            { text: "Claude login: OK", broken: false },
            { text: "Codex login: OK", broken: false },
        ]);
        expect(row({ claude: { state: "ok", checked_at: now, expires_at: now + 7 * 24 * H } }).usage[0].login).toEqual({
            text: `Claude login: OK · expires ${formatShortDate(now + 7 * 24 * H)}`,
            broken: false,
        });
        expect(
            row({ claude: { state: "ok", checked_at: now, expires_at: now + 8 * 24 * H } }).usage[0].login?.text,
        ).toBe("Claude login: OK");
    });

    it.each(["claude", "codex"] as const)("ages %s by checked_at even in a fresh report", (provider) => {
        const label = provider === "claude" ? "Claude" : "Codex";
        expect(row({ [provider]: { state: "ok", checked_at: now - H } }).usage[0].login).toEqual({
            text: `${label} login: OK`,
            broken: false,
        });
        expect(row({ [provider]: { state: "ok", checked_at: now - 3 * H } }).usage[0].login).toEqual({
            text: `${label} login: last OK 3h ago`,
            broken: false,
        });
        for (const [state, copy] of [
            ["expired", "expired"],
            ["logged_out", "not logged in"],
        ]) {
            expect(row({ [provider]: { state, checked_at: now - 3 * H } }).usage[0].login).toEqual({
                text: `${label} login: ${copy}`,
                broken: true,
            });
        }
    });

    it("checks Claude expiry before, exactly at, and after the deadline", () => {
        expect(row({ claude: { state: "ok", checked_at: now, expires_at: now + 1 } }).usage[0].login).toEqual({
            text: `Claude login: OK · expires ${formatShortDate(now + 1)}`,
            broken: false,
        });
        for (const state of ["ok", "expired", "logged_out"]) {
            for (const expiry of [now, now - 1]) {
                expect(row({ claude: { state, checked_at: now - 3 * H, expires_at: expiry } }).usage[0].login).toEqual({
                    text: `Claude login: expired ${formatShortDate(expiry)}, ${clock(expiry)}, needs a check`,
                    broken: true,
                });
            }
        }
    });

    it("includes the year for dates outside the current year", () => {
        const past = new Date(2025, 11, 9, 15).getTime();
        const date = dateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric" }).format(past);
        expect(row({ codex: { state: "expired", checked_at: now, since: past } }).usage[0].login?.text).toBe(
            `Codex login: expired since ${date}, ${clock(past)}`,
        );
        expect(row({ claude: { state: "ok", checked_at: now, expires_at: past } }).usage[0].login?.text).toBe(
            `Claude login: expired ${date}, ${clock(past)}, needs a check`,
        );
    });

    it("shows broken providers without meters, with local dates when needed", () => {
        expect(
            row({
                claude: { state: "logged_out", checked_at: now, since: yesterday },
                codex: { state: "expired", checked_at: now, since: today },
            }).usage,
        ).toEqual([
            {
                account: "claude",
                label: "Claude",
                meters: [],
                login: {
                    text: `Claude login: not logged in since ${formatShortDate(yesterday)}, ${clock(yesterday)}`,
                    broken: true,
                },
            },
            {
                account: "codex",
                label: "Codex",
                meters: [],
                login: { text: `Codex login: expired since ${clock(today)}`, broken: true },
            },
        ]);
        expect(row({ codex: { state: "expired", checked_at: now } }).usage[0].login?.text).toBe("Codex login: expired");
    });

    it("omits absent and malformed providers independently", () => {
        expect(row().usage).toEqual([]);
        expect(boxRow(device(), status(), undefined, NOW).usage.every((g) => !g.login)).toBe(true);
        for (const bad of [
            null,
            { state: "unknown", checked_at: now },
            { state: "ok", checked_at: "bad" },
            { state: "ok", checked_at: NaN },
            { state: "ok", checked_at: Number.MAX_VALUE },
            { state: "expired", checked_at: now, since: -1 },
            { state: "expired", checked_at: now, since: now + 1 },
            { state: "ok", checked_at: now, expires_at: Infinity },
        ]) {
            expect(row({ claude: bad, codex: { state: "ok", checked_at: now } }).usage.map((g) => g.account)).toEqual([
                "codex",
            ]);
        }
    });
});
