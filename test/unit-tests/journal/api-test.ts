/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { TextDecoder as NodeTextDecoder, TextEncoder as NodeTextEncoder } from "node:util";

import { JournalApi, JournalApiError, parseBoxStatus } from "../../../src/journal/api";
import { type BoxStatus, type DevicesResponse } from "../../../src/journal/types";

const fetchMock = jest.fn();

function jsonResponse(body: unknown, status = 200): Pick<Response, "status" | "headers" | "arrayBuffer"> {
    const encoded = new NodeTextEncoder().encode(JSON.stringify(body));
    return {
        status,
        headers: new Headers({ "Content-Type": "application/json" }),
        arrayBuffer: async () => encoded.buffer,
    };
}

describe("Coordinator requests", () => {
    const api = new JournalApi("https://journal.example", "token");
    const request = { seq: 51, ts: 1000, text: "Check the release" };
    const answer = { seq: 52, ts: 2000, text: "**Ready**" };
    beforeEach(() => {
        globalThis.TextDecoder = NodeTextDecoder as typeof TextDecoder;
        fetchMock.mockReset();
        globalThis.fetch = fetchMock as unknown as typeof fetch;
        delete (window as Window & { electron?: unknown }).electron;
    });

    it("reads newest-first pages with an exclusive cursor, and answers at the request anchor", async () => {
        fetchMock
            .mockResolvedValueOnce(jsonResponse({ requests: [request] }))
            .mockResolvedValueOnce(jsonResponse({ requests: [] }))
            .mockResolvedValueOnce(jsonResponse({ answers: [answer] }));
        const page = await api.coordinatorRequests("c/one");
        expect(page).toEqual([request]);
        await expect(api.coordinatorRequests("c/one", page?.at(-1)?.seq, 200)).resolves.toEqual([]);
        await expect(api.coordinatorAnswers("c/one", request.seq)).resolves.toEqual([answer]);
        expect(fetchMock.mock.calls.map(([url]) => String(url))).toEqual([
            "https://journal.example/convo/c%2Fone/requests?limit=50",
            "https://journal.example/convo/c%2Fone/requests?limit=200&before_seq=51",
            "https://journal.example/convo/c%2Fone/requests/51/answers",
        ]);
        expect(new Headers(fetchMock.mock.calls[0][1].headers).get("authorization")).toBe("Bearer token");
    });

    it("signals unavailable on a list 404 and preserves answer and other list errors", async () => {
        fetchMock
            .mockResolvedValueOnce(jsonResponse({ error: "not_found" }, 404))
            .mockResolvedValueOnce(jsonResponse({ error: "not_found" }, 404))
            .mockResolvedValueOnce(jsonResponse({ error: "forbidden" }, 403));
        await expect(api.coordinatorRequests("c_one")).resolves.toBeUndefined();
        await expect(api.coordinatorAnswers("c_one", 1)).rejects.toMatchObject({ status: 404 });
        await expect(api.coordinatorRequests("c_one")).rejects.toMatchObject({ status: 403 });
    });
});

describe("JournalApi settings", () => {
    beforeEach(() => {
        globalThis.TextDecoder = NodeTextDecoder as typeof TextDecoder;
        fetchMock.mockReset();
        globalThis.fetch = fetchMock as unknown as typeof fetch;
        delete (window as Window & { electron?: unknown }).electron;
    });

    it("reports the current device zone only on authenticated requests", async () => {
        const api = new JournalApi("https://journal.example", "token");
        const options = new Intl.DateTimeFormat().resolvedOptions();
        const zone = jest.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions");
        fetchMock.mockResolvedValue(jsonResponse({ notices: true }));
        try {
            zone.mockReturnValue({ ...options, timeZone: "Asia/Tokyo" });
            await api.settings();
            zone.mockReturnValue({ ...options, timeZone: "UTC" });
            await api.settings();
            await api.forgotPassword("alice");
            zone.mockReturnValue({ ...options, timeZone: undefined as unknown as string });
            await api.settings();
            expect(fetchMock.mock.calls.map(([, request]) => request.headers["X-Matron-Time-Zone"])).toEqual([
                "Asia/Tokyo",
                "UTC",
                undefined,
                undefined,
            ]);
        } finally {
            zone.mockRestore();
        }
    });

    it("reads the full settings view", async () => {
        const view = { notices: true, auto_approve_coordinator_spawns: false };
        fetchMock.mockResolvedValue(jsonResponse(view));
        await expect(new JournalApi("https://journal.example", "token").settings()).resolves.toEqual(view);
        expect(String(fetchMock.mock.calls[0][0])).toBe("https://journal.example/settings");
        expect(fetchMock.mock.calls[0][1].method).toBe("GET");
    });

    it.each([true, false])("patches spawn auto-approval to %s and returns the full view", async (enabled) => {
        const view = { notices: true, auto_approve_coordinator_spawns: enabled };
        fetchMock.mockResolvedValue(jsonResponse(view));
        await expect(
            new JournalApi("https://journal.example", "token").patchSettings({
                auto_approve_coordinator_spawns: enabled,
            }),
        ).resolves.toEqual(view);
        expect(String(fetchMock.mock.calls[0][0])).toBe("https://journal.example/settings");
        expect(fetchMock.mock.calls[0][1].method).toBe("PATCH");
        expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ auto_approve_coordinator_spawns: enabled });
    });
});

describe("JournalApi media previews", () => {
    beforeEach(() => {
        fetchMock.mockReset();
        globalThis.fetch = fetchMock as unknown as typeof fetch;
        delete (window as Window & { electron?: unknown }).electron;
    });

    it("requests the authenticated preview endpoint and preserves its image type", async () => {
        fetchMock.mockResolvedValue({
            status: 200,
            headers: new Headers({ "Content-Type": "image/webp" }),
            arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
        });
        const api = new JournalApi("https://journal.example", "token");
        const blob = await api.media("image-a", true);
        expect(blob.type).toBe("image/webp");
        expect(blob.size).toBe(3);
        expect(String(fetchMock.mock.calls[0][0])).toBe("https://journal.example/media/image-a/preview");
        expect(fetchMock.mock.calls[0][1].method).toBe("GET");
    });
});

