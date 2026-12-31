/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import type { BoxIntegrationsFrame, IntegrationsSettingsFrame } from "../../types";

export type When = "off" | "per_chat" | "every_chat" | "unknown";

export interface Service {
    id: string;
    agent: "claude" | "codex";
    name: string;
    connected: boolean | null;
    checked_at: number | null;
    when: When;
    access: "read" | "write" | "unknown" | null;
    blocked: "agent_too_old" | "hooks_off" | "unknown" | null;
    /** The box can switch this one. */
    settable?: boolean;
}

/** What was saved for a box. A service without a row follows the box's own file. */
export interface Settings {
    rev: number;
    services: Array<{ id: string; agent: string; when: When }>;
}

export interface Tool {
    id: string;
    name: string;
    description: string;
    when: When;
    needs_key: boolean;
}

export interface Box {
    device_id: number;
    name: string;
    reported_at: number | null;
    services: Service[];
    tools: Tool[];
    /** The saved `rev` the box last applied, null for none yet. Absent: the box has no switches. */
    settings_rev?: number | null;
    settings?: Settings;
}

function named(row: unknown): row is { id: string; name: string } {
    const value = row as { id?: unknown; name?: unknown } | null;
    return typeof value?.id === "string" && typeof value.name === "string";
}

function readSettings(raw: unknown): Settings | undefined {
    const value = raw as { rev?: unknown; services?: unknown } | null | undefined;
    if (!Number.isSafeInteger(value?.rev) || !Array.isArray(value?.services)) return;
    return {
        rev: value.rev as number,
        services: (value.services as Settings["services"]).filter(
            (row) => typeof row?.id === "string" && typeof row.agent === "string" && typeof row.when === "string",
        ),
    };
}

function boxLists(
    raw: Pick<BoxIntegrationsFrame, "device_id" | "reported_at" | "services" | "tools" | "settings_rev">,
) {
    if (!Number.isSafeInteger(raw.device_id) || !Array.isArray(raw.services) || !Array.isArray(raw.tools)) return;
    return {
        device_id: raw.device_id,
        reported_at: Number.isFinite(raw.reported_at) ? raw.reported_at : null,
        services: (raw.services as Service[]).filter(
            (row) => named(row) && (row.agent === "claude" || row.agent === "codex"),
        ),
        tools: (raw.tools as Tool[]).filter((row) => named(row) && typeof row.description === "string"),
        // Always set, so a report without it takes the switches away again.
        settings_rev:
            raw.settings_rev === null || Number.isSafeInteger(raw.settings_rev)
                ? (raw.settings_rev as number | null)
                : undefined,
    };
}

export function readBoxes(value: unknown): Box[] {
    const boxes = (value as { boxes?: unknown } | null)?.boxes;
    if (!Array.isArray(boxes)) throw new Error("Missing box list");
    return (boxes as Box[]).flatMap((raw) => {
        if (typeof raw?.name !== "string") return [];
        const lists = boxLists(raw);
        return lists ? [{ ...lists, name: raw.name, settings: readSettings(raw.settings) }] : [];
    });
}

export function applyBoxFrame(boxes: Box[], frame: BoxIntegrationsFrame, name?: string): Box[] {
    const lists = boxLists(frame);
    if (!lists) return boxes;
    const existing = boxes.find((box) => box.device_id === frame.device_id);
    return existing
        ? boxes.map((box) => (box === existing ? { ...box, ...lists } : box))
        : [...boxes, { ...lists, name: name ?? `Box ${frame.device_id}` }];
}

/** The record replaces the old one whatever its `rev`: a restored server may count from lower. */
export function applySettingsFrame(boxes: Box[], frame: IntegrationsSettingsFrame): Box[] {
    const settings = readSettings(frame);
    if (!settings) return boxes;
    return boxes.map((box) => (box.device_id === frame.device_id ? { ...box, settings } : box));
}

