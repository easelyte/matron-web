/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Boxes page fixtures. Shapes follow the wire contract
 * (bridge docs/agent-rpc.md, journal docs/protocol.md): the box report is a live device_status
 * row of 2026-09-26 plus the phase-B additions (Codex lines, vitals). Times are relative to page load so relative labels read
 * naturally in screenshots.
 *
 * Modes:
 *   ok         — one healthy bridge box + a non-bridge agent.
 *   problems   — a 91% weekly quota.
 *   old-bridge — today's live bridge: no Codex lines or CPU/RAM vitals.
 *   two-boxes  — a second (asleep) box; the first box's vitals are 2h old.
 *   fleet      — the Boxes screen's fleet: box-a and box-b online on two logins (box-b has the
 *                most weekly allowance to spare), box-c asleep; with a usage history.
 *   usage-data — the fleet with the newer usage fields: per-provider read times (box-a's Codex
 *                meters are three hours old next to fresh Claude ones), two Codex logins (box-a
 *                and box-c share one), bob's Claude 5-hour window spent (so his roomy week is not
 *                Most spare), his weekly-only Codex Pro account, and a dated history with an
 *                unknown week, a missing week, an uncertain week and a per-model week that is
 *                not counted as waste.
 *   usage-window — two boxes on one account during an early weekly reset, with dated history.
 *   loading    — the roster never answers.
 *   empty      — no agent boxes at all.
 */

export type OpsFixtureMode =
    "ok" | "problems" | "old-bridge" | "two-boxes" | "fleet" | "usage-data" | "usage-window" | "loading" | "empty";

const NOW = Date.now();
const M = 60_000;
const H = 60 * M;
const D = 24 * H;
const GB = 1024 ** 3;

function iso(ms: number): string {
    return new Date(ms).toISOString();
}

function boxStatus(mode: OpsFixtureMode, deviceId: number): Record<string, unknown> {
    const hot = mode === "problems";
    const old = mode === "old-bridge";
    const claude = [
        {
            id: "session",
            label: "Session",
            percent: hot ? 64 : 38,
            resets: "",
            resets_at: iso(NOW + 1 * H + 40 * M),
        },
        { id: "week_all", label: "Week (all models)", percent: hot ? 91 : 22, resets_at: iso(NOW + 6 * D + 17 * H) },
        { id: "week_fable", label: "Week (Fable)", percent: 3, resets_at: iso(NOW + 6 * D + 17 * H) },
    ];
    const codex = [
        { id: "codex:codex:primary", label: "Codex · 5-hour", percent: 12, resets_at: iso(NOW + 3 * H + 5 * M) },
        { id: "codex:codex:secondary", label: "Codex · Weekly", percent: 41, resets_at: iso(NOW + 4 * D + 2 * H) },
    ];
    if (deviceId === 21) {
        return {
            reported_at: NOW - 9 * H,
            activity: { live_sessions: 0, last_hour: [] },
            limits: { as_of: NOW - 9 * H, lines: claude.map((l) => ({ ...l, percent: Math.round(l.percent / 3) })) },
            disk: { free_bytes: 412 * GB, total_bytes: 931 * GB },
            account: { email: "operator@example.com" },
            vitals: { cpu_pct: 4, ram_pct: 31, sampled_at_ms: NOW - 9 * H },
        };
    }
    return {
        reported_at: NOW - 2 * M,
        activity: {
            live_sessions: 3,
            last_hour: [
                { path: "/home/operator/workspace", sessions: 2 },
                { path: "/opt/matron/web-journal", sessions: 1 },
            ],
        },
        limits: { as_of: NOW - 2 * M, lines: old ? claude : [...claude, ...codex] },
        disk: { free_bytes: 86 * GB, total_bytes: 144 * GB },
        account: { email: "operator@example.com" },
        // Live in most modes; in two-boxes the reading is two hours old (an idle bridge), so the
        // stale look shows.
        ...(old
            ? {}
            : {
                  vitals: {
                      cpu_pct: hot ? 78 : 23,
                      ram_pct: hot ? 88 : 61,
                      sampled_at_ms: NOW - (mode === "two-boxes" ? 2 * H : 20_000),
                  },
              }),
    };
}

