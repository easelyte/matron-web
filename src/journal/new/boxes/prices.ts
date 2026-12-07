/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

export const PRICES_TAKEN = "2026-11-03";
export const PRICE_SOURCE = "Anthropic list prices; cache write = 5-minute rate";

type Rates = { input: number; output: number; cacheRead: number; cacheWrite: number };
const rates = (input: number, output: number, cacheRead: number, cacheWrite: number): Rates => ({
    input,
    output,
    cacheRead,
    cacheWrite,
});
export const PRICES: Record<string, Rates> = {
    "claude-fable-5-2": rates(8, 40, 0.2, 10),
    "claude-fable-5-1": rates(10, 50, 0.25, 12.5),
    "claude-fable-5": rates(10, 50, 1, 12.5),
    "claude-opus-5-5": rates(4, 20, 0.2, 5),
    "claude-opus-5": rates(5, 25, 0.5, 6.25),
    "claude-opus-4-8": rates(5, 25, 0.5, 6.25),
    "claude-opus-4-7": rates(5, 25, 0.5, 6.25),
    "claude-opus-4-6": rates(5, 25, 0.5, 6.25),
    "claude-sonnet-5-5": rates(2, 10, 0.1, 2.5),
    "claude-sonnet-5": rates(2, 10, 0.2, 2.5),
    "claude-sonnet-4-6": rates(3, 15, 0.3, 3.75),
    "claude-haiku-5-5": rates(0.1, 0.5, 0.01, 0.125),
    "claude-haiku-4-5": rates(1, 5, 0.1, 1.25),
};
export function normalizeModel(model: string): string {
    const id = model
        .toLowerCase()
        .trim()
        .replace(/\s*\[1m\]$/, "")
        .replace(/-\d{8}$/, "")
        .replace(/\s*\[1m\]$/, "");
    return !id.startsWith("claude-") && Object.hasOwn(PRICES, "claude-" + id) ? "claude-" + id : id;
}
export function estimate(row: {
    model: string;
    input_tokens?: number;
    output_tokens?: number;
    cache_read?: number;
    cache_create?: number;
}): number | null {
    const id = normalizeModel(row.model);
    if (!Object.hasOwn(PRICES, id)) return null;
    const p = PRICES[id];
    const { input_tokens: i, output_tokens: o, cache_read: r, cache_create: w } = row;
    if (
        i === undefined ||
        o === undefined ||
        r === undefined ||
        w === undefined ||
        ![i, o, r, w].every((n) => Number.isFinite(n) && n >= 0)
    )
        return null;
    return (i * p.input + o * p.output + r * p.cacheRead + w * p.cacheWrite) / 1e6;
}
export function money(value: number): string {
    return (
        "≈ " +
        value.toLocaleString("en-US", {
            style: "currency",
            currency: "USD",
            minimumFractionDigits: value >= 100 ? 0 : 2,
            maximumFractionDigits: value >= 100 ? 0 : 2,
        })
    );
}
