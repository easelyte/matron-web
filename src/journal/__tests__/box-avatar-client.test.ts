/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { JournalApi } from "../api";
import { MatronJournalClient } from "../client";
import { decodeServerFrame } from "../frame-decode";
import type { JournalControlFrame, ServerFrame } from "../types";

function setup() {
    const client = new MatronJournalClient();
    const internal = client as unknown as {
        api: JournalApi;
        handleReady(hello: JournalControlFrame): Promise<void>;
        handleFrame(frame: ServerFrame): Promise<void>;
    };
    internal.api = new JournalApi("https://journal.example", "fixture-token");
    return { client, internal };
}

function reply(body: unknown, status = 200): Pick<Response, "status" | "headers" | "arrayBuffer"> {
    return {
        status,
        headers: new Headers({ "content-type": "application/json" }),
        arrayBuffer: async () => new TextEncoder().encode(JSON.stringify(body)).buffer,
    };
}

const fetchMock = jest.fn();
const originalFetch = globalThis.fetch;

beforeEach(() => {
    globalThis.fetch = fetchMock;
    fetchMock.mockReset();
});

afterEach(() => {
    globalThis.fetch = originalFetch;
});

it("takes avatars from hello_ok and device_meta, and applies live changes including removal", async () => {
    const { client, internal } = setup();
    await internal.handleReady({
        kind: "control",
        op: "hello_ok",
        agents: [
            { device_id: 7, name: "box-a", avatar: "picture-1" },
            { device_id: 8, name: "box-b" },
        ],
    });
    expect(client.getSnapshot().boxAvatars).toEqual({ 7: "picture-1" });

    await internal.handleFrame({ kind: "device_meta", device_id: 8, name: "box-b", avatar: "picture-2" });
    await internal.handleFrame({ kind: "device_meta", device_id: 7, name: "box-a" });
    expect(client.getSnapshot().boxAvatars).toEqual({ 7: "picture-1", 8: "picture-2" });

    for (const avatar of ["picture-3", null]) {
        const decoded = decodeServerFrame({ kind: "box_avatar", device_id: 7, avatar });
        expect(decoded).toEqual({ ok: true, frame: { kind: "box_avatar", device_id: 7, avatar } });
        if (decoded.ok) await internal.handleFrame(decoded.frame);
        expect(client.getSnapshot().boxAvatars?.[7]).toBe(avatar);
    }
});

it("reads avatar fields from devices and the sharing roster without regressing a live update", async () => {
    const { client, internal } = setup();
    let answer!: (result: ReturnType<typeof reply>) => void;
    fetchMock.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    const devices = client.listDevices();
    await internal.handleFrame({ kind: "box_avatar", device_id: 7, avatar: "live" });
    const concurrent = client.listDevices();
    answer(
        reply({
            devices: [
                { device_id: 7, kind: "agent", connected: true, is_self: false, avatar: "older" },
                { device_id: 8, kind: "agent", connected: true, is_self: false, avatar: null },
                { device_id: 9, kind: "client", connected: true, is_self: true, avatar: "ignored" },
            ],
        }),
    );
    expect((await devices).map((device) => device.avatar)).toEqual(["older", null, undefined]);
    await concurrent;
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(client.getSnapshot().boxAvatars).toEqual({ 7: "live", 8: null });

    fetchMock.mockResolvedValueOnce(
        reply({
            agents: [{ device_id: 8, name: "box-b", avatar: "roster" }],
            conversations: [{ id: "c1", agent_device_id: 8 }],
        }),
    );
    await expect(client.sessionShareCandidates()).resolves.toEqual(["c1"]);
    expect(client.getSnapshot().boxAvatars?.[8]).toBe("roster");
});

it("uploads before setting the avatar and removes it without uploading", async () => {
    const { client } = setup();
    const bytes = new ArrayBuffer(8);
    const picture = new Blob([bytes], { type: "image/webp" });
    Object.defineProperty(picture, "arrayBuffer", { value: async () => bytes });
    fetchMock
        .mockResolvedValueOnce(reply({ media_id: "picture-1", size: 8, content_type: picture.type }))
        .mockResolvedValueOnce(reply({ device_id: 7, avatar: "picture-1" }))
        .mockResolvedValueOnce(reply({ device_id: 7, avatar: null }));

    await client.setBoxAvatar(7, async () => picture);
    expect(client.getSnapshot().boxAvatars?.[7]).toBe("picture-1");
    await client.setBoxAvatar(7, null);
    expect(client.getSnapshot().boxAvatars?.[7]).toBeNull();
    expect(fetchMock.mock.calls.map(([url, init]) => [String(url), init.method, init.body])).toEqual([
        ["https://journal.example/media", "POST", bytes],
        ["https://journal.example/devices/7/avatar", "PUT", '{"avatar":"picture-1"}'],
        ["https://journal.example/devices/7/avatar", "PUT", '{"avatar":null}'],
    ]);
});

it.each([
    [400, "invalid_box_avatar", "The journal did not accept that picture."],
    [400, "box_avatar_not_found", "That picture is no longer available. Choose it again."],
    [400, "box_avatar_invalid_type", "Choose a PNG, JPEG or WebP picture."],
    [400, "box_avatar_too_large", "The picture exceeds 512 KB."],
    [400, "not_agent_device", "That device is not an agent box."],
    [404, "not_found", "This box is no longer available."],
])("explains a %s %s refusal and keeps the existing avatar", async (status, code, message) => {
    const { client, internal } = setup();
    await internal.handleFrame({ kind: "box_avatar", device_id: 7, avatar: "picture-1" });
    fetchMock.mockResolvedValueOnce(reply({ error: code }, status));
    await expect(client.setBoxAvatar(7, null)).rejects.toThrow(`Couldn't remove the picture. ${message}`);
    expect(client.getSnapshot().boxAvatars?.[7]).toBe("picture-1");
});