function fleetStatus(email: string, week: number, resetIn: number, codex?: number): Record<string, unknown> {
    return {
        reported_at: NOW - 2 * M,
        activity: { live_sessions: codex === undefined ? 1 : 2, last_hour: [] },
        limits: {
            as_of: NOW - 2 * M,
            lines: [
                { id: "week_all", label: "Week (all models)", percent: week, resets_at: iso(NOW + resetIn) },
                {
                    id: "week_fable",
                    label: "Week (Fable)",
                    percent: Math.round(week / 4),
                    resets_at: iso(NOW + resetIn),
                },
                ...(codex === undefined
                    ? []
                    : [
                          {
                              id: "codex:codex:secondary",
                              label: "Codex · Weekly",
                              percent: codex,
                              resets_at: iso(NOW + 5 * D),
                          },
                      ]),
            ],
        },
        disk: { free_bytes: 120 * GB, total_bytes: 400 * GB },
        account: { email },
        vitals: { cpu_pct: 18, ram_pct: 44, sampled_at_ms: NOW - 20_000 },
    };
}

function fleetDevices(): unknown[] {
    const agent = { kind: "agent", is_self: false };
    return [
        {
            ...agent,
            device_id: 31,
            name: "box-a",
            connected: true,
            last_seen_at: NOW - 20_000,
            status: {
                ...fleetStatus("alice@example.com", 63, 4 * D, 12),
                logins: { claude: { state: "ok", checked_at: NOW - 3 * H } },
            },
            defaults: { agent: "claude", model: "opus", effort: null },
        },
        {
            ...agent,
            device_id: 32,
            name: "box-b",
            connected: true,
            last_seen_at: NOW - 20_000,
            status: {
                ...fleetStatus("bob@example.com", 34, 2 * D),
                logins: { codex: { state: "expired", checked_at: NOW, since: NOW - H } },
            },
            defaults: { agent: "claude", model: "sonnet", effort: null },
        },
        {
            ...agent,
            device_id: 33,
            name: "box-c",
            connected: false,
            wakeable: true,
            last_seen_at: NOW - 6 * H,
            status: { ...fleetStatus("alice@example.com", 20, 4 * D), reported_at: NOW - 6 * H },
            defaults: { agent: "codex", model: null, effort: null },
        },
    ];
}

/** One box of the usage-data fleet: Claude and Codex lines each read at their own time. */
function usageDataStatus(o: {
    email: string;
    week: number;
    fable: number;
    session: number;
    claudeAge: number;
    codexId: string;
    codexEmail?: string;
    codexPlan: string;
    codexSession?: number;
    codexWeek: number;
    codexAge: number;
}): Record<string, unknown> {
    const claudeAt = NOW - o.claudeAge;
    const codexAt = NOW - o.codexAge;
    return {
        reported_at: NOW - 2 * M,
        activity: { live_sessions: 1, last_hour: [] },
        limits: {
            // Deprecated: the older of the two.
            as_of: Math.min(claudeAt, codexAt),
            claude: { as_of: claudeAt },
            codex: { as_of: codexAt },
            lines: [
                { id: "session", label: "Session", percent: o.session, resets_at: iso(NOW + 2 * H) },
                { id: "week_all", label: "Week (all models)", percent: o.week, resets_at: iso(NOW + 4 * D) },
                { id: "week_fable", label: "Week (Fable)", percent: o.fable, resets_at: iso(NOW + 4 * D) },
                ...(o.codexSession === undefined
                    ? []
                    : [
                          {
                              id: "codex:codex:primary",
                              label: "Codex · 5-hour",
                              percent: o.codexSession,
                              resets_at: iso(NOW + 3 * H),
                          },
                      ]),
                {
                    id: "codex:codex:secondary",
                    label: "Codex · Weekly",
                    percent: o.codexWeek,
                    resets_at: iso(NOW + 5 * D),
                },
            ],
        },
        disk: { free_bytes: 120 * GB, total_bytes: 400 * GB },
        account: { email: o.email, org_id: "org-example" },
        codex_account: { id: o.codexId, ...(o.codexEmail ? { email: o.codexEmail } : {}), plan: o.codexPlan },
        vitals: { cpu_pct: 18, ram_pct: 44, sampled_at_ms: NOW - 20_000 },
    };
}

