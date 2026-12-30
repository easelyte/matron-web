/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The Boxes screen in the new look: a table of the account's agent boxes (state, sessions, default
 * for new sessions, CPU / RAM / Disk, usage windows per account) and, on a box's name, its detail
 * with three ring gauges. Presentational: rows come from model.ts, the mount (BoxesMount) feeds
 * them. Wide containers get the table; under 960px Sessions and Default fold into the Box cell;
 * under 560px (measured with a ResizeObserver, so only one layout is in the DOM) two-line rows
 * with a meter grid instead. Old readings (CPU and RAM past HOST_VITALS_STALE_MS, an asleep
 * box's disk, a provider's account meters past USAGE_STALE_MS by the account's newest provider read time)
 * show muted with their age, never in a threshold colour. An asleep box the journal marks wakeable
 * has a Wake button (one request: the journal boots a box a request is aimed at); "Most spare" marks the box
 * whose account has the most weekly allowance left per remaining day.
 */

import { WAKING, WAKE_FAILED, wakeAction } from "./wake-copy";
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

import { DetailBack } from "../shell/BackHistory";
import { ChevronLeftIcon } from "../../icons";
import { lookAttribute } from "../../look";
import { boxSlot } from "../chats/model";
import { BoxChip, PillButton, StatusPill } from "../primitives/primitives";
import {
    type BoxRow,
    type UsageGroup,
    foldText,
    gaugeLabel,
    gaugeSub,
    levelOf,
    rowSignature,
    VITAL_LABEL,
    vitalStale,
} from "./model";
import { BoxPicture, BoxPicturePicker } from "./BoxPicture";
import type { UsageHistory as UsageHistoryData } from "./history";
import { type HistoryRead, UsageOverview } from "./UsageOverview";
import "../legacy-palette.pcss";
import "../chats/boxes.pcss";
import "./boxes.pcss";

export interface BoxesScreenProps {
    rows: BoxRow[];
    /** Shown instead of the rows: loading, a load failure, or no boxes. */
    notice?: { text: string; tone?: "quiet" | "error"; retry?: () => void };
    /** Open this box's detail first (fixtures, tests). */
    initialSelectedId?: number | null;
    /**
     * Wake an asleep box: one request, which the journal refuses while it boots the box. Resolves
     * "up" (it was already awake), "booting" (the wake is under way) or "failed". Absent: no Wake
     * button.
     */
    onWake?: (id: number) => Promise<WakeOutcome>;
    /**
     * The page's clock, so a wake that never comes is given up on without a timer of its own, and
     * the roster is re-read on its ticks while a wake is pending.
     */
    now?: number;
    /**
     * Re-read the roster (GET /devices). Called on each tick of `now` while a wake is pending, so
     * the box shows up online at the next tick rather than at the page's slower roster poll.
     */
    onRefresh?: () => void;
    /**
     * Read the usage history (GET /usage/history) each time the Usage history tab is opened (the
     * loader may answer from a recent cache); `fresh` on Try again, to bypass it. "unsupported" for
     * a journal without it. Absent: no tabs.
     */
    loadHistory?: (options?: { fresh?: boolean }) => Promise<UsageHistoryData | "unsupported">;
    /** Read GET /usage/tokens once when Usage opens (or when the user retries). */
    loadTokens?: () => Promise<unknown>;
    /** Pause the parent Ops page clock and polls while Usage alone is visible. */
    onUsageVisible?: (visible: boolean) => void;
    /** Open on this tab (fixtures, tests). */
    initialTab?: "now" | "history";
    /** At the end of the title row: the installed window's Back and Forward there (SH-8). */
    headerEnd?: React.ReactNode;
}

export type WakeOutcome = "up" | "booting" | "failed";

type Tab = "now" | "history";

const TABS: ReadonlyArray<readonly [Tab, string]> = [
    ["now", "Now"],
    ["history", "Usage"],
];

/** A Wake press, until the box shows up online. */
interface Waking {
    phase: "waking" | "failed";
    since: number;
}

/** After this long without the box coming online, a wake reads as failed (a cold boot is minutes). */
export const WAKE_GIVE_UP_MS = 5 * 60_000;

/**
 * sessionStorage key prefix for a pending wake's start time, one key per box id, so a page reload
 * keeps saying "Waking…" until the box comes online or WAKE_GIVE_UP_MS passes.
 */
export const WAKE_STORAGE_PREFIX = "matron.boxes.wake.";

function wakeStorage(): Storage | null {
    try {
        return typeof window === "undefined" ? null : window.sessionStorage;
    } catch {
        return null;
    }
}

/** Pending wakes kept in this tab's sessionStorage; an expired or unreadable one is dropped. */
function storedWakes(now: number): Record<number, Waking> {
    const storage = wakeStorage();
    const wakes: Record<number, Waking> = {};
    if (!storage) return wakes;
    try {
        for (const key of Object.keys(storage)) {
            if (!key.startsWith(WAKE_STORAGE_PREFIX)) continue;
            const id = Number(key.slice(WAKE_STORAGE_PREFIX.length));
            const since = Number(storage.getItem(key));
            if (Number.isSafeInteger(id) && Number.isFinite(since) && since <= now && now - since < WAKE_GIVE_UP_MS)
                wakes[id] = { phase: "waking", since };
            else storage.removeItem(key);
        }
    } catch {
        // Storage that refuses access: the wakes live in memory only.
    }
    return wakes;
}

function storeWake(id: number, since: number | null): void {
    try {
        const storage = wakeStorage();
        if (since === null) storage?.removeItem(`${WAKE_STORAGE_PREFIX}${id}`);
        else storage?.setItem(`${WAKE_STORAGE_PREFIX}${id}`, String(since));
    } catch {
        // Full or refused storage: the wake still shows until this page is reloaded.
    }
}

type Vital = "cpu" | "ram" | "disk";

/** Below this container width the list is two-line rows with a meter grid instead of the table. */
export const NARROW_WIDTH = 560;

/** "na" (no value), "stale" (an old reading: muted, no threshold colour) or the threshold level. */
function levelClass(percent: number | null, stale = false): string {
    return percent === null ? "na" : stale ? "stale" : levelOf(percent);
}

function percentText(percent: number | null): string {
    return percent === null ? "—" : `${percent}%`;
}

/** "—" that says what it means: a hover title, and words for a screen reader. */
function NotReported(): React.ReactElement {
    return (
        <span className="mn_BxNa" title="Not reported">
            <span aria-hidden="true">—</span>
            <span className="mn_BxSrOnly">Not reported</span>
        </span>
    );
}

/* ---------- Meters ---------- */

interface MeterProps {
    /** Visible label, short within its group: "Week". */
    label: string;
    /** Spoken label, unambiguous on its own: "Claude Week". */
    name: string;
    percent: number | null;
    reset?: string;
    /** The full date and time of the reset, on hover. */
    resetTitle?: string;
    /** An old reading, and how old ("sampled 2h ago"): muted, and said with the value. */
    stale?: string | null;
    /** A window's own read age when it differs from the account note. */
    ageNote?: string | null;
}

/** One label / bar / percent row inside a meter grid (Vitals and Usage share the columns). */
function MeterRow({ label, name, percent, stale, reset, resetTitle, ageNote }: MeterProps): React.ReactElement {
    return (
        <div className={`mn_BxMeter mn_BxLevel_${levelClass(percent, !!stale)}`}>
            <span className="mn_BxMeter_label">{label}</span>
            <Bar name={name} percent={percent} stale={stale} />
            <span className="mn_BxMeter_pct">{percentText(percent)}</span>
            {reset && (
                <span className="mn_BxMeters_note" title={resetTitle}>
                    resets {reset}
                </span>
            )}
            {ageNote && <span className="mn_BxMeters_note">{ageNote}</span>}
        </div>
    );
}

function Bar({ name, percent, stale }: Omit<MeterProps, "label">): React.ReactElement {
    return (
        <span
            className="mn_BxBar"
            role="meter"
            aria-label={name}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent ?? undefined}
            aria-valuetext={percent === null ? "not available" : stale ? `${percent}%, ${stale}` : `${percent}%`}
        >
            <span className="mn_BxBar_fill" style={{ width: `${percent ?? 0}%` }} />
        </span>
    );
}

