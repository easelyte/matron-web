/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { deviceTimeZone } from "./date-format";
import { decodeServerFrame } from "./frame-decode";
import {
    type ConnectionState,
    type JournalControlFrame,
    type JournalEvent,
    type RpcReply,
    type ServerFrame,
    websocketUrl,
} from "./types";

export interface JournalConnectionCallbacks {
    cursor(): Promise<number>;
    /** Extra hello fields: the synced-set cursors (`archive_since`, `unread_marks_since`). */
    helloSince?(): Record<string, number>;
    onFrame(frame: ServerFrame): Promise<void>;
    /**
     * Optional batched sink for sequenced journal frames. When present, consecutive journal frames
     * that arrive while earlier work is still being processed are coalesced (in arrival order,
     * never across a non-journal frame) and handed over as one run, so a replay backlog costs one
     * store transaction and one render per run instead of per frame. Absent: onFrame per frame.
     */
    onJournalBatch?(frames: JournalEvent[]): Promise<void>;
    /** Called once the journal welcomes the socket, with the hello_ok frame (it may carry `pins`
     *  and, on a newer journal, the user's settings). */
    onReady(hello: JournalControlFrame): Promise<void>;
    onSnapshotRequired(): Promise<void>;
    /**
     * Whether the local store has never held a snapshot (the first one could not be fetched). The
     * welcome is then answered by fetching one, not by replaying the journal from the start.
     */
    needsSnapshot?(): boolean;
    onRevoked(): void;
    onState(state: ConnectionState, error?: string): void;
    /** Whether an active push subscription permits closing the hidden tab's socket. Defaults to false. */
    canSuspend?(): boolean;
    /** The socket was closed because the tab stayed hidden: views fed by the live socket (tool
     *  output) no longer update, and the next reconnect's snapshot replaces what they show. */
    onSuspend?(): void;
}

// A hidden tab checks at this interval whether push permits closing its socket.
// Becoming visible again reconnects from the stored cursor.
export const HIDDEN_CLOSE_MS = 60_000;
const RETRY_DELAYS_MS = [0, 1_000, 2_000, 4_000, 8_000, 15_000, 30_000];
// A socket that upgrades but never receives hello_ok would otherwise sit in "connecting" forever
// (no close → no retry). Past this deadline it is closed, and the normal onclose retry takes over.
export const WELCOME_TIMEOUT_MS = 20_000;
// Upper bound on one coalesced journal run: keeps a single IndexedDB transaction and the render
// that follows it bounded, and lets the UI paint between runs during a long replay.
export const MAX_JOURNAL_BATCH = 500;
// Client-side replay valve. Replaying a large gap frame by frame is far slower than re-snapshotting
// (the server's own valve, MATRON_MAX_REPLAY, defaults to 50000). Measured on a 3,029-conversation
// journal: a 1,000-frame replay moves ~2.2 MB and took ~5.5 s even batched; a re-snapshot is one
// ~250 KB gzipped GET and took ~3 s whatever the gap. The limit is sent in `hello` as
// `max_replay` (a journal that knows the field answers snapshot_required before replaying anything);
// a journal that ignores it is caught on hello_ok, whose `seq` is the head, and resynced the same way.
export const MAX_CLIENT_REPLAY = 500;

// Browsers give a page no way to send a WebSocket ping, and a connection whose network went away
// (a laptop that slept, a phone that changed network) can look open for minutes. So a welcomed
// socket that has been silent for this long is asked a question the journal always answers, and
// one that stays silent for the timeout after that is dropped and replaced.
export const PING_INTERVAL_MS = 25_000;
export const PONG_TIMEOUT_MS = 10_000;
// The same check made at once when the tab is shown again or the network returns: the user is
// waiting, so it does not get the full timeout.
export const QUICK_PONG_TIMEOUT_MS = 4_000;
// The probe is an agent request with no method, which the journal refuses straight away, echoing
// this id. Any frame at all from the journal counts as proof of life; the refusal is just the one
// frame that is sure to come.
const PING_ID_PREFIX = "ping:";