function usageDataDevices(): unknown[] {
    const agent = { kind: "agent", is_self: false, connected: true, last_seen_at: NOW - 20_000 };
    const fable = { agent: "claude", model: "fable", effort: null };
    return [
        {
            ...agent,
            device_id: 31,
            name: "box-a",
            // Fresh Claude meters next to Codex ones read three hours ago.
            status: usageDataStatus({
                email: "alice@example.com",
                week: 62,
                fable: 30,
                session: 40,
                claudeAge: 2 * M,
                codexId: "acct-1",
                codexPlan: "plus",
                codexSession: 8,
                codexWeek: 70,
                codexAge: 3 * H,
            }),
            defaults: fable,
        },
        {
            ...agent,
            device_id: 32,
            name: "box-b",
            // The roomiest week, but its 5-hour window is spent: not Most spare.
            status: usageDataStatus({
                email: "bob@example.com",
                week: 15,
                fable: 5,
                session: 98,
                claudeAge: 3 * M,
                codexId: "acct-2",
                codexEmail: "bob@example.com",
                codexPlan: "pro",
                codexWeek: 55,
                codexAge: 3 * M,
            }),
            defaults: fable,
        },
        {
            ...agent,
            device_id: 33,
            name: "box-c",
            // On box-a's Codex login, read just now.
            status: usageDataStatus({
                email: "carol@example.com",
                week: 35,
                fable: 12,
                session: 20,
                claudeAge: 1 * M,
                codexId: "acct-1",
                codexPlan: "plus",
                codexSession: 8,
                codexWeek: 25,
                codexAge: 1 * M,
            }),
            defaults: fable,
        },
    ];
}

