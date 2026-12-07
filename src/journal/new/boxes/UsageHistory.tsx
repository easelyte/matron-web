/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The Boxes screen's Usage history tab: per account and weekly meter, the share of the allowance
 * left unused when each of the last twelve weeks reset (bars, oldest first), the week in progress
 * (an outlined bar of the share used so far, with a line at the share of the week gone by: a
 * different measure, so it is drawn differently), and the average over finished weeks. On a dated
 * axis a finished week with no reading is a gap (a dashed stub on the baseline), and a week whose
 * last reading came long before its reset is hatched. A meter that is not waste (a per-model week)
 * shows its bars but no average. Presentational: rows come from history.ts.
 */

import React from "react";
import { createPortal } from "react-dom";
import { useFocusTrap } from "../../use-focus-trap";

import { PillButton } from "../primitives/primitives";
import { barsLabel, allowancePeriods, type UsageHistory as HistoryData, type HistoryRow } from "./history";

import {
    breakdown,
    dateLabel,
    rangeFor,
    validRange,
    type Group,
    type Period,
    type Range,
    type TokenData,
} from "./tokens";
import { money, PRICES, PRICES_TAKEN, PRICE_SOURCE } from "./prices";

export type HistoryState =
    | { phase: "loading"; rows?: HistoryRow[] }
    | { phase: "ok"; rows: HistoryRow[] }
    | { phase: "error"; message: string; retry: boolean; rows?: HistoryRow[] };

function barClass(bar: HistoryRow["bars"][number]): string {
    return [
        "mn_BxHist_bar",
        bar.current ? "mn_BxHist_bar_now" : null,
        bar.unused === null ? "mn_BxHist_bar_none" : null,
        bar.gap ? "mn_BxHist_bar_gap" : null,
        bar.uncertain ? "mn_BxHist_bar_uncertain" : null,
    ]
        .filter(Boolean)
        .join(" ");
}

function HistoryChart({ row }: { row: HistoryRow }): React.ReactElement {
    return (
        <div className="mn_BxHist_chart">
            <div className="mn_BxHist_bars" role="img" aria-label={barsLabel(row)}>
                {row.bars.map((bar) => (
                    <span key={bar.key} className={barClass(bar)} title={bar.title}>
                        {bar.current ? (
                            <>
                                {bar.used != null ? <i style={{ height: `${bar.used}%` }} /> : null}
                                {bar.used != null && bar.elapsed != null ? (
                                    <b className="mn_BxHist_elapsed" style={{ bottom: `${bar.elapsed}%` }} />
                                ) : null}
                            </>
                        ) : bar.unused !== null ? (
                            <i style={{ height: `${bar.unused}%` }} />
                        ) : bar.gap ? (
                            <s />
                        ) : null}
                    </span>
                ))}
            </div>
            <div className="mn_BxHist_axis" aria-hidden="true">
                {row.bars.map((bar) => (
                    <span key={bar.key} className={bar.current ? "mn_BxHist_axis_now" : undefined}>
                        {bar.current ? "so far" : (bar.axis ?? "")}
                    </span>
                ))}
            </div>
        </div>
    );
}

/** The legend's lines for marks the rows actually show (a journal that dates no week shows none). */
function noteExtras(rows: HistoryRow[] | undefined): string {
    const bars = (rows ?? []).flatMap((row) => row.bars);
    return [
        bars.some((bar) => bar.gap) ? " A dashed stub is a week with no reading." : "",
        bars.some((bar) => bar.uncertain)
            ? " A hatched bar is a week whose last reading came more than 12 hours before its reset, so it may have used more."
            : "",
        rows?.some((row) => !row.waste)
            ? " A per-model week is spent from the all-models allowance, so what it leaves is not counted as waste."
            : "",
    ].join("");
}