/** "CPU and RAM sampled 2h ago", "Disk last reported 3d ago": why a vitals bar is muted. */
function staleNotes(row: BoxRow): string[] {
    return [row.vitalsAge ? `CPU and RAM ${row.vitalsAge}` : null, row.diskAge ? `Disk ${row.diskAge}` : null].filter(
        (note): note is string => note !== null,
    );
}

function VitalsMeters({ row }: { row: BoxRow }): React.ReactElement {
    const notes = staleNotes(row);
    return (
        <div className="mn_BxMeters">
            <MeterRow label="CPU" name="CPU" percent={row.cpu} stale={row.vitalsAge} />
            <MeterRow label="RAM" name="RAM" percent={row.ram} stale={row.vitalsAge} />
            <MeterRow label="Disk" name="Disk" percent={row.disk?.usedPercent ?? null} stale={row.diskAge} />
            {notes.map((note) => (
                <span key={note} className="mn_BxMeters_note">
                    {note}
                </span>
            ))}
        </div>
    );
}

/** "Codex read 3h ago": why an account's usage bars are muted. */
function usageNotes(groups: UsageGroup[]): string[] {
    return groups.flatMap((group) => (group.stale ? [`${group.label} ${group.stale}`] : []));
}

function BoxLogins({ groups }: { groups: UsageGroup[] }): React.ReactElement | null {
    const logins = groups.flatMap(({ account, login }) =>
        login ? (
            <span key={account} className={`mn_BxLogin${login.broken ? " mn_BxLogin_broken" : ""}`}>
                {login.text}
            </span>
        ) : (
            []
        ),
    );
    if (!logins.length) return null;
    return <div className="mn_BxLogins">{logins}</div>;
}