describe("JournalApi uploadMedia", () => {
    beforeAll(() => {
        globalThis.TextDecoder = NodeTextDecoder as typeof TextDecoder;
    });

    beforeEach(() => {
        fetchMock.mockReset();
        globalThis.fetch = fetchMock as unknown as typeof fetch;
        delete (window as Window & { electron?: unknown }).electron;
    });

    it("sends the bytes and content type verbatim and returns a structurally valid media response", async () => {
        fetchMock.mockResolvedValue(jsonResponse({ media_id: "media-1", size: 3, content_type: "image/png" }));
        const api = new JournalApi("https://journal.example", "token");
        const bytes = new Uint8Array([1, 2, 3]).buffer;

        await expect(api.uploadMedia(bytes, "image/png")).resolves.toEqual({
            media_id: "media-1",
            size: 3,
            content_type: "image/png",
        });
        expect(String(fetchMock.mock.calls[0][0])).toBe("https://journal.example/media");
        expect(fetchMock.mock.calls[0][1]).toEqual(
            expect.objectContaining({
                method: "POST",
                headers: expect.objectContaining({
                    Authorization: "Bearer token",
                    "Content-Type": "image/png",
                }),
            }),
        );
        expect(fetchMock.mock.calls[0][1].body).toBe(bytes);
    });

    it.each([
        ["an object with no fields", {}],
        ["a null media id", { media_id: null, size: 3, content_type: "image/png" }],
        ["a blank media id", { media_id: "  ", size: 3, content_type: "image/png" }],
        ["a missing size", { media_id: "media-1", content_type: "image/png" }],
        ["a non-number size", { media_id: "media-1", size: "3", content_type: "image/png" }],
        ["a missing content type", { media_id: "media-1", size: 3 }],
        ["a non-string content type", { media_id: "media-1", size: 3, content_type: null }],
    ])("rejects a successful response containing %s", async (_description, body) => {
        fetchMock.mockResolvedValue(jsonResponse(body));
        const api = new JournalApi("https://journal.example", "token");

        const upload = api.uploadMedia(new ArrayBuffer(3), "image/png");

        await expect(upload).rejects.toBeInstanceOf(JournalApiError);
        await expect(upload).rejects.toMatchObject({ status: 200 });
    });

    it.each([
        [413, "too_large", "File too large."],
        [400, "empty", "That file is empty."],
    ])("maps HTTP %i code %s to prose", async (status, code, message) => {
        fetchMock.mockResolvedValue(jsonResponse({ error: code }, status));
        const api = new JournalApi("https://journal.example", "token");

        await expect(api.uploadMedia(new ArrayBuffer(1), "application/octet-stream")).rejects.toMatchObject({
            message,
            status,
            code,
        });
    });

    it("forwards the abort signal to fetch and rejects when it is aborted", async () => {
        fetchMock.mockImplementation(
            (_url: string, init: RequestInit) =>
                new Promise((_resolve, reject) => {
                    init.signal?.addEventListener(
                        "abort",
                        () => reject(new DOMException("The operation was aborted.", "AbortError")),
                        { once: true },
                    );
                }),
        );
        const api = new JournalApi("https://journal.example", "token");
        const controller = new AbortController();

        const upload = api.uploadMedia(new ArrayBuffer(1), "application/octet-stream", controller.signal);
        expect(fetchMock.mock.calls[0][1]).toEqual(expect.objectContaining({ signal: controller.signal }));
        controller.abort();

        await expect(upload).rejects.toMatchObject({ name: "Error", message: "The operation was aborted." });
    });

    it("rejects binary requests in Electron before issuing a POST", async () => {
        const journalRequest = jest.fn();
        (window as Window & { electron?: unknown }).electron = {
            initialise: jest.fn(),
            journalRequest,
        };
        const api = new JournalApi("https://journal.example", "token");

        await expect(api.uploadMedia(new ArrayBuffer(1), "application/octet-stream")).rejects.toMatchObject({
            message: "Attachments aren't supported in the desktop build yet.",
            code: "electron_binary_unsupported",
        });
        expect(journalRequest).not.toHaveBeenCalled();
        expect(fetchMock).not.toHaveBeenCalled();
    });

    describe("with upload progress", () => {
        // A scripted XMLHttpRequest: the test drives progress and the response by hand.
        class FakeXhr {
            public static last: FakeXhr | undefined;
            public method = "";
            public url = "";
            public headers: Record<string, string> = {};
            public body: unknown;
            public responseType = "";
            public status = 0;
            public response: ArrayBuffer | null = null;
            public responseHeaders = "";
            public aborted = false;
            public upload: { onprogress: ((event: ProgressEvent) => void) | null } = { onprogress: null };
            public onload: (() => void) | null = null;
            public onerror: (() => void) | null = null;
            public onabort: (() => void) | null = null;
            public constructor() {
                FakeXhr.last = this;
            }
            public open(method: string, url: string): void {
                this.method = method;
                this.url = url;
            }
            public setRequestHeader(name: string, value: string): void {
                this.headers[name] = value;
            }
            public getAllResponseHeaders(): string {
                return this.responseHeaders;
            }
            public send(body: unknown): void {
                this.body = body;
            }
            public abort(): void {
                this.aborted = true;
                this.onabort?.();
            }
            public progress(loaded: number, total: number): void {
                this.upload.onprogress?.({ lengthComputable: true, loaded, total } as ProgressEvent);
            }
            public respond(status: number, body: unknown): void {
                this.status = status;
                this.responseHeaders = "content-type: application/json\r\n";
                this.response = new NodeTextEncoder().encode(JSON.stringify(body)).buffer as ArrayBuffer;
                this.onload?.();
            }
        }
        const realXhr = globalThis.XMLHttpRequest;

        beforeEach(() => {
            FakeXhr.last = undefined;
            globalThis.XMLHttpRequest = FakeXhr as unknown as typeof XMLHttpRequest;
        });

        afterEach(() => {
            globalThis.XMLHttpRequest = realXhr;
        });

        it("reports the uploaded fraction and resolves with the media response", async () => {
            const api = new JournalApi("https://journal.example", "token");
            const bytes = new Uint8Array([1, 2, 3, 4]).buffer;
            const fractions: number[] = [];

            const upload = api.uploadMedia(bytes, "image/png", undefined, (fraction) => fractions.push(fraction));
            const xhr = FakeXhr.last!;
            expect(xhr.method).toBe("POST");
            expect(xhr.url).toBe("https://journal.example/media");
            expect(xhr.headers).toEqual(
                expect.objectContaining({ Authorization: "Bearer token", "Content-Type": "image/png" }),
            );
            expect(xhr.body).toBe(bytes);
            xhr.progress(1, 4);
            xhr.progress(4, 4);
            xhr.respond(200, { media_id: "media-1", size: 4, content_type: "image/png" });

            await expect(upload).resolves.toEqual({ media_id: "media-1", size: 4, content_type: "image/png" });
            expect(fractions).toEqual([0.25, 1]);
            expect(fetchMock).not.toHaveBeenCalled();
        });

        it("maps an error status to the same prose as the fetch path", async () => {
            const api = new JournalApi("https://journal.example", "token");

            const upload = api.uploadMedia(new ArrayBuffer(1), "image/png", undefined, () => undefined);
            FakeXhr.last!.respond(413, { error: "too_large" });

            await expect(upload).rejects.toMatchObject({ message: "File too large.", status: 413, code: "too_large" });
        });

        it("aborts the request when the signal aborts", async () => {
            const api = new JournalApi("https://journal.example", "token");
            const controller = new AbortController();

            const upload = api.uploadMedia(new ArrayBuffer(1), "image/png", controller.signal, () => undefined);
            controller.abort();

            await expect(upload).rejects.toBeInstanceOf(JournalApiError);
            expect(FakeXhr.last!.aborted).toBe(true);
        });
    });
});

describe("JournalApi snapshot", () => {
    beforeEach(() => {
        fetchMock.mockReset();
        globalThis.fetch = fetchMock as unknown as typeof fetch;
        delete (window as Window & { electron?: unknown }).electron;
    });

    it("forwards cancellation to the browser transport", async () => {
        let transportSignal: AbortSignal | undefined;
        fetchMock.mockImplementation(
            (_url: string, init: RequestInit) =>
                new Promise((_resolve, reject) => {
                    transportSignal = init.signal ?? undefined;
                    init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")), {
                        once: true,
                    });
                }),
        );
        const api = new JournalApi("https://journal.example", "token");
        const controller = new AbortController();

        const snapshot = api.snapshot(controller.signal);
        controller.abort();

        await expect(snapshot).rejects.toMatchObject({ message: "aborted" });
        expect(transportSignal).toBe(controller.signal);
        expect(transportSignal?.aborted).toBe(true);
    });
});

