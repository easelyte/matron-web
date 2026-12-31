/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { runInThisContext } from "node:vm";

import {
    COMPACT_NUDGE_TOKENS,
    HOST_VITALS_STALE_MS,
    compactNudgeTitle,
    compactTokens,
    formatSampleAge,
    isSampleStale,
    mergeSessionStatus,
    modelLine,
    normalizePercent,
    resetDisplay,
    resetTitle,
    sampleAgeMs,
    shouldNudgeCompact,
    usageAccessibleLabel,
    usageBarLabel,
    usageLevel,
    usageOrderRank,
    usageShortLabel,
    worstLimit,
} from "../../../src/journal/status";
import type { SessionStatus, SessionStatusOption } from "../../../src/journal/types";

describe("journal session status presentation", () => {
    it("matches the Apple client's compact token and limit labels", () => {
        expect([
            compactTokens(999),
            compactTokens(265_400),
            compactTokens(1_000_000),
            compactTokens(1_500_000),
        ]).toEqual(["999", "265k", "1m", "1.5m"]);
        expect(usageBarLabel("Session")).toBe("Session");
        expect(usageBarLabel("Week (all models)")).toBe("Week");
        expect(usageBarLabel("Week (Sonnet 5)")).toBe("Sonnet 5");
    });

    it("bakes fixed short usage labels (v5 relabel map) with a per-model fallback", () => {
        // Label-only fallback path (no id) — older/cached frames.
        expect(usageShortLabel({ label: "Session" })).toBe("5h");
        // Post-#156 bridges label the session limit in lowercase.
        expect(usageShortLabel({ label: "session" })).toBe("5h");
        expect(usageShortLabel({ label: "Week (all models)" })).toBe("wk");
        expect(usageShortLabel({ label: "Week" })).toBe("wk");
        expect(usageShortLabel({ label: "fable" })).toBe("fbl");
        // per-model weekly → 3-char model tag, never truncated in the 24px column
        expect(usageShortLabel({ label: "Week (Sonnet 5)" })).toBe("son");
        expect(usageShortLabel({ label: "Week (Opus 4.8)" })).toBe("opu");
        // unknown → heuristic fallback
        expect(usageShortLabel({ label: "Custom limit" })).toBe("Custom limit");
    });

    it("prefers the stable id for the short tag, retiring the relabel map", () => {
        // id wins over label; a mislabelled server label doesn't matter.
        expect(usageShortLabel({ id: "context", label: "anything" })).toBe("ctx");
        expect(usageShortLabel({ id: "session", label: "Session" })).toBe("5h");
        expect(usageShortLabel({ id: "week_fable", label: "Week (Fable)" })).toBe("fbl");
        expect(usageShortLabel({ id: "week_all", label: "Week (all models)" })).toBe("wk");
        expect(usageShortLabel({ id: "host_cpu", label: "Host CPU" })).toBe("cpu");
        expect(usageShortLabel({ id: "host_ram", label: "Host RAM" })).toBe("ram");
        // week_<model> → first 3 chars of the slug, lowercase
        expect(usageShortLabel({ id: "week_sonnet_5", label: "Week (Sonnet 5)" })).toBe("son");
        expect(usageShortLabel({ id: "week_opus", label: "Week (Opus)" })).toBe("opu");
        // unknown id → fall through to the label heuristic
        expect(usageShortLabel({ id: "mystery", label: "Session" })).toBe("5h");
    });

    it("maps id → long accessible name, falling back to the raw label", () => {
        expect(usageAccessibleLabel({ id: "context", label: "context" })).toBe("context");
        expect(usageAccessibleLabel({ id: "session", label: "Session" })).toBe("5-hour session");
        expect(usageAccessibleLabel({ id: "week_all", label: "Week (all models)" })).toBe("weekly, all models");
        expect(usageAccessibleLabel({ id: "week_fable", label: "Week (Fable)" })).toBe("weekly, Fable");
        expect(usageAccessibleLabel({ id: "host_cpu", label: "Host CPU" })).toBe("host CPU");
        expect(usageAccessibleLabel({ id: "host_ram", label: "Host RAM" })).toBe("host RAM");
        // unknown id + no id → raw label
        expect(usageAccessibleLabel({ id: "week_sonnet_5", label: "Week (Sonnet 5)" })).toBe("Week (Sonnet 5)");
        expect(usageAccessibleLabel({ label: "Session" })).toBe("Session");
    });

    it("ranks usage meters into the design's column-first grid order", () => {
        // id path: cpu/ram | ctx/5h | fbl/model,wk (host vitals lead)
        const byId = [
            { id: "host_ram", label: "Host RAM" },
            { id: "week_all", label: "Week (all models)" },
            { id: "week_sonnet_5", label: "Week (Sonnet 5)" },
            { id: "host_cpu", label: "Host CPU" },
            { id: "session", label: "Session" },
            { id: "week_fable", label: "Week (Fable)" },
            { id: "context", label: "context" },
        ];
        // fbl and week_<model> both hold rank 4 → their relative order is the stable
        // input order (week_sonnet_5 precedes week_fable here).
        expect([...byId].sort((a, b) => usageOrderRank(a) - usageOrderRank(b)).map((m) => m.id)).toEqual([
            "host_cpu",
            "host_ram",
            "context",
            "session",
            "week_sonnet_5",
            "week_fable",
            "week_all",
        ]);

        // Unknown ids sort last, after every known meter.
        expect(usageOrderRank({ id: "mystery", label: "Mystery" })).toBe(6);

        // label-only fallback path (frames lacking ids): host vitals never appear label-only
        // (they always carry ids), so ctx leads the fallback set → ctx/5h/model/wk.
        const byLabel = [
            { label: "Week (all models)" },
            { label: "Week (Sonnet 5)" },
            { label: "Session" },
            { label: "context" },
        ];
        expect([...byLabel].sort((a, b) => usageOrderRank(a) - usageOrderRank(b)).map((m) => m.label)).toEqual([
            "context",
            "Session",
            "Week (Sonnet 5)",
            "Week (all models)",
        ]);
    });

    describe("a reset time", () => {
        // Jest's own process.env is a copy: only the real one moves the clock's zone.
        const realEnv = runInThisContext("process.env") as NodeJS.ProcessEnv;
        const originalTZ = realEnv.TZ;
        beforeAll(() => {
            realEnv.TZ = "America/New_York";
        });
        afterAll(() => {
            if (originalTZ === undefined) delete realEnv.TZ;
            else realEnv.TZ = originalTZ;
        });
        // Tuesday evening, 10pm in New York.
        const now = Date.parse("2026-12-29T22:00:00-05:00");
        const minutes = (count: number): number => now + count * 60_000;

        it.each([
            ["6 d 20 h away", minutes((6 * 24 + 20) * 60), "in 7 days"],
            ["6 d 2 h away, on the same weekday's eve", minutes((6 * 24 + 2) * 60), "in 6 days"],
            ["25 h away", minutes(25 * 60), "in 1 day"],
            ["a minute over 24 h away", minutes(24 * 60 + 1), "in 1 day"],
            ["24 h away", minutes(24 * 60), "tomorrow 10pm"],
            ["13 h away, across midnight", minutes(13 * 60), "tomorrow 11am"],
            ["12 h away, across midnight", minutes(12 * 60), "10am"],
            ["2 h 30 min away, across midnight", minutes(150), "12:30am"],
            ["40 min away", minutes(40), "10:40pm"],
            ["a second short of the hour", minutes(120) - 1000, "12am"],
            ["under a minute away", minutes(0.5), "now"],
            ["in the past", minutes(-300), "now"],
        ])("%s", (_, at, text) => {
            expect(resetDisplay(new Date(at).toISOString(), "Wed 5pm", now)).toBe(text);
        });

        it("keeps the later clock time today without a day", () => {
            const morning = Date.parse("2026-12-29T01:00:00-05:00");
            expect(resetDisplay("2026-12-29T23:00:00-05:00", undefined, morning)).toBe("11pm");
        });

        it("reads the clock after a summer-time change, and never calls the day after tomorrow tomorrow", () => {
            // Clocks go forward on Sunday 14 March 2027, a day of 23 hours.
            const saturday = Date.parse("2027-03-13T23:30:00-05:00");
            expect(resetDisplay("2027-03-14T03:00:00-04:00", undefined, saturday)).toBe("3am");
            expect(resetDisplay("2027-03-14T17:00:00-04:00", undefined, saturday)).toBe("tomorrow 5pm");
            expect(resetDisplay("2027-03-15T00:30:00-04:00", undefined, saturday)).toBe("in 1 day");
        });

        it("has the full date, time and zone for a hover title, and none without a timestamp", () => {
            expect(resetTitle("2027-01-05T00:34:00-05:00")?.replace(/\s/g, " ")).toBe("Tue Jan 5, 12:34 AM EST");
            expect(resetTitle(undefined, Date.parse("2027-07-05T10:00:00-04:00"))?.replace(/\s/g, " ")).toBe(
                "Mon Jul 5, 10:00 AM EDT",
            );
            expect(resetTitle(undefined)).toBeUndefined();
            expect(resetTitle("soon", Number.MAX_VALUE)).toBeUndefined();
        });
    });

    it("formats reset times from ISO strings or epoch ms", () => {
        const now = Date.parse("2026-07-15T08:00:00Z");
        expect(resetDisplay("2026-07-15T08:00:30Z", undefined, now)).toBe("now");
        expect(resetDisplay("2026-07-15T08:45:00Z", "server clock", now)).toBe("8:45am");
        expect(resetDisplay("2026-07-15T11:20:00Z", undefined, now)).toBe("11:20am");
        expect(resetDisplay(undefined, "soon", now)).toBe("soon");
        // Epoch-ms (new bridge) is accepted identically to the ISO string above.
        expect(resetDisplay(Date.parse("2026-07-15T08:45:00Z"), undefined, now)).toBe("8:45am");
        expect(resetDisplay(Date.parse("2026-07-15T11:20:00Z"), undefined, now)).toBe("11:20am");
        // Empty string / NaN fall back.
        expect(resetDisplay("", "later", now)).toBe("later");
        expect(resetDisplay(Number.NaN, "later", now)).toBe("later");
    });

    describe("with only the bridge's own reset text", () => {
        const now = Date.parse("2026-12-28T17:00:00Z");
        const viewerIn = (timeZone: string): void => {
            const options = new Intl.DateTimeFormat().resolvedOptions();
            jest.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue({ ...options, timeZone });
        };
        afterEach(() => jest.restoreAllMocks());

        it("drops the year and the viewer's own zone", () => {
            viewerIn("America/New_York");
            expect(resetDisplay(undefined, "Jan 2, 2027, 4am (America/New_York)", now)).toBe("Jan 2, 4am");
            expect(resetDisplay(undefined, "Jan 2 at 4:30pm (America/New_York)", now)).toBe("Jan 2 at 4:30pm");
        });

        it("keeps the city of a zone that is not the viewer's", () => {
            viewerIn("Europe/Paris");
            expect(resetDisplay(undefined, "Jan 2, 2027, 4am (America/New_York)", now)).toBe("Jan 2, 4am New York");
            expect(resetDisplay(undefined, "Dec 30 at 9:59pm (UTC)", now)).toBe("Dec 30 at 9:59pm UTC");
        });
    });

    it("prefers the resets_at_ms epoch-ms field over the resets_at ISO string", () => {
        const now = Date.parse("2026-07-15T08:00:00Z");
        const ms = Date.parse("2026-07-15T08:45:00Z"); // → 8:45am
        // resets_at_ms (4th arg) wins even when resets_at points elsewhere.
        expect(resetDisplay("2026-07-15T11:20:00Z", undefined, now, ms)).toBe("8:45am");
        // ...and works when resets_at is absent entirely.
        expect(resetDisplay(undefined, undefined, now, ms)).toBe("8:45am");
        // Non-finite resets_at_ms is ignored → falls back to the resets_at string.
        expect(resetDisplay("2026-07-15T08:45:00Z", undefined, now, Number.NaN)).toBe("8:45am");
        // Neither field usable → fallback string.
        expect(resetDisplay(undefined, "soon", now, Number.NaN)).toBe("soon");
    });

    it("skips a finite-but-out-of-range resets_at_ms instead of throwing on Invalid Date", () => {
        const now = Date.parse("2026-07-15T08:00:00Z");
        // Number.MAX_VALUE is finite but builds an Invalid Date → Intl.format would throw.
        // The guard skips it and falls through to the valid resets_at ISO string.
        expect(() => resetDisplay("2026-07-15T08:45:00Z", "soon", now, Number.MAX_VALUE)).not.toThrow();
        expect(resetDisplay("2026-07-15T08:45:00Z", "soon", now, Number.MAX_VALUE)).toBe("8:45am");
        // No lower-priority date candidate → textual `resets` fallback, still no throw.
        expect(resetDisplay(undefined, "soon", now, Number.MAX_VALUE)).toBe("soon");
        // An out-of-range resets_at number is likewise skipped for the fallback.
        expect(resetDisplay(Number.MAX_VALUE, "soon", now)).toBe("soon");
    });

    it("uses the same green, amber, and red usage thresholds", () => {
        expect([usageLevel(49), usageLevel(50), usageLevel(79), usageLevel(80)]).toEqual([
            "low",
            "medium",
            "medium",
            "high",
        ]);
    });

    it("normalizes finite percentages without hiding unknown values", () => {
        expect(normalizePercent(NaN)).toBeNull();
        expect(normalizePercent(Infinity)).toBeNull();
        expect(normalizePercent(-Infinity)).toBeNull();
        expect(normalizePercent(-5)).toBe(0);
        expect(normalizePercent(150)).toBe(100);
        expect(normalizePercent(42.4)).toBe(42.4);
    });

    it("returns the first worst finite limit and ignores unknown values", () => {
        expect(worstLimit([])).toBeUndefined();
        expect(worstLimit([{ label: "unknown", percent: NaN }])).toBeUndefined();

        const mixed = [
            { label: "a", percent: NaN },
            { label: "b", percent: 10 },
        ];
        expect(worstLimit(mixed)).toBe(mixed[1]);

        const tied = [
            { label: "first", percent: 80 },
            { label: "second", percent: 80 },
        ];
        expect(worstLimit(tied)).toBe(tied[0]);
    });

    it("retains fields omitted by partial status updates", () => {
        expect(
            mergeSessionStatus(
                {
                    model: "claude-fable-5",
                    context: { tokens: 100, window: 1_000, pct: 10 },
                    email: "agent@example.com",
                },
                { limits: [{ label: "Session", percent: 39, resets: "soon" }] },
            ),
        ).toEqual({
            model: "claude-fable-5",
            context: { tokens: 100, window: 1_000, pct: 10 },
            limits: [{ label: "Session", percent: 39, resets: "soon" }],
            email: "agent@example.com",
        });
    });

    it("keeps an option's value when its label is not text, and a model only when it is text", () => {
        const held = mergeSessionStatus(undefined, {
            model: "example-model",
            model_options: [{ value: "example-model", label: 5 }, null, { value: "other", label: "Other" }],
        } as unknown as SessionStatus);
        expect(held.model_options).toEqual([{ value: "example-model" }, { value: "other", label: "Other" }]);
        expect(mergeSessionStatus(held, { model: 5 } as unknown as SessionStatus).model).toBe("example-model");
    });

    it("carries extras through partial updates and lets an empty list turn them off", () => {
        const on = mergeSessionStatus(undefined, { model: "claude-fable-5", extras: ["browser"] });
        expect(mergeSessionStatus(on, { model: "another-model" }).extras).toEqual(["browser"]);
        expect(mergeSessionStatus(on, { extras: [] }).extras).toEqual([]);
        expect(mergeSessionStatus(undefined, { model: "claude-fable-5" }).extras).toBeUndefined();
    });

    it("clears extras when a complete frame from an older bridge omits them", () => {
        const on = mergeSessionStatus(undefined, { extras: ["browser"] });
        expect(mergeSessionStatus(on, { model_options: [{ value: "opus" }] }).extras).toBeUndefined();
        expect(mergeSessionStatus(on, { model_options: [] }).extras).toBeUndefined();
        expect(mergeSessionStatus(on, { model_options: [], extras: [] }).extras).toEqual([]);
        expect(mergeSessionStatus(undefined, { model_options: [], extras: ["browser"] }).extras).toEqual(["browser"]);
    });

    it("treats a malformed extras list as missing", () => {
        const on = mergeSessionStatus(undefined, { extras: ["browser"] });
        const garbled = { extras: "browser" } as unknown as SessionStatus;
        expect(mergeSessionStatus(on, garbled).extras).toEqual(["browser"]);
        const complete = { model_options: [], extras: [1] } as unknown as SessionStatus;
        expect(mergeSessionStatus(on, complete).extras).toBeUndefined();
    });

    it("carries and retains top-level vitals across partial updates", () => {
        const vitals = { cpu_pct: 34, ram_pct: 55, sampled_at_ms: 1_000 };
        // Update introduces vitals.
        expect(mergeSessionStatus({ model: "m" }, { vitals }).vitals).toEqual(vitals);
        // A later update that omits vitals retains the prior reading.
        expect(mergeSessionStatus({ vitals }, { model: "m2" }).vitals).toEqual(vitals);
    });

    it("ages and expires host-vital samples via sampled_at_ms", () => {
        const now = 1_000_000_000_000;
        // No sampled_at_ms → no age, never stale (non-host meters / older bridges).
        expect(sampleAgeMs(undefined, now)).toBeNull();
        expect(isSampleStale(undefined, now)).toBe(false);
        // Fresh sample under the threshold → not stale.
        expect(sampleAgeMs(now - 10_000, now)).toBe(10_000);
        expect(isSampleStale(now - 10_000, now)).toBe(false);
        // Exactly at the threshold is NOT yet stale (strictly-greater boundary).
        expect(isSampleStale(now - HOST_VITALS_STALE_MS, now)).toBe(false);
        expect(isSampleStale(now - HOST_VITALS_STALE_MS - 1, now)).toBe(true);
        // Future-stamped sample (clock skew) clamps to 0 age, never stale.
        expect(sampleAgeMs(now + 5_000, now)).toBe(0);
        expect(isSampleStale(now + 5_000, now)).toBe(false);
    });

    it("formats host-vital sample ages for the accessible name", () => {
        expect(formatSampleAge(30_000)).toBe("just now");
        expect(formatSampleAge(4 * 60_000)).toBe("4m ago");
        expect(formatSampleAge(2 * 60 * 60_000)).toBe("2h ago");
        expect(formatSampleAge(3 * 24 * 60 * 60_000)).toBe("3d ago");
    });

    it("puts the effort level beside the model, and nothing at all when it is unknown", () => {
        expect(modelLine("opus", "high")).toBe("opus · high");
        expect(modelLine("opus", " max ")).toBe("opus · max");
        expect(modelLine("opus", undefined)).toBe("opus");
        expect(modelLine("opus", null)).toBe("opus");
        expect(modelLine("opus", "  ")).toBe("opus");
    });

    it("keeps an omitted effort while the model stays the same and clears an explicit null", () => {
        const held = mergeSessionStatus({ model: "m" }, { effort: "high" });
        expect(held.effort).toBe("high");
        expect(mergeSessionStatus(held, { model: "m" }).effort).toBe("high");
        expect(mergeSessionStatus(held, { workdir: "/srv/app" }).effort).toBe("high");
        expect(mergeSessionStatus(held, { effort: null }).effort).toBeUndefined();
        expect(mergeSessionStatus(held, { effort: "low" }).effort).toBe("low");
    });

    it("clears effort on a model switch unless the same frame sets it", () => {
        const held = { model: "m", effort: "high" };
        expect(mergeSessionStatus(held, { model: "m2" })).toMatchObject({ model: "m2", effort: undefined });
        expect(mergeSessionStatus(held, { model: "m2", effort: "low" })).toMatchObject({ model: "m2", effort: "low" });
        expect(mergeSessionStatus(held, { model: "m2", effort: null }).effort).toBeUndefined();
    });

    it("keeps the /model and /effort offers until a frame replaces them, an empty list included", () => {
        const offers = { model_options: [{ value: "opus", label: "Opus" }], effort_levels: [{ value: "high" }] };
        const held = mergeSessionStatus({ model: "m" }, offers);
        expect(mergeSessionStatus(held, { model: "m2" })).toMatchObject(offers);
        // An empty list is the agent offering nothing (a switch to an agent without the list).
        expect(mergeSessionStatus(held, { model_options: [], effort_levels: [] })).toMatchObject({
            model_options: [],
            effort_levels: [],
        });
    });

    it("ignores a /model or /effort offer it cannot read, keeping the held list", () => {
        const held = mergeSessionStatus(undefined, { model_options: [{ value: "opus", label: "Opus" }] });
        const garbled = [{ label: "no value" }, { value: "" }] as unknown as SessionStatusOption[];
        expect(mergeSessionStatus(held, { model_options: garbled }).model_options).toEqual(held.model_options);
        const notAList = "opus" as unknown as SessionStatusOption[];
        expect(mergeSessionStatus(held, { model_options: notAList }).model_options).toEqual(held.model_options);
        // Readable entries survive, the unreadable ones are dropped.
        expect(mergeSessionStatus(held, { model_options: [{ value: "haiku" }, ...garbled] }).model_options).toEqual([
            { value: "haiku" },
        ]);
    });

    it("nudges to compact only strictly above the absolute token threshold", () => {
        expect(COMPACT_NUDGE_TOKENS).toBe(400_000);
        expect(shouldNudgeCompact(undefined)).toBe(false);
        expect(shouldNudgeCompact({ tokens: 400_000, window: 1_000_000, pct: 40 })).toBe(false);
        expect(shouldNudgeCompact({ tokens: 400_001, window: 1_000_000, pct: 40 })).toBe(true);
        // Absolute, not a fraction of the window: a nearly full small window does not nudge.
        expect(shouldNudgeCompact({ tokens: 190_000, window: 200_000, pct: 95 })).toBe(false);
        expect(compactNudgeTitle(512_300)).toBe("Large conversation (512k)");
        expect(compactNudgeTitle(1_200_000)).toBe("Large conversation (1.2m)");
    });
});