function UsageGroups({ groups }: { groups: UsageGroup[] }): React.ReactElement {
    const reported = groups.filter((group) => group.meters.length);
    if (!reported.length) return <NotReported />;
    return (
        <div className="mn_BxUsage">
            {reported.map((group) => (
                <div key={group.account} className="mn_BxAccount">
                    <div className="mn_BxAccount_label">
                        {group.label}
                        {group.reset ? (
                            <span className="mn_BxAccount_reset" title={group.resetTitle}>
                                {" "}
                                · resets {group.reset}
                            </span>
                        ) : null}
                    </div>
                    <div className="mn_BxMeters">
                        {group.meters.map((meter) => (
                            <MeterRow
                                key={meter.key}
                                label={meter.label}
                                name={meter.name}
                                percent={meter.percent}
                                reset={meter.reset}
                                resetTitle={meter.resetTitle}
                                stale={meter.stale === undefined ? group.stale : meter.stale}
                                ageNote={meter.stale}
                            />
                        ))}
                        {group.stale ? <span className="mn_BxMeters_note">{group.stale}</span> : null}
                    </div>
                </div>
            ))}
        </div>
    );
}

/* ---------- Box name ---------- */

/** The box's own colour (boxSlot, the same in every screen) for its chip's dot. */
function hue(name: string): React.CSSProperties {
    return { "--mn-bx-hue": `var(--matron-box-${boxSlot(name)})` } as React.CSSProperties;
}

function BoxLink({ row, onOpen }: { row: BoxRow; onOpen: (id: number) => void }): React.ReactElement {
    return (
        <button
            type="button"
            className={`mn_BxLink mn_BxLink_${row.state} mn_BxHue`}
            style={hue(row.name)}
            onClick={() => onOpen(row.id)}
            data-box={row.id}
        >
            <BoxPicture id={row.id} />
            <BoxChip name={row.name} tone={row.state === "online" ? "done" : "working"} />
        </button>
    );
}

function NearLimit({ row }: { row: BoxRow }): React.ReactElement | null {
    return row.nearLimit ? (
        <span className="mn_BxNearLimit" title={row.nearLimit.title}>
            <StatusPill tone="failed" icon={false}>
                Near limit · {row.nearLimit.text}
            </StatusPill>
        </span>
    ) : row.mostSpare ? (
        <span className="mn_BxNearLimit mn_BxMostSpare" title={row.mostSpare.title}>
            <StatusPill tone="done" icon={false}>
                Most spare
            </StatusPill>
            <span className="mn_BxSrOnly">{row.mostSpare.title}</span>
        </span>
    ) : null;
}

function stateLine(row: BoxRow): string {
    return [row.stateText, row.disk ? `${row.disk.free} free` : null].filter(Boolean).join(" · ");
}

/* ---------- Wake ---------- */

