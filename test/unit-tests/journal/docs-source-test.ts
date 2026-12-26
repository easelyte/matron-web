/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { JournalDocs } from "../../../src/journal/new/docs/journal";
import { JournalApi, JournalApiError } from "../../../src/journal/api";
import { MatronJournalClient } from "../../../src/journal/client";
import { homeDocs } from "../../../fixtures/design/docs";

const doc = {
    id: "a/b",
    title: "Notes",
    home: { kind: "chat" as const, id: "a b" },
    version: 2,
    updated_at: 123456,
    updated_by: "agent",
    bytes: 4,
} as const;
const changed = { kind: "docs", op: "changed", home: doc.home, doc_id: doc.id, version: 3 } as const;
const flush = async () => {
    await jest.advanceTimersByTimeAsync(100);
};
const api = new JournalApi("https://example.org", "demo");
let request: jest.SpyInstance;
let source: JournalDocs;
let stop: () => void;
const reply = (value: unknown, status = 200) => ({
    status,
    headers: new Map([["etag", '"head"']]) as unknown as Headers,
    body: new TextEncoder().encode(JSON.stringify(value)).buffer,
});
beforeEach(() => {
    jest.useFakeTimers();
    request = jest.spyOn(api, "request").mockResolvedValue(reply({ docs: [doc] }));
    source = new JournalDocs(api, "a b", "m");
    stop = source.subscribe("a b", jest.fn());
});
afterEach(() => {
    stop();
    jest.restoreAllMocks();
    jest.useRealTimers();
});

it("enables only a positive welcome, including on reconnect", async () => {
    const client = new MatronJournalClient();
    const ready = (features?: object) => client["handleReady"]({ kind: "control", op: "hello_ok", features });
    await ready();
    expect(client.getSnapshot().docsEnabled).toBeFalsy();
    await ready({ docs: true });
    expect(client.getSnapshot().docsEnabled).toBe(true);
    await ready({ docs: 1 });
    expect(client.getSnapshot().docsEnabled).toBe(false);
});
it("loads only the active head and revalidates its private ETag", async () => {
    await flush();
    expect(request).toHaveBeenCalledWith("/docs?convo=a%20b", expect.anything());
    expect(source.listDocs("a b")).toEqual([doc]);
    expect(source.listDocs("other")).toEqual([]);
    expect(await source.getVersion("a b", doc.id, 1)).toBeUndefined();
    expect(request).toHaveBeenCalledTimes(1);
    request.mockResolvedValueOnce(reply({ ...doc, markdown: "demo" })).mockResolvedValueOnce(reply(null, 304));
    const head = await source.getVersion("a b", doc.id, 2);
    expect(head?.markdown).toBe("demo");
    expect(await source.getVersion("a b", doc.id, 2)).toBe(head);
    expect(request).toHaveBeenLastCalledWith(
        "/docs/a%2Fb",
        expect.objectContaining({ headers: { "If-None-Match": '"head"' }, cache: "no-store" }),
    );
    stop();
    expect(source.listDocs("a b")).toEqual([]);
    expect(await source.getVersion("a b", doc.id, 2)).toBeUndefined();
});
it("accepts live mission changes after lookup without restarting the chat", async () => {
    await flush();
    source.mission = undefined;
    const frame = { ...changed, home: { kind: "mission" as const, id: "spring" } };
    source.frame(frame);
    await flush();
    expect(request).toHaveBeenCalledTimes(1);
    source.mission = "spring";
    source.frame(frame);
    await flush();
    expect(request).toHaveBeenCalledTimes(2);
});

it("keeps a pending body read through an unrelated list refresh", async () => {
    await flush();
    let finish!: (response: unknown) => void;
    request.mockImplementationOnce(
        () =>
            new Promise((resolve) => {
                finish = resolve;
            }),
    );
    const body = source.getVersion("a b", doc.id, doc.version);
    source.frame({ ...changed, doc_id: "budget" });
    await flush();
    finish(reply({ ...doc, markdown: "Packing list" }));
    await expect(body).resolves.toMatchObject({ markdown: "Packing list" });
});

