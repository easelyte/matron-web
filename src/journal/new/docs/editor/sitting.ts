/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { editFailure } from "../edit-failure";
import type { EditDraft } from "../edit-drafts";
import { splitTitle, type Titled } from "../title";
import type { Saved } from "./bridge";
import type { Engine } from "./engine";
import type { Clash } from "./merge";
import type { PageState } from "./save-state";
import { isOpen, mergeTitled, moved, nothing, same, sendable, withTheirs, type Asked } from "./versions";

/** The document as the server has it. */
export interface Head extends Titled {
    base: string | number;
    /** The server's number for it, where `base` is none. */
    version?: number;
    /** Who wrote it, where the server says so with it. */
    by?: string;
}
const numbered = ({ version, base }: Head) => version ?? (typeof base === "number" ? base : undefined);
/** A save on its way, or one whose answer never came. `lines` are the open choices, placed in it and in the page. */
export interface Sent extends Titled {
    base: Head["base"];
    mutation: string;
    lines: Clash[];
}
/** What one types in: the text, and its title where the reader may change that. */
export interface Page extends Pick<Engine, "quiet">, Partial<Pick<Engine, "catchUp">> {
    saved(): Titled & Pick<Saved, "exact">;
    /** Shows another text. With `chosen` the reader asked for it, and can undo it. */
    take(doc: Titled, asked: Asked, chosen?: boolean): void;
    /** Only the choices changed. */
    ask(asked: Asked): void;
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
/** So often a save starts over from a newer version. Then the reader says when to go on. */
const TRIES = 5;
const unwritable = "The page holds something it can’t write down. Choose “Edit as Markdown” to finish it there.";
const crowded = "The document keeps changing elsewhere. Your text is still here.";

/** Keeps an open page and the server's document together: saves by itself and takes in what others change. */
export class Sitting {
    private base: Head["base"];
    /** The newest version known here. An older one never comes to the page again. */
    private newest?: number;
    /** What the server has, as last known here. */
    private text: Titled;
    private page: SittingOptions["page"];
    /** Lines, and a title, that two people changed. The server's stay there until the reader chose. */
    private asked = nothing;
    /** The text below the title that the places in `asked` belong to. */
    private body: string;
    /** Goes out again just as it was until the server says whether it has it. */
    private sent?: Sent;
    /** After a save of somebody else's document its next base has to be read. */
    private unread = false;
    private request = new AbortController();
    private running?: Promise<boolean>;
    private following?: Promise<boolean>;
    private waiting?: Head;
    private closing = false;
    /** Saving met one newer version after another. It waits for the reader. */
    private stuck = false;
    /** The caret is not in the page. */
    private away = false;
    private stopped = false;
    /** The server does not have all it may have. */
    private dirty = false;
    /** When the oldest unsaved letter was typed, or saving it last began. */
    private since = 0;
    private timers: Partial<Record<"draft" | "save" | "rest", ReturnType<typeof setTimeout>>> = {};

    public constructor(private options: SittingOptions) {
        this.base = options.head.base;
        this.newest = numbered(options.head);
        this.text = options.head;
        this.body = splitTitle(options.head).body;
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
        if (this.dirty && !this.stuck) void this.flush();
    };
    private leaving = () => {
        // The last letters may still be on their way from the keyboard.
        this.page.catchUp?.();
        this.keep();
        this.again();
    };
    private hidden = () => {
        if (document.visibilityState === "hidden") this.leaving();
    };

    /** Saves after a pause, or once the oldest unsaved letter has waited long enough. */
    private rest() {
        if (this.stuck) return;
        if (this.away) return this.later("save", this.again, LEAVE_MS);
        clearTimeout(this.timers.save);
        if (!this.options.joins()) return;
        const wait = Math.min(REST_MS, this.since + LONGEST_MS - Date.now());
        this.later("save", this.again, Math.max(0, wait));
    }

