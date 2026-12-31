/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { editFailure } from "../edit-failure";
import type { EditDraft } from "../edit-drafts";
import type { Saved } from "./bridge";
import type { Engine } from "./engine";
import { mergeTitled, type Titled } from "../title";
import type { Clash } from "./merge";
import type { PageState } from "./save-state";

/** The document as the server has it. */
export interface Head extends Titled {
    base: string | number;
    /** Who wrote it, where the server says so with it. */
    by?: string;
}
/** What one types in: the text, and its title where the reader may change that. */
export interface Page extends Pick<Engine, "quiet"> {
    saved(): Titled & Pick<Saved, "exact">;
    take(doc: Titled, clashes: Clash[], who: string): void;
}
export interface SittingOptions {
    head: Head;
    page: Page;
    put(body: Titled & { base: Head["base"]; mutation: string }, signal: AbortSignal): Promise<number | undefined>;
    read(signal: AbortSignal): Promise<Head>;
    /** Who wrote a version, as the reader knows them. Empty where nobody can tell. */
    who(head: Head): Promise<string>;
    draft(value?: Omit<EditDraft, "at">): void;
    show(state: PageState): void;
    /** A version was saved here. */
    saved(version?: number): void;
    /** The reader may no longer change this document. */
    refused(): void;
    /** Whether its server joins one person's saves. Otherwise each is a version and pushes an older one out. */
    joins(): boolean;
    /** Whose document it is, where it is not the reader's own. */
    owner?: string;
    share?: string;
}

/** A pause in typing saves, where the server joins one person's saves in a row into one version. */
export const REST_MS = 2_000;
/** And who never pauses is saved this often: the words must not be on one device only, and others see them come. */
export const LONGEST_MS = 15_000;
const LEAVE_MS = 1_200;
const DRAFT_MS = 500;
const RETRY_MS = 30_000;
const unwritable = "The page holds something it can’t write down. Choose “Edit as Markdown” to finish it there.";
const lines = (text: string) => text.replace(/\r\n?/g, "\n");
const even = ({ title, markdown }: Titled): Titled => ({ title, markdown: lines(markdown) });
const same = (a: Titled, b?: Titled) => !!b && a.title === b.title && lines(a.markdown) === lines(b.markdown);
const merged = (base: Titled, mine: Titled, next: Titled) => mergeTitled(even(base), even(mine), even(next));

/** Keeps an open page and the server's document together: saves by itself and takes in what others change. */
export class Sitting {
    private base: Head["base"];
    /** What the server has, as last known here. */
    private text: Titled;
    private page: SittingOptions["page"];
    private attempt?: Titled & { mutation: string };
    /** After a save of somebody else's document its next base has to be read. */
    private unread = false;
    private request = new AbortController();
    private running?: Promise<boolean>;
    private waiting?: Head;
    private closing = false;
    /** The caret is not in the page. */
    private away = false;
    private stopped = false;
    private dirty = false;
    /** When the oldest unsaved letter was typed, or saving it last began. */
    private since = 0;
    private timers: Partial<Record<"draft" | "save" | "rest", ReturnType<typeof setTimeout>>> = {};

    public constructor(private options: SittingOptions) {
        this.base = options.head.base;
        this.text = options.head;
        this.page = options.page;
        window.addEventListener("online", this.again);
        document.addEventListener("visibilitychange", this.hidden);
        window.addEventListener("pagehide", this.leaving);
    }

    private later(name: keyof Sitting["timers"], run: () => void, wait: number) {
        clearTimeout(this.timers[name]);
        if (!this.stopped) this.timers[name] = setTimeout(run, wait);
    }
    private again = () => {
        if (this.dirty) void this.flush();
    };
    private leaving = () => {
        this.keep();
        this.again();
    };
    private hidden = () => {
        if (document.visibilityState === "hidden") this.leaving();
    };

    /** Saves after a pause, or once the oldest unsaved letter has waited long enough. */
    private rest() {
        if (this.away) return this.later("save", () => void this.flush(), LEAVE_MS);
        clearTimeout(this.timers.save);
        if (!this.options.joins()) return;
        const wait = Math.min(REST_MS, this.since + LONGEST_MS - Date.now());
        this.later("save", () => void this.flush(), Math.max(0, wait));
    }

    /** The reader changed something. */
    public typed = () => {
        this.away = false;
        if (!this.dirty) this.since = Date.now();
        this.dirty = true;
        this.options.show({ save: "saving", error: undefined });
        clearTimeout(this.timers.rest);
        this.later("draft", this.keep, DRAFT_MS);
        this.rest();
    };
    /** The caret left the page; `back` when it returned at once, as from the address field. */
    public left = () => {
        this.away = true;
        if (this.dirty) this.rest();
    };
    public back = () => {
        this.away = false;
        if (this.dirty) this.rest();
    };

    /** Puts the words where a reload finds them. */
    private keep = () => {
        clearTimeout(this.timers.draft);
        if (this.stopped || !this.dirty) return;
        const now = this.page.saved();
        const mutation = same(now, this.attempt) ? this.attempt!.mutation : undefined;
        const { markdown, title } = now;
        const from = { from: this.text.markdown, fromTitle: this.text.title };
        this.options.draft({ base: this.base, ...from, markdown, title, mutation, share: this.options.share });
    };

