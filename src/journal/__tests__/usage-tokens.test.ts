import { mergeTokenUsage, parseTokenUsage } from "../ops/usage-tokens";

const row = (day: string, machine: string, model: string, tokens: number) => ({
    day,
    machine,
    model,
    tokens,
    cost_usd: tokens / 10,
});
const native = {
    by_model_7d: [{ model: "gpt", tokens: 10, cost_usd: 1 }],
    by_machine_7d: [{ machine: "main", tokens: 10, cost_usd: 1 }],
    by_day_machine_model: [row("2026-12-06", "main", "gpt", 10)],
};
it("native wins for the whole machine-day; uncovered days and machines survive without double count", () => {
    const snapshot = parseTokenUsage({
        by_day_machine_model: [
            row("2026-12-06", "main", "opus", 100),
            row("2026-12-05", "main", "opus", 30),
            row("2026-12-06", "other", "gpt", 20),
        ],
    });
    expect(mergeTokenUsage(native, snapshot)).toEqual({
        by_model_7d: [
            { model: "gpt", tokens: 30, cost_usd: 3 },
            { model: "opus", tokens: 30, cost_usd: 3 },
        ],
        by_machine_7d: [
            { machine: "main", tokens: 40, cost_usd: 4 },
            { machine: "other", tokens: 20, cost_usd: 2 },
        ],
    });
});
it("keeps snapshot-only machines even when only seven-day marginals are available", () => {
    const snapshot = {
        by_model_7d: [
            { model: "opus", tokens: 100, cost_usd: 10 },
            { model: "gpt", tokens: 20, cost_usd: 2 },
        ],
        by_machine_7d: [
            { machine: "main", tokens: 100, cost_usd: 10 },
            { machine: "other", tokens: 20, cost_usd: 2 },
        ],
    };
    expect(mergeTokenUsage(native, snapshot)).toEqual({
        by_model_7d: [
            { model: "Unknown (snapshot)", tokens: 20, cost_usd: 2 },
            { model: "gpt", tokens: 10, cost_usd: 1 },
        ],
        by_machine_7d: [
            { machine: "other", tokens: 20, cost_usd: 2 },
            { machine: "main", tokens: 10, cost_usd: 1 },
        ],
    });
});