/** GET /usage/history with dated weeks: unknown, missing and uncertain weeks, waste per meter. */
function usageDataHistory(): unknown {
    // The week in progress resets in four days; finished weeks are counted back from it.
    const reset = NOW + 4 * D;
    const start = reset - 7 * D;
    type Week = number | "unknown" | null | { unused: number; gapH: number };
    const meter = (
        id: string,
        label: string,
        primary: boolean,
        countsAsWaste: boolean,
        weeks: Week[],
        current: number,
    ) => {
        // `weeks` is oldest first, ending one week before the week in progress.
        const dated = weeks.map((w, i) => {
            const back = weeks.length - i;
            const weekStart = start - back * 7 * D;
            return { w, weekStart, resetAt: weekStart + 7 * D };
        });
        const windows = dated
            .filter((d) => typeof d.w === "number" || (d.w !== null && typeof d.w === "object"))
            .map(({ w, weekStart, resetAt }) => {
                const unused = typeof w === "number" ? w : (w as { unused: number }).unused;
                const gapH = typeof w === "number" ? 1 : (w as { gapH: number }).gapH;
                return {
                    resets_at: iso(resetAt),
                    reset_at: resetAt,
                    week_start: weekStart,
                    percent: 100 - unused,
                    unused,
                    peak: 100 - unused,
                    first_at: weekStart + H,
                    last_at: resetAt - gapH * H,
                    last_reading_gap_s: gapH * 3600,
                };
            })
            .reverse();
        const unknown = dated
            .filter((d) => d.w === "unknown")
            .map(({ weekStart, resetAt }) => ({ resets_at: iso(resetAt), reset_at: resetAt, week_start: weekStart }))
            .reverse();
        const values = windows.map((w) => w.unused);
        return {
            id,
            label,
            primary,
            counts_as_waste: countsAsWaste,
            current: {
                resets_at: iso(reset),
                reset_at: reset,
                week_start: start,
                percent: 100 - current,
                unused: current,
                as_of: NOW,
            },
            windows,
            unknown_windows: unknown,
            ...(values.length ? { average_unused: Math.round(values.reduce((a, b) => a + b, 0) / values.length) } : {}),
        };
    };
    const alice: Week[] = [null, null, 31, 22, "unknown", 40, 12, { unused: 9, gapH: 14 }, 25, null, 14, 20];
    const bob: Week[] = [72, 65, 80, 58, 61, "unknown", 77, 69, { unused: 55, gapH: 30 }, 70, 66, 74];
    return {
        now: NOW,
        weeks: 12,
        accounts: [
            {
                key: "claude:login:alice@example.com",
                agent: "claude",
                email: "alice@example.com",
                boxes: ["box-a"],
                meters: [
                    meter("week_all", "Week (all models)", true, true, alice, 38),
                    meter(
                        "week_fable",
                        "Week (Fable)",
                        false,
                        false,
                        alice.map((w) => (typeof w === "number" ? Math.min(100, w + 60) : w)),
                        70,
                    ),
                ],
            },
            {
                key: "claude:login:bob@example.com",
                agent: "claude",
                email: "bob@example.com",
                boxes: ["box-b"],
                meters: [meter("week_all", "Week (all models)", true, true, bob, 85)],
            },
            {
                key: "codex:account:acct-1",
                agent: "codex",
                plan: "plus",
                boxes: ["box-a", "box-c"],
                meters: [
                    meter(
                        "codex:codex:secondary",
                        "Codex · Weekly",
                        true,
                        true,
                        [44, 51, 38, 60, 47, 52, 41, 39, 55, 49, { unused: 46, gapH: 20 }, 50],
                        75,
                    ),
                ],
            },
            {
                key: "codex:account:acct-2",
                agent: "codex",
                email: "bob@example.com",
                plan: "pro",
                boxes: ["box-b"],
                meters: [
                    meter(
                        "codex:codex:secondary",
                        "Codex · Weekly",
                        true,
                        true,
                        [null, null, null, null, null, null, 30, 28, "unknown", 35, 22, 41],
                        45,
                    ),
                ],
            },
        ],
    };
}

/** A new weekly window on one box, while its peer still reports the old one. */
const windowLine = (percent: number, reset: number) => ({
    id: "codex:codex:secondary",
    label: "Codex · Weekly",
    percent,
    resets_at: iso(reset),
});
function usageWindowDevices(): unknown[] {
    return [96, 0].map((percent, i) => ({
        device_id: i + 1,
        kind: "agent",
        connected: true,
        is_self: false,
        name: i ? "box-b" : "box-a",
        status: {
            reported_at: NOW,
            activity: { live_sessions: 0, last_hour: [{ path: "/workspace", sessions: 1 }] },
            codex_account: { id: "acct-1", email: "alice@example.com" },
            limits: { as_of: NOW - (i ? 2 : 1) * M, lines: [windowLine(percent, NOW + (i ? 7 : 2) * D)] },
        },
    }));
}
function usageWindowHistory(): unknown {
    const window = (unused: number, reset: number) => ({
        resets_at: iso(reset),
        reset_at: reset,
        week_start: reset - 7 * D,
        unused,
        percent: 100 - unused,
    });
    return {
        weeks: 12,
        accounts: [
            {
                key: "codex:account:acct-1",
                agent: "codex",
                email: "alice@example.com",
                boxes: ["box-a", "box-b"],
                meters: [
                    {
                        id: "codex:codex:secondary",
                        label: "Codex · Weekly",
                        primary: true,
                        counts_as_waste: true,
                        current: { ...window(100, NOW + 7 * D), as_of: NOW },
                        windows: [
                            { ...window(4, NOW + 2 * D), reset_at: NOW, ended_early: true, ended_at: NOW },
                            window(40, NOW - 5 * D),
                        ],
                        average_unused: 40,
                    },
                ],
            },
        ],
    };
}

