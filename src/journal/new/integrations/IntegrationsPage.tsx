/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { JournalApiError } from "../../api";
import type { MatronJournalClient } from "../../client";
import { DeferredLoadFailure } from "../../deferred-ui";
import { ChevronLeftIcon, ChevronRightIcon } from "../../icons";
import type { BoxIntegrationsFrame, IntegrationsSettingsFrame } from "../../types";
import { EmptyState } from "../primitives/EmptyState";
import { SearchCapsule } from "../primitives/primitives";
import { DetailBack } from "../shell/BackHistory";
import browser from "./logos/browser.svg";
import calendar from "./logos/calendar.svg";
import claude from "./logos/claude.svg";
import contacts from "./logos/contacts.svg";
import drive from "./logos/drive.svg";
import gmail from "./logos/gmail.svg";
import {
    applyFrame,
    checkedLabel,
    collectRows,
    readBoxes,
    serviceSentence,
    switchState,
    type Box,
    type Service,
} from "./model";
import "../settings/settings.pcss";
import "./integrations.pcss";

// Iconify Logos (CC0); contacts from theSVG (MIT). Separate files, fetched only when this page draws them.
const logos = new Map(Object.entries({ gmail, calendar, drive, contacts, browser, "claude-docs": claude }));

const descriptions = new Map([
    ["gmail", "Find and read your email"],
    ["calendar", "See your events and free times"],
    ["drive", "Docs, Sheets, Slides and other files"],
    ["contacts", "Find people and their details"],
    ["claude-docs", "Write and edit documents on claude.ai"],
    ["browser", "Open pages, take screenshots"],
]);

const aliases = new Map([
    ["google-gmail", "gmail"],
    ["google-calendar", "calendar"],
    ["gcal", "calendar"],
    ["google-drive", "drive"],
    ["gdrive", "drive"],
    ["google-contacts", "contacts"],
    ["chrome", "browser"],
]);

/** What a box says about a tool, or the page's own words where it says nothing. */
const about = (row: { id: string; description?: string }) => row.description || descriptions.get(known(row.id));

/** The one name this page has for a service. A box may write its id with underscores. */
function known(id: string): string {
    const plain = id.replaceAll("_", "-");
    return aliases.get(plain) ?? plain;
}

function Logo({ id, name }: { id: string; name: string }) {
    const src = logos.get(known(id));
    return (
        <span className="mn_IntegrationLogo" aria-hidden="true">
            {src ? <img alt="" src={src} /> : Array.from(name)[0]?.toUpperCase()}
        </span>
    );
}

function Group({ title, note, children }: { title?: string; note?: string; children: React.ReactNode }) {
    const id = useId();
    return (
        <section className="mj_SettingsSheet_group" aria-labelledby={title ? id : undefined}>
            {title && (
                <h3 id={id} className="mj_SettingsSheet_groupTitle">
                    {title}
                </h3>
            )}
            <div className="mj_SettingsSheet_rows">{children}</div>
            {note && <p className="mj_SettingsSheet_help">{note}</p>}
        </section>
    );
}

function Row({
    id,
    name,
    description,
    state,
    needsKey,
    onOpen,
}: {
    id: string;
    name: string;
    description?: string;
    state: string;
    needsKey: boolean;
    onOpen?: () => void;
}) {
    const contents = (
        <>
            <Logo id={id} name={name} />
            <span className="mj_SettingsSheet_switchText">
                <strong>{name}</strong>
                {description && <span className="mj_SettingsSheet_help">{description}</span>}
            </span>
            <span className="mj_SettingsSheet_help mn_IntegrationState" data-needs-key={needsKey || undefined}>
                {state}
            </span>
            {onOpen && <ChevronRightIcon className="mn_SetResult_chevron" aria-hidden="true" />}
        </>
    );
    const className = "mj_SettingsSheet_row mn_IntegrationRow";
    return onOpen ? (
        <button type="button" className={`${className} mn_SetResult`} onClick={onOpen}>
            {contents}
        </button>
    ) : (
        <div className={className}>{contents}</div>
    );
}

type Choice = "off" | "every_chat";

/** A choice on its way to the server, or the one that did not get there. */
interface Write {
    when: Choice;
    failed?: "save" | "not_settable" | "not_found";
}

const writeKey = (device: number, id: string) => `${device}:${id}`;

/** How often to ask whether a box is online while it has something to apply. */
const PRESENCE_MS = 5_000;

const choices = [
    ["off", "Off"],
    ["per_chat", "Per chat"],
    ["every_chat", "Every chat"],
] as const;

interface Switches {
    enabled: boolean;
    writes: Record<string, Write | undefined>;
    offline: Set<number>;
    write: (device: number, id: string, when: Choice) => void;
}

