/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import {
    JournalConnection,
    PING_INTERVAL_MS,
    PONG_TIMEOUT_MS,
    QUICK_PONG_TIMEOUT_MS,
    OFFLINE_NOTICE,
    RECONNECTING_NOTICE,
} from "../../../src/journal/connection";
import { type ServerFrame } from "../../../src/journal/types";

interface ConnectionInternals {
    welcomed: boolean;
    socket?: WebSocket;
    handleFrame(frame: ServerFrame, socket: WebSocket): Promise<void>;
}

function callbacks() {
    return {
        cursor: jest.fn().mockResolvedValue(0),
        onFrame: jest.fn().mockResolvedValue(undefined),
        onReady: jest.fn().mockResolvedValue(undefined),
        onSnapshotRequired: jest.fn().mockResolvedValue(undefined),
        onRevoked: jest.fn(),
        onState: jest.fn(),
    };
}

function harness() {
    const connectionCallbacks = callbacks();
    const connection = new JournalConnection(
        "https://journal.example",
        "token",
        connectionCallbacks,
        () => "request-1",
    );
    const socket = { close: jest.fn() } as unknown as WebSocket;
    const internal = connection as unknown as ConnectionInternals;
    return { connection, connectionCallbacks, internal, socket };
}

async function frame(internal: ConnectionInternals, socket: WebSocket, value: Record<string, unknown>): Promise<void> {
    await internal.handleFrame(value as unknown as ServerFrame, socket);
}

