/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import type { MatronJournalClient } from "../../client";
import { DeferredLoadFailure } from "../../deferred-ui";
import { ChevronLeftIcon, ChevronRightIcon } from "../../icons";
import type { BoxIntegrationsFrame } from "../../types";
import { EmptyState } from "../primitives/EmptyState";
import { SearchCapsule } from "../primitives/primitives";
import { DetailBack } from "../shell/BackHistory";
import browser from "./logos/browser.svg";
import calendar from "./logos/calendar.svg";
import claude from "./logos/claude.svg";
import contacts from "./logos/contacts.svg";
import drive from "./logos/drive.svg";
import gmail from "./logos/gmail.svg";
import { applyBoxFrame, checkedLabel, collectRows, readBoxes, serviceSentence, type Box } from "./model";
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

function ServiceBoxes({ boxes, id }: { boxes: Box[]; id: string }) {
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
                        {(["claude", "codex"] as const).map((agent) => (
                            <div key={agent} className="mj_SettingsSheet_row">
                                <div className="mj_SettingsSheet_switchText">
                                    <strong>{agent === "claude" ? "Claude" : "Codex"}</strong>
                                    <span>{serviceSentence(reports.find((row) => row.agent === agent))}</span>
                                </div>
                            </div>
                        ))}
                    </Group>
                );
            })}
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
    const [result, setResult] = useState<{ boxes: Box[]; failed?: boolean }>();
    const retry = useRef<() => void>(() => {});
    useEffect(() => {
        let request: AbortController | undefined;
        let pending: Map<number, BoxIntegrationsFrame> | undefined;
        const current = () =>
            client.getSnapshot().session === session && client.getSnapshot().features?.integrations_v1 === true;
        const apply = (boxes: Box[], frame: BoxIntegrationsFrame) =>
            applyBoxFrame(
                boxes,
                frame,
                client.getSnapshot().agents.find((box) => box.device_id === frame.device_id)?.name,
            );
        const load = async () => {
            request?.abort();
            const { signal } = (request = new AbortController());
            pending = new Map();
            try {
                let boxes = readBoxes(await client.readIntegrations(signal));
                if (signal.aborted || !current()) return;
                for (const frame of pending.values()) boxes = apply(boxes, frame);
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
        const stop = client.addLiveListener({
            frame(frame) {
                if (!current()) return;
                if (frame.kind === "control" && frame.op === "hello_ok") void load();
                if (frame.kind !== "box_integrations") return;
                pending?.set(frame.device_id, frame);
                setResult((old) => old && { ...old, boxes: apply(old.boxes, frame) });
            },
        });
        setResult(undefined);
        void load();
        return () => {
            stop();
            request?.abort();
        };
    }, [client, session]);
    return { result, retry: () => retry.current() };
}

/** The contents of the desktop Settings group and the page pushed from More. */
export function IntegrationsPage({ client, onClose }: { client: MatronJournalClient; onClose?: () => void }) {
    const { result, retry } = useBoxes(client);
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
                    <ServiceBoxes boxes={boxes} id={selected.id} />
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
                    <p className="mj_SettingsSheet_help">You can't change anything here yet.</p>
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
