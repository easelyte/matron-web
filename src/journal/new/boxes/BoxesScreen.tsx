/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The Boxes screen in the new look: a table of the account's agent boxes (state, sessions, default
 * for new sessions, CPU / RAM / Disk, weekly usage per account) and, on a box's name, its detail
 * with three ring gauges. Presentational: rows come from model.ts, the mount (BoxesMount) feeds
 * them. Wide containers get the table; under 960px Sessions and Default fold into the Box cell;
 * a narrow container gets two-line rows with a meter grid instead.
 */

import React, { useEffect, useRef, useState } from "react";

import { lookAttribute } from "../../look";
import { BoxChip, StatusPill } from "../primitives/primitives";
import { type BoxRow, type UsageGroup, foldText, gaugeLabel, gaugeSub, levelOf, VITAL_LABEL } from "./model";
import "./boxes.pcss";

export interface BoxesScreenProps {
    rows: BoxRow[];
    /** Shown instead of the rows: loading, a load failure, or no boxes. */
    notice?: { text: string; tone?: "quiet" | "error" };
    /** Open this box's detail first (fixtures, tests). */
    initialSelectedId?: number | null;
}

type Vital = "cpu" | "ram" | "disk";

function levelClass(percent: number | null): string {
    return percent === null ? "na" : levelOf(percent);
}

function percentText(percent: number | null): string {
    return percent === null ? "—" : `${percent}%`;
}

/* ---------- Meters ---------- */

/** One label / bar / percent row inside a meter grid (Vitals and Usage share the columns). */
function MeterRow({ label, percent }: { label: string; percent: number | null }): React.ReactElement {
    return (
        <div className={`mn_BxMeter mn_BxLevel_${levelClass(percent)}`}>
            <span className="mn_BxMeter_label">{label}</span>
            <Bar label={label} percent={percent} />
            <span className="mn_BxMeter_pct">{percentText(percent)}</span>
        </div>
    );
}

function Bar({ label, percent }: { label: string; percent: number | null }): React.ReactElement {
    return (
        <span
            className="mn_BxBar"
            role="meter"
            aria-label={label}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent ?? undefined}
            aria-valuetext={percent === null ? "not available" : `${percent}%`}
        >
            <span className="mn_BxBar_fill" style={{ width: `${percent ?? 0}%` }} />
        </span>
    );
}

function VitalsMeters({ row }: { row: BoxRow }): React.ReactElement {
    return (
        <div className="mn_BxMeters">
            <MeterRow label="CPU" percent={row.cpu} />
            <MeterRow label="RAM" percent={row.ram} />
            <MeterRow label="Disk" percent={row.disk?.usedPercent ?? null} />
        </div>
    );
}

function UsageGroups({ groups }: { groups: UsageGroup[] }): React.ReactElement {
    if (!groups.length) return <span className="mn_BxNa">—</span>;
    return (
        <div className="mn_BxUsage">
            {groups.map((group) => (
                <div key={group.account} className="mn_BxAccount">
                    <div className="mn_BxAccount_label">{group.label}</div>
                    <div className="mn_BxMeters">
                        {group.meters.map((meter) => (
                            <MeterRow key={meter.key} label={meter.label} percent={meter.percent} />
                        ))}
                    </div>
                </div>
            ))}
        </div>
    );
}

/* ---------- Box name ---------- */

function BoxLink({ row, onOpen }: { row: BoxRow; onOpen: (id: number) => void }): React.ReactElement {
    return (
        <button
            type="button"
            className={`mn_BxLink mn_BxLink_${row.state}`}
            onClick={() => onOpen(row.id)}
            data-box={row.id}
        >
            <BoxChip name={row.name} tone={row.state === "online" ? "done" : "working"} />
        </button>
    );
}

function NearLimit({ row }: { row: BoxRow }): React.ReactElement | null {
    return row.nearLimit ? (
        <StatusPill tone="failed" icon={false}>
            Near limit
        </StatusPill>
    ) : null;
}

function stateLine(row: BoxRow): string {
    return [row.stateText, row.disk ? `${row.disk.free} free` : null].filter(Boolean).join(" · ");
}

/* ---------- List: table ---------- */