/** "waking", "failed" or null (not being woken); a wake past WAKE_GIVE_UP_MS has failed. */
function wakePhase(waking: Waking | undefined, now: number): Waking["phase"] | null {
    if (!waking) return null;
    return waking.phase === "waking" && now - waking.since >= WAKE_GIVE_UP_MS ? "failed" : waking.phase;
}

/** Wake, then "Waking…" until the box is online; "Didn't wake" and Wake again if it never does. */
function WakeControl({
    row,
    phase,
    onWake,
    variant = "outline",
}: {
    row: BoxRow;
    phase: Waking["phase"] | null;
    onWake: (id: number) => void;
    variant?: "filled" | "outline";
}): React.ReactElement {
    return (
        <span className="mn_BxWake">
            {phase === "waking" ? (
                <span className="mn_BxSub" role="status">
                    {WAKING} (up to 5 min)
                </span>
            ) : (
                <>
                    {phase === "failed" ? (
                        <span className="mn_BxSub mn_BxWake_failed" role="status">
                            {WAKE_FAILED}
                        </span>
                    ) : null}
                    <PillButton
                        variant={variant}
                        aria-label={wakeAction(row.name, phase === "failed")}
                        onClick={() => onWake(row.id)}
                    >
                        {phase === "failed" ? "Try again" : "Wake"}
                    </PillButton>
                </>
            )}
        </span>
    );
}

/* ---------- Rows: re-rendered only when what they show changes ---------- */

interface RowProps {
    row: BoxRow;
    onOpen: (id: number) => void;
    /** Present when the row can be woken (asleep, wakeable, and the screen has onWake). */
    onWake?: (id: number) => void;
    wake?: Waking["phase"] | null;
}

// The mount rebuilds every row object on each clock tick; compare what the row shows instead.
const signatures = new WeakMap<BoxRow, string>();
function signatureOf(row: BoxRow): string {
    let signature = signatures.get(row);
    if (signature === undefined) {
        signature = rowSignature(row);
        signatures.set(row, signature);
    }
    return signature;
}

function sameRow(a: RowProps, b: RowProps): boolean {
    return (
        a.onOpen === b.onOpen &&
        a.onWake === b.onWake &&
        a.wake === b.wake &&
        (a.row === b.row || signatureOf(a.row) === signatureOf(b.row))
    );
}

/* ---------- List: table ---------- */

const TableRow = React.memo(function TableRow({ row, onOpen, onWake, wake }: RowProps): React.ReactElement {
    const fold = foldText(row);
    return (
        <tr data-box-row={row.id}>
            <th scope="row" className="mn_BxCell_box">
                <div className="mn_BxCell_head">
                    <BoxLink row={row} onOpen={onOpen} />
                    <NearLimit row={row} />
                </div>
                <BoxLogins groups={row.usage} />
                <div className="mn_BxSub">{stateLine(row)}</div>
                {fold ? <div className="mn_BxSub mn_BxFold">{fold}</div> : null}
            </th>
            <td className="mn_BxCol_fold">{row.sessionsText}</td>
            <td className="mn_BxCol_fold">{row.defaultText ?? <NotReported />}</td>
            <td>{row.reported ? <VitalsMeters row={row} /> : <NotReported />}</td>
            <td>
                <UsageGroups groups={row.usage} />
            </td>
            <td className="mn_BxCell_actions">
                {onWake ? <WakeControl row={row} phase={wake ?? null} onWake={onWake} /> : null}
            </td>
        </tr>
    );
}, sameRow);

interface ListProps {
    rows: BoxRow[];
    onOpen: (id: number) => void;
    wakeProps: (row: BoxRow) => Pick<RowProps, "onWake" | "wake">;
}

function BoxesTable({ rows, onOpen, wakeProps }: ListProps): React.ReactElement {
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
                    <th scope="col" className="mn_BxCell_actions">
                        <span className="mn_BxSrOnly">Actions</span>
                    </th>
                </tr>
            </thead>
            <tbody>
                {rows.map((row) => (
                    <TableRow key={row.id} row={row} onOpen={onOpen} {...wakeProps(row)} />
                ))}
            </tbody>
        </table>
    );
}

/* ---------- List: narrow rows ---------- */