describe("JournalConnection RPC transport", () => {
    beforeEach(() => {
        jest.useFakeTimers();
    });

    afterEach(() => {
        jest.restoreAllMocks();
        jest.useRealTimers();
    });

    it("reads the device zone at each send, only for messages and prompt replies", () => {
        const { connection, internal } = harness();
        jest.useRealTimers();
        const send = jest.fn();
        internal.welcomed = true;
        internal.socket = { readyState: WebSocket.OPEN, send } as unknown as WebSocket;
        const options = new Intl.DateTimeFormat().resolvedOptions();
        const zone = jest.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions");
        const message = { op: "send", payload: { body: "hello" } };
        zone.mockReturnValue({ ...options, timeZone: "UTC" });
        connection.send(message);
        zone.mockReturnValue({ ...options, timeZone: "Asia/Tokyo" });
        connection.send(message);
        connection.send({ op: "prompt_reply" });
        connection.send({ op: "read" });
        zone.mockReturnValue({ ...options, timeZone: "+05:00" });
        expect(connection.send(message)).toBe(true);
        zone.mockImplementation(() => {
            throw new Error("Zone unavailable");
        });
        connection.send({ op: "prompt_reply" });
        expect(send.mock.calls.map(([body]) => JSON.parse(body))).toEqual([
            { ...message, tz: "UTC" },
            { ...message, tz: "Asia/Tokyo" },
            { op: "prompt_reply", tz: "Asia/Tokyo" },
            { op: "read" },
            { op: "send", payload: { body: "hello" } },
            { op: "prompt_reply" },
        ]);
    });

    it("aborts pending RPCs, including not_ready retries, and ignores late replies", async () => {
        const { connection, internal, socket } = harness();
        const send = jest.spyOn(connection, "send").mockReturnValue(true);
        const controller = new AbortController();
        const reply = connection.agentRequest(7, "local_memories", {}, 15_000, controller.signal);
        await frame(internal, socket, { kind: "control", op: "error", request_id: "request-1", code: "not_ready" });
        controller.abort();
        await expect(reply).resolves.toMatchObject({ ok: false, code: "aborted" });
        await frame(internal, socket, {
            kind: "rpc",
            response: { request_id: "request-1", agent_device_id: 7, ok: true, result: {} },
        });
        jest.advanceTimersByTime(15_000);
        expect(send).toHaveBeenCalledTimes(1);
        expect(jest.getTimerCount()).toBe(0);
    });

    it("correlates an rpc response and ignores a duplicate multicast response", async () => {
        const { connection, connectionCallbacks, internal, socket } = harness();
        const send = jest.spyOn(connection, "send").mockReturnValue(true);
        const reply = connection.agentRequest(7, "start", { browser: true }, 30_000);
        const response = {
            kind: "rpc",
            response: { request_id: "request-1", agent_device_id: 7, ok: true, result: { convo_id: "c1" } },
        };

        await frame(internal, socket, response);
        await expect(reply).resolves.toEqual({ ok: true, origin: "agent", result: { convo_id: "c1" } });
        await frame(internal, socket, response);

        expect(send).toHaveBeenCalledTimes(1);
        expect(connectionCallbacks.onFrame).not.toHaveBeenCalled();
    });

    it("rejects a duplicate generated request id before sending a second operation", async () => {
        const { connection, internal, socket } = harness();
        const send = jest.spyOn(connection, "send").mockReturnValue(true);
        const first = connection.agentRequest(7, "start", {}, 30_000);

        await expect(connection.agentRequest(7, "start", {}, 30_000)).resolves.toEqual({
            ok: false,
            origin: "relay",
            code: "duplicate_request_id",
        });
        expect(send).toHaveBeenCalledTimes(1);

        await frame(internal, socket, {
            kind: "rpc",
            response: { request_id: "request-1", agent_device_id: 7, ok: true, result: "created" },
        });
        await expect(first).resolves.toEqual({ ok: true, origin: "agent", result: "created" });
    });

    it("handles a prompt rpc response while onReady is blocked in the ordered queue", async () => {
        let releaseReady!: () => void;
        const ready = new Promise<void>((resolve) => {
            releaseReady = resolve;
        });
        const connectionCallbacks = callbacks();
        connectionCallbacks.onReady.mockReturnValue(ready);
        const socket = { close: jest.fn() } as unknown as WebSocket;
        const websocket = jest.spyOn(globalThis, "WebSocket").mockImplementation(() => socket);
        const connection = new JournalConnection(
            "https://journal.example",
            "token",
            connectionCallbacks,
            () => "request-1",
        );
        const send = jest.spyOn(connection, "send").mockReturnValue(true);

        connection.start();
        socket.onmessage?.(new MessageEvent("message", { data: JSON.stringify({ kind: "control", op: "hello_ok" }) }));
        await Promise.resolve();
        expect(connectionCallbacks.onReady).toHaveBeenCalledTimes(1);

        const reply = connection.agentRequest(7, "start", {}, 100);
        socket.onmessage?.(
            new MessageEvent("message", {
                data: JSON.stringify({
                    kind: "rpc",
                    response: { request_id: "request-1", agent_device_id: 7, ok: true, result: "created" },
                }),
            }),
        );
        jest.advanceTimersByTime(100);

        await expect(reply).resolves.toEqual({ ok: true, origin: "agent", result: "created" });
        expect(send).toHaveBeenCalledTimes(1);
        releaseReady();
        await Promise.resolve();
        connection.stop();
        websocket.mockRestore();
    });

    it.each([
        ["a missing response", { kind: "rpc" }],
        ["a missing ok field", { kind: "rpc", response: { request_id: "request-1", agent_device_id: 7 } }],
    ])("diagnoses and ignores an rpc frame with %s without cycling the socket", async (_description, response) => {
        const { connection, internal, socket } = harness();
        jest.spyOn(connection, "send").mockReturnValue(true);
        const warning = jest.spyOn(console, "warn").mockImplementation(() => undefined);
        const reply = connection.agentRequest(7, "start", {}, 100);

        await frame(internal, socket, response);

        expect(warning).toHaveBeenCalledWith("matron:rpc", {
            event: "malformed_rpc",
            request_id: response.kind === "rpc" && "response" in response ? "request-1" : undefined,
        });
        expect(socket.close as jest.Mock).not.toHaveBeenCalled();
        jest.advanceTimersByTime(100);
        await expect(reply).resolves.toEqual({ ok: false, origin: "timeout", code: "timeout" });
    });

    it("resolves the overall timeout with its origin", async () => {
        const { connection } = harness();
        jest.spyOn(connection, "send").mockReturnValue(true);
        const reply = connection.agentRequest(7, "start", {}, 500);

        jest.advanceTimersByTime(500);

        await expect(reply).resolves.toEqual({ ok: false, origin: "timeout", code: "timeout" });
    });

    it("resolves pending requests as teardown when stopped", async () => {
        const { connection } = harness();
        jest.spyOn(connection, "send").mockReturnValue(true);
        const reply = connection.agentRequest(7, "start", {}, 30_000);

        connection.stop();

        await expect(reply).resolves.toEqual({ ok: false, origin: "teardown", code: "teardown" });
    });

    it("correlates a relay control error", async () => {
        const { connection, internal, socket } = harness();
        jest.spyOn(connection, "send").mockReturnValue(true);
        const reply = connection.agentRequest(7, "start", {}, 30_000);

        await frame(internal, socket, {
            kind: "control",
            op: "error",
            request_id: "request-1",
            code: "agent_offline",
            detail: "Agent disconnected",
        });

        await expect(reply).resolves.toEqual({
            ok: false,
            origin: "relay",
            code: "agent_offline",
            detail: "Agent disconnected",
        });
    });

    it("retries not_ready twice at one-second intervals with the same request id, then surfaces it", async () => {
        const { connection, internal, socket } = harness();
        const send = jest.spyOn(connection, "send").mockReturnValue(true);
        const reply = connection.agentRequest(7, "start", { workdir: "/repo" }, 30_000);
        const notReady = { kind: "control", op: "error", request_id: "request-1", code: "not_ready" };

        await frame(internal, socket, notReady);
        jest.advanceTimersByTime(1_000);
        await frame(internal, socket, notReady);
        jest.advanceTimersByTime(1_000);
        await frame(internal, socket, notReady);

        await expect(reply).resolves.toEqual({ ok: false, origin: "relay", code: "not_ready" });
        expect(send).toHaveBeenCalledTimes(3);
        expect(send.mock.calls.map(([operation]) => operation)).toEqual([
            {
                op: "agent_request",
                request_id: "request-1",
                agent_device_id: 7,
                method: "start",
                params: { workdir: "/repo" },
            },
            {
                op: "agent_request",
                request_id: "request-1",
                agent_device_id: 7,
                method: "start",
                params: { workdir: "/repo" },
            },
            {
                op: "agent_request",
                request_id: "request-1",
                agent_device_id: 7,
                method: "start",
                params: { workdir: "/repo" },
            },
        ]);
    });

    it("does not resend after a request settles during not_ready backoff", async () => {
        const { connection, internal, socket } = harness();
        const send = jest.spyOn(connection, "send").mockReturnValue(true);
        const reply = connection.agentRequest(7, "start", {}, 30_000);

        await frame(internal, socket, {
            kind: "control",
            op: "error",
            request_id: "request-1",
            code: "not_ready",
        });
        await frame(internal, socket, {
            kind: "rpc",
            response: { request_id: "request-1", agent_device_id: 7, ok: true, result: "created" },
        });
        jest.advanceTimersByTime(1_000);

        await expect(reply).resolves.toEqual({ ok: true, origin: "agent", result: "created" });
        expect(send).toHaveBeenCalledTimes(1);
    });

    it("resolves immediately when a retry send returns false", async () => {
        const { connection, internal, socket } = harness();
        jest.spyOn(connection, "send").mockReturnValueOnce(true).mockReturnValueOnce(false);
        const reply = connection.agentRequest(7, "start", {}, 30_000);

        await frame(internal, socket, {
            kind: "control",
            op: "error",
            request_id: "request-1",
            code: "not_ready",
        });
        jest.advanceTimersByTime(1_000);

        await expect(reply).resolves.toEqual({ ok: false, origin: "relay", code: "not_connected" });
    });

    it("does not schedule a second resend for a duplicate not_ready frame", async () => {
        const { connection, internal, socket } = harness();
        const send = jest.spyOn(connection, "send").mockReturnValue(true);
        const reply = connection.agentRequest(7, "start", {}, 30_000);
        const notReady = { kind: "control", op: "error", request_id: "request-1", code: "not_ready" };

        await frame(internal, socket, notReady);
        await frame(internal, socket, notReady);
        jest.advanceTimersByTime(1_000);

        expect(send).toHaveBeenCalledTimes(2);
        connection.stop();
        await expect(reply).resolves.toMatchObject({ origin: "teardown" });
    });

    it("returns not_connected when the initial send returns false", async () => {
        const { connection } = harness();
        jest.spyOn(connection, "send").mockReturnValue(false);

        await expect(connection.agentRequest(7, "start", {}, 30_000)).resolves.toEqual({
            ok: false,
            origin: "relay",
            code: "not_connected",
        });
    });

    it("returns not_connected when socket.send throws after the readiness check", async () => {
        const { connection, internal } = harness();
        internal.welcomed = true;
        internal.socket = {
            readyState: WebSocket.OPEN,
            send: jest.fn(() => {
                throw new DOMException("closed", "InvalidStateError");
            }),
        } as unknown as WebSocket;

        await expect(connection.agentRequest(7, "start", {}, 30_000)).resolves.toEqual({
            ok: false,
            origin: "relay",
            code: "not_connected",
        });
    });

    it("ignores an rpc response from a different agent", async () => {
        const { connection, internal, socket } = harness();
        jest.spyOn(connection, "send").mockReturnValue(true);
        jest.spyOn(console, "warn").mockImplementation(() => undefined);
        const reply = connection.agentRequest(7, "start", {}, 30_000);

        await frame(internal, socket, {
            kind: "rpc",
            response: { request_id: "request-1", agent_device_id: 8, ok: true, result: "foreign" },
        });
        await frame(internal, socket, {
            kind: "rpc",
            response: { request_id: "request-1", agent_device_id: 7, ok: true, result: "expected" },
        });

        await expect(reply).resolves.toEqual({ ok: true, origin: "agent", result: "expected" });
    });

    it("drops a non-string detail from an agent error", async () => {
        const { connection, internal, socket } = harness();
        jest.spyOn(connection, "send").mockReturnValue(true);
        const reply = connection.agentRequest(7, "start", {}, 30_000);

        await frame(internal, socket, {
            kind: "rpc",
            response: {
                request_id: "request-1",
                agent_device_id: 7,
                ok: false,
                error: { code: "bad_workdir", detail: { secret: true } },
            },
        });

        await expect(reply).resolves.toEqual({
            ok: false,
            origin: "agent",
            code: "bad_workdir",
            detail: undefined,
        });
    });

    it("diagnoses an agent error without a string code and leaves it pending", async () => {
        const { connection, internal, socket } = harness();
        jest.spyOn(connection, "send").mockReturnValue(true);
        const warning = jest.spyOn(console, "warn").mockImplementation(() => undefined);
        const reply = connection.agentRequest(7, "start", {}, 100);

        await frame(internal, socket, {
            kind: "rpc",
            response: { request_id: "request-1", agent_device_id: 7, ok: false, error: { code: 17 } },
        });

        expect(warning).toHaveBeenCalledWith("matron:rpc", {
            event: "malformed_rpc",
            request_id: "request-1",
        });
        jest.advanceTimersByTime(100);
        await expect(reply).resolves.toEqual({ ok: false, origin: "timeout", code: "timeout" });
    });

    it("narrows malformed correlated control-error fields", async () => {
        const { connection, internal, socket } = harness();
        jest.spyOn(connection, "send").mockReturnValue(true);
        const warning = jest.spyOn(console, "warn").mockImplementation(() => undefined);
        const reply = connection.agentRequest(7, "start", {}, 30_000);

        await frame(internal, socket, {
            kind: "control",
            op: "error",
            request_id: "request-1",
            code: { malformed: true },
            detail: { secret: true },
        });

        await expect(reply).resolves.toEqual({
            ok: false,
            origin: "relay",
            code: "relay_error",
            detail: undefined,
        });
        expect(warning).toHaveBeenCalledWith("matron:rpc", {
            event: "malformed_control_error",
            request_id: "request-1",
        });
    });
});