// What the connection banner says. Close reasons and errors ("welcome timeout", "malformed snapshot
// seq") are for diagnosis, not for the person reading the banner: they go to the console instead.
export const RECONNECTING_NOTICE = "Connection lost. Reconnecting…";
export const OFFLINE_NOTICE = "Offline: messages will send when you're back.";

export class JournalConnection {
    private socket?: WebSocket;
    private retryTimer?: number;
    private hiddenTimer?: number;
    // Closed on purpose because the tab was hidden: no retries until it is visible again.
    private suspended = false;
    private retryAttempt = 0;
    private stopped = true;
    private welcomed = false;
    // A loss has been announced and no welcome has come since: each attempt to reconnect repeats
    // the notice, so the banner and its Reconnect button stay up until the connection is back.
    private lossAnnounced = false;
    private welcomeTimer?: number;
    private pingTimer?: number;
    private pongTimer?: number;
    /** When the probe that is out runs out of time. */
    private pongDeadline = 0;
    // The socket whose hello_ok has ARRIVED (recorded on receipt, before the processing queue):
    // a welcome stuck behind earlier queued work (e.g. a slow onReady) must neither trip the
    // welcome timeout nor make a manual reconnect replace an in-fact-welcomed socket.
    private helloSocket?: WebSocket;
    private replacingSnapshot = false;
    private processing = Promise.resolve();
    // The journal run still accepting frames (queued, not yet started). Closed by any non-journal
    // frame, by the run starting, or by reaching MAX_JOURNAL_BATCH, so order is always preserved.
    private openJournalBatch?: { socket: WebSocket; frames: JournalEvent[] };
    // Cursor the current socket said hello with, for the hello_ok gap check (old-journal fallback).
    private helloCursor?: number;
    // Sockets dropped for a re-snapshot (either valve, or a client resync). Frames they already
    // delivered are stale — the snapshot supersedes them, and a failed snapshot reconnects from the
    // last clean cursor so nothing is lost — so they are dropped instead of applied. That covers
    // replay frames queued behind a valve-tripping hello_ok, the server's own snapshot_required
    // queued behind the same hello_ok (a second snapshot), and rows queued behind a malformed one.
    private abandonedSockets = new WeakSet<WebSocket>();
    // Successful re-snapshots since the last welcome. A busy account can outrun MAX_CLIENT_REPLAY
    // during the snapshot itself, so the reconnect after it would trip the valve again and loop.
    // The second consecutive resync therefore reconnects without the client valve: the gap is then
    // bounded by one snapshot's duration, and replaying it always converges.
    private resyncStreak = 0;
    private pendingRpc = new Map<
        string,
        {
            resolve: (reply: RpcReply) => void;
            timeoutTimer: number;
            backoffTimer?: number;
            retriesLeft: number;
            send: () => boolean;
            removeAbort?: () => void;
            agentDeviceId: number;
        }
    >();

    public constructor(
        private readonly serverUrl: string,
        private readonly token: string,
        private readonly callbacks: JournalConnectionCallbacks,
        private readonly makeId: () => string = () => crypto.randomUUID(),
    ) {}

    public start(): void {
        if (!this.stopped) return;
        this.stopped = false;
        window.addEventListener("online", this.onOnline);
        window.addEventListener("offline", this.onOffline);
        document.addEventListener("visibilitychange", this.onVisibility);
        this.suspended = false;
        if (document.visibilityState === "hidden") this.armHiddenTimer();
        this.open();
    }