/** GET /usage/history for the fleet: two Claude logins (one with a Fable week) and a Codex box. */
export function opsUsageHistory(mode: OpsFixtureMode = "fleet"): unknown {
    if (mode === "usage-data") return usageDataHistory();
    if (mode === "usage-window") return usageWindowHistory();
    const reset = NOW + 4 * D;
    const series = (unused: Array<number | null>) =>
        unused
            .map((u, i) => ({ u, back: unused.length - i }))
            .filter((w): w is { u: number; back: number } => w.u !== null)
            .map(({ u, back }) => ({
                resets_at: iso(reset - back * 7 * D),
                percent: 100 - u,
                unused: u,
                peak: 100 - u,
                first_at: 0,
                last_at: 0,
            }));
    const avg = (unused: Array<number | null>) => {
        const v = unused.filter((u): u is number => u !== null);
        return Math.round(v.reduce((a, b) => a + b, 0) / v.length);
    };
    const meter = (id: string, label: string, primary: boolean, unused: Array<number | null>, current: number) => ({
        id,
        label,
        primary,
        current: { resets_at: iso(reset), percent: 100 - current, unused: current, as_of: NOW },
        windows: series(unused).reverse(),
        average_unused: avg(unused),
    });
    const alice = [31, 22, 18, 40, 12, 9, 25, 30, 14, 20, 11, 16];
    const bob = [72, 65, 80, 58, 61, null, 77, 69, 55, 70, 66, 74];
    const codex = [44, 51, 38, 60, 47, 52, 41, 39, 55, 49, 46, 50];
    return {
        now: NOW,
        weeks: 12,
        accounts: [
            {
                key: "claude:login:alice@example.com",
                agent: "claude",
                email: "alice@example.com",
                boxes: ["box-a", "box-c"],
                meters: [
                    meter("week_all", "Week (all models)", true, alice, 37),
                    meter(
                        "week_fable",
                        "Week (Fable)",
                        false,
                        alice.map((u) => Math.min(100, u + 60)),
                        85,
                    ),
                ],
            },
            {
                key: "claude:login:bob@example.com",
                agent: "claude",
                email: "bob@example.com",
                boxes: ["box-b"],
                meters: [meter("week_all", "Week (all models)", true, bob, 66)],
            },
            {
                key: "codex:device:31:1",
                agent: "codex",
                boxes: ["box-a"],
                meters: [meter("codex:codex:secondary", "Codex · Weekly", true, codex, 88)],
            },
        ],
    };
}

export function opsDevices(mode: OpsFixtureMode): unknown[] {
    if (mode === "empty") return [];
    if (mode === "fleet") {
        const [first, ...rest] = fleetDevices();
        return [
            first,
            { device_id: 34, kind: "integration", name: "box-c scripts", connected: true, is_self: false },
            { device_id: 35, kind: "agent", name: "box-d unreported", connected: false, is_self: false },
            ...rest,
        ];
    }
    if (mode === "usage-data") return usageDataDevices();
    if (mode === "usage-window") return usageWindowDevices();
    const bridge = {
        device_id: 1,
        kind: "agent",
        name: "operator-bridge",
        connected: true,
        is_self: false,
        last_seen_at: NOW - 20_000,
        status: boxStatus(mode, 1),
    };
    const scheduler = {
        device_id: 15,
        kind: "agent",
        name: "scheduler",
        connected: true,
        is_self: false,
        last_seen_at: NOW - M,
    };
    const devices: unknown[] = [bridge];
    if (mode === "two-boxes") {
        devices.push({
            device_id: 21,
            kind: "agent",
            name: "macbook",
            connected: false,
            is_self: false,
            last_seen_at: NOW - 9 * H,
            status: boxStatus(mode, 21),
        });
    }
    devices.push(scheduler);
    return devices;
}