describe("JournalConnection.reconnectNow (manual reconnect from Settings)", () => {
    interface ReconnectInternals {
        stopped: boolean;
        socket?: WebSocket;
        retryTimer?: number;
        retryAttempt: number;
        open(): void;
    }

    beforeEach(() => jest.useFakeTimers());
    afterEach(() => {
        jest.restoreAllMocks();
        jest.useRealTimers();
    });

    it("skips the pending backoff and opens a socket immediately", () => {
        const { connection } = harness();
        const internal = connection as unknown as ReconnectInternals;
        const open = jest.spyOn(internal, "open").mockImplementation(() => undefined);
        internal.stopped = false;
        internal.retryAttempt = 5;
        internal.retryTimer = window.setTimeout(() => internal.open(), 60_000);

        connection.reconnectNow();

        expect(open).toHaveBeenCalledTimes(1);
        expect(internal.retryTimer).toBeUndefined();
        expect(internal.retryAttempt).toBe(0);
        jest.advanceTimersByTime(60_000);
        expect(open).toHaveBeenCalledTimes(1); // the cancelled backoff never fires a second open
    });

    it("is a no-op while a welcomed socket is live", () => {
        const { connection, socket } = harness();
        const internal = connection as unknown as ReconnectInternals & { welcomed: boolean };
        const open = jest.spyOn(internal, "open").mockImplementation(() => undefined);
        internal.stopped = false;
        internal.socket = socket;
        internal.welcomed = true;

        connection.reconnectNow();

        expect(open).not.toHaveBeenCalled();
        expect(socket.close).not.toHaveBeenCalled();
    });

    it("replaces a socket that was never welcomed (stalled before hello_ok)", () => {
        const { connection, socket } = harness();
        const internal = connection as unknown as ReconnectInternals & { welcomed: boolean };
        const open = jest.spyOn(internal, "open").mockImplementation(() => undefined);
        internal.stopped = false;
        internal.socket = socket;
        internal.welcomed = false;

        connection.reconnectNow();

        expect(socket.close).toHaveBeenCalledTimes(1);
        expect(internal.socket).toBeUndefined();
        expect(open).toHaveBeenCalledTimes(1);
    });

    it("is a no-op on a stopped connection", () => {
        const { connection } = harness();
        const internal = connection as unknown as ReconnectInternals;
        const open = jest.spyOn(internal, "open").mockImplementation(() => undefined);

        connection.reconnectNow();

        expect(open).not.toHaveBeenCalled();
    });
});

