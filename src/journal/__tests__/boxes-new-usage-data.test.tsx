/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The Boxes screen's reading of the newer usage fields: per-provider read times, the Codex login,
 * dated usage weeks (gaps and uncertain weeks), and waste only where the journal says it counts.
 * Each behaviour is checked with the new fields and without them (an older journal or bridge).
 */

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

import { parseBoxStatus } from "../api";
import { BoxesScreen } from "../new/boxes/BoxesScreen";
import { barsLabel, historyRows, parseUsageHistory, shortDate } from "../new/boxes/history";
import { allowance, isoDay } from "../new/boxes/usage-overview";
import { resetDisplay } from "../status";
import { UsageOverview } from "../new/boxes/UsageOverview";
import {
    boxRow,
    boxRows,
    modelWeekId,
    providerAsOf,
    readClaudeAccount,
    readCodexAccount,
    readProviderAsOf,
    SPARE_LIMITS_MAX_AGE_MS,
    spareOf,
    USAGE_STALE_MS,
} from "../new/boxes/model";
import type { BoxDefaults, BoxStatus, DeviceDTO } from "../types";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NOW = 1_800_000_000_000;
const M = 60_000;
const H = 60 * M;
const D = 24 * H;
const WEEK = 7 * D;
const iso = (ms: number): string => new Date(ms).toISOString();

/* ---------- Parser ---------- */

describe("Boxes model: the newer fields", () => {
    const base = {
        reported_at: NOW,
        limits: {
            as_of: NOW - H,
            lines: [{ id: "week_all", label: "Week (all models)", percent: 10 }],
        },
        account: { email: "alice@example.com" },
    };

    it("reads per-provider read times, the organisation and the Codex login", () => {
        const status = parseBoxStatus({
            ...base,
            limits: { ...base.limits, claude: { as_of: NOW - M }, codex: { as_of: NOW - H } },
            account: { email: "alice@example.com", org_id: "org-1" },
            codex_account: { id: "acct-1", email: "alice@example.com", plan: "plus", extra: 1 },
        })!;
        expect(status.limits).toEqual({
            as_of: NOW - H,
            lines: base.limits.lines,
            claude: { as_of: NOW - M },
            codex: { as_of: NOW - H },
        });
        expect(providerAsOf(status, "claude")).toBe(NOW - M);
        expect(providerAsOf(status, "codex")).toBe(NOW - H);
        expect(readClaudeAccount(status.account)).toEqual({ email: "alice@example.com", org_id: "org-1" });
        expect(readCodexAccount(status.codex_account)).toEqual({
            id: "acct-1",
            email: "alice@example.com",
            plan: "plus",
        });
    });

    it("drops a malformed read time alone and keeps the lines", () => {
        for (const bad of [{ as_of: "1" }, { as_of: -5 }, { as_of: 0 }, { as_of: Infinity }, "x", null, { at: NOW }]) {
            const status = parseBoxStatus({ ...base, limits: { ...base.limits, claude: bad, codex: { as_of: NOW } } })!;
            expect(status.limits?.lines).toHaveLength(1);
            expect(readProviderAsOf(status.limits?.claude)).toBeNull();
            expect(providerAsOf(status, "claude")).toBe(NOW - H);
            expect(providerAsOf(status, "codex")).toBe(NOW);
        }
    });

    it("drops a malformed organisation alone and keeps the login", () => {
        for (const bad of [42, "", "x".repeat(129), null]) {
            const status = parseBoxStatus({ ...base, account: { email: "alice@example.com", org_id: bad } })!;
            expect(readClaudeAccount(status.account)).toEqual({ email: "alice@example.com" });
        }
        expect(
            readClaudeAccount(
                parseBoxStatus({ ...base, account: { email: "a@example.com", org_id: "x".repeat(128) } })!.account,
            ),
        ).toEqual({ email: "a@example.com", org_id: "x".repeat(128) });
    });

    it("checks each Codex login field on its own, and needs an id or an email", () => {
        const codex = (raw: unknown) =>
            readCodexAccount(parseBoxStatus({ ...base, codex_account: raw })!.codex_account);
        expect(codex({ id: "acct-1" })).toEqual({ id: "acct-1" });
        expect(codex({ id: 7, email: "bob@example.com", plan: "" })).toEqual({ email: "bob@example.com" });
        expect(codex({ id: "x".repeat(255), email: "bob@example.com" })).toEqual({ email: "bob@example.com" });
        expect(codex({ plan: "plus" })).toBeUndefined();
        expect(codex({ id: "", email: null })).toBeUndefined();
        expect(codex("acct-1")).toBeUndefined();
        expect(codex([{ id: "acct-1" }])).toBeUndefined();
    });

    it("reads an older report exactly as before", () => {
        expect(parseBoxStatus(base)).toEqual(base);
        // Vitals-only reports must not acquire a usage key: the client merges those into the last full report.
        const vitals = { cpu_pct: 10, ram_pct: 20, sampled_at_ms: NOW };
        expect(parseBoxStatus({ reported_at: NOW, vitals })).toStrictEqual({ reported_at: NOW, vitals });
    });
});

