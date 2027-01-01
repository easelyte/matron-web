/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { useCallback, useMemo, useState, useSyncExternalStore } from "react";
import { JournalApiError } from "../../api";
import type { MatronJournalClient } from "../../client";
import type { ServerFrame, Session } from "../../types";
import {
    errorCode,
    googleEnabled,
    googlePath,
    labelled,
    mayRetry,
    type GoogleDoc,
    type GoogleKind,
    type GoogleOp,
} from "./google-api";
import { shareApi } from "./doc-request";
import type { ShareApi } from "./share-api";
import { ShareRead } from "./share-read";
import { watchSharing } from "./share-view";

/** What was sent, key included. It is sent again as it was until its outcome is known, whatever the screen says by then. */
interface Write {
    /** After the document's own. */
    path: string;
    method: "POST" | "PUT";
    body: object;
    answer?: Promise<unknown>;
}
/** One tap that changes something in Google, from the finger to its confirmed outcome. */
export interface Tap {
    kind: GoogleKind;
    /** Fixed when tapped, request key included, so a retry is the same request. */
    body: object;
    /** What the tap was about, for its status and messages. */
    about?: { version?: number; note?: string; email?: string };
    sending: boolean;
    ops: GoogleOp[];
    /** The journal refused it, or it never got an answer. */
    refused?: { code: string; email?: string; retry: boolean };
    /** The owner is telling us how the unknown outcome of one operation ended. */
    resolving?: { op: string; body: { request_id: string; outcome: Outcome }; failed?: boolean };
}
export type Outcome = "went_through" | "did_not" | "start_again";
/** Signing in runs beside the document's own changes. */
export type Slot = "doc" | "connect";
type Request = Pick<Tap, "kind" | "about"> & { body?: object };
/** Where each change goes, after the document's own path. */
const paths: Partial<Record<GoogleKind, string>> = {
    new_copy: "/copy",
    set_access: "/access",
    send_version: "/send",
    reply: "/reply",
    agree: "/agree",
};
type Snapshot = ReturnType<ShareRead<GoogleDoc>["snapshot"]> & {
    doc?: Tap;
    connect?: Tap;
    /** A change here is done, and what is shown predates it. Reading Google can take a minute. */
    behind?: boolean;
};

const running = ({ state }: GoogleOp) => state === "queued" || state === "claimed";
export const unknownOp = (tap?: Tap) =>
    tap?.ops.find((op) => op.state === "claimed" && op.error?.code === "outcome_unknown");
export const tapBusy = (tap?: Tap) => !!tap && (tap.sending || (tap.ops.some(running) && !unknownOp(tap)));
/**
 * How a change ended isn't known: its answer was lost, or Google never confirmed it. Until it is, nothing else
 * starts and nothing is dismissed. A lost answer is asked for again as the same request.
 */
export const tapHeld = (tap?: Tap) => !!tap?.refused?.retry || !!unknownOp(tap);
/** Finished with nothing left to tell. */
const quiet = (tap: Tap) =>
    !tap.sending &&
    !tap.refused &&
    tap.ops.every(
        ({ state, result }) => state === "succeeded" && !result?.not_added.length && !result?.external_people,
    );

const stores = new WeakMap<Session, Map<string, GoogleStore>>();

function storeFor(client: MatronJournalClient, account: Session, docId: string) {
    let docs = stores.get(account);
    if (!docs) stores.set(account, (docs = new Map()));
    let store = docs.get(docId);
    if (!store) docs.set(docId, (store = new GoogleStore(client, account, docId)));
    return store;
}

/**
 * One document's Google copy, shared by the line, the Share window and the feedback. A tap is kept
 * here and not in the window that made it, so closing the window loses neither the request nor its
 * outcome. In memory only, and gone with the account.
 */
export class GoogleStore {
    readonly api: ShareApi;
    readonly path: string;
    /** Taps that change something here and nothing in Google, by name, until their outcome is known. */
    readonly writes = new Map<string, Write>();
    /** Replies being written, by point, until they are posted. */
    readonly replies = new Map<string, string>();
    private state: Snapshot = {};
    private listeners = new Set<() => void>();
    private reader?: ShareRead<GoogleDoc>;
    private unwatch?: () => void;
    private timer?: ReturnType<typeof setTimeout>;

    constructor(
        readonly client: MatronJournalClient,
        readonly account: Session,
        readonly docId: string,
    ) {
        this.api = shareApi(account);
        this.path = googlePath(docId);
    }

    snapshot = () => this.state;

    subscribe = (listener: () => void) => {
        this.listeners.add(listener);
        if (this.listeners.size === 1) this.open();
        return () => {
            this.listeners.delete(listener);
            // React may detach and reattach the subscriber in the same commit.
            queueMicrotask(() => {
                if (!this.listeners.size) this.shut();
            });
        };
    };

    /** A live update about this document, its draft or its Google copy. */
    concerns = (frame: ServerFrame) =>
        (frame.kind === "docs_google" || frame.kind === "docs") &&
        (frame.op === "refresh" || frame.doc_id === this.docId);