function BoxesTable({ rows, onOpen }: { rows: BoxRow[]; onOpen: (id: number) => void }): React.ReactElement {
    return (
        <table className="mn_BxTable">
            <thead>
                <tr>
                    <th scope="col">Box</th>
                    <th scope="col" className="mn_BxCol_fold">
                        Sessions
                    </th>
                    <th scope="col" className="mn_BxCol_fold">
                        Default
                    </th>
                    <th scope="col">Vitals</th>
                    <th scope="col">Usage</th>
                </tr>
            </thead>
            <tbody>
                {rows.map((row) => {
                    const fold = foldText(row);
                    return (
                        <tr key={row.id} data-box-row={row.id}>
                            <th scope="row" className="mn_BxCell_box">
                                <div className="mn_BxCell_head">
                                    <BoxLink row={row} onOpen={onOpen} />
                                    <NearLimit row={row} />
                                </div>
                                <div className="mn_BxSub">{stateLine(row)}</div>
                                {fold ? <div className="mn_BxSub mn_BxFold">{fold}</div> : null}
                            </th>
                            <td className="mn_BxCol_fold">{row.sessionsText}</td>
                            <td className="mn_BxCol_fold">{row.defaultText ?? "—"}</td>
                            <td>{row.reported ? <VitalsMeters row={row} /> : <span className="mn_BxNa">—</span>}</td>
                            <td>
                                <UsageGroups groups={row.usage} />
                            </td>
                        </tr>
                    );
                })}
            </tbody>
        </table>
    );
}

/* ---------- List: narrow rows ---------- */

function Cell({ label, percent }: { label: string; percent: number | null }): React.ReactElement {
    return (
        <div className={`mn_BxCellMeter mn_BxLevel_${levelClass(percent)}`}>
            <div className="mn_BxCellMeter_head">
                <span>{label}</span>
                <b>{percentText(percent)}</b>
            </div>
            <Bar label={label} percent={percent} />
        </div>
    );
}

function PhoneRow({ row, onOpen }: { row: BoxRow; onOpen: (id: number) => void }): React.ReactElement {
    const short =
        row.state === "online" ? row.stateText.replace(/^Online · as of /, "").replace(/^Online$/, "") : row.stateText;
    const right = [row.live ? `${row.live} live` : null, row.disk ? `${row.disk.free} free` : null]
        .filter(Boolean)
        .join(" · ");
    const up = row.state === "online";
    return (
        <li className="mn_BxPhoneRow" data-box-row={row.id}>
            <div className="mn_BxPhoneRow_line">
                <BoxLink row={row} onOpen={onOpen} />
                <NearLimit row={row} />
                {short ? <span className="mn_BxSub">· {short}</span> : null}
                <span className="mn_BxSpacer" />
                {right ? <span className="mn_BxSub">{right}</span> : null}
            </div>
            {row.reported ? (
                <div className="mn_BxGrid">
                    {row.usage.map((group) => (
                        <React.Fragment key={group.account}>
                            <span className="mn_BxGrid_key">{group.label}</span>
                            {[0, 1, 2].map((i) => {
                                const meter = group.meters[i];
                                return meter ? (
                                    <Cell key={meter.key} label={meter.label} percent={meter.percent} />
                                ) : (
                                    <span key={i} />
                                );
                            })}
                        </React.Fragment>
                    ))}
                    <span className="mn_BxGrid_key">Box</span>
                    {up ? (
                        <>
                            <Cell label="CPU" percent={row.cpu} />
                            <Cell label="RAM" percent={row.ram} />
                        </>
                    ) : (
                        <>
                            <span />
                            <span />
                        </>
                    )}
                    <Cell label="Disk" percent={row.disk?.usedPercent ?? null} />
                </div>
            ) : null}
        </li>
    );
}

/* ---------- Detail ---------- */

const RADIUS = 40;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

/** A full ring from 12 o'clock, clockwise; no fill and "—" when the value is unknown. */
export function Gauge({
    kind,
    percent,
    sub,
}: {
    kind: Vital;
    percent: number | null;
    sub: string;
}): React.ReactElement {
    const dash = percent === null ? 0 : (CIRCUMFERENCE * percent) / 100;
    return (
        <div
            className={`mn_BxGauge mn_BxLevel_${levelClass(percent)}`}
            role="img"
            aria-label={gaugeLabel(kind, percent)}
            data-gauge={kind}
        >
            <div className="mn_BxGauge_ring">
                <svg viewBox="0 0 100 100" fill="none" aria-hidden="true">
                    <circle className="mn_BxGauge_track" cx="50" cy="50" r={RADIUS} strokeWidth={9} />
                    {percent !== null ? (
                        <circle
                            className="mn_BxGauge_fill"
                            cx="50"
                            cy="50"
                            r={RADIUS}
                            strokeWidth={9}
                            strokeLinecap="round"
                            strokeDasharray={`${dash} ${CIRCUMFERENCE}`}
                            transform="rotate(-90 50 50)"
                        />
                    ) : null}
                </svg>
                <b>{percentText(percent)}</b>
            </div>
            <div className="mn_BxGauge_label">{VITAL_LABEL[kind]}</div>
            <small>{sub}</small>
        </div>
    );
}

