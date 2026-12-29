/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { JournalApiError } from "../../api";

type Snapshot<T> = { value?: T; stale?: boolean; ended?: boolean; paused?: boolean; failed?: boolean };

export function commentRequest<T extends object, R>(
    body: T,
    send: (body: T & { mutation_key: string }) => Promise<R>,
    mutation_key: string = crypto.randomUUID(),
) {
    const request = { ...body, mutation_key };
    return () => send(request);
}

// A refresh that arrives during a read is folded into one follow-up.
export class ShareRead<T> {
    private state: Snapshot<T> = {};
    private request?: AbortController;
    private queued = false;
    private closed = false;
    private revision = 0;

    constructor(
        private get: (signal: AbortSignal) => Promise<T>,
        private revisionOf: (value: T) => number,
        private publish: (state: Snapshot<T>) => void,
        private accept: (value: T) => boolean = () => true,
    ) {}

    snapshot = () => this.state;

    clear = () => {
        this.interrupt();
        this.set({});
    };

    private set(state: Snapshot<T>) {
        this.state = state;
        this.publish(state);
    }

    end = () => {
        if (this.closed) return;
        this.close();
        this.set({ ended: true });
    };

    pause = () => {
        this.interrupt();
        this.set({ paused: true });
    };

    close = () => {
        this.closed = true;
        this.request?.abort();
        this.state = {};
    };

    interrupt = () => {
        this.queued = false;
        this.request?.abort();
    };

    refresh = (revision = 0) => {
        if (this.closed) return;
        this.revision = Math.max(this.revision, revision);
        if (this.request) {
            this.queued = true;
            return;
        }
        const request = new AbortController();
        this.request = request;
        void this.load(request);
    };

    private async load(request: AbortController) {
        try {
            const value = await this.get(request.signal);
            if (request.signal.aborted) return;
            const current = this.revisionOf(value);
            if (current >= this.revision && this.accept(value)) {
                this.revision = current;
                this.set({ value });
            }
        } catch (error) {
            if (request.signal.aborted) return;
            if (error instanceof JournalApiError && error.status === 404) this.end();
            else if (error instanceof JournalApiError && error.status === 423) this.set({ paused: true });
            else if (
                this.state.value &&
                (error instanceof TypeError ||
                    (error instanceof JournalApiError && (error.status === 0 || error.status >= 500)))
            )
                this.set({ value: this.state.value, stale: true });
            else this.set({ failed: true });
        } finally {
            this.request = undefined;
            if (this.queued) {
                this.queued = false;
                this.refresh();
            }
        }
    }
}