    private publish(change: Partial<Snapshot>) {
        this.state = { ...this.state, ...change };
        this.listeners.forEach((listener) => listener());
    }

    private open() {
        if (this.reader) return;
        this.reader = new ShareRead<GoogleDoc>(
            async (signal) => {
                const doc = await this.api<GoogleDoc>(this.path, { signal });
                for (const file of [doc.file, ...(doc.older_files ?? [])])
                    if (file) file.account = labelled(file.account);
                return doc;
            },
            () => 0,
            (read) => this.read(read),
            // The journal's own counter for this file never goes back.
            (next) =>
                next.file?.file_id !== this.state.value?.file?.file_id ||
                (next.review_revision ?? 0) >= (this.state.value?.review_revision ?? 0),
            true,
        );
        this.unwatch = watchSharing(
            this.client,
            this.account,
            () => this.refresh(),
            () => this.reset(),
            this.concerns,
            this.reader.invalidate,
            googleEnabled,
        );
        document.addEventListener("visibilitychange", this.poll);
        this.refresh();
    }

    private shut() {
        this.unwatch?.();
        this.reader?.close();
        this.reader = this.unwatch = undefined;
        clearTimeout(this.timer);
        document.removeEventListener("visibilitychange", this.poll);
        // A page opened again shows what is true then, not what was on it before.
        const { doc, connect } = this.state;
        this.state = { doc, connect };
    }

    private reset() {
        this.state = {};
        this.shut();
        stores.get(this.account)?.delete(this.docId);
        this.listeners.forEach((listener) => listener());
    }

    refresh = () => {
        this.reader?.refresh();
        this.poll();
    };

    /** Read again, dropping an answer already on its way: it may predate a change made here. */
    restart = () => {
        if (this.state.value) this.publish({ behind: true });
        this.reader?.invalidate();
        this.refresh();
    };

    private read(read: ReturnType<ShareRead<GoogleDoc>["snapshot"]>) {
        const { value, stale } = read;
        let { doc } = this.state;
        // A failed read shows the last answer again, which says nothing new about any change.
        if (value && !stale) {
            // This read began after the outcome arrived, so it shows it.
            if (doc && quiet(doc)) doc = undefined;
            const { op } = value;
            // A change this page didn't make: another device, or before a reload.
            if (op && !doc?.sending && !tapHeld(doc) && !doc?.ops.some(({ op_id }) => op_id === op.op_id))
                doc = { kind: op.kind, body: {}, sending: false, ops: [op] };
        }
        this.state = { doc, connect: this.state.connect };
        this.publish(read);
        this.poll();
    }

    private put(slot: Slot, tap?: Tap) {
        this.publish({ [slot]: tap });
    }

    /** Sends a request once, and gives it back with what came of it. A second one while one is open does nothing. */
    tap = async (slot: Slot, request: Request) => {
        const current = this.state[slot];
        if (current?.sending || tapHeld(current) || (tapBusy(current) && slot === "doc")) return;
        const tap: Tap = {
            ...request,
            body: { request_id: crypto.randomUUID(), ...request.body },
            sending: true,
            ops: [],
        };
        return this.send(slot, tap);
    };

    /** The same request again, after a lost answer. */
    retry = async (slot: Slot) => {
        const tap = this.state[slot];
        if (!tap?.refused?.retry || tap.sending) return;
        return this.send(slot, { ...tap, refused: undefined, sending: true });
    };

    dismiss = (slot: Slot) => {
        if (!tapBusy(this.state[slot]) && !tapHeld(this.state[slot])) this.put(slot);
    };

    private async send(slot: Slot, tap: Tap): Promise<Tap | undefined> {
        this.put(slot, tap);
        let done: Tap;
        try {
            const { kind, body } = tap;
            const answer = await this.api<{ op?: GoogleOp; ops?: GoogleOp[] }>(
                kind === "connect_account" ? "/google/accounts/connect" : this.path + (paths[kind] ?? ""),
                { method: kind === "stop" ? "DELETE" : kind === "set_access" ? "PUT" : "POST", body },
            );
            done = { ...tap, sending: false, ops: answer.ops ?? (answer.op ? [answer.op] : []) };
        } catch (failure) {
            const email = failure instanceof JournalApiError ? failure.body?.email : undefined;
            done = {
                ...tap,
                sending: false,
                refused: {
                    code: errorCode(failure),
                    email: typeof email === "string" ? email : undefined,
                    retry: mayRetry(failure),
                },
            };
        }
        if (this.state[slot] !== tap) return;
        this.put(slot, done);
        if (!done.refused?.retry) this.restart();
        return done;
    }