    public stop(): void {
        this.stopped = true;
        this.lossAnnounced = false;
        this.replacingSnapshot = false;
        this.resyncStreak = 0;
        window.clearTimeout(this.retryTimer);
        this.retryTimer = undefined;
        window.removeEventListener("online", this.onOnline);
        window.removeEventListener("offline", this.onOffline);
        document.removeEventListener("visibilitychange", this.onVisibility);
        this.clearHiddenTimer();
        this.suspended = false;
        // Its remaining frames must not apply on a connection started later.
        this.detach()?.close(1000, "client stopped");
        for (const [requestId, pending] of this.pendingRpc) {
            this.resolveRpc(requestId, pending, { ok: false, origin: "teardown", code: "teardown" });
        }
        this.callbacks.onState("offline");
    }

    public send(operation: Record<string, unknown>): boolean {
        if (!this.welcomed || this.socket?.readyState !== WebSocket.OPEN) return false;
        try {
            if (operation.op === "send" || operation.op === "prompt_reply") {
                operation = { ...operation, tz: deviceTimeZone() };
            }
            this.socket.send(JSON.stringify(operation));
            return true;
        } catch {
            return false;
        }
    }

    /**
     * Operator-triggered reconnect (a "Reconnect" control). Skips any pending backoff and
     * opens a socket now, resetting the backoff ladder so a later drop starts short again. A no-op
     * on a stopped connection, during a snapshot resync (which owns its own reconnect), or while a
     * welcomed socket is live. A socket that has not been welcomed yet is replaced.
     */
    public reconnectNow(): void {
        if (this.stopped || this.replacingSnapshot) return;
        if (this.socket) {
            // A welcomed socket (or one whose hello_ok is queued for processing) is healthy.
            if (this.welcomed || this.helloSocket === this.socket) return;
            // A socket still waiting for hello_ok may be stalled: detach and close it, then open a
            // fresh one. Its late close event is dropped by onclose's socket-identity guard, so
            // this never leaves two live sockets or a double-scheduled retry.
            // Like stop and suspendForHidden, abandon it: a hello_ok and replay already on their way
            // must not apply alongside the new socket's replay (listeners would fire twice).
            this.detach()?.close(1000);
        }
        window.clearTimeout(this.retryTimer);
        this.retryTimer = undefined;
        this.retryAttempt = 0;
        this.open();
    }

    public async agentRequest(
        agentDeviceId: number,
        method: string,
        params: unknown,
        timeoutMs = 30_000,
        signal?: AbortSignal,
    ): Promise<RpcReply> {
        const aborted = { ok: false, origin: "teardown", code: "aborted" } as const;
        if (signal?.aborted) return aborted;
        const requestId = this.makeId();
        if (this.pendingRpc.has(requestId)) {
            return { ok: false, origin: "relay", code: "duplicate_request_id" };
        }
        const operation = {
            op: "agent_request",
            request_id: requestId,
            agent_device_id: agentDeviceId,
            method,
            params,
        };
        const send = (): boolean => this.send(operation);
        if (!send()) return { ok: false, origin: "relay", code: "not_connected" };

        return new Promise<RpcReply>((resolve) => {
            const finish = (reply: RpcReply): void => {
                const pending = this.pendingRpc.get(requestId);
                if (pending) this.resolveRpc(requestId, pending, reply);
            };
            const onAbort = (): void => finish(aborted);
            const timeoutTimer = window.setTimeout(
                () => finish({ ok: false, origin: "timeout", code: "timeout" }),
                timeoutMs,
            );
            this.pendingRpc.set(requestId, {
                resolve,
                timeoutTimer,
                retriesLeft: 2,
                send,
                removeAbort: signal && (() => signal.removeEventListener("abort", onAbort)),
                agentDeviceId,
            });
            signal?.addEventListener("abort", onAbort, { once: true });
        });
    }

    private readonly onOnline = (): void => {
        if (this.stopped || this.suspended) return;
        if (!this.socket) {
            // At once, and from the short end of the retry ladder: the wait is over.
            window.clearTimeout(this.retryTimer);
            this.retryTimer = undefined;
            this.retryAttempt = 0;
            this.scheduleReconnect(0);
            return;
        }
        // The network changed under a socket that may not have survived it. One still waiting for
        // its welcome is left to the welcome deadline.
        if (this.welcomed) this.probe(QUICK_PONG_TIMEOUT_MS);
    };

