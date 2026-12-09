/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { formatBytes, formatRelative, limitLabel } from "../ops/format";
import { parseBoxStatus } from "../api";
import { splitLimitLines } from "../ops/model";

// A real device_status row (2026-09-26), verbatim shape, identifiers replaced.
const LIVE_STATUS = {
    reported_at: 1790440934560,
    activity: { live_sessions: 1, last_hour: [{ path: "/home/operator/workspace", sessions: 1 }] },
    limits: {
        as_of: 1790440934387,
        lines: [
            {
                id: "session",
                label: "Session",
                percent: 38,
                resets: "Sep 26, 1:40pm",
                resets_at: "2026-09-26T17:40:00.000Z",
            },
            { id: "week_all", label: "Week (all models)", percent: 7, resets_at: "2026-10-03T09:00:00.000Z" },
            { id: "codex:codex:primary", label: "Codex · 5-hour", percent: 12 },
        ],
    },
    disk: { free_bytes: 92635176960, total_bytes: 154894188544 },
    account: { email: "operator@example.com" },
};

describe("parseBoxStatus", () => {
    it("keeps every block of a real report", () => {
        const s = parseBoxStatus(LIVE_STATUS)!;
        expect(s.reported_at).toBe(1790440934560);
        expect(s.activity?.live_sessions).toBe(1);
        expect(s.limits?.lines).toHaveLength(3);
        expect(s.disk?.total_bytes).toBe(154894188544);
        expect(s.account?.email).toBe("operator@example.com");
        expect(s.vitals).toBeUndefined();
    });

    it("reads vitals only when all three fields are valid", () => {
        expect(
            parseBoxStatus({ reported_at: 1, vitals: { cpu_pct: 12.5, ram_pct: 40, sampled_at_ms: 5 } })!.vitals,
        ).toEqual({
            cpu_pct: 12.5,
            ram_pct: 40,
            sampled_at_ms: 5,
        });
        expect(
            parseBoxStatus({ reported_at: 1, vitals: { cpu_pct: 120, ram_pct: 40, sampled_at_ms: 5 } })!.vitals,
        ).toBeUndefined();
        expect(parseBoxStatus({ reported_at: 1, vitals: { cpu_pct: 1, ram_pct: 40 } })!.vitals).toBeUndefined();
    });

    it("drops a bad block without losing the others, and never throws", () => {
        const s = parseBoxStatus({ ...LIVE_STATUS, disk: { free_bytes: "x" }, limits: "nope" })!;
        expect(s.disk).toBeUndefined();
        expect(s.limits).toBeUndefined();
        expect(s.account?.email).toBe("operator@example.com");
        expect(parseBoxStatus(null)).toBeUndefined();
        expect(parseBoxStatus([1])).toBeUndefined();
    });

    it("skips malformed limit lines individually", () => {
        const s = parseBoxStatus({
            reported_at: 1,
            limits: { as_of: 1, lines: [{ id: "a" }, { id: "b", label: "B", percent: 3 }] },
        })!;
        expect(s.limits!.lines).toEqual([{ id: "b", label: "B", percent: 3 }]);
    });
});

it("splits Claude and Codex limit lines, keeping order", () => {
    const { claude, codex } = splitLimitLines(parseBoxStatus(LIVE_STATUS)!.limits!.lines);
    expect(claude.map((l) => l.id)).toEqual(["session", "week_all"]);
    expect(codex.map((l) => l.id)).toEqual(["codex:codex:primary"]);
});

describe("format", () => {
    it("formats bytes", () => {
        expect(formatBytes(92635176960)).toBe("86 GiB");
        expect(formatBytes(3.4 * 1024 ** 3)).toBe("3.4 GiB");
        expect(formatBytes(512)).toBe("512 B");
    });
    it("formats relative times", () => {
        expect(formatRelative(0, 10_000)).toBe("just now");
        expect(formatRelative(7_200_000, 0)).toBe("in 2h");
        expect(formatRelative(0, 240_000)).toBe("4m ago");
    });
    it("labels limits", () => {
        expect(limitLabel("session", "Session")).toBe("5-hour");
        expect(limitLabel("codex:codex:secondary", "Codex · Weekly")).toBe("Weekly");
        expect(limitLabel("week_fable", "Week (Fable)")).toBe("Week · Fable");
    });
});