    /**
     * A write named after what it changes. While the outcome of the last one by that name is unknown,
     * that one goes out again and the new request waits: the answer comes with the body it was for.
     */
    write = async <T>(name: string, request?: Omit<Write, "answer">) => {
        const write: Write | undefined =
            this.writes.get(name) ??
            (request && { ...request, body: { mutation_key: crypto.randomUUID(), ...request.body } });
        if (!write) return;
        this.writes.set(name, write);
        const forget = () => this.writes.get(name) === write && this.writes.delete(name);
        try {
            const { path, method, body } = write;
            const answer = await (write.answer ??= this.api(this.path + path, { method, body }));
            forget();
            return { answer: answer as T, body };
        } catch (failure) {
            write.answer = undefined;
            if (!mayRetry(failure)) forget();
            throw failure;
        }
    };

    /** The owner's answer, kept as given: without one, the last goes out again. */
    resolve = async (slot: Slot, outcome?: Outcome) => {
        const tap = this.state[slot];
        const op = unknownOp(tap);
        if (!tap || !op) return;
        // Kept for the operation it was about. The next one in the same change is asked about anew.
        const given = tap.resolving?.op === op.op_id ? tap.resolving : undefined;
        if (given && !given.failed) return;
        const body = given?.body ?? (outcome && { request_id: crypto.randomUUID(), outcome });
        if (!body) return;
        const resolving = { op: op.op_id, body };
        this.put(slot, { ...tap, resolving });
        // Polling goes on meanwhile, and may already have seen how it ended.
        const open = () => this.state[slot]?.resolving?.body === body;
        try {
            await this.api(`/google/ops/${encodeURIComponent(op.op_id)}/resolve`, { method: "POST", body });
        } catch (failure) {
            if (!open()) return;
            if (mayRetry(failure))
                return this.put(slot, { ...this.state[slot]!, resolving: { ...resolving, failed: true } });
        }
        // Settled here, or refused because Google's answer came first: the next read says which.
        if (open()) this.put(slot);
        this.restart();
    };

    /** Asks after each running change once a second, while someone is looking. */
    private poll = () => {
        clearTimeout(this.timer);
        const open = (["doc", "connect"] as const).filter((slot) => this.state[slot]?.ops.some(running));
        if (!open.length || !this.listeners.size || document.visibilityState === "hidden") return;
        this.timer = setTimeout(
            async () => {
                await Promise.all(open.map(this.ask));
                this.poll();
            },
            open.every((slot) => unknownOp(this.state[slot])) ? 5000 : 1000,
        );
    };

    private ask = async (slot: Slot) => {
        const tap = this.state[slot];
        const op = tap?.ops.find(running);
        if (!tap || !op) return;
        try {
            const { op: next } = await this.api<{ op: GoogleOp }>("/google/ops/" + encodeURIComponent(op.op_id));
            const current = this.state[slot];
            if (!current?.ops.includes(op)) return;
            const ops = current.ops.map((entry) => (entry === op ? next : entry));
            // Ended by the owner's answer, here or on another device: nothing is left to say.
            const told = !running(next) && next.error?.code === "outcome_unknown";
            // It ended, so an answer about it goes with it.
            const over = !running(next) && current.resolving?.op === op.op_id;
            this.put(slot, told ? undefined : { ...current, ops, ...(over && { resolving: undefined }) });
            if (running(next)) return;
            if (next.kind === "reply" && next.state === "succeeded" && "point_id" in current.body)
                this.replies.delete(current.body.point_id as string);
            this.restart();
        } catch (failure) {
            // No connection: keep asking. Gone: the document says how it ended.
            if (mayRetry(failure) || !this.state[slot]?.ops.includes(op)) return;
            this.put(slot);
            this.restart();
        }
    };

    /** Follow a sign-in started before this page loaded. */
    follow = (opId: string) => {
        if (this.state.connect) return;
        const op: GoogleOp = {
            op_id: opId,
            after_op_id: null,
            kind: "connect_account",
            state: "claimed",
            file_id: null,
            error: null,
            result: null,
            authorize_url: null,
        };
        this.put("connect", { kind: op.kind, body: {}, sending: false, ops: [op] });
        this.poll();
    };
}

export function useGoogleDoc(client: MatronJournalClient, account: Session, docId: string) {
    const store = useMemo(() => storeFor(client, account, docId), [client, account, docId]);
    const subscribe = useCallback((listener: () => void) => store.subscribe(listener), [store]);
    return { store, state: useSyncExternalStore(subscribe, store.snapshot) };
}

/** The one change a window sent, by its request key. Whatever else is open is not its to send again or to act on. */
export function useOwnTap(store: GoogleStore) {
    const [id, setId] = useState<string>();
    const { doc } = store.snapshot();
    const own = id && (doc?.body as { request_id?: string })?.request_id === id ? doc : undefined;
    return {
        own,
        other: !own && (tapBusy(doc) || tapHeld(doc)) ? doc : undefined,
        send: (request: Request) => {
            // Only this same request leaves while its outcome is unknown.
            if (tapHeld(own)) return store.retry("doc");
            const request_id = crypto.randomUUID();
            setId(request_id);
            return store.tap("doc", { ...request, body: { request_id, ...request.body } });
        },
    };
}
export type OwnTap = ReturnType<typeof useOwnTap>;