    private readonly onVisibility = (): void => {
        if (this.stopped) return;
        if (document.visibilityState === "hidden") {
            this.armHiddenTimer();
            return;
        }
        this.clearHiddenTimer();
        if (!this.suspended) {
            // Shown again: a hidden tab's timers are throttled, so the socket may have died unnoticed.
            if (this.socket && this.welcomed) this.probe(QUICK_PONG_TIMEOUT_MS);
            else if (!this.socket && !this.replacingSnapshot && this.retryTimer !== undefined) {
                // A reconnect was waiting out its backoff: the user is looking now, so try at once.
                window.clearTimeout(this.retryTimer);
                this.retryTimer = undefined;
                this.retryAttempt = 0;
                this.open();
            }
            return;
        }
        this.suspended = false;
        this.retryAttempt = 0;
        // A snapshot reload in flight reopens the socket itself once the new cursor is stored.
        if (this.replacingSnapshot) return;
        // At once, not on a timer: the user is looking at the tab. Offline, the online event retries.
        this.open();
    };

    private armHiddenTimer(): void {
        this.clearHiddenTimer();
        this.hiddenTimer = window.setTimeout(() => {
            this.hiddenTimer = undefined;
            if (this.stopped || this.suspended || document.visibilityState !== "hidden") return;
            if (this.callbacks.canSuspend?.()) this.suspendForHidden();
            else this.armHiddenTimer();
        }, HIDDEN_CLOSE_MS);
    }

    private clearHiddenTimer(): void {
        window.clearTimeout(this.hiddenTimer);
        this.hiddenTimer = undefined;
    }

    // Close the socket and stop retrying until the tab is visible again.
    private suspendForHidden(): void {
        if (this.stopped || this.suspended) return;
        this.suspended = true;
        window.clearTimeout(this.retryTimer);
        this.retryTimer = undefined;
        // Frames this socket already delivered but the queue has not applied must not run now:
        // the cursor replays them on the next connection.
        const socket = this.detach();
        for (const [requestId, pending] of this.pendingRpc) {
            this.resolveRpc(requestId, pending, { ok: false, origin: "relay", code: "not_connected" });
        }
        socket?.close(1000, "tab hidden");
        this.callbacks.onSuspend?.();
    }

    private readonly onOffline = (): void => {
        this.reportState("offline", "No network connection");
        // Dropped here rather than on its close event, which a socket with no network under it may
        // not deliver for a long time: the `online` event must find nothing in the way.
        this.dropSocket(1000, "offline");
    };

    /**
     * Abandons the current socket without waiting for it to close: frames it delivered but the
     * queue has not applied are dropped (the cursor replays them), and requests waiting on it
     * fail as not connected. The caller decides what happens next.
     */
    private dropSocket(code: number, reason: string): void {
        const socket = this.detach();
        if (!socket) return;
        for (const [requestId, pending] of this.pendingRpc) {
            this.resolveRpc(requestId, pending, { ok: false, origin: "relay", code: "not_connected" });
        }
        try {
            socket.close(code, reason);
        } catch {
            // Already closed.
        }
    }

    private armPing(): void {
        window.clearTimeout(this.pingTimer);
        this.pingTimer = window.setTimeout(() => this.probe(PONG_TIMEOUT_MS), PING_INTERVAL_MS);
    }

