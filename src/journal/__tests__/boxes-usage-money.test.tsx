/** @jest-environment jsdom */
/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { act } from "react";
import { createRoot } from "react-dom/client";
import { BoxesScreen } from "../new/boxes/BoxesScreen";
import { estimate, money, normalizeModel } from "../new/boxes/prices";
import { breakdown, parseTokens, rangeFor, validRange, readUsageTokens } from "../new/boxes/tokens";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const now = Date.parse("2026-12-06T23:59:00Z");
const week = rangeFor("Week", now);
const row = {
    day: "2026-12-06",
    machine: "box-a",
    account: "alice@example.com",
    model: "Claude-Opus-5-5-20260401[1m]",
    tokens: 4_000_000,
    input_tokens: 1_000_000,
    output_tokens: 1_000_000,
    cache_read: 1_000_000,
    cache_create: 1_000_000,
    cost_usd: 999,
};
const other = { ...row, machine: "box-b", account: "bob@example.com", model: "gpt-5", tokens: 1_000_000 };
const data = parseTokens({ rows: [row, other, { ...row, day: "2026-11-29" }] });

it("normalizes model IDs and estimates the four token types, not journal cost", () => {
    expect(normalizeModel(row.model)).toBe("claude-opus-5-5");
    expect(normalizeModel("opus-5-5")).toBe("claude-opus-5-5");
    expect(estimate(row)).toBeCloseTo(29.2);
    expect(estimate(other)).toBeNull();
    expect(estimate({ ...row, cache_read: undefined })).toBeNull();
    expect(money(1284.34)).toBe("≈ $1,284");
    expect(money(29.2)).toBe("≈ $29.20");
});
it("computes inclusive UTC ranges and validates 92 days", () => {
    expect(week).toEqual({ from: "2026-11-30", to: "2026-12-06" });
    expect(rangeFor("Day", now)).toEqual({ from: "2026-12-06", to: "2026-12-06" });
    expect(rangeFor("Month", now).from).toBe("2026-11-07");
    expect(validRange({ from: "2026-09-06", to: "2026-12-06" })).toBe(true);
    expect(validRange({ from: "2026-09-05", to: "2026-12-06" })).toBe(false);
});
it("ranks and groups all token rows, but totals only priced models", () => {
    for (const group of ["account", "model", "machine"] as const) {
        const result = breakdown(data, week, group);
        expect(result.total).toBeCloseTo(29.2);
        expect(result.partial).toBe(true);
        expect(result.rows.map((r) => [r.share, r.cost])).toEqual([
            [80, 29.2],
            [20, null],
        ]);
    }
    expect(breakdown(parseTokens({ by_day_machine_model: [row] }), week, "model").total).toBeNull();
});
it("caches per range and session", async () => {
    let session = 902;
    const read = jest.fn().mockResolvedValue({ rows: [row] });
    await readUsageTokens(read, () => session, week);
    await readUsageTokens(read, () => session, week);
    expect(read).toHaveBeenCalledTimes(1);
    await readUsageTokens(read, () => session, rangeFor("Day", now));
    expect(read).toHaveBeenCalledTimes(2);
    session++;
    await readUsageTokens(read, () => session, week);
    expect(read).toHaveBeenCalledTimes(3);
});
it("fetches on opening and range change, not group or clock; old journal disables controls", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const loadHistory = jest.fn().mockResolvedValue({ weeks: 12, accounts: [] });
    const loadTokens = jest.fn().mockResolvedValue(parseTokens({ by_day_machine_model: [row] }));
    const render = (clock: number) =>
        root.render(<BoxesScreen rows={[]} now={clock} loadHistory={loadHistory} loadTokens={loadTokens} />);
    const button = (name: string) => [...host.querySelectorAll("button")].find((b) => b.textContent === name)!;
    try {
        await act(async () => render(now));
        expect(loadTokens).not.toHaveBeenCalled();
        await act(async () => button("Usage").click());
        expect(loadTokens).toHaveBeenCalledTimes(1);
        for (const name of ["Month", "Custom", "By account"]) expect(button(name).disabled).toBe(true);
        expect(host.textContent).not.toContain("≈ $");
        await act(async () => button("By machine").click());
        await act(async () => render(now + 1000));
        expect(loadTokens).toHaveBeenCalledTimes(1);
        await act(async () => button("Day").click());
        expect(loadTokens).toHaveBeenCalledTimes(2);
        await act(async () => button("Now").click());
        await act(async () => button("Usage").click());
        expect(loadTokens).toHaveBeenCalledTimes(3);
    } finally {
        await act(async () => root.unmount());
        host.remove();
    }
});

it("new journal accepts a custom range and does not reread for grouping or cancelled edits", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const loadHistory = jest.fn().mockResolvedValue({ weeks: 12, accounts: [] });
    const loadTokens = jest.fn().mockResolvedValue(data);
    const button = (name: string) => [...document.querySelectorAll("button")].find((b) => b.textContent === name)!;
    try {
        await act(async () =>
            root.render(
                <BoxesScreen
                    rows={[]}
                    now={now}
                    loadHistory={loadHistory}
                    loadTokens={loadTokens}
                    initialTab="history"
                />,
            ),
        );
        expect(loadTokens).toHaveBeenLastCalledWith(week);
        expect(host.querySelector(".mn_Utotal")?.textContent).toContain("≈ $29.20");
        expect(host.querySelector(".mn_Urow:last-child .mn_Umoney")?.textContent).toBe("");
        await act(async () => button("By account").click());
        expect(host.textContent).toContain("alice@example.com");
        await act(async () => button("Month").click());
        expect(loadTokens).toHaveBeenLastCalledWith(rangeFor("Month", now));
        await act(async () => button("Custom").click());
        await act(async () => button("Cancel").click());
        expect(loadTokens).toHaveBeenCalledTimes(2);
        await act(async () => button("Custom").click());
        const from = document.querySelector<HTMLInputElement>(".mn_Upicker input")!;
        await act(async () => {
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(from, "2026-12-01");
            from.dispatchEvent(new Event("input", { bubbles: true }));
            from.dispatchEvent(new Event("change", { bubbles: true }));
        });
        await act(async () => button("Apply").click());
        expect(loadTokens).toHaveBeenLastCalledWith({ from: "2026-12-01", to: "2026-12-06" });
        expect(loadTokens).toHaveBeenCalledTimes(3);
    } finally {
        await act(async () => root.unmount());
        host.remove();
    }
});
