/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The Boxes screen's Usage history tab: per account and weekly meter, the share of the allowance
 * left unused when each of the last twelve weeks reset (bars, oldest first), the week in progress
 * as an outlined bar, and the average. Presentational: rows come from history.ts.
 */

import React from "react";

import { PillButton } from "../primitives/primitives";
import { barsLabel, type HistoryRow } from "./history";

export type HistoryState =
    | { phase: "loading"; rows?: HistoryRow[] }
    | { phase: "ok"; rows: HistoryRow[] }
    | { phase: "error"; message: string; retry: boolean; rows?: HistoryRow[] };

function HistoryChart({ row }: { row: HistoryRow }): React.ReactElement {
    return (
        <div className="mn_BxHist_chart">
            <div className="mn_BxHist_bars" role="img" aria-label={barsLabel(row)}>
                {row.bars.map((bar) => (
                    <span
                        key={bar.key}
                        className={`mn_BxHist_bar${bar.current ? " mn_BxHist_bar_now" : ""}${bar.unused === null ? " mn_BxHist_bar_none" : ""}`}
                        title={bar.title}
                    >
                        {bar.unused !== null ? <i style={{ height: `${bar.unused}%` }} /> : null}
                    </span>
                ))}
            </div>
            <div className="mn_BxHist_axis" aria-hidden="true">
                {row.bars.map((bar) => (
                    <span key={bar.key}>{bar.current ? "now" : (bar.axis ?? "")}</span>
                ))}
            </div>
        </div>
    );
}

export function UsageHistory({ state, onRetry }: { state: HistoryState; onRetry: () => void }): React.ReactElement {
    const rows = state.rows;
    return (
        <div className="mn_BxHist" data-history={state.phase}>
            <p className="mn_BxNote">
                <b>Unused</b> is the share of the weekly allowance still left when the week reset, so the part that went
                to waste. Boxes on one login count as one account.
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
                            <div className="mn_BxHist_avg">
                                <b>{row.average === null ? "—" : `${row.average}%`}</b>
                                <small className="mn_BxSub">average unused</small>
                            </div>
                        </li>
                    ))}
                </ul>
            ) : null}
        </div>
    );
}