export function UsageHistory({ state, onRetry }: { state: HistoryState; onRetry: () => void }): React.ReactElement {
    const rows = state.rows;
    return (
        <div className="mn_BxHist" data-history={state.phase}>
            <p className="mn_BxNote">
                <b>Unused</b> is the share of the weekly allowance still left when the week reset, so the part that went
                to waste. Boxes on one login count as one account. The average covers finished weeks only. The last bar
                is the week in progress: its outline is the share used so far, its line how much of the week has gone
                by.{noteExtras(rows)}
            </p>
            {state.phase === "loading" && !rows ? <p className="mn_BxNote">Loading usage history…</p> : null}
            {state.phase === "error" ? (
                <p className="mn_BxNote mn_BxNote_error" role="alert">
                    {state.message}
                    {state.retry ? (
                        <>
                            {" "}
                            <PillButton variant="outline" onClick={onRetry}>
                                Try again
                            </PillButton>
                        </>
                    ) : null}
                </p>
            ) : null}
            {state.phase === "ok" && state.rows.length === 0 ? (
                <p className="mn_BxNote">No weekly usage recorded yet. It builds up as boxes report.</p>
            ) : null}
            {rows?.length ? (
                <ul className="mn_BxHist_rows" aria-label="Usage history" aria-busy={state.phase === "loading"}>
                    {rows.map((row) => (
                        <li key={row.key} className={`mn_BxHist_row mn_BxHist_${row.level}`}>
                            <div className="mn_BxHist_name">
                                <span className="mn_BxHist_title" title={row.title}>
                                    {row.title}
                                </span>
                                <small className="mn_BxSub">{row.sub}</small>
                            </div>
                            <HistoryChart row={row} />
                            {row.waste ? (
                                <div className="mn_BxHist_avg">
                                    <b>{row.average === null ? "—" : `${row.average}%`}</b>
                                    <small className="mn_BxSub">average unused</small>
                                    {row.level === "high" ? (
                                        <small className="mn_BxHist_waste">High waste</small>
                                    ) : null}
                                </div>
                            ) : (
                                <div className="mn_BxHist_avg mn_BxHist_avg_none">
                                    <b>—</b>
                                    <small
                                        className="mn_BxSub"
                                        title="Spent from the all-models week, so what it leaves is not waste"
                                    >
                                        not counted as waste
                                    </small>
                                </div>
                            )}
                        </li>
                    ))}
                </ul>
            ) : null}
        </div>
    );
}

function EstimateTag({ partial }: { partial: boolean }) {
    const [open, setOpen] = React.useState(false);
    const basis = `${PRICE_SOURCE} · ${PRICES_TAKEN}. USD per million tokens (input / output / cache read / cache write).${partial ? " Total of priced models only." : ""}`;
    return (
        <span className="mn_UestimateWrap">
            <button
                type="button"
                className="mn_Uestimate"
                title={basis}
                aria-expanded={open}
                onClick={() => setOpen(!open)}
            >
                Estimate
            </button>
            {open && (
                <span className="mn_Ubasis" role="tooltip">
                    {basis}
                    {Object.entries(PRICES).map(([name, p]) => (
                        <span key={name}>
                            {name}: {p.input} / {p.output} / {p.cacheRead} / {p.cacheWrite}
                        </span>
                    ))}
                </span>
            )}
        </span>
    );
}

function CustomRangePicker({
    draft,
    onChange,
    anchor,
    onClose,
    onApply,
}: {
    draft: Range;
    onChange: (range: Range) => void;
    anchor: HTMLElement | null;
    onClose: () => void;
    onApply: () => void;
}) {
    const ref = React.useRef<HTMLElement>(null);
    useFocusTrap(ref);
    const position = React.useCallback(() => {
        const el = ref.current;
        if (!el || !anchor) return;
        const r = anchor.getBoundingClientRect();
        el.style.setProperty(
            "--mn-usage-picker-left",
            Math.max(0, Math.min(r.left, window.innerWidth - el.offsetWidth)) + "px",
        );
        el.style.setProperty(
            "--mn-usage-picker-top",
            Math.max(0, r.bottom + el.offsetHeight <= window.innerHeight ? r.bottom : r.top - el.offsetHeight) + "px",
        );
    }, [anchor]);
    React.useLayoutEffect(() => {
        position();
        window.addEventListener("resize", position);
        return () => window.removeEventListener("resize", position);
    }, [position, draft]);
    return createPortal(
        <div data-look="new" className="mn_UpickerPortal">
            <div className="mn_Ushade" onClick={onClose} />
            <section
                ref={ref}
                className="mn_Upicker"
                role="dialog"
                aria-modal="true"
                aria-label="Custom range"
                onKeyDown={(e) => {
                    if (e.key === "Escape") {
                        e.stopPropagation();
                        onClose();
                    }
                }}
            >
                <header>
                    <b>Custom range</b>
                    <button type="button" onClick={onClose}>
                        Cancel
                    </button>
                </header>
                <label>
                    From
                    <input
                        type="date"
                        value={draft.from}
                        onChange={(e) => onChange({ ...draft, from: e.target.value })}
                    />
                </label>
                <label>
                    To
                    <input type="date" value={draft.to} onChange={(e) => onChange({ ...draft, to: e.target.value })} />
                </label>
                <button type="button" className="mn_Uapply" disabled={!validRange(draft)} onClick={onApply}>
                    Apply
                </button>
                {!validRange(draft) && <small role="alert">Choose a valid range up to 92 days.</small>}
            </section>
        </div>,
        document.body,
    );
}