function ClaudeSwitch({
    box,
    service,
    control,
    switches,
}: {
    box: Box;
    service: Service;
    control: NonNullable<ReturnType<typeof switchState>>;
    switches: Switches;
}) {
    const write = switches.writes[writeKey(box.device_id, service.id)];
    const sending = write && !write.failed ? write : undefined;
    const value = sending?.when ?? control.value;
    let state = serviceSentence(service);
    if (sending) state = "Saving…";
    else if (control.pending) state = switches.offline.has(box.device_id) ? `Waiting for ${box.name}` : "Saving…";
    const choose = (when: Choice) => {
        if (!sending && when !== value) switches.write(box.device_id, service.id, when);
    };
    return (
        <>
            <div className="mj_SettingsSheet_row mn_IntegrationSwitchRow">
                <div className="mj_SettingsSheet_switchText">
                    <strong>Claude</strong>
                    <span role="status">{state}</span>
                </div>
                <div
                    className="mj_TrackerSegment mj_SettingsSheet_appearance"
                    role="group"
                    aria-label={`When Claude can use ${service.name} on ${box.name}`}
                >
                    {choices.map(([when, label]) =>
                        // "Per chat" shows where the box says so; it cannot be chosen here.
                        when === "per_chat" ? (
                            value === when && (
                                <button key={when} type="button" aria-pressed="true" aria-disabled="true">
                                    {label}
                                </button>
                            )
                        ) : (
                            <button
                                key={when}
                                type="button"
                                aria-pressed={value === when}
                                disabled={when === "every_chat" && !control.settable}
                                onClick={() => choose(when)}
                            >
                                {label}
                            </button>
                        ),
                    )}
                </div>
            </div>
            {write?.failed && (
                <div className="mj_SettingsSheet_row">
                    {write.failed === "save" ? (
                        <DeferredLoadFailure retry={() => switches.write(box.device_id, service.id, write.when)}>
                            Couldn't save this
                        </DeferredLoadFailure>
                    ) : (
                        <span className="mj_SettingsSheet_error" role="alert">
                            {write.failed === "not_found"
                                ? "This box is no longer there."
                                : `${box.name} can't switch this right now.`}
                        </span>
                    )}
                </div>
            )}
        </>
    );
}

function ServiceBoxes({ boxes, id, switches }: { boxes: Box[]; id: string; switches: Switches }) {
    const control = (box: Box) => (switches.enabled ? switchState(box, id) : undefined);
    return (
        <>
            {boxes.map((box) => {
                const reports = box.services.filter((row) => row.id === id);
                const newest = Math.max(0, ...reports.map((row) => row.checked_at ?? 0));
                return (
                    <Group
                        key={box.device_id}
                        title={boxes.length > 1 ? box.name : undefined}
                        note={checkedLabel(box.reported_at === null ? null : newest)}
                    >
                        {(["claude", "codex"] as const).map((agent) => {
                            const service = reports.find((row) => row.agent === agent);
                            const state = agent === "claude" ? control(box) : undefined;
                            return service && state ? (
                                <ClaudeSwitch
                                    key={agent}
                                    box={box}
                                    service={service}
                                    control={state}
                                    switches={switches}
                                />
                            ) : (
                                <div key={agent} className="mj_SettingsSheet_row">
                                    <div className="mj_SettingsSheet_switchText">
                                        <strong>{agent === "claude" ? "Claude" : "Codex"}</strong>
                                        <span>{serviceSentence(service)}</span>
                                    </div>
                                </div>
                            );
                        })}
                    </Group>
                );
            })}
            {boxes.some(control) && (
                <p className="mj_SettingsSheet_help">
                    Turning it off works at once, also in open chats. Turning it on counts for new chats.
                </p>
            )}
            {boxes.some((box) => box.services.some((row) => row.id === id && row.agent === "claude")) && (
                <p className="mj_SettingsSheet_help">
                    <a href="https://claude.ai/settings/connectors" target="_blank" rel="noreferrer">
                        Connect or disconnect it on claude.ai
                    </a>
                </p>
            )}
        </>
    );
}