export function opsUsageTokens(): unknown {
    const models = ["claude-opus-4-6", "claude-sonnet-4-6", "gpt-5", "gpt-5-mini"];
    return {
        by_day_account_machine_model: Array.from({ length: 30 }, (_, i) =>
            models.map((model, j) => {
                const input_tokens = (4 - j) * 1_000_000 + i * 10_000;
                const output_tokens = 1_000_000;
                const cache_read = (4 - j) * 3_000_000;
                const cache_create = j === 0 ? 200_000 : 0;
                return {
                    day: iso(NOW - i * D).slice(0, 10),
                    model,
                    account: j < 2 ? "Claude · north" : "Codex · harbor",
                    machine: j % 2 === 0 ? "box-a" : "box-b",
                    input_tokens,
                    output_tokens,
                    cache_read,
                    cache_create,
                    tokens: input_tokens + output_tokens + cache_read + cache_create,
                };
            }),
        ).flat(),
    };
}

export function opsOverviewHistory(): unknown {
    const used = [50, 66, 49, 64, 58, 63, 56];
    return {
        weeks: 12,
        accounts: used.map((percent, i) => ({
            key: "claude:login:fixture-" + i,
            agent: "claude",
            boxes: ["box-a"],
            meters: [
                {
                    id: "week_all",
                    label: "Week (all models)",
                    primary: true,
                    counts_as_waste: true,
                    windows: [{ resets_at: iso(NOW - (6 - i) * D), unused: 100 - percent }],
                },
            ],
        })),
    };
}

/** Gap on Friday, an early Codex reset on Thursday, and a model-specific Codex headline. */
export function opsGapHistory(): unknown {
    const sample = (back: number, percent: number) => ({ hour: NOW - back * D - H, percent });
    const reset = NOW + 2 * D;
    const early = NOW - 3 * D - 2 * H;
    const window = (end: number, points: ReturnType<typeof sample>[]) => ({
        resets_at: iso(end),
        reset_at: end,
        week_start: end - 7 * D,
        unused: 100 - points.at(-1)!.percent,
        last_at: points.at(-1)!.hour,
        daily_samples: points,
    });
    return {
        weeks: 12,
        accounts: [
            {
                key: "claude:login:north@example.test",
                agent: "claude",
                boxes: ["box-a"],
                meters: [
                    {
                        id: "week_all",
                        primary: true,
                        counts_as_waste: true,
                        label: "Week (all models)",
                        windows: [window(NOW - 5 * D, [sample(6, 60)])],
                        current: {
                            ...window(reset, [sample(4, 18), sample(3, 30), sample(1, 65), sample(0, 72)]),
                            as_of: NOW - H,
                        },
                    },
                ],
            },
            {
                key: "codex:account:harbor",
                agent: "codex",
                boxes: ["box-b"],
                meters: [
                    {
                        id: "codex:gpt-5:secondary",
                        primary: true,
                        counts_as_waste: false,
                        label: "Codex · GPT-5 · Weekly",
                        windows: [
                            {
                                ...window(early + 2 * D, [sample(6, 68), sample(5, 81), sample(4, 96)]),
                                reset_at: early,
                                ended_at: early,
                                ended_early: true,
                            },
                        ],
                        current: {
                            ...window(early + 7 * D, [sample(3, 0), sample(1, 12), sample(0, 25)]),
                            as_of: NOW - H,
                        },
                    },
                ],
            },
        ],
    };
}