function BoxDetail({ row, onBack }: { row: BoxRow; onBack: () => void }): React.ReactElement {
    const back = useRef<HTMLButtonElement>(null);
    useEffect(() => back.current?.focus(), []);
    const disk = row.disk?.usedPercent ?? null;
    return (
        <div className="mn_BxDetail" data-box-detail={row.id}>
            <div className="mn_BxNav">
                <button ref={back} type="button" className="mn_BxBack" onClick={onBack}>
                    ‹ Boxes
                </button>
                <h3 className="mn_BxDetail_name">
                    <BoxChip name={row.name} tone={row.state === "online" ? "done" : "working"} />
                </h3>
            </div>

            <section className="mn_BxSection" aria-label="Vitals">
                <h4 className="mn_BxSection_title">Vitals</h4>
                <div className="mn_BxGauges">
                    <Gauge kind="cpu" percent={row.cpu} sub={gaugeSub("cpu", row)} />
                    <Gauge kind="ram" percent={row.ram} sub={gaugeSub("ram", row)} />
                    <Gauge kind="disk" percent={disk} sub={gaugeSub("disk", row)} />
                </div>
                {row.state === "online" && row.reported && !row.reportsVitals ? (
                    <p className="mn_BxNote">
                        This box does not report CPU and RAM. Its bridge predates host vitals; they show up after it is
                        updated.
                    </p>
                ) : row.state === "asleep" ? (
                    <p className="mn_BxNote">
                        CPU and RAM show while the box is online. Disk shows the last reported value.
                    </p>
                ) : !row.reported ? (
                    <p className="mn_BxNote">No box report. Only a Matron bridge sends one.</p>
                ) : null}
            </section>

            <section className="mn_BxSection" aria-label="Details">
                <h4 className="mn_BxSection_title">Details</h4>
                <dl className="mn_BxRows">
                    <div className="mn_BxRow">
                        <dt>State</dt>
                        <dd>
                            <span className={`mn_BxDot mn_BxDot_${row.state}`} aria-hidden="true" />
                            {row.stateText}
                        </dd>
                    </div>
                    <div className="mn_BxRow">
                        <dt>Live sessions</dt>
                        <dd>{row.sessionsText}</dd>
                    </div>
                    <div className="mn_BxRow">
                        <dt>Default for new sessions</dt>
                        <dd>{row.defaultText ?? "—"}</dd>
                    </div>
                    <div className="mn_BxRow">
                        <dt>Disk</dt>
                        <dd>{row.disk ? `${row.disk.free} free of ${row.disk.total}` : "—"}</dd>
                    </div>
                    {row.state === "online" ? (
                        <div className="mn_BxRow mn_BxRow_usage">
                            <dt>Account usage</dt>
                            <dd>
                                <UsageGroups groups={row.usage} />
                            </dd>
                        </div>
                    ) : null}
                </dl>
            </section>
        </div>
    );
}

/* ---------- Screen ---------- */

export function BoxesScreen({ rows, notice, initialSelectedId = null }: BoxesScreenProps): React.ReactElement {
    const [selectedId, setSelectedId] = useState<number | null>(initialSelectedId);
    const selected = selectedId === null ? undefined : rows.find((row) => row.id === selectedId);
    // Back to the list returns focus to the box it left from.
    const returnTo = useRef<number | null>(null);
    const listRef = useRef<HTMLDivElement>(null);
    useEffect(() => {
        if (selected || returnTo.current === null) return;
        const id = returnTo.current;
        returnTo.current = null;
        const links = listRef.current?.querySelectorAll<HTMLButtonElement>(`[data-box="${id}"]`) ?? [];
        // The table and the narrow list are both in the DOM; focus the one on screen.
        for (const link of links) {
            if (link.offsetParent !== null || links.length === 1) {
                link.focus();
                break;
            }
        }
    }, [selected]);

    const back = (): void => {
        returnTo.current = selectedId;
        setSelectedId(null);
    };

    return (
        <section {...lookAttribute("new")} className="mn_BoxesHost" aria-labelledby="mn-boxes-title" data-spec="boxes">
            <div className="mn_Boxes">
                <h2 className="mn_Boxes_title" id="mn-boxes-title">
                    <span>Boxes</span>
                    {rows.length ? (
                        <span className="mn_Boxes_count">
                            {rows.length} {rows.length === 1 ? "box" : "boxes"}
                        </span>
                    ) : null}
                </h2>
                {notice ? (
                    <p
                        className={`mn_BxNote mn_BxNote_${notice.tone ?? "quiet"}`}
                        role={notice.tone === "error" ? "alert" : undefined}
                    >
                        {notice.text}
                    </p>
                ) : null}
                {selected ? (
                    <BoxDetail key={selected.id} row={selected} onBack={back} />
                ) : rows.length ? (
                    <div className="mn_BxList" ref={listRef}>
                        <BoxesTable rows={rows} onOpen={setSelectedId} />
                        <ul className="mn_BxPhone" aria-label="Boxes">
                            {rows.map((row) => (
                                <PhoneRow key={row.id} row={row} onOpen={setSelectedId} />
                            ))}
                        </ul>
                    </div>
                ) : null}
            </div>
        </section>
    );
}
