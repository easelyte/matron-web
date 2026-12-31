/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { act } from "react";
import { createRoot } from "react-dom/client";
import { IntegrationsPage } from "../new/integrations/IntegrationsPage";
import type { MatronJournalClient } from "../client";
import { decodeServerFrame } from "../frame-decode";
import {
    applyBoxFrame,
    checkedLabel,
    collectRows,
    readBoxes,
    serviceSentence,
    whenLabel,
    type Service,
} from "../new/integrations/model";
import type { BoxIntegrationsFrame, ServerFrame } from "../types";

jest.mock("../new/integrations/logos/browser.svg", () => "browser.svg");
jest.mock("../new/integrations/logos/calendar.svg", () => "calendar.svg");
jest.mock("../new/integrations/logos/claude.svg", () => "claude.svg");
jest.mock("../new/integrations/logos/contacts.svg", () => "contacts.svg");
jest.mock("../new/integrations/logos/drive.svg", () => "drive.svg");
jest.mock("../new/integrations/logos/gmail.svg", () => "gmail.svg");

const service: Service = {
    id: "gmail",
    name: "Gmail",
    agent: "claude",
    checked_at: 300_000,
    connected: true,
    when: "every_chat",
    access: "read",
    blocked: null,
};
const frame: BoxIntegrationsFrame = {
    kind: "box_integrations",
    device_id: 1,
    reported_at: 600_000,
    services: [],
    tools: [{ id: "browser", name: "Browser", description: "Open pages", when: "off", needs_key: true }],
};
const boxes = readBoxes({
    boxes: [
        { ...frame, name: "laptop", services: [service], tools: [] },
        { ...frame, device_id: 2, name: "desk", services: [{ ...service, when: "per_chat" }], tools: [] },
    ],
});
const services = (value: typeof boxes) =>
    collectRows(
        value,
        (box) => box.services,
        (row) => row.connected === true,
    );

test("labels the reported schedule and groups connected services by id across boxes", () => {
    expect(["every_chat", "per_chat", "off", "unknown"].map((when) => whenLabel(when as Service["when"]))).toEqual([
        "Every chat",
        "Per chat",
        "Off",
        "Can't tell",
    ]);
    expect(services(boxes)).toEqual([{ row: service, state: "Differs per box", needsKey: false }]);
    expect(services([{ ...boxes[0], services: [{ ...service, connected: null }] }])).toEqual([]);
});

test("describes access, blocked checks and check times", () => {
    expect(serviceSentence(service)).toBe("Reads it in every chat.");
    expect(serviceSentence({ ...service, when: "per_chat" })).toBe("Reads it in chats where you turn it on.");
    expect(serviceSentence({ ...service, access: "write" })).toBe("Can read and change things in every chat.");
    expect(serviceSentence({ ...service, when: "off" })).toBe("Off");
    expect(serviceSentence({ ...service, access: null })).toBe("We can't tell what it may do yet.");
    expect(serviceSentence({ ...service, blocked: "agent_too_old" })).toBe("Needs a newer Claude version on this box.");
    expect(serviceSentence({ ...service, agent: "codex", blocked: "agent_too_old" })).toBe(
        "Needs a newer Codex version on this box.",
    );
    expect(serviceSentence({ ...service, blocked: "hooks_off" })).toBe("Off because the safety check isn't running.");
    expect(checkedLabel(300_000, 600_000)).toBe("Checked 5 min ago");
    expect(checkedLabel(null)).toBe("This box hasn't reported yet.");
    // A report without any check time says so; the time of the report is not a check.
    expect(checkedLabel(0)).toBe("Not checked yet");
    // No row for an agent is not the same as off.
    expect(serviceSentence(undefined)).toBe("We can't tell what it may do yet.");
});

test("a live frame replaces only the named box's lists, including when a list becomes empty", () => {
    expect(decodeServerFrame(frame)).toEqual({ ok: true, frame });
    const next = applyBoxFrame(boxes, frame);
    expect(next[0]).toEqual({ device_id: 1, name: "laptop", reported_at: 600_000, services: [], tools: frame.tools });
    expect(next[1]).toBe(boxes[1]);
    expect(services(next)[0].state).toBe("Per chat");
    expect(
        collectRows(
            next,
            (box) => box.tools,
            () => true,
        )[0].state,
    ).toBe("Needs a key");
    expect(applyBoxFrame(next, { ...frame, tools: null })).toBe(next);
    expect(applyBoxFrame(next, { ...frame, device_id: 3 }, "spare")[2].name).toBe("spare");
});

