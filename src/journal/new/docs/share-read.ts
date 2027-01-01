/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { JournalApiError } from "../../api";

type Snapshot<T> = { value?: T; stale?: boolean; ended?: boolean; paused?: boolean; failed?: boolean };

// A refresh that arrives during a read is folded into one follow-up.
export class ShareRead<T> {
    private state: Snapshot<T> = {};
    private request?: AbortController;
    private queued = false;
    /** The newest change heard of during a read, which that read may hold already. */
    private heard = 0;
    private closed = false;
    private revision = 0;

    constructor(
        private get: (signal: AbortSignal) => Promise<T>,
        private revisionOf: (value: T) => number,
        private publish: (state: Snapshot<T>) => void,
        private accept: (value: T) => boolean = () => true,
        /** What is gone can come back: the next refresh then asks again. */
        private returns = false,
    ) {}

    snapshot = () => this.state;

    invalidate = (state?: Snapshot<T>) => {
        this.queued = false;
        this.heard = 0;
        this.request?.abort();
        if (state) this.set(state);
    };

    private set(state: Snapshot<T>) {
        this.state = state;
        this.publish(state);
    }

    close = (ended = false) => {
        if (this.closed) return;
        this.closed = true;
        this.state = {};
        this.invalidate(ended ? { ended: true } : undefined);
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

    /** Somebody changed it, up to `revision`. What is known to hold that is not read again. */
    changed = (revision: number) => {
        this.revision = Math.max(this.revision, revision);
        if (this.request) this.heard = Math.max(this.heard, revision);
        else if (this.state.stale || !this.holds(revision)) this.refresh(revision);
    };
    private holds = (revision: number) => !!this.state.value && this.revisionOf(this.state.value) >= revision;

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
            if (error instanceof JournalApiError && error.status === 404)
                this.returns ? this.set({ ended: true }) : this.close(true);
            else if (error instanceof JournalApiError && error.status === 423) this.set({ paused: true });
            else if (
                this.state.value &&
                (error instanceof TypeError ||
                    (error instanceof JournalApiError &&
                        (error.status === 0 || error.status === 429 || error.status >= 500)))
            )
                this.set({ value: this.state.value, stale: true });
            else this.set({ failed: true });
        } finally {
            this.request = undefined;
            const { queued, heard } = this;
            this.queued = false;
            this.heard = 0;
            if (queued || (heard && !this.holds(heard))) this.refresh(heard);
        }
    }
}
