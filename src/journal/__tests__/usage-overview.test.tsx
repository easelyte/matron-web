/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { BoxesScreen } from "../new/boxes/BoxesScreen";
import { parseUsageHistory } from "../new/boxes/history";
import { allowance } from "../new/boxes/usage-overview";

const NOW = Date.parse("2026-12-06T20:00:00Z");
const day = (model: string, date: string, account: string, machine: string) => ({
    model,
    day: date,
    account,
    machine,
    tokens: 4_000_000,
    input_tokens: 1_000_000,
    output_tokens: 1_000_000,
    cache_read: 1_000_000,
    cache_create: 1_000_000,
});
const raw = {
    by_day_account_machine_model: [
        day("claude-opus-4-6", "2026-12-06", "north", "box-a"), // $36.75
        day("gpt-5", "2026-12-05", "harbor", "box-b"), // $12.625
        day("unpriced-model", "2026-12-06", "north", "box-b"),
        day("claude-sonnet-4-6", "2026-11-20", "north", "box-a"), // $22.05
    ],
};

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
});
afterEach(() => {
    act(() => root.unmount());
    container.remove();
});
const click = (name: string) =>
    act(() =>
        [...container.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === name)!.click(),
    );
const money = () => container.querySelector(".mn_UoTotal")!.textContent;
const rows = () => [...container.querySelectorAll(".mn_UoRow")].map((r) => r.textContent);
const setDate = (input: HTMLInputElement, value: string) =>
    act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.dispatchEvent(new Event("change", { bubbles: true }));
    });

it("filters the actual endpoint response by range and grouping, sums only priced token types, and never polls", async () => {
    const loadTokens = jest.fn().mockResolvedValue(raw);
    const loadHistory = jest.fn().mockResolvedValue({ weeks: 12, accounts: [] });
    await act(async () =>
        root.render(<BoxesScreen rows={[]} loadHistory={loadHistory} loadTokens={loadTokens} now={NOW} />),
    );
    expect(loadTokens).not.toHaveBeenCalled();
    await act(async () => click("Usage"));
    expect(loadTokens).toHaveBeenCalledTimes(1);
    expect(money()).toContain("≈ $49 at API prices · Nov 30 – Dec 6");
    expect(rows()).toEqual(["GPT-533%≈ $13", "Opus33%≈ $37", "unpriced-model33%Unknown"]);
    expect(container.querySelector(".mn_UoEstimate")!.getAttribute("title")).toContain("Some usage isn't priced");
    expect(container.querySelector(".mn_UoBreak")!.textContent).toContain("unknown price or token split");
    click("By account");
    expect(rows()).toEqual(["north67%≈ $37+", "harbor33%≈ $13"]);
    click("By machine");
    expect(rows()).toEqual(["box-b67%≈ $13+", "box-a33%≈ $37"]);
    click("Day");
    expect(money()).toContain("≈ $37 at API prices · Dec 6");
    expect(rows()).toEqual(["box-a50%≈ $37", "box-b50%Unknown"]);
    click("Month");
    expect(money()).toContain("≈ $71 at API prices · Nov 7 – Dec 6");
    click("Custom");
    const inputs = container.querySelectorAll<HTMLInputElement>("input[type=date]");
    setDate(inputs[0], "2026-12-05");
    setDate(inputs[1], "2026-12-05");
    click("Apply");
    expect(money()).toContain("≈ $13 at API prices · Dec 5");
    expect(rows()).toEqual(["box-b100%≈ $13"]);
    expect(loadTokens).toHaveBeenCalledTimes(1);
});

it("does not invent costs or account attribution from old machine/day aggregate rows", async () => {
    const loadTokens = jest.fn().mockResolvedValue({
        by_day_machine_model: [{ model: "gpt-5", day: "2026-12-06", machine: "box-a", tokens: 100, cost_usd: 0 }],
    });
    await act(async () =>
        root.render(
            <BoxesScreen
                rows={[]}
                initialTab="history"
                loadHistory={async () => ({ weeks: 12, accounts: [] })}
                loadTokens={loadTokens}
                now={NOW}
            />,
        ),
    );
    expect(money()).toContain("Estimate unavailable");
    expect(rows()).toEqual(["GPT-5100%Unknown"]);
    click("By account");
    expect(rows()).toEqual(["Unknown account100%Unknown"]);
});