    /** Asks the journal for a sign of life and drops the socket if none comes within `timeoutMs`. */
    private probe(timeoutMs: number): void {
        const socket = this.socket;
        if (this.stopped || !socket || !this.welcomed) return;
        window.clearTimeout(this.pingTimer);
        this.pingTimer = undefined;
        const alreadyAsked = this.pongTimer !== undefined;
        const deadline = Date.now() + timeoutMs;
        // A probe already out is not repeated; a more impatient caller only shortens the wait.
        if (alreadyAsked && deadline >= this.pongDeadline) return;
        this.pongDeadline = deadline;
        window.clearTimeout(this.pongTimer);
        // Armed before the question goes out, so an answer can never arrive ahead of it.
        this.pongTimer = window.setTimeout(() => {
            this.pongTimer = undefined;
            if (socket !== this.socket || this.stopped) return;
            this.dropSocket(4001, "ping timeout");
            this.reportState(navigator.onLine ? "connecting" : "offline", "ping timeout");
            this.scheduleReconnect(0);
        }, timeoutMs);
        if (alreadyAsked) return;
        try {
            socket.send(
                JSON.stringify({
                    op: "agent_request",
                    request_id: `${PING_ID_PREFIX}${this.makeId()}`,
                    agent_device_id: 0,
                    method: "",
                }),
            );
        } catch {
            // A socket that cannot send is as good as silent: the timeout above replaces it.
        }
    }

    /** A frame arrived on the current socket: it is alive, so the next check starts from now. */
    private noteAlive(): void {
        window.clearTimeout(this.pongTimer);
        this.pongTimer = undefined;
        if (this.welcomed) this.armPing();
    }

    private open(): void {
        // A snapshot reload in flight reopens the socket itself once the new cursor is stored; a
        // socket opened now would send the old cursor and trip the replay valve again.
        if (this.stopped || this.socket || this.replacingSnapshot) return;
        if (!navigator.onLine) {
            // Said out loud, so an app opened with no network shows why nothing is arriving.
            this.reportState("offline", "no network");
            return;
        }
        this.callbacks.onState("connecting", this.lossAnnounced ? RECONNECTING_NOTICE : undefined);
        const socket = new WebSocket(websocketUrl(this.serverUrl));
        this.socket = socket;
        this.welcomed = false;
        this.helloCursor = undefined;
        window.clearTimeout(this.welcomeTimer);
        this.welcomeTimer = window.setTimeout(() => {
            if (this.socket === socket && !this.welcomed) socket.close(4000, "welcome timeout");
        }, WELCOME_TIMEOUT_MS);

        socket.onopen = () => {
            void this.callbacks
                .cursor()
                .then((cursor) => {
                    if (socket !== this.socket || socket.readyState !== WebSocket.OPEN) return;
                    const valve = this.resyncStreak < 2;
                    if (valve && typeof cursor === "number") this.helloCursor = cursor;
                    socket.send(
                        JSON.stringify({
                            op: "hello",
                            features: ["docs", "docs_share_v1", "google_docs_share_v1", "docs_edit_v1"],
                            token: this.token,
                            cursor,
                            ...(valve ? { max_replay: MAX_CLIENT_REPLAY } : {}),
                            ...this.callbacks.helloSince?.(),
                        }),
                    );
                })
                .catch((error) => {
                    // A replaced socket's failed cursor read must not mark the live one offline.
                    if (socket !== this.socket) return;
                    this.reportState("offline", String(error));
                    socket.close();
                });
        };

        socket.onmessage = (message) => {
            if (socket === this.socket) this.noteAlive();
            if (typeof message.data !== "string") return;
            this.ingestMessage(message.data, socket);
        };

        socket.onerror = () => {
            // The close event owns retry scheduling and carries a more useful state transition.
        };

        socket.onclose = (event) => {
            // guard the ENTIRE handler by socket identity. resyncFromSnapshot clears this.socket and
            // reconnects at delay 0, and a suspended socket's close handshake can finish after the tab
            // opened its successor, so a superseded socket's (late) close event can fire after the
            // replacement socket is open and welcomed. Without this guard the stale close would set
            // the shared `welcomed` flag false and publish "connecting", disabling sends/acks on an
            // otherwise-live socket. A stale close carries no state that applies to the current socket, so drop it.
            if (this.socket !== socket) return;
            this.socket = undefined;
            this.welcomed = false;
            window.clearTimeout(this.welcomeTimer);
            this.clearPing();
            if (this.stopped || this.suspended || this.replacingSnapshot) return;
            const reason = event.code === 1000 ? undefined : event.reason || "Connection interrupted";
            this.reportState(navigator.onLine ? "connecting" : "offline", reason);
            this.scheduleReconnect();
        };
    }