describe("JournalApi devices", () => {
    beforeAll(() => {
        globalThis.TextDecoder = NodeTextDecoder as typeof TextDecoder;
    });

    beforeEach(() => {
        jest.useFakeTimers();
        fetchMock.mockReset();
        globalThis.fetch = fetchMock as unknown as typeof fetch;
        delete (window as Window & { electron?: unknown }).electron;
    });

    afterEach(() => {
        jest.useRealTimers();
    });

    it("rejects a browser request that exceeds the transport-agnostic timeout", async () => {
        let requestSignal: AbortSignal | undefined;
        fetchMock.mockImplementation(
            (_url: string, init: RequestInit) =>
                new Promise((_resolve, reject) => {
                    requestSignal = init.signal ?? undefined;
                    init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")), {
                        once: true,
                    });
                }),
        );
        const api = new JournalApi("https://journal.example", "token");

        const devices = api.devices();
        jest.advanceTimersByTime(10_000);

        await expect(devices).rejects.toMatchObject({ message: "timeout", status: 0 });
        expect(requestSignal?.aborted).toBe(true);
    });

    it("shares a browser devices request between concurrent callers", async () => {
        let resolveRequest!: (response: ReturnType<typeof jsonResponse>) => void;
        fetchMock.mockReturnValue(
            new Promise((resolve) => {
                resolveRequest = resolve;
            }),
        );
        const api = new JournalApi("https://journal.example", "token");

        const first = api.devices();
        const second = api.devices();
        expect(fetchMock).toHaveBeenCalledTimes(1);
        resolveRequest(jsonResponse({ devices: [] }));

        await expect(first).resolves.toEqual({ devices: [] });
        await expect(second).resolves.toEqual({ devices: [] });
    });

    it("times out an Electron request and handles a late rejection from the losing branch", async () => {
        let rejectRequest!: (reason: Error) => void;
        const journalRequest = jest
            .fn()
            .mockImplementationOnce(
                () =>
                    new Promise<never>((_resolve, reject) => {
                        rejectRequest = reject;
                    }),
            )
            .mockResolvedValueOnce({
                status: 200,
                headers: { "Content-Type": "application/json" },
                body: new NodeTextEncoder().encode(JSON.stringify({ devices: [] })).buffer,
            });
        (window as Window & { electron?: unknown }).electron = {
            initialise: jest.fn(),
            journalRequest,
        };
        const api = new JournalApi("https://journal.example", "token");

        const devices = api.devices();
        jest.advanceTimersByTime(10_000);
        await expect(devices).rejects.toMatchObject({ message: "timeout", status: 0 });

        const retry = api.devices();
        expect(journalRequest).toHaveBeenCalledTimes(2);
        await expect(retry).resolves.toEqual({ devices: [] });

        rejectRequest(new Error("late desktop failure"));
        await Promise.resolve();
        expect(journalRequest).toHaveBeenCalledTimes(2);
    });

    it("drops malformed items when at least one roster item is valid", async () => {
        fetchMock.mockResolvedValue(
            jsonResponse({
                devices: [
                    { device_id: "wrong", kind: "agent", connected: true, is_self: false },
                    {
                        device_id: 7,
                        kind: "agent",
                        name: "Workstation",
                        last_seen_at: 123,
                        connected: true,
                        is_self: false,
                    },
                ],
            }),
        );
        const api = new JournalApi("https://journal.example", "token");
        const warning = jest.spyOn(console, "warn").mockImplementation(() => undefined);

        await expect(api.devices()).resolves.toEqual({
            devices: [
                {
                    device_id: 7,
                    kind: "agent",
                    name: "Workstation",
                    last_seen_at: 123,
                    connected: true,
                    is_self: false,
                },
            ],
        });
        expect(warning).toHaveBeenCalledWith("matron:devices", {
            event: "partial_roster",
            rejected_count: 1,
            reasons: [["invalid_device_id"]],
        });
    });

    it.each([
        ["a null envelope", null],
        ["an array envelope", []],
        ["a missing devices field", {}],
        ["a non-array devices field", { devices: null }],
    ])("throws a typed error for %s", async (_description, body) => {
        fetchMock.mockResolvedValue(jsonResponse(body));
        const api = new JournalApi("https://journal.example", "token");

        await expect(api.devices()).rejects.toBeInstanceOf(JournalApiError);
        await expect(api.devices()).rejects.toMatchObject({ status: 200 });
    });

    it("returns a genuinely empty roster", async () => {
        fetchMock.mockResolvedValue(jsonResponse({ devices: [] }));
        const api = new JournalApi("https://journal.example", "token");

        await expect(api.devices()).resolves.toEqual({ devices: [] });
    });

    it("throws when a nonempty roster has no valid items", async () => {
        fetchMock.mockResolvedValue(
            jsonResponse({
                devices: [
                    { device_id: "7", kind: "agent", connected: true, is_self: false },
                    { device_id: 8, kind: "agent", connected: "yes", is_self: false },
                ],
            }),
        );
        const api = new JournalApi("https://journal.example", "token");

        await expect(api.devices()).rejects.toBeInstanceOf(JournalApiError);
    });

    it("returns a typed devices response on success", async () => {
        fetchMock.mockResolvedValue(
            jsonResponse({
                devices: [{ device_id: 7, kind: "agent", connected: false, is_self: false }],
            }),
        );
        const api = new JournalApi("https://journal.example", "token");

        const response: DevicesResponse = await api.devices();

        expect(response.devices).toHaveLength(1);
        expect(response.devices[0]).toMatchObject({ device_id: 7, kind: "agent", connected: false });
    });
});

describe("JournalApi answerAgentSpawn", () => {
    beforeAll(() => {
        globalThis.TextDecoder = NodeTextDecoder as typeof TextDecoder;
    });

    beforeEach(() => {
        fetchMock.mockReset();
        globalThis.fetch = fetchMock as unknown as typeof fetch;
        delete (window as Window & { electron?: unknown }).electron;
    });

    it("POSTs to /agent-spawn/answer with exactly request_id and decision — never always_allow", async () => {
        fetchMock.mockResolvedValue(jsonResponse({ ok: true }));
        const api = new JournalApi("https://journal.example", "token");

        await api.answerAgentSpawn("spawn-1", "approve");

        expect(String(fetchMock.mock.calls[0][0])).toBe("https://journal.example/agent-spawn/answer");
        expect(fetchMock.mock.calls[0][1]).toEqual(
            expect.objectContaining({
                method: "POST",
                headers: expect.objectContaining({
                    Authorization: "Bearer token",
                    "Content-Type": "application/json",
                }),
            }),
        );
        const body = JSON.parse(fetchMock.mock.calls[0][1].body as string) as Record<string, unknown>;
        expect(Object.keys(body).sort()).toEqual(["decision", "request_id"]);
        expect(body).toEqual({ request_id: "spawn-1", decision: "approve" });
    });

    it("sends deny verbatim as the decision", async () => {
        fetchMock.mockResolvedValue(jsonResponse({ ok: true }));
        const api = new JournalApi("https://journal.example", "token");

        await api.answerAgentSpawn("spawn-2", "deny");

        const body = JSON.parse(fetchMock.mock.calls[0][1].body as string) as Record<string, unknown>;
        expect(body).toEqual({ request_id: "spawn-2", decision: "deny" });
    });

    it("rejects with a typed 409 when the request was already resolved", async () => {
        fetchMock.mockResolvedValue(jsonResponse({ error: "already_resolved" }, 409));
        const api = new JournalApi("https://journal.example", "token");

        await expect(api.answerAgentSpawn("spawn-1", "approve")).rejects.toMatchObject({ status: 409 });
    });

    it("rejects with a typed 404 when the request row is gone", async () => {
        fetchMock.mockResolvedValue(jsonResponse({ error: "not_found" }, 404));
        const api = new JournalApi("https://journal.example", "token");

        await expect(api.answerAgentSpawn("spawn-1", "approve")).rejects.toMatchObject({ status: 404 });
    });

    it("rejects with a typed transport error when the network is unreachable", async () => {
        fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
        const api = new JournalApi("https://journal.example", "token");

        await expect(api.answerAgentSpawn("spawn-1", "approve")).rejects.toMatchObject({ status: 0 });
    });
});

describe("JournalApi answerAgentChat", () => {
    beforeAll(() => {
        globalThis.TextDecoder = NodeTextDecoder as typeof TextDecoder;
    });

    beforeEach(() => {
        fetchMock.mockReset();
        globalThis.fetch = fetchMock as unknown as typeof fetch;
        delete (window as Window & { electron?: unknown }).electron;
    });

    it("POSTs exactly room_id, target_device_id and decision to /agent-chat/answer", async () => {
        fetchMock.mockResolvedValue(jsonResponse({ ok: true, delivered: true }));
        const api = new JournalApi("https://journal.example", "token");

        await expect(api.answerAgentChat("room-1", 12, "deny")).resolves.toBe(true);

        expect(String(fetchMock.mock.calls[0][0])).toBe("https://journal.example/agent-chat/answer");
        expect(fetchMock.mock.calls[0][1]).toEqual(expect.objectContaining({ method: "POST" }));
        const body = JSON.parse(fetchMock.mock.calls[0][1].body as string) as Record<string, unknown>;
        expect(body).toEqual({ room_id: "room-1", target_device_id: 12, decision: "deny" });
    });

    it("reports an approval still owed to the target as not delivered", async () => {
        fetchMock.mockResolvedValue(jsonResponse({ ok: true }));
        const api = new JournalApi("https://journal.example", "token");

        await expect(api.answerAgentChat("room-1", 12, "approve")).resolves.toBe(false);
    });

    it("rejects with a typed 409 when the ask is no longer awaiting an answer", async () => {
        fetchMock.mockResolvedValue(jsonResponse({ error: "conflict" }, 409));
        const api = new JournalApi("https://journal.example", "token");

        await expect(api.answerAgentChat("room-1", 12, "approve")).rejects.toMatchObject({ status: 409 });
    });
});

