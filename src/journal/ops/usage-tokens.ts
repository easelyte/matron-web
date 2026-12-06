type Counts = { tokens: number; cost_usd: number };
type Model = Counts & { model: string };
type Machine = Counts & { machine: string };
type Daily = Model & Machine & { day: string };
export interface TokenUsage {
    by_model_7d: Model[];
    by_machine_7d: Machine[];
    by_day_machine_model?: Daily[];
}

function rows<K extends string>(value: unknown, keys: K[]): (Counts & Record<K, string>)[] {
    if (!Array.isArray(value)) return [];
    return value.filter(
        (r) =>
            r &&
            keys.every((k) => typeof r[k] === "string" && r[k].length > 0) &&
            Number.isFinite(r.tokens) &&
            r.tokens >= 0 &&
            Number.isFinite(r.cost_usd) &&
            r.cost_usd >= 0,
    );
}

export function parseTokenUsage(raw: unknown): TokenUsage {
    const v = (raw ?? {}) as Partial<TokenUsage>;
    return {
        by_model_7d: rows(v.by_model_7d, ["model"]),
        by_machine_7d: rows(v.by_machine_7d, ["machine"]),
        by_day_machine_model: Array.isArray(v.by_day_machine_model)
            ? rows(v.by_day_machine_model, ["day", "machine", "model"])
            : undefined,
    };
}

function aggregate<K extends "model" | "machine">(key: K, rows: (Counts & Record<K, string>)[]) {
    const totals = new Map<string, Counts & Record<K, string>>();
    for (const row of rows) {
        const name = row[key];
        const total = totals.get(name) ?? ({ [key]: name, tokens: 0, cost_usd: 0 } as Counts & Record<K, string>);
        total.tokens += row.tokens;
        total.cost_usd += row.cost_usd;
        totals.set(name, total);
    }
    return [...totals.values()].sort((a, b) => b.tokens - a.tokens || a[key].localeCompare(b[key]));
}

export function mergeTokenUsage(native?: TokenUsage, snapshot?: TokenUsage): TokenUsage {
    if (!native) return snapshot ?? { by_model_7d: [], by_machine_7d: [] };
    if (!snapshot) return native;
    const daily = native.by_day_machine_model ?? [];
    // Native wins for a whole machine-day (all models); fill only uncovered days from the snapshot.
    // With seven-day marginals only, native wins for the whole machine, and untouched machines keep
    // their snapshot totals. Independent model marginals cannot identify those machines' models:
    // when there is overlap, label their totals unattributed rather than guessing or double counting.
    if (snapshot.by_day_machine_model) {
        const key = (r: Daily) => JSON.stringify([r.machine, r.day]);
        const covered = new Set(daily.map(key));
        const merged = [...daily, ...snapshot.by_day_machine_model.filter((r) => !covered.has(key(r)))];
        return { by_model_7d: aggregate("model", merged), by_machine_7d: aggregate("machine", merged) };
    }
    const covered = new Set(native.by_machine_7d.map((r) => r.machine));
    const fallback = snapshot.by_machine_7d.filter((r) => !covered.has(r.machine));
    const overlap = fallback.length !== snapshot.by_machine_7d.length;
    return {
        by_machine_7d: aggregate("machine", [...native.by_machine_7d, ...fallback]),
        by_model_7d: aggregate("model", [
            ...native.by_model_7d,
            ...(overlap
                ? fallback.map((r) => ({
                      ...r,
                      model: snapshot.by_model_7d.length === 1 ? snapshot.by_model_7d[0].model : "Unknown (snapshot)",
                  }))
                : snapshot.by_model_7d),
        ]),
    };
}
