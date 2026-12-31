/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { useContext, useEffect, useMemo, useRef, useState } from "react";
import { DeviceZone } from "../../use-minute-clock";
import { historyRows, type UsageHistory } from "./history";
import {
    allowance,
    DAY,
    dateLabel,
    dateMs,
    isoDay,
    PRICES_AS_OF,
    rangeDates,
    ranked,
    tokenDays,
    type Dates,
    type Group,
    type Range,
} from "./usage-overview";
import "./usage-overview.pcss";

export type HistoryRead =
    | { phase: "loading"; data?: UsageHistory }
    | { phase: "ok"; data: UsageHistory }
    | { phase: "error"; message: string; retry: boolean; data?: UsageHistory };

const money = (n: number) => "≈ $" + n.toLocaleString("en-US", { maximumFractionDigits: 0 });
const ranges: Range[] = ["Day", "Week", "Month", "Custom"];
const groups: Group[] = ["account", "model", "machine"];

export function UsageOverview({
    history,
    onRetry,
    loadTokens,
    now,
}: {
    history: HistoryRead;
    onRetry: () => void;
    loadTokens?: () => Promise<unknown>;
    now: number;
}): React.ReactElement {
    const zone = useContext(DeviceZone);
    const [today] = useState(now);
    const [range, setRange] = useState<Range>("Week");
    const [group, setGroup] = useState<Group>("model");
    const [custom, setCustom] = useState<Dates>(() => rangeDates("Week", today, ["", ""]));
    const [draft, setDraft] = useState<Dates | null>(null);
    const [invalid, setInvalid] = useState(false);
    const customButton = useRef<HTMLButtonElement>(null);
    const cancelButton = useRef<HTMLButtonElement>(null);
    const pickerOpen = draft !== null;
    useEffect(() => {
        if (pickerOpen) cancelButton.current?.focus();
    }, [pickerOpen]);
    const dismissPicker = () => {
        setDraft(null);
        customButton.current?.focus();
    };
    const [tokens, setTokens] = useState<ReturnType<typeof tokenDays>>([]);
    const [tokenStatus, setTokenStatus] = useState<"loading" | "ok" | "error">(loadTokens ? "loading" : "error");
    const [retry, setRetry] = useState(0);
    useEffect(() => {
        if (!loadTokens) return;
        let active = true;
        setTokenStatus("loading");
        Promise.resolve()
            .then(loadTokens)
            .then(
                (raw) => {
                    if (active) {
                        setTokens(tokenDays(raw));
                        setTokenStatus("ok");
                    }
                },
                () => {
                    if (active) setTokenStatus("error");
                },
            );
        return () => {
            active = false;
        };
    }, [loadTokens, retry]);

    const dates = rangeDates(range, today, custom);
    const [from, to] = dates;
    const data = useMemo(() => ranked(tokens, group, [from, to]), [tokens, group, from, to]);
    const bins = useMemo(() => allowance(history.data, [from, to], today), [history.data, from, to, today]);
    const weeks = useMemo(() => (history.data ? historyRows(history.data, today) : []), [history.data, today, zone]);
    const label = dateLabel(from) + (from === to ? "" : " – " + dateLabel(to));
    const incomplete = from < isoDay(today - 6 * DAY) || to > isoDay(today);
    const basis =
        "Standard API list rates (USD per million input, output, cache read and write tokens), as of " +
        PRICES_AS_OF +
        "; 5-minute Claude cache writes, no long-prompt rates. Not your subscription bill." +
        (data.unpriced ? " Some usage isn't priced (unknown model or missing token-type counts)." : "") +
        (incomplete ? " The journal may only return the last seven days." : "");
    const tag = (
        <span className="mn_UoEstimate" title={basis}>
            Estimate
        </span>
    );
    return (
        <div className="mn_Uo">
            <div className="mn_UoControls">
                <div className="mn_UoFilter">
                    <div className="mn_UoSeg" role="group" aria-label="Time range">
                        {ranges.map((r) => (
                            <button
                                key={r}
                                type="button"
                                aria-pressed={range === r}
                                ref={r === "Custom" ? customButton : undefined}
                                aria-haspopup={r === "Custom" ? "dialog" : undefined}
                                aria-expanded={r === "Custom" ? pickerOpen : undefined}
                                onClick={() => {
                                    if (r === "Custom") {
                                        setDraft(custom);
                                        setInvalid(false);
                                    } else {
                                        setRange(r);
                                        setDraft(null);
                                    }
                                }}
                            >
                                {r}
                            </button>
                        ))}
                    </div>
                    {draft && (
                        <>
                            <div className="mn_UoShade" onClick={dismissPicker} />
                            <form
                                className="mn_UoPicker"
                                role="dialog"
                                aria-label="Custom range"
                                aria-modal="true"
                                onKeyDown={(e) => {
                                    if (e.key === "Escape") {
                                        e.preventDefault();
                                        dismissPicker();
                                    }
                                    if (e.key === "Tab") {
                                        const items = Array.from(
                                            e.currentTarget.querySelectorAll<HTMLElement>("button,input"),
                                        );
                                        const edge = e.shiftKey ? items[0] : items[items.length - 1];
                                        if (document.activeElement === edge) {
                                            e.preventDefault();
                                            (e.shiftKey ? items[items.length - 1] : items[0])?.focus();
                                        }
                                    }
                                }}
                                onSubmit={(e) => {
                                    e.preventDefault();
                                    if (
                                        !draft[0] ||
                                        !draft[1] ||
                                        draft[0] > draft[1] ||
                                        dateMs(draft[1]) - dateMs(draft[0]) > 365 * DAY
                                    ) {
                                        setInvalid(true);
                                        return;
                                    }
                                    setCustom(draft);
                                    setRange("Custom");
                                    dismissPicker();
                                }}
                            >
                                <header>
                                    <b>Custom range</b>
                                    <button ref={cancelButton} type="button" onClick={dismissPicker}>
                                        Cancel
                                    </button>
                                </header>
                                <label>
                                    From
                                    <input
                                        type="date"
                                        value={draft[0]}
                                        onChange={(e) => setDraft([e.target.value, draft[1]])}
                                    />
                                </label>
                                <label>
                                    To
                                    <input
                                        type="date"
                                        value={draft[1]}
                                        onChange={(e) => setDraft([draft[0], e.target.value])}
                                    />
                                </label>
                                <button className="mn_UoApply" type="submit">
                                    Apply
                                </button>
                                <small role="alert">{invalid ? "Choose a valid range up to 366 days." : ""}</small>
                            </form>
                        </>
                    )}
                </div>
                <div className="mn_UoSeg mn_UoGroup" role="group" aria-label="Group by">
                    {groups.map((g) => (
                        <button key={g} type="button" aria-pressed={group === g} onClick={() => setGroup(g)}>
                            By {g}
                        </button>
                    ))}
                </div>
            </div>
            <div className="mn_UoTotal">
                <span className="mn_UoMoney">
                    {data.cost === null ? "Estimate unavailable" : money(data.cost) + " at API prices"} · {label}
                </span>
                {tag}
            </div>
            <article className="mn_UoCard">
                <header>
                    <b>All accounts</b>
                </header>
                <section className="mn_UoAllow">
                    <header>
                        <b>Allowance</b>
                        {bins.some((b) => b.used === null || b.partial) && <small>Partial data</small>}
                    </header>
                    {history.phase === "loading" && !history.data && <small>Loading usage history…</small>}
                    {history.phase === "error" && (
                        <small role="alert">
                            {history.message}
                            {history.retry && (
                                <>
                                    {" "}
                                    <button type="button" onClick={onRetry}>
                                        Try again
                                    </button>
                                </>
                            )}
                        </small>
                    )}
                    <div
                        className="mn_UoChart"
                        title="Mean headline weekly allowance used across accounts, using the latest observation per UTC day. Carried values are last known within the same window; no reading means unknown. Accounts weighted equally."
                    >
                        {bins.map((b) => (
                            <div className="mn_UoPeriod" key={b.day}>
                                <div
                                    className={
                                        "mn_UoColumn" +
                                        (b.used === null ? " mn_UoUnknown" : b.partial ? " mn_UoPartial" : "") +
                                        (b.carried ? " mn_UoCarried" : "")
                                    }
                                    role="img"
                                    aria-label={
                                        dateLabel(b.day) +
                                        (b.day === b.end ? "" : " – " + dateLabel(b.end)) +
                                        ": " +
                                        (b.used === null
                                            ? "No reading"
                                            : b.used +
                                              "% used, " +
                                              (100 - b.used) +
                                              "% unused" +
                                              (b.partial ? ", partial data" : "") +
                                              (b.carried ? ", carried from earlier reading" : ""))
                                    }
                                >
                                    {b.used !== null && <i style={{ height: b.used + "%" }} />}
                                </div>
                                <strong>{b.used === null ? "—" : b.used + "%"}</strong>
                                <small
                                    title={b.day === b.end ? undefined : dateLabel(b.day) + " – " + dateLabel(b.end)}
                                >
                                    {dateLabel(b.day)}
                                </small>
                            </div>
                        ))}
                    </div>
                    <div className="mn_UoLegend">
                        <span>
                            <i className="mn_UoUsed" />
                            Used
                        </span>
                        <span>
                            <i className="mn_UoUnused" />
                            Unused
                        </span>
                        <span>
                            <i className="mn_UoUnknown" />
                            No reading (—)
                        </span>
                        {bins.some((b) => b.carried) && (
                            <span>
                                <i className="mn_UoUsed mn_UoCarried" />
                                Carried
                            </span>
                        )}
                    </div>
                </section>
                <section className="mn_UoBreak">
                    <header>
                        <b>By {group}</b>
                        <small title="Share of recorded tokens, including cached tokens">Share of used · {tag}</small>
                    </header>
                    {tokenStatus === "loading" && <small role="status">Loading token usage…</small>}
                    {tokenStatus === "error" && (
                        <small role="status">
                            Token usage unavailable
                            {loadTokens && (
                                <>
                                    {" "}
                                    ·{" "}
                                    <button type="button" onClick={() => setRetry((n) => n + 1)}>
                                        Try again
                                    </button>
                                </>
                            )}
                        </small>
                    )}
                    {tokenStatus === "ok" && !data.rows.length && (
                        <small role="status">No usage recorded in this range</small>
                    )}
                    {incomplete && <small>Only available token history is included.</small>}
                    {data.unpriced && <small>Usage with an unknown price or token split is not in the estimate.</small>}
                    <div className="mn_UoRows">
                        {data.rows.map((row) => (
                            <div className="mn_UoRow" key={row.name}>
                                <span title={row.name}>{row.name}</span>
                                <div className="mn_UoTrack">
                                    <i style={{ width: row.share + "%" }} />
                                </div>
                                <strong>{Math.round(row.share)}%</strong>
                                <strong className="mn_UoMoney">
                                    {row.cost === null ? "Unknown" : money(row.cost) + (row.unpriced ? "+" : "")}
                                </strong>
                            </div>
                        ))}
                    </div>
                </section>
            </article>
            {weeks.length > 0 && (
                <section className="mn_UoWeekly" aria-label="Weekly allowance history">
                    <header>
                        <b>Weekly allowance history</b>
                        <small>Last 12 weeks · unused at reset</small>
                    </header>
                    {weeks.map((row) => (
                        <article key={row.key} className="mn_UoWeekRow">
                            <header>
                                <b>{row.title}</b>
                                {row.average !== null && <small>Average waste {row.average}%</small>}
                            </header>
                            <small>{row.sub}</small>
                            <div className="mn_UoWeekChart">
                                {row.bars.map((bar) => (
                                    <div className="mn_UoWeekPeriod" key={bar.key}>
                                        <div
                                            className={
                                                "mn_UoWeekColumn" +
                                                (bar.unused === null
                                                    ? " mn_UoUnknown"
                                                    : bar.uncertain || bar.current
                                                      ? " mn_UoPartial"
                                                      : "")
                                            }
                                            role="img"
                                            aria-label={bar.title}
                                            title={bar.title}
                                        >
                                            {bar.unused !== null && <i style={{ height: 100 - bar.unused + "%" }} />}
                                        </div>
                                        <small>
                                            {bar.current ? "Now" : (bar.axis ?? "\u00a0")}
                                            {bar.endedEarly && (
                                                <>
                                                    <br />
                                                    Ended early
                                                </>
                                            )}
                                        </small>
                                    </div>
                                ))}
                            </div>
                        </article>
                    ))}
                    <small>Dashed: unknown or partial data · filled: used allowance</small>
                </section>
            )}
        </div>
    );
}