describe("JournalApi messages", () => {
    beforeAll(() => {
        globalThis.TextDecoder = NodeTextDecoder as typeof TextDecoder;
    });

    beforeEach(() => {
        fetchMock.mockReset();
        fetchMock.mockResolvedValue(jsonResponse({ events: [] }));
        globalThis.fetch = fetchMock as unknown as typeof fetch;
        delete (window as Window & { electron?: unknown }).electron;
    });
    it("requests messages before a sequence", async () => {
        const api = new JournalApi("https://journal.example", "token");
        await api.messages("convo-1", 900, 80);
        expect(String(fetchMock.mock.calls[0][0])).toBe(
            "https://journal.example/convo/convo-1/messages?limit=80&before_seq=900",
        );
    });
});

describe("JournalApi search", () => {
    beforeAll(() => {
        globalThis.TextDecoder = NodeTextDecoder as typeof TextDecoder;
    });

    beforeEach(() => {
        fetchMock.mockReset();
        globalThis.fetch = fetchMock as unknown as typeof fetch;
        delete (window as Window & { electron?: unknown }).electron;
    });

    it("requests /search with the url-encoded query + limit and returns the hits", async () => {
        const hits = [
            {
                convo_id: "c1",
                title: "Deploy notes",
                seq: 42,
                ts: 1_700_000_000_000,
                sender: "agent:dev-a",
                snippet: "the **rollout** window",
                live: false,
            },
        ];
        fetchMock.mockResolvedValue(jsonResponse({ hits }));
        const api = new JournalApi("https://journal.example", "token");

        await expect(api.search("roll out", 20)).resolves.toEqual({ hits });
        expect(String(fetchMock.mock.calls[0][0])).toBe("https://journal.example/search?q=roll+out&limit=20");
        expect(fetchMock.mock.calls[0][1]).toEqual(
            expect.objectContaining({
                method: "GET",
                headers: expect.objectContaining({ Authorization: "Bearer token" }),
            }),
        );
    });

    it("forwards an abort signal", async () => {
        fetchMock.mockResolvedValue(jsonResponse({ hits: [] }));
        const api = new JournalApi("https://journal.example", "token");
        const controller = new AbortController();

        await api.search("x", 20, controller.signal);
        expect(fetchMock.mock.calls[0][1]).toEqual(expect.objectContaining({ signal: controller.signal }));
    });

    it("rejects with a typed 400 when the server rejects the query", async () => {
        fetchMock.mockResolvedValue(jsonResponse({ error: "bad_request" }, 400));
        const api = new JournalApi("https://journal.example", "token");

        await expect(api.search("", 20)).rejects.toMatchObject({ status: 400 });
    });

    it("scopes find-in-chat to one conversation in the journal's newest-first mode", async () => {
        const hits = [{ convo_id: "c 1", seq: 9, ts: 1, sender: "user:alice" }];
        fetchMock.mockResolvedValue(jsonResponse({ hits }));
        const api = new JournalApi("https://journal.example", "token");
        const controller = new AbortController();

        await expect(api.searchConversation("c 1", "roll out", 500, controller.signal)).resolves.toEqual({ hits });
        expect(String(fetchMock.mock.calls[0][0])).toBe(
            "https://journal.example/search?q=roll+out&limit=500&mode=recent&convo_id=c+1",
        );
        expect(fetchMock.mock.calls[0][1]).toEqual(expect.objectContaining({ signal: controller.signal }));
    });
});

// GET /devices `status` — the box's last capacity report (protocol.md "Box status"):
// `{reported_at, activity?, limits?, disk?, account?}`. Every block is optional and each is
// dropped on its own when malformed; the device row itself is never rejected over it.
describe("JournalApi devices box status", () => {
    beforeAll(() => {
        globalThis.TextDecoder = NodeTextDecoder as typeof TextDecoder;
    });

    beforeEach(() => {
        fetchMock.mockReset();
        globalThis.fetch = fetchMock as unknown as typeof fetch;
        delete (window as Window & { electron?: unknown }).electron;
    });

    const FULL_STATUS = {
        reported_at: 1790543772640,
        activity: { live_sessions: 5, last_hour: [{ path: "/srv/app", sessions: 2 }] },
        limits: {
            as_of: 1790543772000,
            lines: [
                {
                    id: "session",
                    label: "Session",
                    percent: 13,
                    resets: "Sep 28 at 1:10am (Europe/London)",
                    resets_at: "2026-09-28T00:10:00.000Z",
                },
                { id: "week_all", label: "Week (all models)", percent: 22 },
            ],
        },
        disk: { free_bytes: 56908316672, total_bytes: 1979120929996 },
        account: { email: "alice@example.com" },
    };

    it("parses a full status into a typed BoxStatus on the device", async () => {
        fetchMock.mockResolvedValue(
            jsonResponse({
                devices: [
                    { device_id: 7, kind: "agent", name: "pine", connected: true, is_self: false, status: FULL_STATUS },
                ],
            }),
        );
        const api = new JournalApi("https://journal.example", "token");

        const response = await api.devices();
        const expected: BoxStatus = FULL_STATUS;
        expect(response.devices[0].status).toEqual(expected);
    });

    it("keeps a device whose status is missing or not an object, with no status", async () => {
        fetchMock.mockResolvedValue(
            jsonResponse({
                devices: [
                    { device_id: 7, kind: "agent", connected: true, is_self: false },
                    { device_id: 8, kind: "agent", connected: true, is_self: false, status: "busy" },
                    { device_id: 9, kind: "agent", connected: true, is_self: false, status: [1] },
                ],
            }),
        );
        const api = new JournalApi("https://journal.example", "token");

        const response = await api.devices();
        expect(response.devices).toHaveLength(3);
        for (const device of response.devices) expect(device.status).toBeUndefined();
    });

    it("drops the whole status when reported_at is missing or not a finite number", () => {
        expect(parseBoxStatus({ ...FULL_STATUS, reported_at: undefined })).toBeUndefined();
        expect(parseBoxStatus({ ...FULL_STATUS, reported_at: "yesterday" })).toBeUndefined();
        expect(parseBoxStatus({ ...FULL_STATUS, reported_at: Number.NaN })).toBeUndefined();
    });

    it("drops only the malformed block and keeps the rest", () => {
        const parsed = parseBoxStatus({
            ...FULL_STATUS,
            activity: { live_sessions: "many" },
            limits: { as_of: 1, lines: "none" },
            disk: { free_bytes: 10, total_bytes: 5 },
            account: { email: 42 },
        });
        expect(parsed).toEqual({ reported_at: FULL_STATUS.reported_at });
    });

    it("drops a malformed limits line but keeps the valid ones", () => {
        const parsed = parseBoxStatus({
            reported_at: 1,
            limits: {
                as_of: 1,
                lines: [
                    { id: "session", label: "Session", percent: 13, resets_at: 5 },
                    { id: "week_all", label: "Week (all models)", percent: "22" },
                    null,
                    { id: "week_fable", label: "Week (Fable)", percent: 24, resets: "Oct 1" },
                ],
            },
        });
        expect(parsed).toEqual({
            reported_at: 1,
            limits: {
                as_of: 1,
                lines: [
                    { id: "session", label: "Session", percent: 13 },
                    { id: "week_fable", label: "Week (Fable)", percent: 24, resets: "Oct 1" },
                ],
            },
        });
    });

    it("drops a limits block with no usable lines and a disk block with impossible numbers", () => {
        expect(parseBoxStatus({ reported_at: 1, limits: { as_of: 1, lines: [] } })).toEqual({ reported_at: 1 });
        expect(parseBoxStatus({ reported_at: 1, disk: { free_bytes: -1, total_bytes: 10 } })).toEqual({
            reported_at: 1,
        });
        expect(parseBoxStatus({ reported_at: 1, disk: { free_bytes: 0, total_bytes: 0 } })).toEqual({ reported_at: 1 });
    });

    it("keeps a valid vitals block and drops one that is out of range or incomplete", () => {
        const vitals = { cpu_pct: 12, ram_pct: 70.5, sampled_at_ms: 1_790_000_000_000, extra: 1 };
        expect(parseBoxStatus({ reported_at: 1, vitals })).toEqual({
            reported_at: 1,
            vitals: { cpu_pct: 12, ram_pct: 70.5, sampled_at_ms: 1_790_000_000_000 },
        });
        expect(parseBoxStatus({ reported_at: 1, vitals: { ...vitals, cpu_pct: 101 } })).toEqual({ reported_at: 1 });
        expect(parseBoxStatus({ reported_at: 1, vitals: { ...vitals, ram_pct: "5" } })).toEqual({ reported_at: 1 });
        expect(parseBoxStatus({ reported_at: 1, vitals: { cpu_pct: 1, ram_pct: 2 } })).toEqual({ reported_at: 1 });
    });

    it("ignores unknown fields at every level without throwing", () => {
        const parsed = parseBoxStatus({
            reported_at: 1,
            weather: "sunny",
            activity: { live_sessions: 0, last_hour: [], load: 0.4 },
            limits: { as_of: 1, lines: [{ id: "session", label: "Session", percent: 1, colour: "red" }], model: "x" },
            disk: { free_bytes: 1, total_bytes: 2, mount: "/" },
            account: { email: "a@b.c", plan: "max" },
        });
        expect(parsed).toEqual({
            reported_at: 1,
            activity: { live_sessions: 0, last_hour: [] },
            limits: { as_of: 1, lines: [{ id: "session", label: "Session", percent: 1 }] },
            disk: { free_bytes: 1, total_bytes: 2 },
            account: { email: "a@b.c" },
        });
    });

    it("tolerates a malformed last_hour by keeping live_sessions and the valid entries", () => {
        expect(
            parseBoxStatus({
                reported_at: 1,
                activity: { live_sessions: 2, last_hour: [{ path: "/a", sessions: 1 }, { path: 3 }, "x"] },
            }),
        ).toEqual({ reported_at: 1, activity: { live_sessions: 2, last_hour: [{ path: "/a", sessions: 1 }] } });
        expect(parseBoxStatus({ reported_at: 1, activity: { live_sessions: 2 } })).toEqual({
            reported_at: 1,
            activity: { live_sessions: 2, last_hour: [] },
        });
    });

    it("returns undefined for non-object input", () => {
        expect(parseBoxStatus(undefined)).toBeUndefined();
        expect(parseBoxStatus(null)).toBeUndefined();
        expect(parseBoxStatus("status")).toBeUndefined();
        expect(parseBoxStatus([])).toBeUndefined();
    });
});