export function applyFrame(
    boxes: Box[],
    frame: BoxIntegrationsFrame | IntegrationsSettingsFrame,
    name?: string,
): Box[] {
    return frame.kind === "box_integrations" ? applyBoxFrame(boxes, frame, name) : applySettingsFrame(boxes, frame);
}

/** Claude's switch for a service on a box, or nothing where the box offers none. */
export function switchState(box: Box, id: string) {
    const row = box.services.find((service) => service.id === id && service.agent === "claude");
    if (!row || box.settings_rev === undefined) return;
    const saved = box.settings?.services.find((service) => service.id === id && service.agent === "claude");
    // A saved setting can still be turned off after the box stops offering the service.
    if (!row.settable && !saved) return;
    return {
        value: saved?.when ?? row.when,
        settable: row.settable === true,
        /** Saved, and the box has not said it applied it. */
        pending: !!saved && box.settings_rev !== box.settings?.rev,
    };
}

export function whenLabel(when?: When): string {
    switch (when) {
        case "every_chat":
            return "Every chat";
        case "per_chat":
            return "Per chat";
        case "off":
            return "Off";
        default:
            return "Can't tell";
    }
}

/** One box's word for a service, where its agents may say different things. */
function boxState(states: Set<string>): string {
    if (states.size === 1) return [...states][0];
    return states.has(whenLabel()) ? whenLabel() : "Differs";
}

export function rowState(reports: Map<number, Set<string>>): string {
    const states = new Set([...reports.values()].map(boxState));
    return states.size > 1 ? "Differs per box" : ([...states][0] ?? whenLabel());
}

export function serviceSentence(service?: Service): string {
    switch (service?.blocked) {
        case "agent_too_old":
            return `Needs a newer ${service.agent === "codex" ? "Codex" : "Claude"} version on this box.`;
        case "hooks_off":
            return "Off because the safety check isn't running.";
        case "unknown":
            return "We can't tell what it may do yet.";
    }
    const when = service?.when;
    if (when === "off") return "Off";
    const access = service?.access;
    if ((when === "every_chat" || when === "per_chat") && (access === "read" || access === "write")) {
        const action = access === "read" ? "Reads it" : "Can read and change things";
        return `${action} ${when === "every_chat" ? "in every chat." : "in chats where you turn it on."}`;
    }
    return "We can't tell what it may do yet.";
}

export function checkedLabel(checked: number | null, now = Date.now()): string {
    if (typeof checked !== "number" || !Number.isFinite(checked)) return "This box hasn't reported yet.";
    if (checked <= 0) return "Not checked yet";
    const minutes = Math.max(0, Math.floor((now - checked) / 60_000));
    if (minutes === 0) return "Checked just now";
    if (minutes < 60) return `Checked ${minutes} min ago`;
    const hours = Math.floor(minutes / 60);
    return hours < 24 ? `Checked ${hours} hr ago` : `Checked ${Math.floor(hours / 24)} d ago`;
}

export function collectRows<T extends Service | Tool>(
    boxes: Box[],
    select: (box: Box) => T[],
    include: (row: T) => boolean,
) {
    const grouped = new Map<string, { row?: T; reports: Map<number, Set<string>>; needsKey: boolean }>();
    for (const box of boxes) {
        const rows = select(box);
        const included = new Set(rows.filter(include).map((row) => row.id));
        for (const row of rows) {
            const preferred = include(row);
            // A disconnected agent's report should not obscure the service's schedule on this box.
            if (!preferred && included.has(row.id)) continue;
            let group = grouped.get(row.id);
            if (!group) grouped.set(row.id, (group = { reports: new Map(), needsKey: false }));
            if (preferred) group.row ??= row;
            let states = group.reports.get(box.device_id);
            if (!states) group.reports.set(box.device_id, (states = new Set()));
            states.add(whenLabel(row.when));
            group.needsKey ||= "needs_key" in row && row.needs_key === true;
        }
    }
    return [...grouped.values()].flatMap(({ row, reports, needsKey }) =>
        row ? [{ row, state: needsKey ? "Needs a key" : rowState(reports), needsKey }] : [],
    );
}