describe("JournalConnection welcome timeout", () => {
    class FakeSocket {
        public static instances: FakeSocket[] = [];
        public readyState = 0;
        public onopen: (() => void) | null = null;
        public onclose: ((event: { code: number; reason: string }) => void) | null = null;
        public onmessage: unknown = null;
        public onerror: unknown = null;
        public close = jest.fn((code = 1000, reason = "") => {
            this.onclose?.({ code, reason });
        });
        public constructor() {
            FakeSocket.instances.push(this);
        }
    }
    const realWebSocket = globalThis.WebSocket;

    beforeEach(() => {
        jest.useFakeTimers();
        FakeSocket.instances = [];
        (globalThis as { WebSocket: unknown }).WebSocket = FakeSocket;
    });
    afterEach(() => {
        (globalThis as { WebSocket: unknown }).WebSocket = realWebSocket;
        jest.useRealTimers();
    });

    it("closes a socket that never receives hello_ok and retries", () => {
        const { connection } = harness();
        connection.start();
        expect(FakeSocket.instances).toHaveLength(1);

        jest.advanceTimersByTime(20_000);

        expect(FakeSocket.instances[0].close).toHaveBeenCalledWith(4000, "welcome timeout");
        jest.advanceTimersByTime(60_000);
        expect(FakeSocket.instances.length).toBeGreaterThan(1);
        connection.stop();
    });

    it("a hello_ok queued behind a slow onReady still counts as welcome receipt", async () => {
        const cbs = callbacks();
        let releaseReady!: () => void;
        cbs.onReady.mockImplementationOnce(() => new Promise<void>((resolve) => (releaseReady = resolve)));
        const connection = new JournalConnection("https://journal.example", "token", cbs, () => "r");
        connection.start();
        const first = FakeSocket.instances[0] as unknown as { onmessage: (e: MessageEvent) => void };
        const hello = (): MessageEvent =>
            new MessageEvent("message", { data: JSON.stringify({ kind: "control", op: "hello_ok" }) });
        first.onmessage(hello()); // first welcome → onReady blocks the queue
        await Promise.resolve();
        await Promise.resolve();
        // Server drops the first socket; the replacement's hello_ok queues behind the blocked onReady.
        FakeSocket.instances[0].close(1006, "drop");
        jest.advanceTimersByTime(0);
        const second = FakeSocket.instances[1] as unknown as { onmessage: (e: MessageEvent) => void };
        second.onmessage(hello());

        jest.advanceTimersByTime(20_000);
        expect(FakeSocket.instances[1].close).not.toHaveBeenCalled(); // receipt recorded, no timeout
        connection.reconnectNow();
        expect(FakeSocket.instances).toHaveLength(2); // not replaced
        releaseReady();
        connection.stop();
    });

    it("ignores a queued hello_ok for a socket that has since been replaced", async () => {
        const cbs = callbacks();
        const connection = new JournalConnection("https://journal.example", "token", cbs, () => "r");
        connection.start();
        const stale = FakeSocket.instances[0] as unknown as WebSocket;
        connection.reconnectNow(); // unwelcomed → replaced
        expect(FakeSocket.instances).toHaveLength(2);

        await (connection as unknown as ConnectionInternals).handleFrame(
            { kind: "control", op: "hello_ok" } as unknown as ServerFrame,
            stale,
        );

        expect((connection as unknown as ConnectionInternals).welcomed).toBe(false);
        expect(cbs.onState).not.toHaveBeenCalledWith("online");
        connection.stop();
    });

    it("does not close a welcomed socket", async () => {
        const { connection } = harness();
        connection.start();
        const socket = FakeSocket.instances[0] as unknown as WebSocket;
        await (connection as unknown as ConnectionInternals).handleFrame(
            { kind: "control", op: "hello_ok" } as unknown as ServerFrame,
            socket,
        );

        jest.advanceTimersByTime(20_000);

        expect(FakeSocket.instances[0].close).not.toHaveBeenCalled();
        connection.stop();
    });
});