function Cell({ label, name, percent, stale, reset, resetTitle, ageNote }: MeterProps): React.ReactElement {
    return (
        <div className={`mn_BxCellMeter mn_BxLevel_${levelClass(percent, !!stale)}`}>
            <div className="mn_BxCellMeter_head">
                <span>{label}</span>
                <b>{percentText(percent)}</b>
            </div>
            <Bar name={name} percent={percent} stale={stale} />
            {reset && (
                <span className="mn_BxMeters_note" title={resetTitle}>
                    resets {reset}
                </span>
            )}
            {ageNote && <span className="mn_BxMeters_note">{ageNote}</span>}
        </div>
    );
}

function PhoneUsageGroup({ group }: { group: UsageGroup }): React.ReactElement | null {
    if (!group.meters.length) return null;
    const headingMeter =
        group.meters.find((meter) => meter.label === "Week") ?? group.meters.find((meter) => meter.weekly);
    return (
        <>
            <span className="mn_BxGrid_key">{group.label}</span>
            <div className="mn_BxGrid_meters">
                {group.meters.map((meter) => (
                    <Cell
                        key={meter.key}
                        label={meter.label}
                        name={meter.name}
                        percent={meter.percent}
                        reset={meter.reset ?? (meter === headingMeter ? group.reset : undefined)}
                        resetTitle={meter.resetTitle}
                        stale={meter.stale === undefined ? group.stale : meter.stale}
                        ageNote={meter.stale}
                    />
                ))}
            </div>
        </>
    );
}

const PhoneRow = React.memo(function PhoneRow({ row, onOpen, onWake, wake }: RowProps): React.ReactElement {
    const short =
        row.state === "online" ? row.stateText.replace(/^Online · as of /, "").replace(/^Online$/, "") : row.stateText;
    const right = [row.live ? `${row.live} live` : null, row.disk ? `${row.disk.free} free` : null]
        .filter(Boolean)
        .join(" · ");
    const up = row.state === "online";
    const notes = [...usageNotes(row.usage), ...staleNotes(row)];
    return (
        <li className="mn_BxPhoneRow" data-box-row={row.id}>
            <div className="mn_BxPhoneRow_line">
                <BoxLink row={row} onOpen={onOpen} />
                <NearLimit row={row} />
                {short ? <span className="mn_BxSub">· {short}</span> : null}
                <span className="mn_BxSpacer" />
                {right ? <span className="mn_BxSub">{right}</span> : null}
                {onWake ? <WakeControl row={row} phase={wake ?? null} onWake={onWake} /> : null}
            </div>
            <BoxLogins groups={row.usage} />
            {row.reported ? (
                <div className="mn_BxGrid">
                    {row.usage.map((group) => (
                        <PhoneUsageGroup key={group.account} group={group} />
                    ))}
                    <span className="mn_BxGrid_key">Box</span>
                    {up ? (
                        <>
                            <Cell label="CPU" name="CPU" percent={row.cpu} stale={row.vitalsAge} />
                            <Cell label="RAM" name="RAM" percent={row.ram} stale={row.vitalsAge} />
                        </>
                    ) : (
                        <>
                            <span />
                            <span />
                        </>
                    )}
                    <Cell label="Disk" name="Disk" percent={row.disk?.usedPercent ?? null} stale={row.diskAge} />
                </div>
            ) : null}
            {notes.length ? <div className="mn_BxSub mn_BxPhoneRow_note">{notes.join(" · ")}</div> : null}
        </li>
    );
}, sameRow);

/* ---------- Narrow: Most spare banner ---------- */

