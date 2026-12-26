/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { JournalApi, JournalApiError } from "../../api";
import type { ServerFrame } from "../../types";
import { NO_DOCS, type DocSummary, type DocsSource, type DocVersion } from "./source";

// One mounted chat. Only the last opened body is retained for conditional GETs.
export class JournalDocs implements DocsSource {
    private docs = NO_DOCS;
    private head?: { value: DocVersion; tag: string | null };
    private list?: AbortController;
    private read?: AbortController;
    private removing?: AbortController;
    private timer?: number;
    private notify?: () => void;
    private mutation?: { base_version: number; mutation_key: string };
    private target?: string;
    public notice?: string;
    public status?: "loading" | "failed" = "loading";

    public constructor(
        private api: JournalApi,
        private chat: string,
        private mission?: string,
        private onGone?: (id: string) => void,
    ) {}

    public listDocs = (chat: string) => (chat === this.chat ? this.docs : NO_DOCS);

    private publish(docs: readonly DocSummary[]) {
        this.docs = docs;
        this.notify?.();
    }

    private get visible() {
        return !!this.notify && document.visibilityState !== "hidden";
    }

    private cancel = () => {
        window.clearTimeout(this.timer);
        this.list?.abort();
        this.read?.abort();
    };

    private visibility = () => {
        if (this.visible) this.retry();
        else this.cancel();
    };

    public subscribe = (chat: string, notify: () => void) => {
        if (chat !== this.chat) return () => {};
        this.notify = notify;
        document.addEventListener("visibilitychange", this.visibility);
        this.retry();
        return this.clear;
    };

    public clear = () => {
        this.cancel();
        document.removeEventListener("visibilitychange", this.visibility);
        this.removing?.abort();
        this.notify = undefined;
        this.read = undefined;
        this.list = undefined;
        this.removing = undefined;
        this.docs = NO_DOCS;
        this.head = undefined;
        this.mutation = undefined;
        this.target = undefined;
        this.notice = undefined;
    };

    public frame = (frame: ServerFrame) => {
        if (frame.kind === "control" && frame.op === "hello_ok") {
            if (frame.features?.docs === true) this.retry();
            else this.clear();
        }
        if (frame.kind !== "docs" || !this.notify) return;
        if (frame.op === "refresh") this.retry();
        else if (
            frame.op === "changed" &&
            frame.home &&
            (frame.home.kind === "chat"
                ? frame.home.id === this.chat
                : frame.home.kind === "mission" && !!this.mission && frame.home.id === this.mission)
        ) {
            if (frame.deleted === true) {
                this.gone(frame.doc_id);
            }
            this.retry();
        }
    };

    public retry = () => {
        if (!this.visible) return;
        this.cancel();
        this.timer = window.setTimeout(() => void this.reload(), 60);
    };

    private async reload() {
        if (!this.visible) return;
        const request = new AbortController();
        this.list = request;
        try {
            const response = await this.api.request("/docs?convo=" + encodeURIComponent(this.chat), {
                signal: request.signal,
                cache: "no-store",
            });
            if (request.signal.aborted) return;
            const { docs } = JSON.parse(new TextDecoder().decode(response.body)) as { docs: DocSummary[] };
            if (
                !Array.isArray(docs) ||
                docs.some(
                    (doc) =>
                        typeof doc?.id !== "string" ||
                        typeof doc.title !== "string" ||
                        !Number.isSafeInteger(doc.version) ||
                        doc.version < 1 ||
                        !Number.isFinite(new Date(doc.updated_at).getTime()),
                )
            )
                throw Error();
            if (
                this.head &&
                !docs.some((doc) => doc.id === this.head?.value.id && doc.version === this.head.value.version)
            )
                this.head = undefined;
            const remaining = new Set(docs.map((doc) => doc.id));
            for (const item of this.docs) if (!remaining.has(item.id)) this.onGone?.(item.id);
            this.status = undefined;
            if (
                this.target &&
                !docs.some((doc) => doc.id === this.target && doc.version === this.mutation?.base_version)
            ) {
                this.mutation = undefined;
                this.target = undefined;
            }
            this.publish(docs);
        } catch {
            if (request.signal.aborted) return;
            this.status = "failed";
            this.publish([...this.docs]);
        }
    }

    private gone(id: string) {
        if (!this.docs.some((doc) => doc.id === id)) return;
        this.onGone?.(id);
        this.list?.abort();
        if (this.head?.value.id === id) this.head = undefined;
        if (this.target === id) {
            this.notice = undefined;
            this.target = undefined;
            this.mutation = undefined;
        }
        this.publish(this.docs.filter((doc) => doc.id !== id));
    }

    public async getVersion(chat: string, id: string, version: number, signal?: AbortSignal) {
        if (
            !this.visible ||
            signal?.aborted ||
            !this.listDocs(chat).some((doc) => doc.id === id && doc.version === version)
        )
            return;
        this.read?.abort();
        const request = new AbortController();
        this.read = request;
        const abort = () => request.abort();
        signal?.addEventListener("abort", abort);
        const cached = this.head?.value.id === id && this.head.value.version === version ? this.head : undefined;
        try {
            const response = await this.api.request("/docs/" + encodeURIComponent(id), {
                cache: "no-store",
                signal: request.signal,
                headers: cached?.tag ? { "If-None-Match": cached.tag } : undefined,
            });
            if (request.signal.aborted) return;
            if (response.status === 304 && cached) return cached.value;
            const value = JSON.parse(new TextDecoder().decode(response.body)) as DocVersion;
            if (
                value.id !== id ||
                typeof value.markdown !== "string" ||
                !Number.isSafeInteger(value.version) ||
                value.version < version
            )
                throw Error();
            if (value.version > version) {
                this.retry();
                return;
            }
            this.head = { value, tag: response.headers.get("etag") };
            return value;
        } catch (error) {
            if (request.signal.aborted) return;
            if (error instanceof JournalApiError) {
                if (error.status === 304 && cached) return cached.value;
                if (error.status === 404) {
                    this.gone(id);
                    return;
                }
            }
            throw Error();
        } finally {
            signal?.removeEventListener("abort", abort);
        }
    }

    public async remove(doc: DocSummary) {
        if (!this.visible || !this.docs.some((item) => item.id === doc.id && item.version === doc.version))
            throw Error();
        this.notice = undefined;
        // A lost response leaves the outcome unknown. Retrying this exact
        // head must replay the original deletion, including its mutation key.
        if (this.target !== doc.id || this.mutation?.base_version !== doc.version) {
            this.target = doc.id;
            this.mutation = { base_version: doc.version, mutation_key: crypto.randomUUID() };
        }
        const pending = new AbortController();
        this.removing = pending;
        try {
            await this.api.request("/docs/" + encodeURIComponent(doc.id), {
                method: "DELETE",
                body: this.mutation,
                signal: pending.signal,
            });
        } catch (error) {
            if (!(error instanceof JournalApiError)) throw Error();
            if (pending.signal.aborted) return;
            if (error.status === 409 && error.code === "stale_version") {
                this.notice = "The document changed. Review it before deleting.";
                this.retry();
                this.publish([...this.docs]);
                return;
            }
            if (error.status !== 404) throw Error();
        }
        if (!pending.signal.aborted) this.gone(doc.id);
    }
}