describe("JournalApi defaults", () => {
    beforeAll(() => {
        globalThis.TextDecoder = NodeTextDecoder as typeof TextDecoder;
    });

    beforeEach(() => {
        fetchMock.mockReset();
        globalThis.fetch = fetchMock as unknown as typeof fetch;
        delete (window as Window & { electron?: unknown }).electron;
    });

    it("reports the current device zone only on authenticated requests", async () => {
        const api = new JournalApi("https://example.com", "token");
        const options = new Intl.DateTimeFormat().resolvedOptions();
        const zone = jest.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions");
        fetchMock.mockResolvedValue(jsonResponse({ notices: true }));
        try {
            zone.mockReturnValue({ ...options, timeZone: "Asia/Tokyo" });
            await api.settings();
            zone.mockReturnValue({ ...options, timeZone: "UTC" });
            await api.settings();
            await api.forgotPassword("alice");
            zone.mockReturnValue({ ...options, timeZone: undefined as unknown as string });
            await api.settings();
            expect(fetchMock.mock.calls.map(([, request]) => request.headers["X-Matron-Time-Zone"])).toEqual([
                "Asia/Tokyo",
                "UTC",
                undefined,
                undefined,
            ]);
        } finally {
            zone.mockRestore();
        }
    });

    it("GETs /defaults with the device token", async () => {
        fetchMock.mockResolvedValue(jsonResponse({ default_model: "opus[1m]", default_effort: null }));
        const api = new JournalApi("https://journal.example", "token");

        await expect(api.defaults()).resolves.toEqual({ default_model: "opus[1m]", default_effort: null });
        expect(String(fetchMock.mock.calls[0][0])).toBe("https://journal.example/defaults");
        expect(fetchMock.mock.calls[0][1]).toEqual(
            expect.objectContaining({
                method: "GET",
                headers: expect.objectContaining({ Authorization: "Bearer token" }),
            }),
        );
    });

    it("PUTs exactly the keys given, null included, and returns the full new state", async () => {
        fetchMock.mockResolvedValue(jsonResponse({ default_model: null, default_effort: "xhigh" }));
        const api = new JournalApi("https://journal.example", "token");

        await expect(api.putDefaults({ default_model: null })).resolves.toEqual({
            default_model: null,
            default_effort: "xhigh",
        });
        expect(String(fetchMock.mock.calls[0][0])).toBe("https://journal.example/defaults");
        expect(fetchMock.mock.calls[0][1]).toEqual(
            expect.objectContaining({
                method: "PUT",
                headers: expect.objectContaining({ "Content-Type": "application/json" }),
            }),
        );
        expect(JSON.parse(fetchMock.mock.calls[0][1].body as string)).toEqual({ default_model: null });
    });

    it.each([
        ["bad_model", "The journal did not accept that model."],
        ["bad_effort", "The journal did not accept that effort level."],
    ])("rejects a 400 %s with a readable message and the code", async (code, message) => {
        fetchMock.mockResolvedValue(jsonResponse({ error: code }, 400));
        const api = new JournalApi("https://journal.example", "token");

        await expect(api.putDefaults({ default_effort: "turbo" })).rejects.toMatchObject({
            status: 400,
            code,
            message,
        });
    });

    it("reads a missing or empty value as the box default", async () => {
        fetchMock.mockResolvedValue(jsonResponse({ default_model: "" }));
        const api = new JournalApi("https://journal.example", "token");

        await expect(api.defaults()).resolves.toEqual({ default_model: null, default_effort: null });
    });

    it.each([
        ["an array", []],
        ["a numeric model", { default_model: 4, default_effort: null }],
        ["an object effort", { default_model: null, default_effort: { level: "high" } }],
    ])("rejects %s as malformed", async (_label, body) => {
        fetchMock.mockResolvedValue(jsonResponse(body));
        const api = new JournalApi("https://journal.example", "token");

        await expect(api.defaults()).rejects.toBeInstanceOf(JournalApiError);
    });
});