    private async handleFrame(frame: ServerFrame, socket: WebSocket): Promise<void> {
        // Rpc replies are matched by request id and stay valid on an abandoned socket.
        if (this.abandonedSockets.has(socket) && !this.isFastPathFrame(frame)) return;
        if (frame.kind === "rpc") {
            const response: unknown = frame.response;
            const candidate = Object(response) as Record<string, unknown>;
            const requestId = typeof candidate.request_id === "string" ? candidate.request_id : undefined;
            const error = candidate.error as Record<string, unknown> | null | undefined;
            if (
                requestId === undefined ||
                typeof candidate.ok !== "boolean" ||
                typeof candidate.agent_device_id !== "number" ||
                !Number.isFinite(candidate.agent_device_id) ||
                (!candidate.ok && (!error?.code || typeof error.code !== "string"))
            ) {
                this.logRpcDiag("malformed_rpc", requestId);
                return;
            }
            const errorCode = error?.code as string;
            const errorDetail = typeof error?.detail === "string" ? error.detail : undefined;

            const pending = this.pendingRpc.get(requestId);
            if (!pending) return;
            if (candidate.agent_device_id !== pending.agentDeviceId) {
                this.logRpcDiag("malformed_rpc", requestId);
                return;
            }
            if (candidate.ok) {
                this.resolveRpc(requestId, pending, { ok: true, origin: "agent", result: candidate.result });
            } else {
                this.resolveRpc(requestId, pending, {
                    ok: false,
                    origin: "agent",
                    code: errorCode,
                    detail: errorDetail,
                });
            }
            return;
        }

        if (
            frame.kind === "control" &&
            frame.op === "error" &&
            typeof frame.request_id === "string" &&
            this.pendingRpc.has(frame.request_id)
        ) {
            const requestId = frame.request_id;
            const pending = this.pendingRpc.get(requestId)!;
            const code = typeof frame.code === "string" && frame.code.length > 0 ? frame.code : "relay_error";
            const detail = typeof frame.detail === "string" ? frame.detail : undefined;
            if (code === "relay_error") this.logRpcDiag("malformed_control_error", requestId);

            if (code === "not_ready" && pending.retriesLeft > 0) {
                if (pending.backoffTimer !== undefined) return;
                pending.retriesLeft -= 1;
                pending.backoffTimer = window.setTimeout(() => {
                    pending.backoffTimer = undefined;
                    if (!this.pendingRpc.has(requestId)) return;
                    if (!pending.send()) {
                        this.resolveRpc(requestId, pending, {
                            ok: false,
                            origin: "relay",
                            code: "not_connected",
                        });
                    }
                }, 1_000);
                return;
            }

            this.resolveRpc(requestId, pending, { ok: false, origin: "relay", code, detail });
            return;
        }

        // RPC replies (and pending-RPC error replies) are correlated by request id and stay valid;
        // anything else an abandoned socket delivered belongs to the sync state the snapshot is
        // replacing.
        if (this.abandonedSockets.has(socket) && !this.isRpcReply(frame)) return;

        if (frame.kind === "control") {
            if (frame.op === "hello_ok") {
                // A welcome drained from the queue after its socket was replaced belongs to a dead
                // socket: it must not mark the replacement online or clear its welcome deadline.
                if (socket !== this.socket) return;
                if (
                    this.callbacks.needsSnapshot?.() ||
                    (this.helloCursor !== undefined &&
                        typeof frame.seq === "number" &&
                        frame.seq - this.helloCursor > MAX_CLIENT_REPLAY)
                ) {
                    // A journal that ignored hello.max_replay is about to replay a gap too large to be
                    // worth it. Abandon this socket (its queued replay frames are dropped) and take the
                    // same path as the server's snapshot_required valve.
                    await this.resyncFromSnapshot(socket);
                    return;
                }
                this.welcomed = true;
                window.clearTimeout(this.welcomeTimer);
                this.armPing();
                this.retryAttempt = 0;
                this.resyncStreak = 0;
                this.lossAnnounced = false;
                this.callbacks.onState("online");
                await this.callbacks.onReady(frame);
                return;
            }
            if (frame.op === "snapshot_required") {
                await this.resyncFromSnapshot(socket);
                return;
            }
            if (frame.op === "error" && frame.code === "revoked") {
                this.stopped = true;
                socket.close(1000, "device revoked");
                this.callbacks.onRevoked();
                return;
            }
        }
        await this.callbacks.onFrame(frame);
    }