/** Narrow only: the box (or boxes, one per agent) with the most weekly allowance to spare per day. */
function SpareBanner({ rows }: { rows: BoxRow[] }): React.ReactElement | null {
    const spare = rows.filter((row) => row.mostSpare);
    if (!spare.length) return null;
    return (
        <div className="mn_BxSpare" data-spare-banner="">
            <div className="mn_BxSpare_title">Most spare per day</div>
            {spare.map((row) => (
                <div key={row.id} className="mn_BxSpare_line">
                    <span className="mn_BxHue" style={hue(row.name)}>
                        <BoxChip name={row.name} />
                    </span>{" "}
                    · {row.mostSpare!.title}
                </div>
            ))}
        </div>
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
    stale = false,
}: {
    kind: Vital;
    percent: number | null;
    sub: string;
    /** An old reading: muted, and `sub` (its age) is said with the value. */
    stale?: boolean;
}): React.ReactElement {
    const dash = percent === null ? 0 : (CIRCUMFERENCE * percent) / 100;
    return (
        <div
            className={`mn_BxGauge mn_BxLevel_${levelClass(percent, stale)}`}
            role="img"
            aria-label={gaugeLabel(kind, percent, stale ? sub : null)}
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

function BoxDetail({
    row,
    onBack,
    onWake,
    wake,
}: { row: BoxRow; onBack: () => void } & Pick<RowProps, "onWake" | "wake">): React.ReactElement {
    const back = useRef<HTMLButtonElement>(null);
    useEffect(() => back.current?.focus(), []);
    const disk = row.disk?.usedPercent ?? null;
    return (
        <div className="mn_BxDetail" data-box-detail={row.id}>
            <div className="mn_BxNav">
                <DetailBack ref={back} className="mn_BxBack" onClick={onBack} onChoose={onBack} aria-label="Boxes">
                    <ChevronLeftIcon strokeWidth="1.5" />
                    <span className="mn_BxBack_label">Boxes</span>
                </DetailBack>
                <h3 className="mn_BxDetail_name mn_BxHue" style={hue(row.name)}>
                    <BoxPicture id={row.id} />
                    <BoxChip name={row.name} tone={row.state === "online" ? "done" : "working"} />
                </h3>
            </div>
            <BoxPicturePicker id={row.id} />
            <BoxLogins groups={row.usage} />

            <section className="mn_BxSection" aria-label="Vitals">
                <h4 className="mn_BxSection_title">Vitals</h4>
                <div className="mn_BxGauges">
                    {(["cpu", "ram"] as const).map((kind) => (
                        <Gauge
                            key={kind}
                            kind={kind}
                            percent={row[kind]}
                            sub={gaugeSub(kind, row)}
                            stale={vitalStale(kind, row)}
                        />
                    ))}
                    <Gauge kind="disk" percent={disk} sub={gaugeSub("disk", row)} stale={vitalStale("disk", row)} />
                </div>
                {row.state === "online" && row.reported && !row.reportsVitals ? (
                    <p className="mn_BxNote">
                        This box does not report CPU and RAM. Its bridge predates host vitals; they show up after it is
                        updated.
                    </p>
                ) : row.state === "asleep" && !onWake ? (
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
                        <dd>
                            {row.disk
                                ? [`${row.disk.free} free of ${row.disk.total}`, row.diskAge]
                                      .filter(Boolean)
                                      .join(" · ")
                                : "—"}
                        </dd>
                    </div>
                    {onWake ? (
                        <div className="mn_BxRow">
                            <dt>
                                Wake it to see live CPU and RAM
                                <small>Disk shows the last reported value.</small>
                            </dt>
                            <dd>
                                <WakeControl row={row} phase={wake ?? null} onWake={onWake} variant="filled" />
                            </dd>
                        </div>
                    ) : null}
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

/** True when the element is narrower than NARROW_WIDTH; false until first measured (the table). */
function useNarrow(ref: React.RefObject<HTMLElement | null>): boolean {
    const [narrow, setNarrow] = useState(false);
    useLayoutEffect(() => {
        const element = ref.current;
        // No ResizeObserver (jsdom, very old browsers): keep the table.
        if (!element || typeof ResizeObserver === "undefined") return;
        const observer = new ResizeObserver((entries) => {
            const width = entries[entries.length - 1]?.contentRect.width ?? 0;
            // A hidden container measures 0: keep the last layout rather than flip to narrow.
            if (width > 0) setNarrow(width < NARROW_WIDTH);
        });
        observer.observe(element);
        return () => observer.disconnect();
    }, [ref]);
    return narrow;
}

export function BoxesScreen({
    rows,
    notice,
    initialSelectedId = null,
    onWake,
    now,
    onRefresh,
    loadHistory,
    loadTokens,
    onUsageVisible,
    initialTab = "now",
    headerEnd,
}: BoxesScreenProps): React.ReactElement {
    const [selectedId, setSelectedId] = useState<number | null>(initialSelectedId);
    const [wakes, setWakes] = useState<Record<number, Waking>>(() => (onWake ? storedWakes(Date.now()) : {}));
    const clock = now ?? Date.now();
    // A box that came online is no longer being woken: forget its press.
    useEffect(() => {
        const online = rows.filter((row) => row.state === "online" && wakes[row.id]).map((row) => row.id);
        if (!online.length) return;
        for (const id of online) storeWake(id, null);
        setWakes((current) => {
            const next = { ...current };
            for (const id of online) delete next[id];
            return next;
        });
    }, [rows, wakes]);
    // While a wake is pending, re-read the roster on each tick of the page's clock (no timer of
    // its own); once none is, the page's own poll is enough.
    const wakesRef = useRef(wakes);
    wakesRef.current = wakes;
    const rowsRef = useRef(rows);
    rowsRef.current = rows;
    const refreshRef = useRef(onRefresh);
    refreshRef.current = onRefresh;
    useEffect(() => {
        if (now === undefined) return;
        const pending = rowsRef.current.some(
            (row) => row.state === "asleep" && wakePhase(wakesRef.current[row.id], now) === "waking",
        );
        if (pending) refreshRef.current?.();
    }, [now]);
    const mounted = useRef(true);
    useEffect(() => {
        mounted.current = true;
        return () => {
            mounted.current = false;
        };
    }, []);
    const wake = useCallback(
        (id: number): void => {
            if (!onWake) return;
            const since = Date.now();
            storeWake(id, since);
            setWakes((current) => ({ ...current, [id]: { phase: "waking", since } }));
            void onWake(id)
                .catch((): WakeOutcome => "failed")
                .then((outcome) => {
                    if (outcome !== "failed") return;
                    storeWake(id, null);
                    if (!mounted.current) return;
                    setWakes((current) => ({ ...current, [id]: { phase: "failed", since: Date.now() } }));
                });
        },
        [onWake],
    );
    const [tab, setTab] = useState<Tab>(loadHistory ? initialTab : "now");
    useEffect(() => {
        onUsageVisible?.(tab === "history" && selectedId === null);
        return () => onUsageVisible?.(false);
    }, [tab, selectedId, onUsageVisible]);
    // Keep the last answer as data, so the range and grouping can be changed without re-reading it.
    const [historyRead, setHistory] = useState<HistoryRead>({ phase: "loading" });
    const historyRequest = useRef(0);
    const readHistory = useCallback(
        (fresh = false): void => {
            if (!loadHistory) return;
            const request = ++historyRequest.current;
            setHistory((current) => ({ phase: "loading", data: current.data }));
            loadHistory(fresh ? { fresh: true } : undefined).then(
                (data) => {
                    if (!mounted.current || request !== historyRequest.current) return;
                    setHistory(
                        data === "unsupported"
                            ? { phase: "error", retry: false, message: "This journal does not keep usage history." }
                            : { phase: "ok", data },
                    );
                },
                (error: unknown) => {
                    if (!mounted.current || request !== historyRequest.current) return;
                    const reason = error instanceof Error && error.message ? `: ${error.message}` : ".";
                    setHistory((current) => ({
                        phase: "error",
                        retry: true,
                        message: `Couldn't load the usage history${reason}`,
                        data: current.data,
                    }));
                },
            );
        },
        [loadHistory],
    );
    const retryHistory = useCallback(() => readHistory(true), [readHistory]);
    // One read each time the tab is opened (a user action): no polling.
    useEffect(() => {
        if (tab === "history") readHistory();
    }, [tab, readHistory]);
    const tabRefs = useRef<Partial<Record<Tab, HTMLButtonElement | null>>>({});
    // Arrow keys, Home and End move between the tabs and select (automatic activation).
    const onTabKey = (event: React.KeyboardEvent<HTMLButtonElement>): void => {
        const at = TABS.findIndex(([value]) => value === tab);
        const to =
            event.key === "ArrowRight"
                ? (at + 1) % TABS.length
                : event.key === "ArrowLeft"
                  ? (at - 1 + TABS.length) % TABS.length
                  : event.key === "Home"
                    ? 0
                    : event.key === "End"
                      ? TABS.length - 1
                      : null;
        if (to === null) return;
        event.preventDefault();
        const value = TABS[to][0];
        setTab(value);
        tabRefs.current[value]?.focus();
    };

    const wakeProps = (row: BoxRow): Pick<RowProps, "onWake" | "wake"> =>
        onWake && row.state === "asleep" && row.wakeable ? { onWake: wake, wake: wakePhase(wakes[row.id], clock) } : {};
    const selected = selectedId === null ? undefined : rows.find((row) => row.id === selectedId);
    const hostRef = useRef<HTMLElement>(null);
    const narrow = useNarrow(hostRef);
    // Back to the list returns focus to the box it left from.
    const returnTo = useRef<number | null>(null);
    const listRef = useRef<HTMLDivElement>(null);
    useEffect(() => {
        if (selected || returnTo.current === null) return;
        const id = returnTo.current;
        returnTo.current = null;
        listRef.current?.querySelector<HTMLButtonElement>(`[data-box="${id}"]`)?.focus();
    }, [selected]);

    const tabbed = !!loadHistory && !selected;

    const back = (): void => {
        returnTo.current = selectedId;
        setSelectedId(null);
    };

    return (
        <section
            {...lookAttribute("new")}
            ref={hostRef}
            className="mn_BoxesHost"
            aria-labelledby="mn-boxes-title"
            data-spec="boxes"
            data-layout={narrow ? "narrow" : "table"}
        >
            <div className="mn_Boxes">
                <header className="mn_Boxes_head">
                    <h2 className="mn_Boxes_title" id="mn-boxes-title">
                        <span>Boxes</span>
                        {rows.length ? (
                            <span className="mn_Boxes_count">
                                {rows.length} {rows.length === 1 ? "box" : "boxes"}
                            </span>
                        ) : null}
                    </h2>
                    {headerEnd}
                </header>
                {notice ? (
                    <p
                        className={`mn_BxNote mn_BxNote_${notice.tone ?? "quiet"}${notice.retry ? " mj_RecoveryNotice" : ""}`}
                        role={notice.tone === "error" ? "alert" : undefined}
                    >
                        {notice.text}
                        {notice.retry && (
                            <>
                                {" "}
                                <button type="button" className="mj_TrackerTextButton" onClick={notice.retry}>
                                    Retry
                                </button>
                            </>
                        )}
                    </p>
                ) : null}
                {narrow && !selected && tab === "now" ? <SpareBanner rows={rows} /> : null}
                {tabbed ? (
                    <div className="mn_BxTabsRow">
                        <div className="mn_BxTabs" role="tablist" aria-label="Boxes view">
                            {TABS.map(([value, label]) => (
                                <button
                                    key={value}
                                    ref={(element) => {
                                        tabRefs.current[value] = element;
                                    }}
                                    type="button"
                                    role="tab"
                                    id={`mn-boxes-tab-${value}`}
                                    aria-selected={tab === value}
                                    aria-controls={`mn-boxes-panel-${value}`}
                                    tabIndex={tab === value ? 0 : -1}
                                    className={`mn_BxTab${tab === value ? " mn_BxTab_on" : ""}`}
                                    onClick={() => setTab(value)}
                                    onKeyDown={onTabKey}
                                >
                                    {label}
                                </button>
                            ))}
                        </div>
                    </div>
                ) : null}
                {tab === "history" && !selected ? (
                    <div role="tabpanel" id="mn-boxes-panel-history" aria-labelledby="mn-boxes-tab-history">
                        <UsageOverview
                            history={historyRead}
                            onRetry={retryHistory}
                            loadTokens={loadTokens}
                            now={clock}
                        />
                    </div>
                ) : selected ? (
                    <BoxDetail key={selected.id} row={selected} onBack={back} {...wakeProps(selected)} />
                ) : rows.length ? (
                    <div
                        className="mn_BxList"
                        ref={listRef}
                        {...(tabbed
                            ? { role: "tabpanel", id: "mn-boxes-panel-now", "aria-labelledby": "mn-boxes-tab-now" }
                            : {})}
                    >
                        {narrow ? (
                            <>
                                <div className="mn_BxListLabel" aria-hidden="true">
                                    Boxes
                                </div>
                                <ul className="mn_BxPhone" aria-label="Boxes">
                                    {rows.map((row) => (
                                        <PhoneRow key={row.id} row={row} onOpen={setSelectedId} {...wakeProps(row)} />
                                    ))}
                                </ul>
                            </>
                        ) : (
                            <BoxesTable rows={rows} onOpen={setSelectedId} wakeProps={wakeProps} />
                        )}
                    </div>
                ) : tabbed ? (
                    // No boxes (the notice above says why): an empty panel, so the Now tab controls one.
                    <div role="tabpanel" id="mn-boxes-panel-now" aria-labelledby="mn-boxes-tab-now" />
                ) : null}
            </div>
        </section>
    );
}