describe("JournalApi box defaults", () => {
    beforeAll(() => {
        globalThis.TextDecoder = NodeTextDecoder as typeof TextDecoder;
    });

    beforeEach(() => {
        fetchMock.mockReset();
        globalThis.fetch = fetchMock as unknown as typeof fetch;
        delete (window as Window & { electron?: unknown }).electron;
    });

    const device = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
        device_id: 7,
        kind: "agent",
        name: "elm",
        connected: true,
        is_self: false,
        ...over,
    });

    it("reads an agent box's defaults from GET /devices", async () => {
        fetchMock.mockResolvedValue(
            jsonResponse({ devices: [device({ defaults: { agent: "codex", model: "gpt-5.1-codex", effort: null } })] }),
        );
        const api = new JournalApi("https://journal.example", "token");

        const { devices } = await api.devices();
        expect(devices[0].defaults).toEqual({ agent: "codex", model: "gpt-5.1-codex", effort: null });
    });

    it("leaves defaults absent on an old journal, and drops a malformed block without rejecting the box", async () => {
        fetchMock.mockResolvedValue(
            jsonResponse({ devices: [device(), device({ device_id: 8, defaults: { agent: 3 } })] }),
        );
        const api = new JournalApi("https://journal.example", "token");

        const { devices } = await api.devices();
        expect(devices.map((entry) => entry.device_id)).toEqual([7, 8]);
        expect("defaults" in devices[0]).toBe(false);
        expect("defaults" in devices[1]).toBe(false);
    });

    it("reads missing keys in a defaults block as unset", async () => {
        fetchMock.mockResolvedValue(jsonResponse({ devices: [device({ defaults: { agent: "claude" } })] }));
        const api = new JournalApi("https://journal.example", "token");

        const { devices } = await api.devices();
        expect(devices[0].defaults).toEqual({ agent: "claude", model: null, effort: null });
    });

    it("PUTs exactly the keys given to /devices/:id/defaults and returns the full new state", async () => {
        fetchMock.mockResolvedValue(
            jsonResponse({ device_id: 7, default_agent: "codex", default_model: null, default_effort: "high" }),
        );
        const api = new JournalApi("https://journal.example", "token");

        await expect(api.putBoxDefaults(7, { default_agent: "codex" })).resolves.toEqual({
            device_id: 7,
            default_agent: "codex",
            default_model: null,
            default_effort: "high",
        });
        expect(String(fetchMock.mock.calls[0][0])).toBe("https://journal.example/devices/7/defaults");
        expect(fetchMock.mock.calls[0][1]).toEqual(
            expect.objectContaining({
                method: "PUT",
                headers: expect.objectContaining({ Authorization: "Bearer token" }),
            }),
        );
        expect(JSON.parse(fetchMock.mock.calls[0][1].body as string)).toEqual({ default_agent: "codex" });
    });

    it("PUTs only {consent} to /coordinator, never the conversation", async () => {
        fetchMock.mockResolvedValue(jsonResponse({ convo_id: "c9", consent: false }));
        const api = new JournalApi("https://journal.example", "token");

        await expect(api.putCoordinatorConsent(false)).resolves.toEqual({ convo_id: "c9", consent: false });
        expect(String(fetchMock.mock.calls[0][0])).toBe("https://journal.example/coordinator");
        expect(fetchMock.mock.calls[0][1]).toEqual(expect.objectContaining({ method: "PUT" }));
        expect(JSON.parse(fetchMock.mock.calls[0][1].body as string)).toEqual({ consent: false });
    });

    it("PUTs only {transfer_consent} to /coordinator, never consent or the conversation", async () => {
        fetchMock.mockResolvedValue(jsonResponse({ convo_id: "c9", consent: true, transfer_consent: true }));
        const api = new JournalApi("https://journal.example", "token");

        await expect(api.putCoordinatorTransferConsent(true)).resolves.toEqual({
            convo_id: "c9",
            consent: true,
            transfer_consent: true,
        });
        expect(String(fetchMock.mock.calls[0][0])).toBe("https://journal.example/coordinator");
        expect(fetchMock.mock.calls[0][1]).toEqual(expect.objectContaining({ method: "PUT" }));
        expect(JSON.parse(fetchMock.mock.calls[0][1].body as string)).toEqual({ transfer_consent: true });
    });

    it.each([
        ["bad_agent", "The journal did not accept that agent."],
        ["bad_model", "The journal did not accept that model."],
        ["bad_effort", "The journal did not accept that effort level."],
        ["not_agent_device", "That device is not an agent box."],
    ])("rejects a 400 %s with a readable message and the code", async (code, message) => {
        fetchMock.mockResolvedValue(jsonResponse({ error: code }, 400));
        const api = new JournalApi("https://journal.example", "token");

        await expect(api.putBoxDefaults(7, { default_model: "?" })).rejects.toMatchObject({
            status: 400,
            code,
            message,
        });
    });

    it("rejects a malformed answer", async () => {
        fetchMock.mockResolvedValue(jsonResponse({ device_id: 7, default_agent: 5 }));
        const api = new JournalApi("https://journal.example", "token");

        await expect(api.putBoxDefaults(7, { default_agent: null })).rejects.toBeInstanceOf(JournalApiError);
    });
});

describe("JournalApi project filing", () => {
    beforeAll(() => {
        globalThis.TextDecoder = NodeTextDecoder as typeof TextDecoder;
    });

    beforeEach(() => {
        fetchMock.mockReset();
        globalThis.fetch = fetchMock as unknown as typeof fetch;
        delete (window as Window & { electron?: unknown }).electron;
    });

    const sent = (): { url: string; init: RequestInit; body: Record<string, unknown> } => ({
        url: String(fetchMock.mock.calls[0][0]),
        init: fetchMock.mock.calls[0][1] as RequestInit,
        body: JSON.parse(fetchMock.mock.calls[0][1].body as string) as Record<string, unknown>,
    });

    it("creates a project with a title, an optional body and an Idempotency-Key", async () => {
        fetchMock.mockResolvedValue(jsonResponse({ project: { id: "pj_1", num: 7 } }, 201));
        const api = new JournalApi("https://journal.example", "token");

        const out = await api.createProject({ title: "Launch", body: "The spring launch" }, "key-1");

        const { url, init, body } = sent();
        expect(url).toBe("https://journal.example/projects");
        expect(init).toEqual(
            expect.objectContaining({
                method: "POST",
                headers: expect.objectContaining({ "Idempotency-Key": "key-1" }),
            }),
        );
        expect(body).toEqual({ title: "Launch", body: "The spring launch" });
        expect(out.project.num).toBe(7);
    });

    it("leaves a blank body out of the create", async () => {
        fetchMock.mockResolvedValue(jsonResponse({ project: { id: "pj_1", num: 7 } }, 201));
        const api = new JournalApi("https://journal.example", "token");

        await api.createProject({ title: "Launch", body: "   " }, "key-1");

        expect(sent().body).toEqual({ title: "Launch" });
    });

    it("merges by POST /projects/:id/merge with optional recipient confirmation", async () => {
        fetchMock.mockResolvedValue(jsonResponse({ project: { id: "pj_2" }, merged: { id: "pj_1" } }));
        const api = new JournalApi("https://journal.example", "token");

        await api.mergeProject("pj_1", "pj_2");

        const { url, init, body } = sent();
        expect(url).toBe("https://journal.example/projects/pj_1/merge");
        expect(init.method).toBe("POST");
        expect(body).toEqual({ into: "pj_2" });

        fetchMock.mockClear();
        await api.mergeProject("pj_1", "pj_2", true, ["ct_bob", 5]);

        expect(sent().body).toEqual({ into: "pj_2", confirm_shared: true, shared_seen: ["ct_bob", 5] });
    });

    it("moves a mission by PATCHing its project", async () => {
        fetchMock.mockResolvedValue(jsonResponse({ mission: { id: "ms_1" } }));
        const api = new JournalApi("https://journal.example", "token");

        await api.patchMission("ms_1", { project: "pj_2" }, "key-2");

        const { url, init, body } = sent();
        expect(url).toBe("https://journal.example/missions/ms_1");
        expect(init.method).toBe("PATCH");
        expect(body).toEqual({ project: "pj_2" });
    });
});