    /**
     * Drop `socket`, re-snapshot, reconnect with the fresh cursor — the server's snapshot_required
     * valve and the client's own replay valve share it. A failed snapshot must not wedge the
     * connection: the socket's close event was swallowed while replacingSnapshot was set, so this
     * method owns the reconnect on both paths. After a failure it backs off (the retry ladder)
     * instead of reconnecting at once, since the same gap would just trip the valve again.
     */
    private async resyncFromSnapshot(socket: WebSocket): Promise<void> {
        this.abandonedSockets.add(socket);
        this.replacingSnapshot = true;
        socket.close(1000, "replacing snapshot");
        // Detach now rather than waiting for the close event: the reconnect
        // below must not find this socket still current, and onclose's identity guard then makes
        // the late event a no-op.
        if (this.socket === socket) this.detach();
        let failed = false;
        try {
            await this.callbacks.onSnapshotRequired();
        } catch (error) {
            failed = true;
            // stop() already published offline; a late failure must not turn it back into connecting.
            if (!this.stopped) this.reportState("connecting", String(error));
        } finally {
            this.replacingSnapshot = false;
        }
        if (!failed) this.resyncStreak += 1;
        // The socket's close event returned early while the snapshot was being replaced, so this is
        // the only retry: it must happen on failure too (with backoff), and also when the tab was
        // shown meanwhile (the visibility handler left the reopening to this path).
        this.scheduleReconnect(failed ? undefined : 0);
    }

    private resolveRpc(
        requestId: string,
        pending: typeof this.pendingRpc extends Map<string, infer T> ? T : never,
        reply: RpcReply,
    ): void {
        window.clearTimeout(pending.timeoutTimer);
        window.clearTimeout(pending.backoffTimer);
        this.pendingRpc.delete(requestId);
        pending.removeAbort?.();
        pending.resolve(reply);
    }

    private isRpcReply(frame: unknown): boolean {
        return this.isFastPathFrame(frame);
    }

    private isFastPathFrame(frame: unknown): frame is ServerFrame {
        if (typeof frame !== "object" || frame === null || !("kind" in frame)) return false;
        const candidate = frame as Record<string, unknown>;
        return (
            candidate.kind === "rpc" ||
            (candidate.kind === "control" &&
                candidate.op === "error" &&
                typeof candidate.request_id === "string" &&
                this.pendingRpc.has(candidate.request_id))
        );
    }

    private handleProcessingError(error: unknown, socket: WebSocket): void {
        // Runs already queued on this socket must not apply and move the cursor past the rows that
        // just failed: those rows would never be replayed.
        this.abandonedSockets.add(socket);
        // A socket that is no longer current reports nothing: its successor owns the state.
        if (socket === this.socket) {
            this.reportState("offline", String(error));
        }
        socket.close();
    }