    /** Takes up words an earlier page could not save. */
    public resume({ from, mutation, ...draft }: Omit<EditDraft, "base" | "at">) {
        // A page from before titles could be typed left none.
        const title = draft.title ?? this.text.title;
        const kept = { markdown: draft.markdown, title };
        if (from === undefined || same(kept, this.text)) return this.options.draft();
        // The reader may have begun to type before the draft was found.
        const now = this.dirty ? this.page.saved() : this.text;
        const { doc, clashes } = merged({ markdown: from, title: draft.fromTitle ?? title }, kept, now);
        if (mutation && same(doc, kept)) this.attempt = { ...kept, mutation };
        this.page.take(doc, clashes, "");
        this.typed();
        this.left();
    }

    /** The server's document as just read, maybe newer than the page. */
    public head(next: Head) {
        const old = typeof next.base === "number" && typeof this.base === "number" && next.base < this.base;
        if (this.stopped || next.base === this.base || old) return;
        // A save on its way decides first whether this is its own echo.
        if (this.running) this.waiting = next;
        else void this.take(next);
    }

    private async take(next: Head, who?: string): Promise<void> {
        const mine = this.page.saved();
        const known = same(next, this.text) || same(next, this.attempt);
        if (!known) {
            // What cannot be written down cannot be merged either: the reader sorts that out in the Markdown window.
            if (!mine.exact) return;
            const { doc, clashes } = merged(this.text, mine, next);
            if (clashes.length && who === undefined)
                return this.take(next, await this.options.who(next).catch(() => ""));
            this.page.take(doc, clashes, who ?? "");
        }
        this.base = next.base;
        this.text = next;
        this.attempt = undefined;
        this.unread = false;
        const was = this.dirty;
        this.dirty = !same(this.page.saved(), this.text);
        if (this.dirty) this.keep();
        else {
            this.settled();
            if (was) this.rested();
        }
    }
    private settled() {
        this.dirty = false;
        clearTimeout(this.timers.save);
        clearTimeout(this.timers.draft);
        this.options.draft();
    }
    private rested() {
        this.options.show({ save: "saved", error: undefined });
        this.later("rest", () => this.options.show({ save: undefined }), 6_000);
    }

    /** Saves now. Whether the server has every word. */
    public flush = (): Promise<boolean> => {
        if (this.stopped) return Promise.resolve(false);
        if (!this.dirty && !this.running) return Promise.resolve(true);
        this.running ??= this.save().finally(() => {
            this.running = undefined;
            const next = this.waiting;
            this.waiting = undefined;
            if (next) this.head(next);
        });
        return this.running;
    };

    private async save(): Promise<boolean> {
        const { signal } = this.request;
        clearTimeout(this.timers.save);
        this.since = Date.now();
        try {
            for (let tries = 0; tries < 5; tries++) {
                if (this.unread || tries) await this.settle(await this.options.read(signal));
                if (signal.aborted) return false;
                const { markdown, title, exact } = this.page.saved();
                const now = { markdown, title };
                if (same(now, this.text)) {
                    this.settled();
                    this.rested();
                    return true;
                }
                this.keep();
                if (!exact) {
                    this.options.show({ save: "markdown", error: unwritable });
                    return false;
                }
                if (!same(now, this.attempt)) this.attempt = { ...now, mutation: crypto.randomUUID() };
                const { base, attempt } = this;
                this.keep();
                try {
                    const version = await this.options.put({ base, ...attempt! }, signal);
                    if (signal.aborted) return false;
                    this.text = attempt!;
                    this.attempt = undefined;
                    if (typeof base === "number" && version) this.base = version;
                    else this.unread = true;
                    this.options.saved(version);
                } catch (failure) {
                    if (signal.aborted) return false;
                    if (!editFailure(failure).stale) throw failure;
                    continue;
                }
                this.dirty = !same(this.page.saved(), this.text);
                if (!this.dirty) {
                    this.settled();
                    this.rested();
                    return true;
                }
                // Typed on meanwhile. That waits for its own rest, unless the page is closing.
                this.keep();
                if (this.closing) {
                    tries = 0;
                    continue;
                }
                this.rest();
                return true;
            }
            throw Error("The document keeps changing");
        } catch (failure) {
            if (signal.aborted) return false;
            const { text, closed, passing } = editFailure(failure, this.options.owner);
            this.keep();
            this.options.show({ save: "failed", error: passing ? undefined : text });
            if (closed) this.options.refused();
            else if (passing && !this.closing) this.later("save", () => void this.flush(), RETRY_MS);
            return false;
        }
    }
    /** Reads on once a letter being composed is done, as the page may change under it. */
    private settle(next: Head): Promise<void> {
        if (next.base === this.base) return Promise.resolve();
        return new Promise((done) => this.page.quiet(() => void this.take(next).then(done)));
    }

    /** The page closes. Its last words are saved without it. */
    public async close(): Promise<boolean> {
        let last = this.page.saved();
        this.page = {
            saved: () => last,
            take: (doc) => (last = { ...last, ...doc }),
            quiet: (run) => run(),
        };
        this.closing = true;
        this.keep();
        const done = await this.flush();
        this.stop();
        return done;
    }
    /** Nothing more is saved or kept: the reader lost the document, or signed out. */
    public stop() {
        this.stopped = true;
        this.request.abort();
        Object.values(this.timers).forEach(clearTimeout);
        window.removeEventListener("online", this.again);
        window.removeEventListener("pagehide", this.leaving);
        document.removeEventListener("visibilitychange", this.hidden);
    }
}