it("filters homes, coalesces bursts, refreshes after reconnect and aborts on hide", async () => {
    await flush();
    source.frame({ ...changed, home: { kind: "mission" as const, id: "other" } });
    await flush();
    expect(request).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 10; i++) source.frame({ ...changed, home: { kind: "mission" as const, id: "m" } });
    await flush();
    expect(request).toHaveBeenCalledTimes(2);
    source.frame({ kind: "control", op: "hello_ok", features: { docs: true } });
    await flush();
    expect(request).toHaveBeenCalledTimes(3);
    const visible = jest.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    source.frame({ kind: "docs", op: "refresh" });
    await flush();
    expect(request).toHaveBeenCalledTimes(3);
    visible.mockReturnValue("visible");
    document.dispatchEvent(new Event("visibilitychange"));
    await flush();
    expect(request).toHaveBeenCalledTimes(4);
    stop();
    source.frame(changed);
    await flush();
    expect(request).toHaveBeenCalledTimes(4);
});
it("discards superseded lists and reads even when transport ignores abort", async () => {
    let resolve!: (r: unknown) => void;
    request.mockImplementationOnce(
        () =>
            new Promise((done) => {
                resolve = done;
            }),
    );
    await flush();
    source.frame(changed);
    await flush();
    resolve(reply({ docs: [] }));
    await flush();
    expect(source.listDocs("a b")).toEqual([doc]);
    request.mockImplementationOnce(
        () =>
            new Promise((done) => {
                resolve = done;
            }),
    );
    const read = source.getVersion("a b", doc.id, 2);
    stop();
    resolve(reply({ ...doc, markdown: "private" }));
    expect(await read).toBeUndefined();
    expect(JSON.stringify(localStorage)).not.toContain("private");
});
it("retries the same deletion and removes missing documents", async () => {
    await flush();
    request.mockRejectedValueOnce(new Error()).mockRejectedValueOnce(new JournalApiError("", 404));
    await expect(source.remove(source.listDocs("a b")[0])).rejects.toThrow();
    await source.remove(source.listDocs("a b")[0]);
    expect(request.mock.calls[1][1].body).toEqual({ base_version: 2, mutation_key: expect.any(String) });
    expect(request.mock.calls[2][1].body).toEqual(request.mock.calls[1][1].body);
    expect(source.listDocs("a b")).toEqual([]);
});
it("refreshes conflicts and reports deletion during a read", async () => {
    await flush();
    request.mockRejectedValueOnce(new JournalApiError("", 409, "stale_version"));
    await expect(source.remove(source.listDocs("a b")[0])).resolves.toBe("stale");
    await flush();
    expect(request).toHaveBeenCalledTimes(3);
    request.mockRejectedValueOnce(new JournalApiError("", 404));
    await source.getVersion("a b", doc.id, 2);
    expect(source.listDocs("a b")).toEqual([]);
});
it("the design source offers only the head", async () => {
    const { source } = homeDocs("trip", 1_782_000_000_000);
    expect(await source.getVersion("trip", "packing", 1)).toBeUndefined();
    expect(await source.getVersion("trip", "packing", 2)).toMatchObject({ version: 2 });
});

it("retries failed lists, ignores older bodies, and drops a live deletion", async () => {
    request.mockRejectedValueOnce(Error());
    await flush();
    expect(source.status).toBe("failed");
    source.retry();
    await flush();
    expect(source.status).toBeUndefined();
    request.mockResolvedValueOnce(reply({ ...doc, version: 1, markdown: "old" }));
    await expect(source.getVersion("a b", doc.id, 2)).rejects.toThrow();
    source.frame({ ...changed, deleted: true, version: 2 });
    expect(source.listDocs("a b")).toEqual([]);
});
it("never loads while inactive or leaks a body to a second account", async () => {
    await flush();
    request.mockResolvedValueOnce(reply({ ...doc, markdown: "private" }));
    await source.getVersion("a b", doc.id, 2);
    stop();
    const next = new JournalDocs(api, "a b");
    expect(next.listDocs("a b")).toEqual([]);
    expect(await next.getVersion("a b", doc.id, 2)).toBeUndefined();
    expect(request).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(localStorage)).not.toContain("private");
});
it("does not act on a change for another chat or a delete from a stale list", async () => {
    await flush();
    source.frame({ ...changed, home: { kind: "chat" as const, id: "elsewhere" } });
    await flush();
    await expect(source.remove({ ...doc, version: 1 })).rejects.toThrow();
    expect(request).toHaveBeenCalledTimes(1);
});
