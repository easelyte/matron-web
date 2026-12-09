/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { isBoxDevice } from "../devices";
import type { DeviceDTO } from "../types";

const agent: DeviceDTO = { device_id: 1, kind: "agent", connected: false, is_self: false };
const vitals = { reported_at: 1, vitals: { cpu_pct: 0, ram_pct: 0, sampled_at_ms: 1 } };

it("excludes integration devices even when they report activity", () => {
    expect(isBoxDevice({ ...agent, kind: "integration", status: vitals }, undefined, new Set([1]))).toBe(false);
});

it("excludes agents without vitals or sessions", () => {
    expect(isBoxDevice(agent)).toBe(false);
    expect(isBoxDevice({ ...agent, status: { reported_at: 1, disk: { free_bytes: 1, total_bytes: 2 } } })).toBe(false);
    expect(isBoxDevice({ ...agent, status: { reported_at: 1, activity: { live_sessions: 0, last_hour: [] } } })).toBe(
        false,
    );
});

it("includes agents with vitals or sessions, including live reports and historical sessions", () => {
    expect(isBoxDevice({ ...agent, status: vitals })).toBe(true);
    expect(isBoxDevice(agent, { 1: vitals })).toBe(true);
    expect(isBoxDevice({ ...agent, status: vitals }, { 1: { reported_at: 2 } })).toBe(true);
    expect(isBoxDevice({ ...agent, status: { reported_at: 1, activity: { live_sessions: 1, last_hour: [] } } })).toBe(
        true,
    );
    expect(
        isBoxDevice({
            ...agent,
            status: {
                reported_at: 1,
                activity: { live_sessions: 0, last_hour: [{ path: "/workspace", sessions: 1 }] },
            },
        }),
    ).toBe(true);
    expect(isBoxDevice(agent, undefined, new Set([1]))).toBe(true);
});

it("includes a connected agent before its first report", () => {
    expect(isBoxDevice({ ...agent, connected: true })).toBe(true);
    expect(isBoxDevice({ ...agent, kind: "integration", connected: true })).toBe(false);
});

it("continues to exclude client devices", () => {
    expect(isBoxDevice({ ...agent, kind: "client", status: vitals })).toBe(false);
});