describe("parseUsageHistory: the newer fields", () => {
    const RESET = Date.UTC(2026, 11, 7, 12);
    const meter = (over: Record<string, unknown>) => ({
        accounts: [{ key: "k", agent: "codex", boxes: ["box-a"], meters: [{ id: "codex:codex:secondary", ...over }] }],
    });
    const parsed = (over: Record<string, unknown>) => parseUsageHistory(meter(over))!.accounts[0].meters[0];

    it("reads week dates, the last reading's gap, unknown weeks and whether the meter counts as waste", () => {
        const m = parsed({
            counts_as_waste: true,
            current: { resets_at: iso(RESET), reset_at: RESET, week_start: RESET - WEEK, unused: 40 },
            windows: [
                {
                    resets_at: iso(RESET - WEEK),
                    reset_at: RESET - WEEK,
                    week_start: RESET - 2 * WEEK,
                    unused: 20,
                    last_reading_gap_s: 3600,
                },
            ],
            unknown_windows: [{ resets_at: iso(RESET - 2 * WEEK), week_start: RESET - 3 * WEEK }],
        });
        expect(m.countsAsWaste).toBe(true);
        expect(m.current).toEqual({ resetsAt: RESET, unused: 40, weekStart: RESET - WEEK });
        expect(m.windows).toEqual([
            { resetsAt: RESET - WEEK, weekStart: RESET - 2 * WEEK, unused: 20, lastReadingGapS: 3600 },
        ]);
        expect(m.unknownWindows).toEqual([{ resetsAt: RESET - 2 * WEEK, weekStart: RESET - 3 * WEEK }]);
    });

    it("drops malformed new fields and keeps the week", () => {
        const m = parsed({
            counts_as_waste: "yes",
            windows: [
                { resets_at: iso(RESET), week_start: "x", unused: 1, last_reading_gap_s: -1 },
                // A start that is not before the reset.
                { resets_at: iso(RESET - WEEK), week_start: RESET - WEEK, unused: 2, last_reading_gap_s: "1h" },
            ],
            unknown_windows: [{ resets_at: iso(RESET) }, { week_start: RESET - WEEK }, "x"],
        });
        expect(m.countsAsWaste).toBeNull();
        expect(m.windows).toEqual([
            { resetsAt: RESET, unused: 1 },
            { resetsAt: RESET - WEEK, unused: 2 },
        ]);
        expect(m.unknownWindows).toEqual([]);
    });

    it("reads a Codex login account's plan; email and plan are optional", () => {
        const history = parseUsageHistory({
            accounts: [
                { key: "codex:account:acct-1", agent: "codex", plan: "plus", boxes: [], meters: [] },
                { key: "codex:account:acct-2", agent: "codex", plan: 3, email: "", boxes: [], meters: [] },
            ],
        })!;
        expect(history.accounts.map((a) => [a.email, a.plan])).toEqual([
            [null, "plus"],
            [null, null],
        ]);
    });
});

/* ---------- Now tab: per-provider freshness ---------- */

const device = (over: Partial<DeviceDTO> = {}): DeviceDTO => ({
    device_id: 1,
    kind: "agent",
    name: "box-a",
    connected: true,
    is_self: false,
    ...over,
});

const LINES = [
    { id: "session", label: "Session", percent: 20 },
    { id: "week_all", label: "Week (all models)", percent: 30 },
    { id: "codex:codex:primary", label: "Codex · 5-hour", percent: 10 },
    { id: "codex:codex:secondary", label: "Codex · Weekly", percent: 40 },
];

const report = (limits: Partial<NonNullable<BoxStatus["limits"]>>, over: Partial<BoxStatus> = {}): BoxStatus => ({
    reported_at: NOW - M,
    limits: { as_of: NOW, lines: LINES, ...limits },
    ...over,
});