    // Parse, decode and dispatch one raw text frame. A frame that fails decoding is dropped and a
    // malformed ephemeral sub-shape is stripped, both with a diagnostic.
    private ingestMessage(raw: string, socket: WebSocket): void {
        let parsed: unknown;
        try {
            parsed = JSON.parse(raw);
        } catch {
            return;
        }

        const decoded = decodeServerFrame(parsed);
        if (!decoded.ok) {
            console.warn("matron:frame", { reason: decoded.reason });
            return;
        }
        if (decoded.unknownKind) console.warn("matron:frame", { reason: `unknown_kind:${decoded.unknownKind}` });
        if (decoded.narrowed) console.warn("matron:frame", { reason: `narrowed:${decoded.narrowed.join(",")}` });
        const frame = decoded.frame;

        // The answer to a liveness probe: it has done its job by arriving.
        if (
            frame.kind === "control" &&
            frame.op === "error" &&
            typeof frame.request_id === "string" &&
            frame.request_id.startsWith(PING_ID_PREFIX)
        ) {
            return;
        }

        if (frame.kind === "control" && frame.op === "hello_ok" && socket === this.socket) {
            this.helloSocket = socket;
            window.clearTimeout(this.welcomeTimer);
        }

        if (frame.kind === "journal" && this.callbacks.onJournalBatch) {
            const open = this.openJournalBatch;
            if (open && open.socket === socket && open.frames.length < MAX_JOURNAL_BATCH) {
                open.frames.push(frame);
                return;
            }
            const batch = { socket, frames: [frame] };
            this.openJournalBatch = batch;
            this.processing = this.processing
                .then(() => {
                    if (this.openJournalBatch === batch) this.openJournalBatch = undefined;
                    if (!this.abandonedSockets.has(socket)) return this.callbacks.onJournalBatch!(batch.frames);
                })
                .catch((error) => this.handleProcessingError(error, socket));
            return;
        }
        if (this.isFastPathFrame(frame)) {
            void this.handleFrame(frame, socket).catch((error) => this.handleProcessingError(error, socket));
            return;
        }

        this.openJournalBatch = undefined;
        this.processing = this.processing
            .then(() => this.handleFrame(frame, socket))
            .catch((error) => this.handleProcessingError(error, socket));
    }

    private logRpcDiag(event: string, requestId?: string): void {
        console.warn("matron:rpc", { event, request_id: requestId });
    }

    // Publish a state change. The technical reason is logged; the banner gets plain words.
    private reportState(state: ConnectionState, reason?: string): void {
        if (reason === undefined) {
            this.callbacks.onState(state);
            return;
        }
        console.warn("matron:connection", { state, reason });
        this.lossAnnounced = true;
        this.callbacks.onState(state, navigator.onLine ? RECONNECTING_NOTICE : OFFLINE_NOTICE);
    }

    // Forget the current socket, marking it abandoned. The caller closes it.
    private detach(): WebSocket | undefined {
        const socket = this.socket;
        this.socket = undefined;
        this.welcomed = false;
        window.clearTimeout(this.welcomeTimer);
        this.clearPing();
        if (socket) this.abandonedSockets.add(socket);
        return socket;
    }

    private clearPing(): void {
        window.clearTimeout(this.pingTimer);
        window.clearTimeout(this.pongTimer);
        this.pingTimer = undefined;
        this.pongTimer = undefined;
    }

    private scheduleReconnect(delayOverride?: number): void {
        if (this.stopped || this.suspended || this.replacingSnapshot) return;
        if (this.retryTimer !== undefined || !navigator.onLine) return;
        const baseDelay = delayOverride ?? RETRY_DELAYS_MS[Math.min(this.retryAttempt++, RETRY_DELAYS_MS.length - 1)];
        const delay = delayOverride === undefined ? Math.round(baseDelay * (0.8 + Math.random() * 0.4)) : baseDelay;
        this.retryTimer = window.setTimeout(() => {
            this.retryTimer = undefined;
            this.open();
        }, delay);
    }
}