export function UsageOverview({
    state,
    historyData,
    loadTokens,
    now,
    onRetry,
}: {
    state: HistoryState;
    historyData?: HistoryData;
    loadTokens: (range: Range) => Promise<TokenData>;
    now: number;
    onRetry: () => void;
}) {
    const [period, setPeriod] = React.useState<Period>("Week");
    const [range, setRange] = React.useState(() => rangeFor("Week", now));
    const [group, setGroup] = React.useState<Group>("model");
    const [draft, setDraft] = React.useState<Range | null>(null);
    const filterRef = React.useRef<HTMLDivElement>(null);
    const [data, setData] = React.useState<TokenData | null>(null);
    const [error, setError] = React.useState(false);
    const [loading, setLoading] = React.useState(true);
    const [retry, setRetry] = React.useState(0);
    React.useEffect(() => {
        let active = true;
        setLoading(true);
        setError(false);
        loadTokens(range).then(
            (value) => {
                if (!active) return;
                setData(value);
                setLoading(false);
                if (value.legacy) {
                    setGroup((g) => (g === "account" ? "model" : g));
                    if (period === "Month" || period === "Custom") {
                        setPeriod("Week");
                        setRange(rangeFor("Week", now));
                    }
                }
            },
            () => {
                if (active) {
                    setError(true);
                    setLoading(false);
                }
            },
        );
        return () => {
            active = false;
        };
        // Range is captured on user action, never on the page clock's ticks.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [loadTokens, range, retry]);
    const legacy = data?.legacy === true;
    const result = !loading && !error && data ? breakdown(data, range, group) : null;
    const label = dateLabel(range.from) + (range.from === range.to ? "" : " – " + dateLabel(range.to));
    const bins = allowancePeriods(historyData, range, now);
    function select(p: Period) {
        if (p === "Custom") {
            setDraft(range);
            return;
        }
        setDraft(null);
        setPeriod(p);
        const next = rangeFor(p, now);
        if (next.from !== range.from || next.to !== range.to) setRange(next);
    }
    return (
        <div className="mn_Uoverview">
            <div className="mn_Ucontrols">
                <div className="mn_Ufilter" ref={filterRef}>
                    <div className="mn_Useg" role="group" aria-label="Time range">
                        {(["Day", "Week", "Month", "Custom"] as const).map((p) => (
                            <button
                                key={p}
                                type="button"
                                aria-pressed={p === period}
                                aria-haspopup={p === "Custom" ? "dialog" : undefined}
                                aria-expanded={p === "Custom" ? !!draft : undefined}
                                disabled={(!data || legacy) && (p === "Month" || p === "Custom")}
                                title={
                                    legacy && (p === "Month" || p === "Custom") ? "Needs a newer journal" : undefined
                                }
                                onClick={() => select(p)}
                            >
                                {p}
                            </button>
                        ))}
                    </div>
                    {draft && (
                        <CustomRangePicker
                            draft={draft}
                            onChange={setDraft}
                            anchor={filterRef.current}
                            onClose={() => setDraft(null)}
                            onApply={() => {
                                setPeriod("Custom");
                                if (draft.from !== range.from || draft.to !== range.to) setRange(draft);
                                setDraft(null);
                            }}
                        />
                    )}
                </div>
                <div className="mn_Useg" role="group" aria-label="Group by">
                    {(["account", "model", "machine"] as const).map((g) => (
                        <button
                            key={g}
                            type="button"
                            aria-pressed={group === g}
                            disabled={(!data || legacy) && g === "account"}
                            title={legacy && g === "account" ? "Needs a newer journal" : undefined}
                            onClick={() => setGroup(g)}
                        >
                            By {g}
                        </button>
                    ))}
                </div>
            </div>
            {legacy && <small className="mn_BxSub">Month, Custom and By account: Needs a newer journal</small>}
            {result?.total != null && (
                <div className="mn_Utotal">
                    <span>
                        {money(result.total)} at API prices · {label}
                    </span>
                    <EstimateTag partial={result.partial} />
                </div>
            )}
            <article className="mn_Ucard">
                <header>
                    <b>All accounts</b>
                </header>
                {state.phase === "error" && (
                    <small role="alert">
                        {state.message}{" "}
                        {state.retry && (
                            <button type="button" onClick={onRetry}>
                                Try again
                            </button>
                        )}
                    </small>
                )}
                {bins.length > 0 && (
                    <section className="mn_Uallow">
                        <header>
                            <b>Allowance</b>
                            <small title="Average percentage across reporting accounts, at weekly resets and so far.">
                                {bins.some((b) => b.partial) ? "Partial data · " : ""}Weekly readings
                            </small>
                        </header>
                        <div className="mn_Uchart">
                            {bins.map((b, i) => (
                                <div className="mn_Uperiod" key={i}>
                                    <div
                                        className={
                                            "mn_Ubar" + (b.used === null ? " unknown" : b.partial ? " partial" : "")
                                        }
                                        role="img"
                                        aria-label={
                                            b.used === null
                                                ? "Unknown"
                                                : `${b.used}% used, ${100 - b.used}% unused${b.partial ? ", partial data" : ""}`
                                        }
                                    >
                                        {b.used !== null && <i style={{ height: b.used + "%" }} />}
                                    </div>
                                    <strong>{b.used === null ? "—" : b.used + "%"}</strong>
                                    <small>{b.label}</small>
                                </div>
                            ))}
                        </div>
                        <div className="mn_Ulegend">
                            <span>
                                <i />
                                Used
                            </span>
                            <span>
                                <i />
                                Unused
                            </span>
                            <span>
                                <i />
                                Unknown
                            </span>
                        </div>
                    </section>
                )}
                {loading ? (
                    <p role="status">Loading usage…</p>
                ) : error ? (
                    <p role="alert">
                        Couldn't load usage.{" "}
                        <button type="button" onClick={() => setRetry((n) => n + 1)}>
                            Try again
                        </button>
                    </p>
                ) : !result?.rows.length ? (
                    <p className="mn_Uempty" role="status">
                        No usage recorded
                    </p>
                ) : (
                    <section className="mn_Ubreak">
                        <header>
                            <b>By {group}</b>
                            <small>
                                Share of used{" "}
                                {result.total !== null && (
                                    <>
                                        {" "}
                                        · <EstimateTag partial={result.partial} />
                                    </>
                                )}
                            </small>
                        </header>
                        {result.rows.map((r, i) => (
                            <div className="mn_Urow" key={r.name}>
                                <span className="mn_Uname" title={r.name}>
                                    {r.name}
                                    <small>{r.tokens.toLocaleString("en-US")} tokens</small>
                                </span>
                                <span className="mn_Ustack">
                                    <i style={{ width: r.share + "%" }} data-color={i % 3} />
                                </span>
                                <strong>{Math.round(r.share)}%</strong>
                                {!legacy && (
                                    <strong className="mn_Umoney">{r.cost !== null ? money(r.cost) : ""}</strong>
                                )}
                            </div>
                        ))}
                    </section>
                )}
            </article>
        </div>
    );
}