describe("usage freshness per provider", () => {
    it("greys each provider's meters by its own read time", () => {
        // A fresh Claude reading next to a three-hour-old Codex one; the deprecated combined time
        // is the older of the two and must not grey the Claude meters.
        const status = report({ as_of: NOW - 3 * H, claude: { as_of: NOW - 2 * M }, codex: { as_of: NOW - 3 * H } });
        const row = boxRow(device(), status, undefined, NOW);
        expect(row.usage.map((g) => [g.account, g.stale ?? null])).toEqual([
            ["claude", null],
            ["codex", "read 3h ago"],
        ]);
        expect(providerAsOf(status, "claude")).toBe(NOW - 2 * M);
    });

    it("excludes stale and expired weekly values from Near limit", () => {
        const status = report({
            claude: { as_of: NOW - 3 * H },
            codex: { as_of: NOW },
            lines: [
                { id: "week_all", label: "Week", percent: 98 },
                { id: "codex:secondary", label: "Weekly", percent: 95, resets_at: iso(NOW) },
            ],
        });
        expect(boxRow(device(), status, undefined, NOW).nearLimit).toBeNull();
        status.limits!.claude = { as_of: NOW };
        expect(boxRow(device(), status, undefined, NOW).nearLimit?.text).toBe("Week 98%");
    });

    it("falls back to the combined read time for a provider without its own", () => {
        const status = report({ as_of: NOW - 2 * H, claude: { as_of: NOW - M } });
        expect(boxRow(device(), status, undefined, NOW).usage.map((g) => g.stale ?? null)).toEqual([
            null,
            "read 2h ago",
        ]);
    });

    it("an older report greys both by the combined time, and nothing within the threshold", () => {
        expect(
            boxRow(device(), report({ as_of: NOW - 2 * H }), undefined, NOW).usage.map((g) => g.stale ?? null),
        ).toEqual(["read 2h ago", "read 2h ago"]);
        expect(
            boxRow(device(), report({ as_of: NOW - USAGE_STALE_MS }), undefined, NOW).usage.map((g) => g.stale),
        ).toEqual([undefined, undefined]);
    });

    const rowsFor = (...statuses: BoxStatus[]) =>
        boxRows(
            statuses.map((status, i) => device({ device_id: i + 1, status })),
            (d) => d.status,
            () => undefined,
            NOW,
        );
    const ages = (rows: ReturnType<typeof rowsFor>) => rows.map((row) => row.usage.map((g) => g.stale ?? null));

    it("reconciles a shared stale high reading with the actual fresh low value", () => {
        const account = { email: "alice@example.com" };
        const older = report(
            { as_of: NOW - 3 * H, lines: [{ id: "week_all", label: "Week", percent: 99 }] },
            { account },
        );
        const newer = report({ as_of: NOW, lines: [{ id: "week_all", label: "Week", percent: 20 }] }, { account });
        const rows = rowsFor(older, newer);
        expect(rows.map((row) => row.nearLimit)).toEqual([null, null]);
        expect(rows.map((row) => row.usage[0].meters[0].percent)).toEqual([20, 20]);
    });

    const weekly = (percent: number, reset: number, asOf: number, id?: string): BoxStatus =>
        report(
            {
                as_of: NOW,
                codex: { as_of: asOf },
                lines: [{ id: "codex:codex:secondary", label: "Codex · Weekly", percent, resets_at: iso(reset) }],
            },
            id ? { codex_account: { id } } : {},
        );
    const shown = (rows: ReturnType<typeof rowsFor>) => rows.map((row) => row.usage[0]?.meters[0]?.percent);

    it.each([NOW - M, NOW - 3 * H, NOW - 2 * H])("selects the later window even at read time %s", (asOf) => {
        const a = weekly(96, NOW + 2 * D, asOf, "acct-1");
        const b = weekly(0, NOW + WEEK, NOW - 2 * H, "acct-1");
        const rows = rowsFor(a, b);
        expect(shown(rows)).toEqual([0, 0]);
        expect(rows.map((row) => row.usage[0].reset)).toEqual(
            Array(2).fill(resetDisplay(iso(NOW + WEEK), undefined, NOW)),
        );
        expect(rows.map((row) => row.nearLimit)).toEqual([null, null]);
        expect(shown(rowsFor(b, a))).toEqual([0, 0]);
    });

    it("treats resets within two hours as one window, using provider read time rather than percent", () => {
        const a = weekly(10, NOW + WEEK - 2 * H, NOW - M, "acct-1");
        const b = weekly(90, NOW + WEEK, NOW - 2 * M, "acct-1");
        expect(shown(rowsFor(a, b))).toEqual([10, 10]);
        expect(shown(rowsFor(b, a))).toEqual([10, 10]);
    });

    it("does not merge different or missing identities", () => {
        const a = weekly(96, NOW + 2 * D, NOW, "acct-1");
        expect(shown(rowsFor(a, weekly(0, NOW + WEEK, NOW, "acct-2"), weekly(50, NOW + WEEK, NOW)))).toEqual([
            96, 0, 50,
        ]);
        expect(shown(rowsFor(weekly(96, NOW + 2 * D, NOW), weekly(0, NOW + WEEK, NOW)))).toEqual([96, 0]);
    });

    it("fills missing and expired weekly lines from an identified peer", () => {
        const a = weekly(96, NOW - M, NOW, "acct-1");
        const b = weekly(0, NOW + WEEK, NOW - M, "acct-1");
        const missing = { ...a, limits: { ...a.limits!, lines: [] } };
        expect(shown(rowsFor(a, missing, b))).toEqual([0, 0, 0]);
        expect(shown(rowsFor(a))).toEqual([undefined]);
    });

    it("selects Claude meters independently, including a peer's missing model week", () => {
        const account = { email: "alice@example.com" };
        const a = report(
            {
                lines: [
                    { id: "week_all", label: "Week", percent: 96, resets_at: iso(NOW + 2 * D) },
                    { id: "week_fable", label: "Week (Fable)", percent: 30, resets_at: iso(NOW + 3 * D) },
                ],
            },
            { account },
        );
        const b = report(
            { as_of: NOW - M, lines: [{ id: "week_all", label: "Week", percent: 0, resets_at: iso(NOW + WEEK) }] },
            { account },
        );
        expect(rowsFor(a, b).map((r) => r.usage[0].meters.map((m) => m.percent))).toEqual([
            [0, 30],
            [0, 30],
        ]);
    });

    it("stays fresh at 59 minutes and greys at 61 minutes", () => {
        expect(ages(rowsFor(report({ as_of: NOW - 59 * M }), report({ as_of: NOW - 61 * M })))).toEqual([
            [null, null],
            ["read 1h ago", "read 1h ago"],
        ]);
    });

    it("uses the newest Claude login reading without refreshing unrelated Codex meters", () => {
        const account = { email: "alice@example.com" };
        expect(ages(rowsFor(report({ as_of: NOW - 3 * H }, { account }), report({ as_of: NOW }, { account })))).toEqual(
            [
                [null, "read 3h ago"],
                [null, null],
            ],
        );
    });

    it("uses the newest Codex login reading without refreshing unrelated Claude meters", () => {
        const codex_account = { id: "acct-1" };
        expect(
            ages(rowsFor(report({ as_of: NOW - 3 * H }, { codex_account }), report({ as_of: NOW }, { codex_account }))),
        ).toEqual([
            ["read 3h ago", null],
            [null, null],
        ]);
    });

    it("greys distinct logins separately even when Codex emails match", () => {
        const older = report(
            { as_of: NOW - 3 * H },
            { account: { email: "alice@example.com" }, codex_account: { id: "acct-1", email: "alice@example.com" } },
        );
        const newer = report(
            { as_of: NOW - 59 * M },
            { account: { email: "bob@example.com" }, codex_account: { id: "acct-2", email: "alice@example.com" } },
        );
        expect(ages(rowsFor(older, newer))).toEqual([
            ["read 3h ago", "read 3h ago"],
            [null, null],
        ]);
    });

    describe("on screen", () => {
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
        });

        it("shows the shared account's newest stale age on both boxes", () => {
            const account = { email: "alice@example.com" };
            const rows = rowsFor(
                report({ as_of: NOW - 3 * H }, { account }),
                report({ as_of: NOW - 2 * H }, { account }),
            );
            act(() => root.render(<BoxesScreen rows={rows} />));
            const meters = [...container.querySelectorAll("[role='meter'][aria-label='Claude Week']")];
            expect(meters.length).toBeGreaterThanOrEqual(2);
            for (const meter of meters) {
                expect(meter.getAttribute("aria-valuetext")).toBe("30%, read 2h ago");
                expect(meter.closest(".mn_BxLevel_stale")).not.toBeNull();
            }
            for (const group of container.querySelectorAll(".mn_BxAccount")) {
                if (group.textContent?.includes("Claude")) expect(group.textContent).toContain("read 2h ago");
            }
        });

        it("does not render Near limit for stale or expired high readings", () => {
            const status = report({
                claude: { as_of: NOW - 3 * H },
                codex: { as_of: NOW },
                lines: [
                    { id: "week_all", label: "Week", percent: 99 },
                    { id: "codex:secondary", label: "Weekly", percent: 95, resets_at: iso(NOW) },
                ],
            });
            act(() => root.render(<BoxesScreen rows={rowsFor(status)} />));
            expect(container.textContent).not.toContain("Near limit");
            expect(container.querySelector('[aria-label="Codex Weekly"]')).toBeNull();
            status.limits!.claude = { as_of: NOW };
            act(() => root.render(<BoxesScreen rows={rowsFor(status)} />));
            expect(container.textContent).toContain("Near limit · Week 99%");
        });

        it.each([
            ["weekly-only Codex", [LINES[1], LINES[3]], true],
            ["Codex with a 5-hour window", LINES, false],
            ["Claude only", LINES.slice(0, 2), false],
        ] as const)("shows the 5-hour plan note only for weekly-only Codex (%s)", (_name, lines, showNote) => {
            act(() => root.render(<BoxesScreen rows={rowsFor(report({ lines: [...lines] }))} />));
            const note = container.querySelector(".mn_BxNoFiveHour");
            if (showNote) {
                expect(note?.textContent).toBe("5-hour: No 5-hour limit on this plan");
                expect(note?.nextElementSibling?.querySelector("[role='meter']")?.getAttribute("aria-label")).toBe(
                    "Codex Weekly",
                );
            } else {
                expect(note).toBeNull();
            }
        });

        it("mutes the stale provider's bars and says how old they are", () => {
            const status = report({ claude: { as_of: NOW - M }, codex: { as_of: NOW - 3 * H } });
            const row = boxRow(device({ status }), status, undefined, NOW);
            act(() => root.render(<BoxesScreen rows={[row]} />));
            const meter = (name: string) =>
                container.querySelector<HTMLElement>(`[role='meter'][aria-label='${name}']`)!;
            expect(meter("Codex Weekly").getAttribute("aria-valuetext")).toBe("40%, read 3h ago");
            expect(meter("Codex Weekly").closest(".mn_BxLevel_stale")).not.toBeNull();
            expect(meter("Claude Week").getAttribute("aria-valuetext")).toBe("30%");
            expect(meter("Claude Week").closest(".mn_BxLevel_stale")).toBeNull();
            expect(container.textContent).toContain("read 3h ago");
        });
    });
});