describe("JournalApi changePassword", () => {
    beforeAll(() => {
        globalThis.TextDecoder = NodeTextDecoder as typeof TextDecoder;
    });

    beforeEach(() => {
        fetchMock.mockReset();
        globalThis.fetch = fetchMock as unknown as typeof fetch;
        delete (window as Window & { electron?: unknown }).electron;
    });

    it("POSTs both passwords and the sign-out flag to /password", async () => {
        fetchMock.mockResolvedValue(jsonResponse({ ok: true, signed_out: 2 }));
        const api = new JournalApi("https://journal.example", "token");

        await expect(api.changePassword("old-secret", "new-secret", true)).resolves.toEqual({ signed_out: 2 });

        const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
        expect(String(url)).toBe("https://journal.example/password");
        expect(init.method).toBe("POST");
        expect((init.headers as Record<string, string>).Authorization).toBe("Bearer token");
        expect(JSON.parse(String(init.body))).toEqual({
            old_password: "old-secret",
            new_password: "new-secret",
            sign_out_others: true,
        });
    });

    it("reads an older journal's bare { ok: true } as nobody signed out", async () => {
        fetchMock.mockResolvedValue(jsonResponse({ ok: true }));
        const api = new JournalApi("https://journal.example", "token");

        await expect(api.changePassword("old-secret", "new-secret", false)).resolves.toEqual({ signed_out: 0 });
        expect(JSON.parse(String(fetchMock.mock.calls[0][1].body)).sign_out_others).toBe(false);
    });

    it.each([
        [401, { error: "bad_password" }, "bad_password", "That password is incorrect."],
        [400, { error: "weak_password" }, "weak_password", "Use at least 8 characters."],
        [400, { error: "bad_request" }, "bad_request", "The journal server returned HTTP 400."],
        [403, { error: "forbidden" }, "forbidden", "This device is not allowed to perform that action."],
    ])("maps HTTP %i %j to a typed error", async (status, body, code, message) => {
        fetchMock.mockResolvedValue(jsonResponse(body, status));
        const api = new JournalApi("https://journal.example", "token");

        const error = await api.changePassword("old-secret", "new-secret", true).catch((e: unknown) => e);
        expect(error).toBeInstanceOf(JournalApiError);
        expect(error).toMatchObject({ status, code, message });
    });

    it("carries a lockout's retry_after", async () => {
        fetchMock.mockResolvedValue(jsonResponse({ error: "locked_out", retry_after: 600 }, 429));
        const api = new JournalApi("https://journal.example", "token");

        await expect(api.changePassword("old-secret", "new-secret", true)).rejects.toMatchObject({
            status: 429,
            code: "locked_out",
            retryAfter: 600,
        });
    });
});

describe("JournalApi password reset and account email", () => {
    beforeAll(() => {
        globalThis.TextDecoder = NodeTextDecoder as typeof TextDecoder;
    });

    beforeEach(() => {
        fetchMock.mockReset();
        globalThis.fetch = fetchMock as unknown as typeof fetch;
        delete (window as Window & { electron?: unknown }).electron;
    });

    const call = (n = 0): { url: string; init: RequestInit; body: unknown } => {
        const [url, init] = fetchMock.mock.calls[n] as [string, RequestInit];
        return { url: String(url), init, body: init.body ? JSON.parse(String(init.body)) : undefined };
    };
    const headers = (n = 0): Record<string, string> => (call(n).init.headers ?? {}) as Record<string, string>;

    it("asks GET /password/forgot without a token, and reads a 404 as off", async () => {
        const api = new JournalApi("https://journal.example");
        fetchMock.mockResolvedValueOnce(jsonResponse({ enabled: true }));
        await expect(api.forgotPasswordEnabled()).resolves.toBe(true);
        expect(call().url).toBe("https://journal.example/password/forgot");
        expect(headers().Authorization).toBeUndefined();

        fetchMock.mockResolvedValueOnce(jsonResponse({ enabled: false }));
        await expect(api.forgotPasswordEnabled()).resolves.toBe(false);
        fetchMock.mockResolvedValueOnce(jsonResponse({ error: "not_found" }, 404));
        await expect(api.forgotPasswordEnabled()).resolves.toBe(false);
        fetchMock.mockResolvedValueOnce(jsonResponse({ error: "internal" }, 500));
        await expect(api.forgotPasswordEnabled()).rejects.toMatchObject({ status: 500 });
    });

    it("POSTs the identifier to /password/forgot without a token", async () => {
        fetchMock.mockResolvedValue(jsonResponse({ ok: true }));
        await new JournalApi("https://journal.example").forgotPassword("alice@example.com");
        expect(call()).toMatchObject({
            url: "https://journal.example/password/forgot",
            init: { method: "POST" },
            body: { identifier: "alice@example.com" },
        });
        expect(headers().Authorization).toBeUndefined();
    });

    it("surfaces a rate limit on /password/forgot", async () => {
        fetchMock.mockResolvedValue(jsonResponse({ error: "rate_limited" }, 429));
        await expect(new JournalApi("https://journal.example").forgotPassword("alice")).rejects.toMatchObject({
            status: 429,
            code: "rate_limited",
        });
    });

    it("POSTs the token and new password to /password/reset", async () => {
        fetchMock.mockResolvedValue(jsonResponse({ ok: true, signed_out: 3 }));
        const api = new JournalApi("https://journal.example");
        await expect(api.resetPassword("tok", "new-secret")).resolves.toEqual({ signed_out: 3 });
        expect(call()).toMatchObject({
            url: "https://journal.example/password/reset",
            init: { method: "POST" },
            body: { token: "tok", new_password: "new-secret" },
        });
        expect(headers().Authorization).toBeUndefined();
    });

    it("maps a spent or unknown reset token", async () => {
        fetchMock.mockResolvedValue(jsonResponse({ error: "invalid_token" }, 400));
        await expect(
            new JournalApi("https://journal.example").resetPassword("tok", "new-secret"),
        ).rejects.toMatchObject({
            status: 400,
            code: "invalid_token",
            message: "This link has expired or has already been used. Ask for a new one.",
        });
    });

    it("reads GET /account/email", async () => {
        const api = new JournalApi("https://journal.example", "token");
        fetchMock.mockResolvedValueOnce(jsonResponse({ email: "alice@example.com", reset_by_email: true }));
        await expect(api.accountEmail()).resolves.toEqual({ email: "alice@example.com", reset_by_email: true });
        expect(headers().Authorization).toBe("Bearer token");
        fetchMock.mockResolvedValueOnce(jsonResponse({ email: null, reset_by_email: false }));
        await expect(api.accountEmail()).resolves.toEqual({ email: null, reset_by_email: false });
    });

    it("PUTs the password and address to /account/email, null to remove it", async () => {
        const api = new JournalApi("https://journal.example", "token");
        fetchMock.mockResolvedValueOnce(jsonResponse({ email: "alice@example.com" }));
        await expect(api.setAccountEmail("secret-1", "alice@example.com")).resolves.toEqual({
            email: "alice@example.com",
        });
        expect(call()).toMatchObject({
            url: "https://journal.example/account/email",
            init: { method: "PUT" },
            body: { password: "secret-1", email: "alice@example.com" },
        });
        fetchMock.mockResolvedValueOnce(jsonResponse({ email: null }));
        await expect(api.setAccountEmail("secret-1", null)).resolves.toEqual({ email: null });
        expect(call(1).body).toEqual({ password: "secret-1", email: null });
    });

    it.each([
        [401, { error: "bad_password" }, "bad_password", "That password is incorrect."],
        [400, { error: "bad_email" }, "bad_email", "Enter a valid email address."],
        [409, { error: "email_taken" }, "email_taken", "Another account already uses that address."],
    ])("maps PUT /account/email HTTP %i %j", async (status, body, code, message) => {
        fetchMock.mockResolvedValue(jsonResponse(body, status));
        await expect(
            new JournalApi("https://journal.example", "token").setAccountEmail("x", "alice@example.com"),
        ).rejects.toMatchObject({ status, code, message });
    });

    it("lists users with their addresses and sets one by PUT /users/:id/email", async () => {
        const api = new JournalApi("https://journal.example", "token");
        fetchMock.mockResolvedValueOnce(
            jsonResponse({
                users: [
                    { id: 1, name: "alice", email: "alice@example.com", is_admin: true, created_at: 1 },
                    { id: 2, name: "bob", email: null, is_admin: false },
                    { name: "broken" },
                ],
            }),
        );
        await expect(api.listUsers()).resolves.toEqual([
            { id: 1, name: "alice", email: "alice@example.com", is_admin: true },
            { id: 2, name: "bob", email: null, is_admin: false },
        ]);

        fetchMock.mockResolvedValueOnce(jsonResponse({ user: { id: 2, name: "bob", email: "bob@example.com" } }));
        await expect(api.setUserEmail(2, "bob@example.com")).resolves.toMatchObject({ email: "bob@example.com" });
        expect(call(1)).toMatchObject({
            url: "https://journal.example/users/2/email",
            init: { method: "PUT" },
            body: { email: "bob@example.com" },
        });
    });
});