function useBoxes(client: MatronJournalClient) {
    const session = useSyncExternalStore(client.subscribe, () => client.getSnapshot().session);
    const enabled = useSyncExternalStore(
        client.subscribe,
        () => client.getSnapshot().features?.integrations_settings_v1 === true,
    );
    const [result, setResult] = useState<{ boxes: Box[]; failed?: boolean }>();
    const [writes, setWrites] = useState<Switches["writes"]>({});
    const [offline, setOffline] = useState<Switches["offline"]>(new Set());
    const retry = useRef<() => void>(() => {});
    const write = useRef<Switches["write"]>(() => {});
    useEffect(() => {
        let request: AbortController | undefined;
        let pending: Array<BoxIntegrationsFrame | IntegrationsSettingsFrame> | undefined;
        let stopped = false;
        const sending = new Set<string>();
        // Saved records heard per box, to tell whether a PUT's answer is still the newest word.
        const heard = new Map<number, number>();
        const current = () =>
            client.getSnapshot().session === session && client.getSnapshot().features?.integrations_v1 === true;
        const apply = (boxes: Box[], frame: BoxIntegrationsFrame | IntegrationsSettingsFrame) =>
            applyFrame(
                boxes,
                frame,
                client.getSnapshot().agents.find((box) => box.device_id === frame.device_id)?.name,
            );
        const receive = (frame: BoxIntegrationsFrame | IntegrationsSettingsFrame) => {
            pending?.push(frame);
            setResult((old) => old && { ...old, boxes: apply(old.boxes, frame) });
        };
        const load = async () => {
            request?.abort();
            const { signal } = (request = new AbortController());
            pending = [];
            try {
                let boxes = readBoxes(await client.readIntegrations(signal));
                if (signal.aborted || !current()) return;
                for (const frame of pending) boxes = apply(boxes, frame);
                pending = undefined;
                setResult({ boxes });
            } catch {
                if (signal.aborted || !current()) return;
                pending = undefined;
                setResult((old) => ({ boxes: old?.boxes ?? [], failed: true }));
            }
        };
        retry.current = () => {
            setResult((old) => (old?.boxes.length ? { boxes: old.boxes } : undefined));
            void load();
        };
        write.current = async (device, id, when) => {
            const key = writeKey(device, id);
            if (sending.has(key)) return;
            sending.add(key);
            setWrites((old) => ({ ...old, [key]: { when } }));
            const before = heard.get(device) ?? 0;
            try {
                const answer = (await client.writeIntegration(device, id, when)) as IntegrationsSettingsFrame;
                if (stopped || !current()) return;
                setWrites((old) => ({ ...old, [key]: undefined }));
                if ((heard.get(device) ?? 0) === before)
                    receive({ ...answer, kind: "integrations_settings", device_id: device });
            } catch (error) {
                if (stopped || !current()) return;
                const code = error instanceof JournalApiError ? error.code : undefined;
                const failed = code === "not_settable" || code === "not_found" ? code : "save";
                setWrites((old) => ({ ...old, [key]: { when, failed } }));
                // The box's report has moved on from what this page offered.
                if (failed !== "save") void load();
            } finally {
                sending.delete(key);
            }
        };
        const stop = client.addLiveListener({
            frame(frame) {
                if (!current()) return;
                if (frame.kind === "control" && frame.op === "hello_ok") void load();
                if (frame.kind === "integrations_settings") {
                    heard.set(frame.device_id, (heard.get(frame.device_id) ?? 0) + 1);
                    // The record now says what was saved, so an older failure has nothing left to report.
                    setWrites((old) =>
                        Object.fromEntries(
                            Object.entries(old).filter(
                                ([key, entry]) => !entry?.failed || !key.startsWith(`${frame.device_id}:`),
                            ),
                        ),
                    );
                    receive(frame);
                }
                if (frame.kind === "box_integrations") receive(frame);
            },
        });
        setResult(undefined);
        setWrites({});
        void load();
        return () => {
            stopped = true;
            stop();
            request?.abort();
        };
    }, [client, session]);

    // Nothing pushes a box going on or offline, so ask; and keep asking while one has something to apply.
    const applying = !!result?.boxes.some((box) => box.settings && box.settings_rev !== box.settings.rev);
    useEffect(() => {
        if (!enabled) return;
        let stopped = false;
        const read = () =>
            void client.listDevices().then(
                (devices) => {
                    if (stopped) return;
                    setOffline(
                        new Set(devices.filter((device) => !device.connected).map((device) => device.device_id)),
                    );
                },
                () => {},
            );
        read();
        const timer = applying ? window.setInterval(read, PRESENCE_MS) : undefined;
        return () => {
            stopped = true;
            window.clearInterval(timer);
        };
    }, [client, session, enabled, applying]);

    const switches: Switches = {
        enabled,
        writes,
        offline,
        write: (device, id, when) => write.current(device, id, when),
    };
    return { result, switches, retry: () => retry.current() };
}