/* ---------- Most spare ---------- */

describe("most spare with per-provider freshness, Codex logins and vetoes", () => {
    const week = (
        percent: number,
        resetIn: number,
        extra: BoxStatus["limits"] extends infer L ? Partial<NonNullable<L>> : never = {},
        lines: NonNullable<BoxStatus["limits"]>["lines"] = [],
    ) => ({
        as_of: NOW,
        lines: [{ id: "week_all", label: "Week (all models)", percent, resets_at: iso(NOW + resetIn) }, ...lines],
        ...extra,
    });
    const codexWeek = (percent: number, resetIn: number) => ({
        id: "codex:codex:secondary",
        label: "Codex · Weekly",
        percent,
        resets_at: iso(NOW + resetIn),
    });
    const rowsOf = (statuses: Record<number, BoxStatus>, defaults: Record<number, BoxDefaults> = {}) =>
        boxRows(
            Object.keys(statuses).map((id) => device({ device_id: Number(id), name: `box-${id}` })),
            (d) => statuses[d.device_id],
            (id) => defaults[id],
            NOW,
        );
    const spare = (rows: ReturnType<typeof rowsOf>) => rows.filter((r) => r.mostSpare).map((r) => r.id);

    it("takes a fresh provider's line even when the combined time is too old, and skips a stale one", () => {
        const status: BoxStatus = {
            reported_at: NOW,
            limits: week(
                10,
                3 * D,
                {
                    as_of: NOW - SPARE_LIMITS_MAX_AGE_MS - H,
                    claude: { as_of: NOW - M },
                    codex: { as_of: NOW - SPARE_LIMITS_MAX_AGE_MS - H },
                },
                [codexWeek(5, 3 * D)],
            ),
        };
        expect(spareOf(1, status, NOW).map((s) => s.name)).toEqual(["Claude Week"]);
        expect(spareOf(1, status, NOW)[0].asOf).toBe(NOW - M);
    });

    it("an older report is measured by the combined time, as before", () => {
        const fresh: BoxStatus = { reported_at: NOW, limits: week(10, 3 * D, {}, [codexWeek(5, 3 * D)]) };
        expect(spareOf(1, fresh, NOW).map((s) => s.name)).toEqual(["Claude Week", "Codex Weekly"]);
        const old: BoxStatus = { ...fresh, limits: { ...fresh.limits!, as_of: NOW - SPARE_LIMITS_MAX_AGE_MS - 1 } };
        expect(spareOf(1, old, NOW)).toEqual([]);
    });

    it("counts boxes on one Codex login as one account", () => {
        const codex = (percent: number, id?: string, asOf = NOW): BoxStatus => ({
            reported_at: NOW,
            limits: { as_of: asOf, lines: [codexWeek(percent, 4 * D)] },
            ...(id ? { codex_account: { id } } : {}),
        });
        // box-1 and box-2 share acct-1; box-2's newer reading says 10% used, box-1's older one 70%.
        const statuses = { 1: codex(70, "acct-1", NOW - H), 2: codex(10, "acct-1"), 3: codex(50, "acct-2") };
        expect(spareOf(1, statuses[1], NOW)[0].account).toBe("codex:account:acct-1");
        expect(spare(rowsOf(statuses))).toEqual([1, 2]);
        // Without the login, each box is its own Codex account: only box-2 has the most.
        expect(spareOf(1, codex(70), NOW)[0].account).toBe("codex:box:1");
        expect(spare(rowsOf({ 1: codex(70, undefined, NOW - H), 2: codex(10), 3: codex(50) }))).toEqual([2]);
    });

    it("groups Codex email-only logins, but prefers IDs when supplied", () => {
        const codex = (percent: number, email: string, id?: string): BoxStatus => ({
            reported_at: NOW,
            limits: { as_of: NOW, lines: [codexWeek(percent, 4 * D)] },
            codex_account: { email, id },
        });
        const statuses = {
            1: codex(10, "alice@example.com"),
            2: codex(10, "ALICE@example.com"),
            3: codex(50, "bob@example.com"),
        };
        expect(spare(rowsOf(statuses))).toEqual([1, 2]);
        expect(spare(rowsOf({ ...statuses, 2: codex(20, "alice@example.com", "acct-2") }))).toEqual([1]);
    });

    it("never picks an account whose 5-hour window is spent", () => {
        const claude = (percent: number, session: number | null, email: string): BoxStatus => ({
            reported_at: NOW,
            account: { email },
            limits: week(
                percent,
                3 * D,
                {},
                session === null ? [] : [{ id: "session", label: "Session", percent: session }],
            ),
        });
        // box-1 has far more spare, but its login's 5-hour window is at 97%.
        expect(spare(rowsOf({ 1: claude(10, 97, "alice@example.com"), 2: claude(60, 20, "bob@example.com") }))).toEqual(
            [2],
        );
        // An older bridge without a 5-hour line: ranked by spare alone, as before.
        expect(
            spare(rowsOf({ 1: claude(10, null, "alice@example.com"), 2: claude(60, null, "bob@example.com") })),
        ).toEqual([1]);
    });

    it("never picks a Codex login whose 5-hour window is spent", () => {
        const codex = (percent: number, fiveHour: number, id: string): BoxStatus => ({
            reported_at: NOW,
            codex_account: { id },
            limits: {
                as_of: NOW,
                lines: [
                    { id: "codex:codex:primary", label: "Codex · 5-hour", percent: fiveHour },
                    codexWeek(percent, 3 * D),
                ],
            },
        });
        expect(spare(rowsOf({ 1: codex(10, 100, "acct-1"), 2: codex(60, 30, "acct-2") }))).toEqual([2]);
    });

    it("skips a box whose default model's week is spent, but not one on another model", () => {
        const claude = (email: string, fable: number, all: number, asOf = NOW): BoxStatus => ({
            reported_at: asOf,
            account: { email },
            limits: week(all, 3 * D, { as_of: asOf }, [
                { id: "week_fable", label: "Week (Fable)", percent: fable, resets_at: iso(NOW + 3 * D) },
            ]),
        });
        // A shared reading that is stale for Near limit but still fresh enough for Most spare.
        // Both boxes show the selected model week; its 95% veto still depends on each box's default.
        const statuses = {
            1: claude("alice@example.com", 99, 10, NOW - 2 * H),
            2: claude("bob@example.com", 0, 60),
            3: claude("alice@example.com", 10, 10, NOW - 3 * H),
        };
        const fable = { agent: "claude", model: "fable", effort: null };
        const opus = { agent: "claude", model: "opus", effort: null };
        expect(spare(rowsOf(statuses, { 1: fable, 3: fable }))).toEqual([2]);
        expect(spare(rowsOf(statuses, { 1: fable, 3: opus }))).toEqual([3]);
        expect(spare(rowsOf(statuses))).toEqual([1, 3]);
        expect(spare(rowsOf(statuses, { 1: fable, 3: { agent: "codex", model: "fable", effort: null } }))).toEqual([3]);
    });

    it("ranks the active weekly window while retaining the independent 5-hour veto", () => {
        const codex = (percent: number, resetIn: number, asOf: number, id: string, fiveHour = 10) => ({
            reported_at: NOW,
            codex_account: { id },
            limits: {
                as_of: asOf,
                lines: [
                    codexWeek(percent, resetIn),
                    { id: "codex:codex:primary", label: "Codex · 5-hour", percent: fiveHour },
                ],
            },
        });
        const statuses = {
            1: codex(96, 2 * D, NOW, "acct-1"),
            2: codex(0, WEEK, NOW - M, "acct-1"),
            3: codex(70, WEEK, NOW, "acct-2"),
        };
        expect(spare(rowsOf(statuses))).toEqual([1, 2]);
        expect(spare(rowsOf({ ...statuses, 1: codex(96, 2 * D, NOW, "acct-1", 95) }))).toEqual([3]);
        // A later window that is too old to rank cannot resurrect the superseded week.
        expect(spare(rowsOf({ ...statuses, 2: codex(0, WEEK, NOW - 7 * H, "acct-1") }))).toEqual([]);
    });

    it("maps a model to its weekly meter, relabels included", () => {
        expect(modelWeekId("fable", ["week_all", "week_fable"])).toBe("week_fable");
        expect(modelWeekId("fable[1m]", ["week_fable_5"])).toBe("week_fable_5");
        expect(modelWeekId("claude-sonnet-4-5", ["week_sonnet_only"])).toBe("week_sonnet_only");
        expect(modelWeekId("opusplan", ["week_opus"])).toBe("week_opus");
        expect(modelWeekId("opus", ["week_fable"])).toBeNull();
        expect(modelWeekId(null, ["week_fable"])).toBeNull();
        expect(modelWeekId("gpt-5-codex", ["week_fable"])).toBeNull();
    });
});