it("dates a stale current allowance reading at its actual sample date, not today", async () => {
    const h = parseUsageHistory({
        accounts: [
            {
                key: "claude:login:x",
                agent: "claude",
                meters: [
                    {
                        id: "week_all",
                        primary: true,
                        current: {
                            resets_at: "2026-12-07T23:00:00Z",
                            unused: 80,
                            as_of: Date.parse("2026-12-04T12:00:00Z"),
                        },
                    },
                ],
            },
        ],
    })!;
    await act(async () =>
        root.render(<BoxesScreen rows={[]} initialTab="history" loadHistory={async () => h} now={NOW} />),
    );
    const bars = [...container.querySelectorAll(".mn_UoColumn")];
    expect(bars[4].getAttribute("aria-label")).toBe("Dec 4: 20% used, 80% unused, partial data");
    expect(bars[6].getAttribute("aria-label")).toBe(
        "Dec 6: 20% used, 80% unused, partial data, carried from earlier reading",
    );
    expect(bars[6].classList.contains("mn_UoCarried")).toBe(true);
    expect(bars[3].getAttribute("aria-label")).toBe("Dec 3: No reading");
    expect(container.querySelector(".mn_UoLegend")!.textContent).toContain("No reading (—)");
});

it("keeps same-named accounts from different providers separate and accepts explicit cache count aliases", async () => {
    const { tokenDays, ranked } = await import("../new/boxes/usage-overview");
    const data = tokenDays({
        by_day_account_machine_model: [
            { ...day("claude-opus-5-5", "2026-12-06", "same", "m"), agent: "claude" },
            {
                day: "2026-12-06",
                machine: "m",
                model: "gpt-5-mini",
                account: "same",
                agent: "codex",
                input_tokens: 1_000_000,
                output_tokens: 1_000_000,
                cache_read_tokens: 1_000_000,
                cache_write_tokens: 1_000_000,
            },
        ],
    });
    const result = ranked(data, "account", ["2026-12-06", "2026-12-06"]);
    expect(result.rows.map((r) => r.name)).toEqual(["Claude · same", "Codex · same"]);
    expect(result.cost).toBeCloseTo(29.2 + 2.525);
});

it("counts every release of a family on one line, also one with no price yet", async () => {
    const { tokenDays, ranked } = await import("../new/boxes/usage-overview");
    const line = (models: string[]) =>
        ranked(
            tokenDays({ by_day_account_machine_model: models.map((m) => day(m, "2026-12-06", "a", "m")) }),
            "model",
            ["2026-12-06", "2026-12-06"],
        ).rows.map(({ name, cost, unpriced }) => [name, cost === null ? null : +cost.toFixed(3), unpriced]);
    // A million tokens of each type, so a line's cost is the sum of its models' four prices.
    expect(line(["claude-opus-5-6", "claude-opus-5-5-20261101", "claude-opus-5-6[1m]"])).toEqual([
        ["Opus", 87.6, false],
    ]);
    expect(line(["claude-opus-5-6", "claude-opus-9-1"])).toEqual([["Opus", 29.2, true]]);
    expect(line(["claude-opus-9-1", "opus"])).toEqual([["Opus", null, true]]);
    expect(line(["claude-sonnet-5-6", "claude-3-5-sonnet-20241022"])).toEqual([["Sonnet", 14.6, true]]);
    expect(line(["claude-fable-5-2", "claude-haiku-5-5"])).toEqual([
        ["Fable", 58.2, false],
        ["Haiku", 0.735, false],
    ]);
    expect(line(["gpt-6.2-sol", "gpt-6.1-sol", "gpt-6.3-astra"])).toEqual([
        ["GPT Sol", 29.2, false],
        ["GPT Astra", 58.4, false],
    ]);
    expect(line(["gpt-9-sol", "gpt-6.2-astra-law"])).toEqual([
        ["GPT Astra", null, true],
        ["GPT Sol", null, true],
    ]);
    expect(line(["claude-opus-5-6[other]"])).toEqual([["Opus", null, true]]);
    expect(line(["gpt-5.5", "gpt-5.5-2026-04-01"])).toEqual([["GPT-5.5", 81, false]]);
    expect(line(["gpt-5-codex", "gpt-5-mini"])).toEqual([
        ["GPT-5", 12.625, false],
        ["GPT-5 mini", 2.525, false],
    ]);
});

it("prices input, output, cache reads and cache writes each at their own rate", async () => {
    const { tokenDays } = await import("../new/boxes/usage-overview");
    const types = ["input_tokens", "output_tokens", "cache_read", "cache_create"];
    const rates = (model: string) =>
        tokenDays({
            by_day_account_machine_model: types.map((type) => ({
                ...day(model, "2026-12-06", "a", "m"),
                ...Object.fromEntries(types.map((other) => [other, other === type ? 1_000_000 : 0])),
                tokens: 1_000_000,
            })),
        }).map((row) => row.cost);
    expect(rates("claude-opus-5-6")).toEqual([4, 20, 0.2, 5]);
    expect(rates("claude-sonnet-5-6")).toEqual([2, 10, 0.1, 2.5]);
    expect(rates("claude-fable-5-2")).toEqual([8, 40, 0.2, 10]);
    expect(rates("claude-haiku-5-5")).toEqual([0.1, 0.5, 0.01, 0.125]);
    expect(rates("gpt-6.2-sol")).toEqual([2, 10, 0.1, 2.5]);
    expect(rates("gpt-6.3-astra")).toEqual([8, 40, 0.4, 10]);
});