describe("JournalApi contact actions", () => {
    beforeEach(() => {
        globalThis.TextDecoder = NodeTextDecoder as typeof TextDecoder;
        fetchMock.mockReset();
        globalThis.fetch = fetchMock as unknown as typeof fetch;
        delete (window as Window & { electron?: unknown }).electron;
    });

    it.each([
        ["remove", "", "DELETE"],
        ["block", "/block", "POST"],
        ["unblock", "/unblock", "POST"],
        ["approve", "/answer", "POST"],
        ["decline", "/answer", "POST"],
    ] as const)("sends %s to the contact route", async (action, suffix, method) => {
        const contact = { id: "ct_1", address: "bob", state: "active" };
        fetchMock.mockResolvedValue(jsonResponse({ contact }));
        const api = new JournalApi("https://example.com", "token");
        await expect(api.contactAction("ct_1", action)).resolves.toEqual(contact);
        expect(String(fetchMock.mock.calls[0][0])).toBe("https://example.com/contacts/ct_1" + suffix);
        expect(fetchMock.mock.calls[0][1].method).toBe(method);
        if (suffix === "/answer") expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ decision: action });
        else expect(fetchMock.mock.calls[0][1].body).toBeUndefined();
    });
});

describe("JournalApi sharing", () => {
    beforeEach(() => {
        globalThis.TextDecoder = NodeTextDecoder as typeof TextDecoder;
        fetchMock.mockReset();
        globalThis.fetch = fetchMock as unknown as typeof fetch;
        delete (window as Window & { electron?: unknown }).electron;
    });

    const grant = { id: "gr_fixture", level: "read" };
    const session = { id: "ss_fixture", state: "active" };
    const room = { id: "pr_fixture", state: "active" };
    const share = { contact: "ct_fixture", level: "read" as const };
    const handover = { contact: "ct_fixture", level: "owner" as const, brief: "Review", keep_level: "read" as const };

    it.each([
        ["GET", "/grants?direction=out", undefined, { grants: [grant] }, [grant], (api: JournalApi) => api.grants()],
        [
            "POST",
            "/missions/ms%2F1/shares",
            share,
            { grant },
            grant,
            (api: JournalApi) => api.share("mission", "ms/1", share),
        ],
        [
            "POST",
            "/projects/pj%2F1/shares",
            handover,
            { grant },
            grant,
            (api: JournalApi) => api.share("project", "pj/1", handover),
        ],
        ["DELETE", "/grants/gr%2F1", undefined, {}, undefined, (api: JournalApi) => api.revokeGrant("gr/1")],
        [
            "GET",
            "/session-shares",
            undefined,
            { session_shares: [session] },
            [session],
            (api: JournalApi) => api.sessionShares(),
        ],
        [
            "GET",
            "/session-shares?convo_id=chat%2F1",
            undefined,
            { session_shares: [session] },
            [session],
            (api: JournalApi) => api.sessionShares("chat/1"),
        ],
        [
            "POST",
            "/session-shares",
            { convo_id: "chat/1", contact: "ct_fixture" },
            { session_share: session },
            session,
            (api: JournalApi) => api.shareSession("chat/1", "ct_fixture"),
        ],
        ["DELETE", "/session-shares/ss%2F1", undefined, {}, undefined, (api: JournalApi) => api.unshareSession("ss/1")],
        [
            "POST",
            "/session-shares/ss%2F1/answer",
            { decision: "approve" },
            { session_share: session },
            session,
            (api: JournalApi) => api.answerSessionShare("ss/1", "approve"),
        ],
        [
            "GET",
            "/person-rooms/pr%2F1",
            undefined,
            { person_room: room },
            room,
            (api: JournalApi) => api.personRoom("pr/1"),
        ],
        [
            "POST",
            "/person-rooms/pr%2F1/answer",
            { decision: "decline" },
            { person_room: room },
            room,
            (api: JournalApi) => api.answerPersonRoom("pr/1", "decline"),
        ],
    ] as const)("%s %s", async (method, path, body, response, result, call) => {
        fetchMock.mockResolvedValue(jsonResponse(response));
        await expect(call(new JournalApi("https://journal.example", "token"))).resolves.toEqual(result);
        expect(String(fetchMock.mock.calls[0][0])).toBe("https://journal.example" + path);
        expect(fetchMock.mock.calls[0][1].method).toBe(method);
        if (body !== undefined) expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual(body);
    });
});

describe("JournalApi subject sharing", () => {
    beforeEach(() => {
        globalThis.TextDecoder = NodeTextDecoder as typeof TextDecoder;
        fetchMock.mockReset();
        globalThis.fetch = fetchMock as unknown as typeof fetch;
    });
    it("uses the journal target roster rather than treating every snapshot row as shareable", async () => {
        const api = new JournalApi("https://example.test", "token");
        fetchMock.mockResolvedValue(
            jsonResponse({
                agents: [{ device_id: 7 }],
                conversations: [
                    { id: "normal", agent_device_id: 7 },
                    { id: "agentless", agent_device_id: null },
                    { id: "removed-box", agent_device_id: 8 },
                    { id: "channel", agent_device_id: 7, kind: "channel" },
                ],
            }),
        );
        await expect(api.sessionShareCandidates()).resolves.toEqual(["normal"]);
        expect(String(fetchMock.mock.calls[0][0])).toBe("https://example.test/roster");
    });

    it("lists active contacts and mission grants, then reads 201 raise and 200 lower responses", async () => {
        const base = "https://example.test";
        const api = new JournalApi(base, "token");
        const row = { id: "gr_alice", state: "active", level: "read" };
        const raised = { ...row, pending_level: "contribute", pending_state: "pending" };
        fetchMock
            .mockResolvedValueOnce(jsonResponse({ contacts: [] }))
            .mockResolvedValueOnce(jsonResponse({ grants: [row] }))
            .mockResolvedValueOnce(jsonResponse({ grant: raised, pending: "peer" }, 201))
            .mockResolvedValueOnce(jsonResponse({ grant: row }, 200))
            .mockResolvedValueOnce(jsonResponse({ grant: { ...row, state: "revoked" } }));
        await expect(api.contacts(undefined, "active")).resolves.toEqual([]);
        await expect(api.subjectShares("mission", "fixture")).resolves.toEqual([row]);
        await expect(api.changeMissionShare("fixture", "gr_alice", "contribute")).resolves.toEqual(raised);
        await expect(api.changeMissionShare("fixture", "gr_alice", "read")).resolves.toEqual(row);
        await api.removeMissionShare("fixture", "gr_alice");
        expect(fetchMock.mock.calls.map(([url, options]) => [String(url), options.method])).toEqual([
            [base + "/contacts?state=active", "GET"],
            [base + "/missions/fixture/shares", "GET"],
            [base + "/missions/fixture/shares/gr_alice", "PATCH"],
            [base + "/missions/fixture/shares/gr_alice", "PATCH"],
            [base + "/missions/fixture/shares/gr_alice", "DELETE"],
        ]);
        expect(JSON.parse(fetchMock.mock.calls[2][1].body)).toEqual({ level: "contribute" });
        expect(JSON.parse(fetchMock.mock.calls[3][1].body)).toEqual({ level: "read" });
    });
});

describe("JournalApi.login", () => {
    it("tells the journal the sign-in is a browser session", async () => {
        const prior = globalThis.fetch;
        globalThis.fetch = fetchMock;
        fetchMock.mockReset();
        try {
            fetchMock.mockResolvedValueOnce(jsonResponse({ token: "t", device_id: 7, user_id: 1 }));
            const api = new JournalApi("https://journal.example");
            await expect(api.login("alice", "hunter22", "alice's browser")).resolves.toEqual({
                token: "t",
                device_id: 7,
                user_id: 1,
            });
            const [url, init] = fetchMock.mock.calls[0];
            expect(String(url)).toBe("https://journal.example/login");
            expect(JSON.parse(init.body)).toEqual({
                username: "alice",
                password: "hunter22",
                device_name: "alice's browser",
                platform: "web",
            });
        } finally {
            globalThis.fetch = prior;
        }
    });
});