/* ---------- Usage history ---------- */

describe("usage history on a week axis", () => {
    // Noon UTC, so local month/day labels do not depend on the test machine's zone.
    const RESET = Date.UTC(2026, 11, 7, 12);
    const NOW_H = RESET - 2 * D;
    const START = RESET - WEEK;
    /** A finished week `back` weeks before the week in progress. */
    const win = (back: number, unused: number, dated = true, gapS?: number) => ({
        resets_at: iso(START - (back - 1) * WEEK),
        ...(dated ? { reset_at: START - (back - 1) * WEEK, week_start: START - back * WEEK } : {}),
        percent: 100 - unused,
        unused,
        ...(gapS === undefined ? {} : { last_reading_gap_s: gapS }),
    });
    const history = (meter: Record<string, unknown>, account: Record<string, unknown> = {}) =>
        parseUsageHistory({
            accounts: [
                {
                    key: "claude:login:alice@example.com",
                    agent: "claude",
                    email: "alice@example.com",
                    boxes: ["box-a"],
                    meters: [{ id: "week_all", label: "Week (all models)", primary: true, ...meter }],
                    ...account,
                },
            ],
        })!;
    const current = (dated = true) => ({
        resets_at: iso(RESET),
        ...(dated ? { reset_at: RESET, week_start: START } : {}),
        unused: 50,
    });

    it("preserves dated history output without early-end fields", () => {
        const h = history({ current: current(), windows: [win(1, 21), win(3, 23), win(5, 25)] });
        expect({ history: h, rows: historyRows(h, NOW_H) }).toMatchSnapshot();
    });

    it("places early-ended weeks by real end without replacing the adjacent full week or current", () => {
        const end = START;
        const early = {
            ...win(1, 4),
            resets_at: iso(end + 2 * D),
            reset_at: end,
            week_start: end - 5 * D,
            ended_at: end,
            ended_early: true,
        };
        const h = history({
            current: { ...current(), as_of: end, unused: 100 },
            windows: [early, win(1, 40)],
            counts_as_waste: true,
            average_unused: 40,
        });
        expect(h.accounts[0].meters[0].windows[0]).toMatchObject({
            resetsAt: end,
            endedAt: end,
            endedEarly: true,
            weekStart: end - 5 * D,
            unused: 4,
        });
        const row = historyRows(h, NOW_H)[0];
        expect(row.average).toBe(40);
        expect(row.bars).toHaveLength(14);
        expect(row.bars.slice(-3).map((b) => b.unused)).toEqual([40, 4, 100]);
        expect(row.bars.at(-2)).toMatchObject({
            title: `Ended early ${shortDate(end)}: 4% unused`,
            axis: shortDate(end),
            endedEarly: true,
        });
        expect(barsLabel(row)).toContain("Ended early");
        // A reset day takes the new window’s latest reading, rather than averaging old and new allowances.
        const [sample] = allowance(h, [isoDay(end), isoDay(end)], NOW_H);
        expect(sample.used).toBe(0);
    });

    it("validates early-end metadata and uses ended_at if reset_at is absent", () => {
        const h = history({
            windows: [
                { ...win(1, 4), ended_early: "true", ended_at: Infinity },
                { ...win(2, 20), reset_at: undefined, ended_early: true, ended_at: START - 8 * D },
            ],
        });
        const [normal, early] = h.accounts[0].meters[0].windows;
        expect(normal).not.toHaveProperty("endedEarly");
        expect(normal).not.toHaveProperty("endedAt");
        expect(early).toMatchObject({ endedEarly: true, endedAt: START - 8 * D, resetsAt: START - 8 * D });
    });

    it("places each week by its date, and shows unknown and missing weeks as gaps", () => {
        const h = history({
            current: current(),
            windows: [win(1, 21), win(3, 23), win(5, 25)],
            unknown_windows: [{ resets_at: iso(START - WEEK), reset_at: START - WEEK, week_start: START - 2 * WEEK }],
        });
        const bars = historyRows(h, NOW_H)[0].bars;
        const finished = bars.slice(0, 12);
        // Oldest first: slot 11 is one week back.
        expect(finished.map((b) => b.unused)).toEqual([
            null,
            null,
            null,
            null,
            null,
            null,
            null,
            25,
            null,
            23,
            null,
            21,
        ]);
        // Week 2 back is unknown, week 4 back is missing between readings: both gaps. Weeks before
        // the first reading are not.
        expect(finished.map((b) => b.gap === true)).toEqual([
            false,
            false,
            false,
            false,
            false,
            false,
            false,
            false,
            true,
            false,
            true,
            false,
        ]);
        expect(finished[10].title).toBe(`Week of ${shortDate(START - 2 * WEEK)}: no reading`);
        expect(finished[9].title).toBe(`Week of ${shortDate(START - 3 * WEEK)}: 23% unused`);
    });

    it("keeps a week in its slot when its reset moved by a few hours", () => {
        const moved = { ...win(2, 30), week_start: START - 2 * WEEK + 3 * H, reset_at: START - WEEK + 3 * H };
        const bars = historyRows(history({ current: current(), windows: [win(1, 20), moved] }), NOW_H)[0].bars;
        expect(bars.slice(10, 12).map((b) => b.unused)).toEqual([30, 20]);
        expect(bars.some((b) => b.gap)).toBe(false);
    });

    it("an older journal's weeks are paired by position, with no gaps", () => {
        const bars = historyRows(
            history({ current: current(false), windows: [win(1, 21, false), win(3, 23, false), win(5, 25, false)] }),
            NOW_H,
        )[0].bars;
        expect(bars.slice(9, 12).map((b) => b.unused)).toEqual([25, 23, 21]);
        expect(bars.some((b) => b.gap)).toBe(false);
    });

    it("marks a week whose last reading came over 12 hours before its reset, and still counts it", () => {
        const h = history({
            current: current(),
            windows: [win(1, 20, true, 14 * 3600), win(2, 30, true, 11 * 3600), win(3, 40, true, (3 * D) / 1000)],
            average_unused: 30,
            counts_as_waste: true,
        });
        const row = historyRows(h, NOW_H)[0];
        const [w3, w2, w1] = row.bars.slice(9, 12);
        expect(w1).toMatchObject({ unused: 20, uncertain: true });
        expect(w1.title).toBe(`Week of ${shortDate(START - WEEK)}: 20% unused · last reading 14h before reset`);
        expect(w2.uncertain).toBeUndefined();
        expect(w3.title).toContain("last reading 3d before reset");
        expect(row.average).toBe(30);
        expect(barsLabel(row)).toContain(`${shortDate(START - WEEK)} 20%`);
        // Without the field, no mark.
        const old = historyRows(history({ current: current(), windows: [win(1, 20)] }), NOW_H)[0];
        expect(old.bars[11].uncertain).toBeUndefined();
    });

    it("counts waste only on meters that count as waste", () => {
        const rowFor = (counts?: boolean) =>
            historyRows(
                history({
                    current: current(),
                    windows: [win(1, 90)],
                    average_unused: 90,
                    ...(counts === undefined ? {} : { counts_as_waste: counts }),
                }),
                NOW_H,
            )[0];
        expect(rowFor(false)).toMatchObject({ waste: false, average: null, level: "low" });
        expect(rowFor(false).bars[11].unused).toBe(90);
        expect(rowFor(true)).toMatchObject({ waste: true, average: 90, level: "high" });
        // An older journal still has bars, but no explicit waste designation.
        expect(rowFor()).toMatchObject({ waste: false, average: null, level: "low" });
    });

    it("groups Codex by login: one account for its boxes, named by plan", () => {
        const h = parseUsageHistory({
            accounts: [
                {
                    key: "codex:account:acct-1",
                    agent: "codex",
                    plan: "plus",
                    boxes: ["box-a", "box-b"],
                    meters: [
                        {
                            id: "codex:codex:secondary",
                            label: "Codex · Weekly",
                            primary: true,
                            counts_as_waste: true,
                            current: current(),
                            windows: [win(1, 10)],
                        },
                    ],
                },
                {
                    key: "codex:device:3:1",
                    agent: "codex",
                    boxes: ["box-c", "box-d"],
                    meters: [
                        { id: "codex:codex:secondary", label: "Codex · Weekly", primary: true, windows: [win(1, 10)] },
                    ],
                },
            ],
        })!;
        const rows = historyRows(h, NOW_H);
        expect(rows.map((r) => [r.title, r.sub])).toEqual([
            ["Codex", "Plus plan · 2 boxes on one login: box-a, box-b"],
            ["Codex", "box-c, box-d"],
        ]);
    });

    describe("on screen", () => {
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
        });

        it("draws missing and partial samples, excluding non-primary meters", () => {
            const h = parseUsageHistory({
                accounts: [
                    {
                        key: "claude:login:alice@example.com",
                        agent: "claude",
                        email: "alice@example.com",
                        boxes: ["box-a"],
                        meters: [
                            {
                                id: "week_all",
                                label: "Week (all models)",
                                primary: true,
                                counts_as_waste: true,
                                current: current(),
                                windows: [win(1, 20, true, 14 * 3600), win(3, 60)],
                                average_unused: 40,
                            },
                            {
                                id: "week_fable",
                                label: "Week (Fable)",
                                primary: false,
                                counts_as_waste: false,
                                current: current(),
                                windows: [win(1, 95)],
                                average_unused: 95,
                            },
                        ],
                    },
                ],
            })!;
            act(() => root.render(<UsageOverview history={{ phase: "ok", data: h }} now={NOW_H} onRetry={() => {}} />));
            expect(container.querySelectorAll(".mn_UoColumn")).toHaveLength(7);
            expect(container.querySelector(".mn_UoPartial")).not.toBeNull();
            expect(container.querySelector(".mn_UoUnknown")).not.toBeNull();
            const weekly = container.querySelector(".mn_UoWeekly")!;
            expect(weekly.textContent).toContain("Fable");
            expect(weekly.textContent).toContain("Average waste 40%");
            expect(weekly.textContent).not.toContain("Average waste 95%");
            const bars = weekly.querySelectorAll(".mn_UoWeekRow:first-of-type .mn_UoWeekColumn");
            expect(bars).toHaveLength(13);
            expect(bars[10].classList.contains("mn_UoUnknown")).toBe(true);
            expect(bars[10].children).toHaveLength(0);
            expect(bars[11].classList.contains("mn_UoPartial")).toBe(true);
            expect(bars[11].getAttribute("aria-label")).toContain("last reading 14h before reset");
        });

        it("an older journal's history shows only available readings", () => {
            const h = history({ current: current(false), windows: [win(1, 90, false)], average_unused: 90 });
            act(() => root.render(<UsageOverview history={{ phase: "ok", data: h }} now={NOW_H} onRetry={() => {}} />));
            expect(container.querySelectorAll(".mn_UoColumn")).toHaveLength(7);
            expect(container.textContent).toContain("Partial data");
            expect(container.querySelector(".mn_UoWeekly")!.textContent).not.toContain("Average waste");
            expect(container.querySelectorAll(".mn_UoWeekColumn.mn_UoPartial")).toHaveLength(1);
        });
    });
});