    /** The reader changed something. */
    public typed = () => {
        this.away = false;
        if (!this.dirty) this.since = Date.now();
        this.dirty = true;
        // One change at a time tells for sure what of an open choice it touched.
        if (this.open() || this.sent?.lines.length) this.mine();
        if (!this.stuck) this.options.show({ save: "saving", error: undefined });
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

    /** The reader's text. The places of open choices move along with what was typed. */
    private mine(): Titled & Pick<Saved, "exact"> {
        const now = this.page.saved();
        const { body } = splitTitle(now);
        if (body !== this.body) {
            const was = this.asked.lines;
            const lines = moved(this.body, body, was, this.text);
            this.asked = { ...this.asked, lines };
            if (this.sent) this.sent = { ...this.sent, lines: moved(this.body, body, this.sent.lines, this.sent) };
            this.body = body;
            if (lines.length < was.length || lines.some(({ theirs }, i) => theirs !== was[i].theirs))
                this.page.ask(this.asked);
        }
        return now;
    }
    private set(doc: Titled, asked: Asked, chosen?: boolean) {
        this.asked = asked;
        this.body = splitTitle(doc).body;
        this.page.take(doc, asked, chosen);
    }
    /** Whether some of the page waits for the reader's choice. */
    public open = () => isOpen(this.asked);
    /** Whether the server has all it may have. */
    public saved = () => !this.dirty;
    /** Whether all of the page is with the server. */
    public done = () => this.saved() && !this.open();

    /** Puts the words where a reload finds them. */
    public keep = () => {
        clearTimeout(this.timers.draft);
        if (this.stopped || this.done()) return;
        const { markdown, title } = this.mine();
        const { base, text, sent } = this;
        this.options.draft({
            base,
            from: text.markdown,
            fromTitle: text.title,
            markdown,
            title,
            mutation: same({ markdown, title }, sent) ? sent!.mutation : undefined,
            asked: this.open() ? this.asked : undefined,
            sent,
            share: this.options.share,
        });
    };

    /** Takes up words an earlier page could not save. False where they have to wait for the next time. */
    public async resume(draft: Omit<EditDraft, "at">): Promise<boolean> {
        if (this.stopped || this.closing) return false;
        const { from, base, sent, asked = nothing } = draft;
        // A page from before titles could be typed left none.
        const kept = { markdown: draft.markdown, title: draft.title ?? this.text.title };
        if (from === undefined || (!sent && same(kept, this.text) && !isOpen(asked))) {
            // There is nothing in it. What was typed here meanwhile stays.
            if (this.dirty) this.keep();
            else this.options.draft();
            return true;
        }
        const head = { ...this.text, base: this.base, version: this.newest };
        const start = { markdown: from, title: draft.fromTitle ?? kept.title };
        // The reader may have begun to type before the draft was found.
        const typed = this.dirty ? this.page.saved() : undefined;
        if (typed && this.running) return false;
        if (typed && sent) {
            // First the answer to the old save: nothing new can be made of its words before that.
            const answer = await this.ask(sent);
            if (!answer || this.stopped || this.closing) return false;
            if (answer.stale) return this.resume({ ...draft, sent: undefined });
            const { lines, title } = sent;
            const { version } = answer;
            const past = { base: version && typeof base === "number" ? version : "", version, by: "You" };
            const landed = { ...draft, base: past.base, from: sent.markdown, fromTitle: title, sent: undefined };
            // What was typed may have been saved meanwhile.
            if ((version ?? 0) <= (this.newest ?? 0)) return this.resume({ ...landed, asked: { ...asked, lines } });
            // It only came to the server now, so it is newer than what the reader typed in.
            if (this.running || isOpen(asked)) return false;
            this.take({ markdown: sent.markdown, title, ...past });
            if (this.base !== past.base) return false;
            this.unread = !past.base;
            return this.add(kept);
        }
        // The page as it was left, and then what the server has since.
        [this.text, this.base, this.sent] = [start, base, sent];
        this.set(kept, asked);
        this.typed();
        if (sent) {
            // Whatever the server shows now: only its answer to that very save tells what became of it.
            this.waiting = head;
            this.again();
        } else this.take(head);
        if (typed) this.add(typed);
        this.left();
        return true;
    }
    /** Brings in what the reader typed on another page over the same version. */
    private add(other: Titled): true {
        const { lines } = this.asked;
        const { doc, asked } = mergeTitled(this.text, this.mine(), other, this.asked, true);
        this.set(doc, asked);
        const fresh = asked.lines.filter(({ id }) => !lines.some((clash) => clash.id === id));
        this.named(
            "You",
            fresh.map(({ id }) => id),
        );
        this.typed();
        return true;
    }

    /** What became of an old save; nothing while the server does not say. */
    private async ask(sent: Sent): Promise<{ version?: number; stale?: boolean } | undefined> {
        try {
            return { version: await this.options.put(sent, this.request.signal) };
        } catch (failure) {
            return editFailure(failure).stale ? { stale: true } : undefined;
        }
    }

    /** The server's document as just read, maybe newer than the page. */
    public head(next: Head) {
        const older = (than = this.newest) => (numbered(next) ?? Infinity) < (than ?? 0);
        if (this.stopped || next.base === this.base || older()) return;
        // A save on its way, or without an answer, decides first whether this is its own echo.
        if (this.running || this.sent) {
            if (!this.waiting || !older(numbered(this.waiting))) this.waiting = next;
            if (!this.running) this.again();
        } else this.take(next);
    }
    private seen(version?: number) {
        if (version !== undefined) this.newest = Math.max(this.newest ?? 0, version);
    }

    private take(next: Head) {
        const mine = this.mine();
        if (!same(next, this.text)) {
            // What cannot be written down cannot be merged either: the reader sorts that out in the Markdown window.
            if (!mine.exact) return;
            const { doc, asked } = mergeTitled(this.text, mine, next, this.asked);
            this.set(doc, asked);
        }
        this.seen(numbered(next));
        this.base = next.base;
        this.text = next;
        this.unread = false;
        this.find(next);
        const was = this.dirty;
        this.measure();
        if (this.dirty) this.keep();
        else {
            this.settled();
            if (was || this.open()) this.rested();
        }
    }
    /** Says who wrote the other version. The page has the text already: this can take a while. */
    private find(next: Head) {
        const { lines, title } = this.asked;
        const fresh = lines.filter(({ who }) => who === undefined).map(({ id }) => id);
        const named = title && title.who === undefined;
        if (!fresh.length && !named) return;
        if (next.by !== undefined) return this.named(next.by);
        void this.options.who(next).then(
            (who) => !this.stopped && this.named(who, fresh, title ?? null),
            () => undefined,
        );
    }
    private named(who: string, only?: number[], title: Asked["title"] | null = this.asked.title) {
        const nameless = (one: { who?: string }) => one.who === undefined;
        this.asked = {
            lines: this.asked.lines.map((clash) =>
                nameless(clash) && (!only || only.includes(clash.id)) ? { ...clash, who } : clash,
            ),
            title:
                title && nameless(title) && this.asked.title?.theirs === title.theirs
                    ? { ...title, who }
                    : this.asked.title,
        };
        this.page.ask(this.asked);
        this.keep();
    }

    /** The reader chose: their own words, or the other one's. */
    public choose = (id: number | "title", theirs: boolean) => {
        const mine = this.mine();
        const { lines, title } = this.asked;
        if (id === "title" ? !title : !lines.some((clash) => clash.id === id)) return;
        const clash = lines.find((one) => one.id === id);
        if (clash && this.sent) {
            // The save on its way knows the same place under the same lines of the page.
            const [end, more] = [clash.at + clash.size, theirs ? clash.theirs.length - clash.size : 0];
            const rest = this.sent.lines
                .filter((one) => one.id !== id && (one.at >= end || one.at + one.size <= clash.at))
                .map((one) => (one.at >= end ? { ...one, at: one.at + more } : one));
            this.sent = { ...this.sent, lines: rest };
        }
        if (theirs) {
            const { doc, asked } = withTheirs(mine, this.asked, id);
            this.set(doc, asked, true);
        } else {
            this.asked = id === "title" ? { lines } : { title, lines: lines.filter((clash) => clash.id !== id) };
            this.page.ask(this.asked);
        }
        this.typed();
        this.left();
    };

    private measure() {
        this.dirty = !!this.sent || !same(sendable(this.mine(), this.text, this.asked).doc, this.text);
    }
    private settled() {
        this.dirty = false;
        clearTimeout(this.timers.save);
        clearTimeout(this.timers.draft);
        if (this.open()) this.keep();
        else this.options.draft();
    }
    private rested() {
        if (this.open()) return this.options.show({ save: "asked", error: undefined });
        this.options.show({ save: "saved", error: undefined });
        this.later("rest", () => this.options.show({ save: undefined }), 6_000);
    }

    /** Saves now. Whether the server has every word of this moment, but for lines that wait for a choice. */
    public flush = (): Promise<boolean> => {
        if (this.stopped) return Promise.resolve(false);
        // The save on its way may be of an older text.
        if (this.running)
            return (this.following ??= this.running.then((done) => {
                this.following = undefined;
                return done && this.flush();
            }));
        if (!this.dirty) return Promise.resolve(true);
        this.stuck = false;
        return (this.running = this.save().finally(() => {
            this.running = undefined;
            const next = this.waiting;
            if (!next || this.sent) return;
            this.waiting = undefined;
            this.head(next);
        }));
    };

    private async save(): Promise<boolean> {
        const { signal } = this.request;
        clearTimeout(this.timers.save);
        this.since = Date.now();
        this.options.show({ save: "saving", error: undefined });
        try {
            for (let tries = 0; tries < TRIES; tries++) {
                // What came of the last save has to be known before anything is made of the next version.
                if (this.sent && !(await this.send(this.sent, signal))) this.unread = true;
                if (signal.aborted) return false;
                if (this.unread || tries) await this.settle(await this.options.read(signal));
                if (signal.aborted) return false;
                const mine = this.mine();
                const { doc, lines } = sendable(mine, this.text, this.asked);
                if (!same(doc, this.text)) {
                    if (!mine.exact) {
                        this.keep();
                        this.options.show({ save: "markdown", error: unwritable });
                        return false;
                    }
                    this.sent = { ...doc, base: this.base, mutation: crypto.randomUUID(), lines };
                    this.keep();
                    if (!(await this.send(this.sent, signal))) continue;
                    if (signal.aborted) return false;
                    this.measure();
                    if (this.dirty) {
                        // Typed on meanwhile. That waits for its own rest, unless the page is closing.
                        this.keep();
                        if (this.closing) {
                            tries = 0;
                            continue;
                        }
                        this.rest();
                        return true;
                    }
                }
                this.settled();
                this.rested();
                return true;
            }
            this.stuck = true;
            this.keep();
            this.options.show({ save: "failed", error: crowded });
            return false;
        } catch (failure) {
            if (signal.aborted) return false;
            const { text, closed, passing } = editFailure(failure, this.options.owner);
            this.keep();
            this.options.show({ save: "failed", error: passing ? undefined : text });
            if (closed) this.options.refused();
            else if (passing && !this.closing) this.later("save", this.again, RETRY_MS);
            return false;
        }
    }
    /** Whether the server has it now. False where a newer version was there first. */
    private async send(sent: Sent, signal: AbortSignal): Promise<boolean> {
        const { base, markdown, title, mutation } = sent;
        try {
            const version = await this.options.put({ base, markdown, title, mutation }, signal);
            if (signal.aborted) return false;
            this.landed();
            this.seen(version);
            if (typeof base === "number" && version) this.base = version;
            else this.unread = true;
            this.options.saved(version);
            return true;
        } catch (failure) {
            if (signal.aborted) return false;
            const { stale, passing } = editFailure(failure);
            // Without a word from the server it may have been saved all the same.
            if (!passing) this.sent = undefined;
            if (!stale) throw failure;
            return false;
        }
    }
    private landed() {
        const { markdown, title, lines } = this.sent!;
        this.mine();
        this.text = { markdown, title };
        const was = this.asked.lines;
        const who = new Map(was.map((clash) => [clash.id, clash.who]));
        this.asked = {
            ...this.asked,
            lines: (this.sent?.lines ?? lines).map((one) => ({ ...one, who: who.get(one.id) ?? one.who })),
        };
        this.sent = undefined;
        if (this.asked.lines.some(({ theirs }, i) => theirs !== was[i]?.theirs)) this.page.ask(this.asked);
    }
    /** Reads on once a letter being composed is done, as the page may change under it. */
    private settle(next: Head): Promise<void> {
        if (next.base === this.base) {
            this.unread = false;
            return Promise.resolve();
        }
        return new Promise((done) => this.page.quiet(() => done(this.take(next))));
    }

    /** The page closes. Its last words are saved without it. */
    public async close(): Promise<boolean> {
        let last = this.mine();
        this.page = {
            saved: () => last,
            take: (doc) => (last = { ...last, ...doc }),
            ask: () => undefined,
            quiet: (run) => run(),
        };
        this.closing = true;
        this.keep();
        const done = await this.flush();
        this.stop();
        return done && !this.open();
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