test("an open page reconciles live reports with its GET and refreshes on hello", async () => {
    const environment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
    const previous = environment.IS_REACT_ACT_ENVIRONMENT;
    environment.IS_REACT_ACT_ENVIRONMENT = true;
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    let listen: ((frame: ServerFrame) => void) | undefined;
    let resolve: (value: unknown) => void = () => {};
    const initial = new Promise((done) => {
        resolve = done;
    });
    const readIntegrations = jest.fn().mockReturnValueOnce(initial).mockResolvedValue({ boxes });
    const client = {
        subscribe: () => () => {},
        getSnapshot: () => ({ features: { integrations_v1: true }, agents: [] }),
        addLiveListener: ({ frame }: { frame: (frame: ServerFrame) => void }) => {
            listen = frame;
            return () => {
                listen = undefined;
            };
        },
        readIntegrations,
    } as unknown as MatronJournalClient;
    try {
        expect(readIntegrations).not.toHaveBeenCalled();
        await act(async () => root.render(<IntegrationsPage client={client} />));
        expect(readIntegrations).toHaveBeenCalledTimes(1);
        await act(async () => {
            listen?.(frame);
            resolve({ boxes });
        });
        expect(container.textContent).toContain("Needs a key");
        expect(container.textContent).toContain("Per chat");
        expect(container.textContent).not.toContain("Differs per box");
        await act(async () => listen?.({ kind: "control", op: "hello_ok", features: { integrations_v1: true } }));
        expect(readIntegrations).toHaveBeenCalledTimes(2);
        expect(container.textContent).toContain("Differs per box");
    } finally {
        await act(async () => root.unmount());
        container.remove();
        environment.IS_REACT_ACT_ENVIRONMENT = previous;
    }
    expect(listen).toBeUndefined();
});

test("a service has its logo and its text by the id the box sends, and a tool without a text gets the page's", async () => {
    const environment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
    const previous = environment.IS_REACT_ACT_ENVIRONMENT;
    environment.IS_REACT_ACT_ENVIRONMENT = true;
    const container = document.createElement("div");
    const root = createRoot(container);
    const show = async (value: unknown) => {
        const client = {
            subscribe: () => () => {},
            getSnapshot: () => ({ features: { integrations_v1: true }, agents: [] }),
            addLiveListener: () => () => {},
            readIntegrations: async () => ({ boxes: value }),
        } as unknown as MatronJournalClient;
        await act(async () => root.render(<IntegrationsPage key={Math.random()} client={client} />));
    };
    const rows = () =>
        [...container.querySelectorAll(".mn_IntegrationLogo")].map((logo) => [
            logo.querySelector("img")?.getAttribute("src"),
            logo.parentElement?.querySelector(".mj_SettingsSheet_help")?.textContent,
        ]);
    try {
        const ids = ["gmail", "google_calendar", "google-drive", "google_contacts", "claude_docs"];
        const reported = {
            ...boxes[0],
            services: ids.map((id) => ({ ...service, id, name: id })),
            tools: [{ id: "browser", name: "Browser", description: "", when: "off", needs_key: false }],
        };
        await show([reported]);
        expect(rows()).toEqual([
            ["gmail.svg", "Find and read your email"],
            ["calendar.svg", "See your events and free times"],
            ["drive.svg", "Docs, Sheets, Slides and other files"],
            ["contacts.svg", "Find people and their details"],
            ["claude.svg", "Write and edit documents on claude.ai"],
            ["browser.svg", "Open pages, take screenshots"],
        ]);
        await show([{ ...reported, services: [], tools: [] }]);
        expect(container.textContent).toContain("Nothing is connected yet.");
        await show([{ ...reported, reported_at: null, services: [], tools: [] }]);
        expect(container.textContent).toContain("No box has reported yet.");
    } finally {
        await act(async () => root.unmount());
        environment.IS_REACT_ACT_ENVIRONMENT = previous;
    }
});
