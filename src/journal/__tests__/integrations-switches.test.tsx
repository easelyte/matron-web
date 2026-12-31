/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { JournalApiError } from "../api";
import type { MatronJournalClient } from "../client";
import { decodeServerFrame } from "../frame-decode";
import { IntegrationsPage } from "../new/integrations/IntegrationsPage";
import { collectRows, readBoxes, switchState, type Service } from "../new/integrations/model";
import type { ServerFrame } from "../types";

jest.mock("../new/integrations/logos/browser.svg", () => "browser.svg");
jest.mock("../new/integrations/logos/calendar.svg", () => "calendar.svg");
jest.mock("../new/integrations/logos/claude.svg", () => "claude.svg");
jest.mock("../new/integrations/logos/contacts.svg", () => "contacts.svg");
jest.mock("../new/integrations/logos/drive.svg", () => "drive.svg");
jest.mock("../new/integrations/logos/gmail.svg", () => "gmail.svg");

const environment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
let previous: boolean | undefined;
let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
    previous = environment.IS_REACT_ACT_ENVIRONMENT;
    environment.IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
});

afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    environment.IS_REACT_ACT_ENVIRONMENT = previous;
    jest.useRealTimers();
});

const gmail: Service = {
    id: "gmail",
    name: "Gmail",
    agent: "claude",
    checked_at: 1,
    connected: true,
    when: "every_chat",
    access: "read",
    blocked: null,
    settable: true,
};
const codex: Service = { ...gmail, agent: "codex", settable: undefined };
const studio = {
    device_id: 1,
    name: "studio",
    reported_at: 1,
    services: [gmail, codex],
    tools: [],
    settings_rev: null as number | null | undefined,
};
const record = (rev: number, when: string) => ({ rev, services: [{ id: "gmail", agent: "claude", when }] });

async function open(
    box: object = studio,
    {
        feature = true,
        connected = true,
        write = jest.fn(async (..._args: unknown[]): Promise<unknown> => record(1, "off")),
    } = {},
) {
    let listen: (frame: ServerFrame) => void = () => {};
    const snapshot = {
        features: { integrations_v1: true, ...(feature && { integrations_settings_v1: true }) },
        agents: [],
    };
    const devices = jest.fn(async () => [{ device_id: 1, connected }]);
    const read = jest.fn(async () => ({ boxes: [box] }));
    const client = {
        subscribe: () => () => {},
        getSnapshot: () => snapshot,
        addLiveListener: ({ frame }: { frame: (frame: ServerFrame) => void }) => {
            listen = frame;
            return () => {};
        },
        readIntegrations: read,
        writeIntegration: write,
        listDevices: devices,
    } as unknown as MatronJournalClient;
    await act(async () => root.render(<IntegrationsPage client={client} />));
    return {
        write,
        read,
        devices,
        send: (frame: ServerFrame) => act(async () => listen(frame)),
    };
}

const click = (element: Element | undefined | null) => act(async () => (element as HTMLElement).click());
const button = (label: string) =>
    [...container.querySelectorAll("button")].find((element) => element.textContent === label);
const openGmail = () => click(container.querySelector(".mn_IntegrationRow"));
const group = () => container.querySelector('[role="group"][aria-label="When Claude can use Gmail on studio"]');
const pressed = () => group()?.querySelector('[aria-pressed="true"]')?.textContent;
const state = () => container.querySelector('.mn_IntegrationSwitchRow [role="status"]')?.textContent;
const applied = (settings_rev: number | null): ServerFrame => ({
    kind: "box_integrations",
    device_id: 1,
    reported_at: 2,
    services: [gmail, codex],
    tools: [],
    settings_rev,
});