const at = (date: string) => Date.parse(date);
const sample = (date: string, percent: number) => ({ hour: at(date), percent });
const week = (reset: string, percent: number, asOf: string, daily_samples: ReturnType<typeof sample>[] = []) => ({
    resets_at: reset,
    unused: 100 - percent,
    last_at: at(asOf),
    as_of: at(asOf),
    daily_samples,
});
const account = (agent: "claude" | "codex", meters: unknown[]) => ({ key: agent, agent, meters });
const meter = (id: string, current: unknown, windows: unknown[] = [], counts_as_waste = true, primary = true) => ({
    id,
    primary,
    counts_as_waste,
    current,
    windows,
});
const binsFor = (accounts: unknown[], now = NOW) =>
    allowance(parseUsageHistory({ accounts })!, ["2026-11-30", "2026-12-06"], now);

it("plots observed UTC days and carries a missing day only after a reading in the same window", () => {
    const current = week("2026-12-08T00:00:00Z", 72, "2026-12-06T19:00:00Z", [
        sample("2026-12-01T23:00:00Z", 10),
        sample("2026-12-03T00:00:00+01:00", 25), // Dec 2 UTC
        sample("2026-12-04T12:00:00Z", 53),
        sample("2026-12-05T12:00:00Z", 65),
        sample("2026-12-06T19:00:00Z", 72),
    ]);
    const bins = binsFor([account("claude", [meter("week_all", current)])]);
    expect(bins.map((b) => b.used)).toEqual([null, 10, 25, 25, 53, 65, 72]);
    expect(bins.map((b) => b.carried)).toEqual([false, false, false, true, false, false, false]);
    expect(bins[3].partial).toBe(true);
});

it("retains days before an early reset, takes the new zero on reset day, and never carries the old 96% into the new week", () => {
    const early = {
        ...week("2026-12-05T18:00:00Z", 96, "2026-12-03T17:00:00Z", [
            sample("2026-11-30T19:00:00Z", 44),
            sample("2026-12-02T19:00:00Z", 84),
            sample("2026-12-03T17:00:00Z", 96),
        ]),
        week_start: at("2026-11-28T18:00:00Z"),
        ended_early: true,
        ended_at: at("2026-12-03T18:00:00Z"),
        reset_at: at("2026-12-05T18:00:00Z"), // tolerate an older/mixed response with scheduled reset here
    };
    const current = week("2026-12-10T18:00:00Z", 15, "2026-12-06T19:00:00Z", [
        sample("2026-12-03T18:00:00Z", 0),
        sample("2026-12-05T12:00:00Z", 8),
        sample("2026-12-06T19:00:00Z", 15),
    ]);
    const bins = binsFor([account("codex", [meter("codex:codex:secondary", current, [early])])]);
    expect(bins.map((b) => b.used)).toEqual([44, 44, 84, 0, 0, 8, 15]);
    expect(bins.map((b) => b.carried)).toEqual([false, true, false, false, true, false, false]);
});

it("uses last_at for completed snapshots and a cached expired current only inside its window", () => {
    const finished = week("2026-12-02T12:00:00Z", 90, "2026-11-30T15:00:00Z");
    const current = week("2026-12-05T12:00:00Z", 32, "2026-12-04T14:00:00Z");
    const bins = binsFor([account("codex", [meter("codex:codex:primary", current, [finished])])]);
    // The reset dates intentionally overlap. Retain the older actual observation, but do not carry it into a newer window.
    expect(bins.map((b) => b.used)).toEqual([90, null, null, null, 32, 32, null]);
    const old = binsFor([account("codex", [meter("codex:codex:primary", null, [finished])])]);
    expect(old.map((b) => b.used)).toEqual([90, 90, 90, null, null, null, null]);
});

it("includes Codex even with a model-only headline, and counts each account once irrespective of waste labels", () => {
    const current = (used: number) => week("2026-12-09T12:00:00Z", used, "2026-12-06T18:00:00Z");
    const claude = account("claude", [
        meter("week_all", current(80)),
        meter("week_fable", current(100), [], false, false),
    ]);
    const modelOnly = account("codex", [meter("codex:model:secondary", current(20), [], false)]);
    expect(binsFor([claude, modelOnly]).at(-1)?.used).toBe(50);
    const main = account("codex", [
        meter("codex:model:secondary", current(95), [], false),
        meter("codex:codex:primary", current(40), [], true, false),
    ]);
    expect(binsFor([claude, main]).at(-1)?.used).toBe(60);
});
