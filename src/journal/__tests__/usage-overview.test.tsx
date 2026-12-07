/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { BoxesScreen } from "../new/boxes/BoxesScreen";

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
    expect(rows()).toEqual(["GPT-533%≈ $13", "Opus33%≈ $37", "unpriced-model33%"]);
    expect(container.querySelector(".mn_UoEstimate")!.getAttribute("title")).toContain("Some usage isn't priced");
    click("By account");
    expect(rows()).toEqual(["north67%≈ $37", "harbor33%≈ $13"]);
    click("By machine");
    expect(rows()).toEqual(["box-b67%≈ $13", "box-a33%≈ $37"]);
    click("Day");
    expect(money()).toContain("≈ $37 at API prices · Dec 6");
    expect(rows()).toEqual(["box-a50%≈ $37", "box-b50%"]);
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
    expect(rows()).toEqual(["GPT-5100%"]);
    click("By account");
    expect(rows()).toEqual(["Unknown account100%"]);
});

it("dates a stale current allowance reading at its actual sample date, not today", async () => {
    const { parseUsageHistory } = await import("../new/boxes/history");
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
    expect(bars[6].getAttribute("aria-label")).toBe("Dec 6: Unknown");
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