test("saves a choice, says Saving until the box reports that rev, and leaves Codex alone", async () => {
    let answer: (value: unknown) => void = () => {};
    const page = await open(studio, { write: jest.fn(() => new Promise((done) => (answer = done))) });
    expect(container.textContent).not.toContain("You can't change anything here yet.");
    await openGmail();
    expect([...group()!.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Off", "Every chat"]);
    expect(pressed()).toBe("Every chat");
    expect(container.querySelectorAll('[role="group"]')).toHaveLength(1);
    expect(container.textContent).toContain(
        "Turning it off works at once, also in open chats. Turning it on counts for new chats.",
    );
    await click(button("Off"));
    expect(page.write).toHaveBeenCalledWith(1, "gmail", "off");
    expect(pressed()).toBe("Off");
    expect(state()).toBe("Saving…");
    // Nothing else is sent while this one is on its way.
    await click(button("Every chat"));
    expect(page.write).toHaveBeenCalledTimes(1);
    await act(async () => answer(record(1, "off")));
    expect(state()).toBe("Saving…");
    await page.send(applied(1));
    expect(state()).toBe("Reads it in every chat.");
    expect(pressed()).toBe("Off");
});

test("says it is waiting for a box that is offline", async () => {
    const page = await open({ ...studio, settings_rev: 1, settings: record(2, "off") }, { connected: false });
    await openGmail();
    expect(state()).toBe("Waiting for studio");
    expect(pressed()).toBe("Off");
    await page.send(applied(2));
    expect(state()).toBe("Reads it in every chat.");
});

test("asks again whether the box is online only while it has something to apply", async () => {
    jest.useFakeTimers();
    const page = await open({ ...studio, settings_rev: 1, settings: record(2, "off") });
    const first = page.devices.mock.calls.length;
    await act(async () => void jest.advanceTimersByTime(5000));
    expect(page.devices.mock.calls.length).toBe(first + 1);
    await page.send(applied(2));
    const settled = page.devices.mock.calls.length;
    await act(async () => void jest.advanceTimersByTime(20000));
    expect(page.devices.mock.calls.length).toBe(settled);
});

test("a failed save shows the old choice with Retry, and Retry sends it again", async () => {
    const write = jest.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue(record(1, "off"));
    await open(studio, { write });
    await openGmail();
    await click(button("Off"));
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("Couldn't save this");
    expect(pressed()).toBe("Every chat");
    await click(button("Retry"));
    expect(write).toHaveBeenLastCalledWith(1, "gmail", "off");
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(pressed()).toBe("Off");
});

test("a refusal as not settable says so without Retry and reads the boxes again", async () => {
    const write = jest.fn().mockRejectedValue(new JournalApiError("no", 409, "not_settable"));
    const page = await open(studio, { write });
    await openGmail();
    await click(button("Off"));
    expect(container.querySelector('[role="alert"]')?.textContent).toBe("studio can't switch this right now.");
    expect(button("Retry")).toBeUndefined();
    expect(page.read).toHaveBeenCalledTimes(2);
});

test.each([
    ["a box without the feature", { ...studio, settings_rev: undefined }, {}],
    ["a service the box can't switch", { ...studio, services: [{ ...gmail, settable: undefined }] }, {}],
    ["a server without the feature", studio, { feature: false }],
])("shows no switch for %s", async (_name, box, options) => {
    await open(box, options);
    expect(container.textContent).toContain("You can't change anything here yet.");
    await openGmail();
    expect(group()).toBeNull();
    expect(container.textContent).not.toContain("Turning it off works at once");
});

test("a saved setting the box no longer offers can still be turned off, not on", async () => {
    await open({
        ...studio,
        services: [{ ...gmail, settable: undefined }],
        settings_rev: 1,
        settings: record(1, "every_chat"),
    });
    await openGmail();
    expect(button("Every chat")!.disabled).toBe(true);
    expect(button("Off")!.disabled).toBe(false);
});

test("Per chat shows where the box reports it and can't be chosen", async () => {
    const page = await open({ ...studio, services: [{ ...gmail, when: "per_chat" }] });
    await openGmail();
    expect(pressed()).toBe("Per chat");
    await click(button("Per chat"));
    expect(page.write).not.toHaveBeenCalled();
    await click(button("Off"));
    expect(button("Per chat")).toBeUndefined();
});

test("offers the switch on a box that has never seen the service connected", async () => {
    const other = { ...studio, device_id: 2, name: "laptop", services: [{ ...gmail, connected: null }] };
    const page = await open();
    page.read.mockResolvedValue({ boxes: [studio, other] });
    await page.send({ kind: "control", op: "hello_ok" });
    await openGmail();
    expect(container.querySelectorAll('[role="group"]')).toHaveLength(2);
});

test("live records replace the old one, also with a lower rev, and a late answer does not undo them", async () => {
    let answer: (value: unknown) => void = () => {};
    const frame = { kind: "integrations_settings", device_id: 1, ...record(1, "every_chat") } as ServerFrame;
    expect(decodeServerFrame(frame)).toEqual({ ok: true, frame });
    const page = await open(
        { ...studio, settings_rev: 7, settings: record(7, "off") },
        { write: jest.fn(() => new Promise((done) => (answer = done))) },
    );
    await openGmail();
    expect(state()).toBe("Reads it in every chat.");
    // A restored server counts from lower; the box has not applied that rev yet.
    await page.send(frame);
    expect(pressed()).toBe("Every chat");
    expect(state()).toBe("Saving…");
    await click(button("Off"));
    await page.send({ kind: "integrations_settings", device_id: 1, ...record(3, "every_chat") });
    await act(async () => answer(record(2, "off")));
    expect(pressed()).toBe("Every chat");
});

test("reads saved records from the list and tells agents that differ apart", () => {
    const [box] = readBoxes({ boxes: [{ ...studio, settings_rev: 1, settings: record(2, "off") }] });
    expect(switchState(box, "gmail")).toEqual({ value: "off", settable: true, pending: true });
    const rows = (services: Service[]) =>
        collectRows(
            [{ ...box, services }],
            (b) => b.services,
            (row) => row.connected === true,
        )[0].state;
    expect(rows([{ ...gmail, when: "off" }, codex])).toBe("Differs");
    expect(rows([{ ...gmail, when: "unknown" }, codex])).toBe("Can't tell");
});