describe("JournalConnection replaced sockets and snapshot reloads", () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => {
        jest.restoreAllMocks();
        jest.useRealTimers();
    });

    function fakeSocket(): WebSocket {
        return { close: jest.fn(), readyState: 1 } as unknown as WebSocket;
    }

    it("ignores a cursor-read failure from a socket that reconnectNow replaced", async () => {
        const a = fakeSocket();
        const b = fakeSocket();
        const sockets = [a, b];
        jest.spyOn(globalThis, "WebSocket").mockImplementation(() => sockets.shift()!);
        let rejectCursor!: (error: Error) => void;
        const connectionCallbacks = callbacks();
        connectionCallbacks.cursor.mockReturnValueOnce(
            new Promise((_resolve, reject) => {
                rejectCursor = reject;
            }),
        );
        const connection = new JournalConnection("https://journal.example", "token", connectionCallbacks, () => "r");
        connection.start();
        a.onopen?.(new Event("open"));
        connection.reconnectNow();
        const states = connectionCallbacks.onState.mock.calls.length;

        rejectCursor(new Error("db closed"));
        await Promise.resolve();
        await Promise.resolve();

        expect(connectionCallbacks.onState.mock.calls.length).toBe(states);
        expect(a.close).toHaveBeenCalledTimes(1); // only the manual-reconnect close
    });

    it("does not open a socket on an online event while a snapshot reload is pending", async () => {
        const socket = fakeSocket();
        const websocket = jest.spyOn(globalThis, "WebSocket").mockImplementation(() => socket);
        const connectionCallbacks = callbacks();
        let finishSnapshot!: () => void;
        connectionCallbacks.onSnapshotRequired.mockReturnValue(
            new Promise<void>((resolve) => {
                finishSnapshot = resolve;
            }),
        );
        const connection = new JournalConnection("https://journal.example", "token", connectionCallbacks, () => "r");
        connection.start();
        expect(websocket).toHaveBeenCalledTimes(1);
        socket.onmessage?.(
            new MessageEvent("message", { data: JSON.stringify({ kind: "control", op: "snapshot_required" }) }),
        );
        await Promise.resolve();

        window.dispatchEvent(new Event("online"));
        jest.advanceTimersByTime(60_000);
        expect(websocket).toHaveBeenCalledTimes(1);

        finishSnapshot();
        await Promise.resolve();
        await Promise.resolve();
        jest.advanceTimersByTime(1);
        expect(websocket).toHaveBeenCalledTimes(2);
    });
});