/** The contents of the desktop Settings group and the page pushed from More. */
export function IntegrationsPage({ client, onClose }: { client: MatronJournalClient; onClose?: () => void }) {
    const { result, switches, retry } = useBoxes(client);
    const [selected, select] = useState<{ id: string; name: string }>();
    const [query, setQuery] = useState("");
    const heading = useRef<HTMLHeadingElement>(null);
    const restoreFocus = useRef(false);
    const list = useRef<HTMLDivElement>(null);

    useLayoutEffect(() => {
        if (selected) heading.current?.focus();
        else if (restoreFocus.current) {
            restoreFocus.current = false;
            list.current?.focus();
        }
    }, [selected]);

    const back = () => {
        restoreFocus.current = true;
        select(undefined);
    };
    const close = selected ? back : onClose;
    useEffect(() => {
        if (!onClose) return;
        const escape = (event: KeyboardEvent) => {
            if (event.key !== "Escape" || event.defaultPrevented) return;
            event.preventDefault();
            (close ?? onClose)();
        };
        document.addEventListener("keydown", escape);
        return () => document.removeEventListener("keydown", escape);
    }, [close, onClose]);

    const boxes = result?.boxes ?? [];
    const services = collectRows(
        boxes,
        (box) => box.services,
        (row) => row.connected === true,
    );
    const tools = collectRows(
        boxes,
        (box) => box.tools,
        () => true,
    );
    const total = services.length + tools.length;
    const search = total > 8;
    const matches = (name: string, description = "") =>
        !search || `${name} ${description}`.toLowerCase().includes(query.trim().toLowerCase());
    const visibleServices = services.filter(({ row }) => matches(row.name, about(row)));
    const visibleTools = tools.filter(({ row }) => matches(row.name, about(row)));

    const status = result?.failed ? (
        <DeferredLoadFailure retry={retry}>Couldn't load this</DeferredLoadFailure>
    ) : !result ? (
        <p className="mj_SettingsSheet_help" role="status">
            Loading…
        </p>
    ) : null;
    const contents = (
        <div
            ref={list}
            tabIndex={-1}
            className="mn_Integrations"
            data-detail={selected ? "" : undefined}
            onKeyDown={(event) => {
                if (!selected || event.key !== "Escape") return;
                event.stopPropagation();
                back();
            }}
        >
            {selected ? (
                <>
                    {!onClose && (
                        <DetailBack
                            className="mn_SetResult mn_IntegrationBack"
                            onClick={back}
                            aria-label="Back to Integrations"
                        >
                            <ChevronLeftIcon className="mn_SetResult_chevron" /> Integrations
                        </DetailBack>
                    )}
                    <div className="mn_IntegrationHero">
                        <Logo {...selected} />
                        <h3 ref={heading} tabIndex={-1}>
                            {selected.name}
                        </h3>
                    </div>
                    {status}
                    <ServiceBoxes boxes={boxes} id={selected.id} switches={switches} />
                </>
            ) : (
                <>
                    {!onClose && <h3 className="mn_IntegrationTitle">Integrations</h3>}
                    {search && <SearchCapsule value={query} onChange={setQuery} placeholder="Search integrations" />}
                    {status}
                    {result && !result.failed && total === 0 && (
                        <EmptyState icon="file">
                            {boxes.some((box) => box.reported_at !== null)
                                ? "Nothing is connected yet."
                                : "No box has reported yet."}
                        </EmptyState>
                    )}
                    {visibleServices.length > 0 && (
                        <Group title="Connected">
                            {visibleServices.map(({ row, ...state }) => (
                                <Row
                                    key={row.id}
                                    {...row}
                                    {...state}
                                    description={about(row)}
                                    onOpen={() => select({ id: row.id, name: row.name })}
                                />
                            ))}
                        </Group>
                    )}
                    {visibleTools.length > 0 && (
                        <Group title="On your boxes">
                            {visibleTools.map(({ row, ...state }) => (
                                <Row key={row.id} {...row} {...state} description={about(row)} />
                            ))}
                        </Group>
                    )}
                    {total > 0 && visibleServices.length + visibleTools.length === 0 && (
                        <EmptyState icon="search">No integrations match.</EmptyState>
                    )}
                    {!(
                        switches.enabled && services.some(({ row }) => boxes.some((box) => switchState(box, row.id)))
                    ) && <p className="mj_SettingsSheet_help">You can't change anything here yet.</p>}
                </>
            )}
        </div>
    );
    if (!onClose) return contents;
    return (
        <section
            className="mj_SettingsSheet mn_SettingsSheet mn_SettingsScreen"
            data-look="new"
            aria-labelledby="mn-integrations-title"
        >
            <div className="mn_Settings">
                <header className="mn_SetHead">
                    <DetailBack
                        className="mn_SetBack mn_SetScreenBack mn_Glass mn_Glass_capsule mn_Glass_header"
                        onClick={close}
                        aria-label={selected ? "Back to Integrations" : "Back to More"}
                    >
                        <ChevronLeftIcon />
                    </DetailBack>
                    <h1 className="mn_SetHead_title" id="mn-integrations-title">
                        Integrations
                    </h1>
                </header>
                <div className="mn_SetPane">{contents}</div>
            </div>
        </section>
    );
}