describe("JournalConnection liveness check", () => {
    class FakeSocket {
        public static instances: FakeSocket[] = [];
        public readyState = 1;
        public sent: Record<string, unknown>[] = [];
        public onopen: (() => void) | null = null;
        public onclose: ((event: { code: number; reason: string }) => void) | null = null;
        public onmessage: ((event: MessageEvent) => void) | null = null;
        public onerror: unknown = null;
        public send = jest.fn((body: string) => {
            this.sent.push(JSON.parse(body) as Record<string, unknown>);
        });
        // A socket whose network is gone: closing it produces no close event.
        public close = jest.fn();
        public constructor() {
            FakeSocket.instances.push(this);
        }
        public receive(frame: Record<string, unknown>): void {
            this.onmessage?.(new MessageEvent("message", { data: JSON.stringify(frame) }));
        }
        public probes(): Record<string, unknown>[] {
            return this.sent.filter((frame) => frame.op === "agent_request");
        }
    }
    const realWebSocket = globalThis.WebSocket;
    const settle = async (): Promise<void> => {
        for (let turn = 0; turn < 6; turn++) await Promise.resolve();
    };

    const started: JournalConnection[] = [];

    async function welcomed() {
        const cbs = callbacks();
        let id = 0;
        const connection = new JournalConnection("https://journal.example", "token", cbs, () => `id-${++id}`);
        started.push(connection);
        connection.start();
        const socket = FakeSocket.instances[0];
        socket.onopen?.();
        await settle();
        socket.receive({ kind: "control", op: "hello_ok", seq: 0 });
        await settle();
        expect(cbs.onState).toHaveBeenLastCalledWith("online");
        return { connection, cbs, socket };
    }

    beforeEach(() => {
        jest.useFakeTimers();
        FakeSocket.instances = [];
        (globalThis as { WebSocket: unknown }).WebSocket = Object.assign(FakeSocket, { OPEN: 1 });
        jest.spyOn(console, "warn").mockImplementation(() => undefined);
    });
    afterEach(() => {
        // Stopped even when an assertion failed first, so no listener outlives its test.
        for (const connection of started.splice(0)) connection.stop();
        (globalThis as { WebSocket: unknown }).WebSocket = realWebSocket;
        jest.restoreAllMocks();
        jest.useRealTimers();
    });

    it("asks a silent socket for a sign of life, and replaces it at once when none comes", async () => {
        const { connection, cbs, socket } = await welcomed();
        const reply = connection.agentRequest(7, "start", {}, 60_000);

        jest.advanceTimersByTime(PING_INTERVAL_MS - 1);
        expect(socket.probes()).toHaveLength(1); // the request above
        jest.advanceTimersByTime(1);
        const probe = socket.probes()[1];
        expect(probe).toMatchObject({ op: "agent_request", agent_device_id: 0, method: "" });
        expect(String(probe.request_id)).toMatch(/^ping:/);

        jest.advanceTimersByTime(PONG_TIMEOUT_MS - 1);
        expect(FakeSocket.instances).toHaveLength(1);
        jest.advanceTimersByTime(1);

        // Dropped without waiting for a close event that a dead socket never sends.
        expect(socket.close).toHaveBeenCalledWith(4001, "ping timeout");
        expect(cbs.onState).toHaveBeenLastCalledWith("connecting", RECONNECTING_NOTICE);
        expect(connection.send({ op: "ack", cursor: 1 })).toBe(false);
        await expect(reply).resolves.toEqual({ ok: false, origin: "relay", code: "not_connected" });
        jest.advanceTimersByTime(1);
        expect(FakeSocket.instances).toHaveLength(2);
        connection.stop();
    });

    it("keeps the notice up through each attempt to reconnect, until the welcome", async () => {
        const { cbs } = await welcomed();

        jest.advanceTimersByTime(PING_INTERVAL_MS + PONG_TIMEOUT_MS);
        expect(cbs.onState).toHaveBeenLastCalledWith("connecting", RECONNECTING_NOTICE);
        cbs.onState.mockClear();

        // The new attempt reaches a journal that never answers: the banner must not go while it waits.
        jest.advanceTimersByTime(1);
        const second = FakeSocket.instances[1];
        expect(cbs.onState.mock.calls).toEqual([["connecting", RECONNECTING_NOTICE]]);

        second.onopen?.();
        await settle();
        second.receive({ kind: "control", op: "hello_ok", seq: 0 });
        await settle();
        expect(cbs.onState).toHaveBeenLastCalledWith("online");
    });

    it("keeps a socket that answers, and never shows the answer as an error", async () => {
        const { connection, cbs, socket } = await welcomed();

        jest.advanceTimersByTime(PING_INTERVAL_MS);
        const probe = socket.probes()[0];
        socket.receive({
            kind: "control",
            op: "error",
            code: "bad_request",
            ref: "agent_request",
            request_id: probe.request_id,
            detail: "bad method",
        });
        await settle();
        jest.advanceTimersByTime(PONG_TIMEOUT_MS);

        expect(socket.close).not.toHaveBeenCalled();
        expect(cbs.onFrame).not.toHaveBeenCalled();
        expect(FakeSocket.instances).toHaveLength(1);
        // And it is asked again after the next quiet spell.
        jest.advanceTimersByTime(PING_INTERVAL_MS);
        expect(socket.probes()).toHaveLength(2);
        connection.stop();
    });

    it("takes any frame as a sign of life, so a busy socket is not probed", async () => {
        const { connection, socket } = await welcomed();

        for (let elapsed = 0; elapsed < PING_INTERVAL_MS * 3; elapsed += 10_000) {
            jest.advanceTimersByTime(10_000);
            socket.receive({ kind: "ephemeral", convo_id: "c1", activity: { state: "idle" } });
        }

        expect(socket.probes()).toHaveLength(0);
        expect(socket.close).not.toHaveBeenCalled();
        connection.stop();
    });

    it.each([
        ["the tab is shown again", () => document.dispatchEvent(new Event("visibilitychange"))],
        ["the network returns", () => window.dispatchEvent(new Event("online"))],
    ])("checks the socket at once when %s, with a shorter wait", async (_when, trigger) => {
        const { connection, socket } = await welcomed();

        trigger();

        expect(socket.probes()).toHaveLength(1);
        jest.advanceTimersByTime(QUICK_PONG_TIMEOUT_MS);
        expect(socket.close).toHaveBeenCalledWith(4001, "ping timeout");
        jest.advanceTimersByTime(1);
        expect(FakeSocket.instances).toHaveLength(2);
        connection.stop();
    });

    it("does not give a silent socket longer when it is checked again", async () => {
        const { connection, socket } = await welcomed();
        const shown = (): boolean => document.dispatchEvent(new Event("visibilitychange"));

        shown();
        jest.advanceTimersByTime(QUICK_PONG_TIMEOUT_MS - 1);
        shown();
        expect(socket.probes()).toHaveLength(1);
        expect(socket.close).not.toHaveBeenCalled();
        jest.advanceTimersByTime(1);

        expect(socket.close).toHaveBeenCalledWith(4001, "ping timeout");
        connection.stop();
    });

    it("drops the socket when the network goes and reconnects the moment it returns", async () => {
        const { connection, cbs, socket } = await welcomed();
        const onLine = jest.spyOn(navigator, "onLine", "get").mockReturnValue(false);

        window.dispatchEvent(new Event("offline"));
        expect(socket.close).toHaveBeenCalled();
        expect(cbs.onState).toHaveBeenLastCalledWith("offline", expect.any(String));
        jest.advanceTimersByTime(120_000);
        expect(FakeSocket.instances).toHaveLength(1);

        onLine.mockReturnValue(true);
        window.dispatchEvent(new Event("online"));
        jest.advanceTimersByTime(1);
        // At least: connections left running by earlier tests hear the same event.
        expect(FakeSocket.instances.length).toBeGreaterThan(1);
        connection.stop();
    });

    it("says it is offline when started with no network, and opens nothing", () => {
        jest.spyOn(navigator, "onLine", "get").mockReturnValue(false);
        const cbs = callbacks();
        const connection = new JournalConnection("https://journal.example", "token", cbs);
        started.push(connection);

        connection.start();

        expect(FakeSocket.instances).toHaveLength(0);
        expect(cbs.onState).toHaveBeenLastCalledWith("offline", OFFLINE_NOTICE);
    });

    it("fetches a snapshot on the welcome when the store has never held one", async () => {
        let missing = true;
        const cbs = {
            ...callbacks(),
            needsSnapshot: () => missing,
            onSnapshotRequired: jest.fn(async () => {
                missing = false;
            }),
        };
        const connection = new JournalConnection("https://journal.example", "token", cbs);
        started.push(connection);
        connection.start();
        const first = FakeSocket.instances[0];
        first.onopen?.();
        await settle();
        first.receive({ kind: "control", op: "hello_ok", seq: 3 });
        await settle();

        // Not welcomed as it stands: replaying from nothing would show a partial journal.
        expect(cbs.onSnapshotRequired).toHaveBeenCalledTimes(1);
        expect(cbs.onReady).not.toHaveBeenCalled();
        expect(first.close).toHaveBeenCalled();

        jest.advanceTimersByTime(1);
        const second = FakeSocket.instances[FakeSocket.instances.length - 1];
        expect(second).not.toBe(first);
        second.onopen?.();
        await settle();
        second.receive({ kind: "control", op: "hello_ok", seq: 3 });
        await settle();
        expect(cbs.onReady).toHaveBeenCalledTimes(1);
        expect(cbs.onSnapshotRequired).toHaveBeenCalledTimes(1);
    });

    it("stops checking once stopped", async () => {
        const { connection, socket } = await welcomed();
        connection.stop();
        socket.close.mockClear();

        jest.advanceTimersByTime(PING_INTERVAL_MS + PONG_TIMEOUT_MS);

        expect(socket.probes()).toHaveLength(0);
        expect(FakeSocket.instances).toHaveLength(1);
    });
});
