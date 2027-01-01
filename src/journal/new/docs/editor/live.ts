/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { JournalApiError } from "../../../api";
import type { MatronJournalClient } from "../../../client";
import type { Session } from "../../../types";
import {
    asMarkdown,
    editShareEnded,
    openEditDraft,
    unsentDrafts,
    watchEditDrafts,
    writeEditDraft,
    type EditDraft,
} from "../edit-drafts";
import { docPath } from "../doc-request";
import type { DocVersion } from "../source";
import { cleanTitle, joinTitle, splitTitle, withTitle } from "../title";
import type { Asked } from "./versions";
import { shareApi } from "../share-api";
import { watchSharing } from "../share-view";
import { createEngine, type Engine, type EngineOptions } from "./engine";
import { holdPage } from "./save-state";
import { Sitting, type Head } from "./sitting";

export interface LiveOptions extends Omit<EngineOptions, "markdown" | "choose" | "whole"> {
    client: MatronJournalClient;
    account: Session;
    /** The document's address on the server. */
    path: string;
    head: Head;
    /** Whether the reader may give it another title. */
    named: boolean;
    /** It has another title now, from elsewhere. */
    renamed(title: string): void;
    /** Somebody else gave it another title than the reader did; nothing once they chose. */
    titles(asked: Asked["title"]): void;
    /** Set for somebody else's document. */
    share?: string;
    owner?: string;
    /** Whether its server joins one person's saves into one version. */
    joins(): boolean;
    /** What the server's answer for somebody else's document says of its text. */
    received?(value: object): Head | undefined;
    /** `revision` of what is shared, for somebody else's document. */
    saved(revision?: number): void;
    refused(): void;
}
export interface Live {
    engine: Engine;
    head(next: Head): void;
    /** The whole text as it stands. */
    markdown(): string;
    /** The same with the title, for the reader to take elsewhere. */
    words(): string;
    /** What the reader typed as the title. */
    title(text: string): void;
    left(): void;
    back(): void;
    /** The reader chose between their own version and the other one, of a line or of the title. */
    choose(id: number | "title", theirs: boolean): void;
    /** The version that holds every word typed so far, 0 if unknown; nothing where they could not be saved. */
    flush(): Promise<number | undefined>;
    /**
     * The version that holds the words `find` finds in the page. `gone` where they are no longer there, before
     * or after the save, which can bring in what others changed; nothing where they could not be saved.
     */
    holds(find: () => Range | undefined): Promise<number | "gone" | undefined>;
    /** Whether the page may close: its words are saved, or this device has them. */
    leave(): Promise<boolean>;
    /** Ends the sitting, and says where the words are. */
    close(): Promise<Closed>;
    /** Ends it for the Markdown window, which takes over whatever could not be saved. */
    hand(): Promise<void>;
}

/**
 * `kept`: on this device, not saved. `asked`: saved but for what the reader has to choose, which this device keeps.
 * `gone`: on this device, and the document was deleted. `copied`: only where the reader took them. `lost`: neither the server nor this device took them.
 */
export type Closed = "saved" | "kept" | "asked" | "gone" | "copied" | "lost";

/** So long this device may take to answer. Then it counts as one that keeps nothing. */
const STORAGE_MS = 3_000;
const answers = (work: Promise<unknown>) =>
    new Promise<boolean>((done) => {
        const late = setTimeout(() => done(false), STORAGE_MS);
        void work.then(() => {
            clearTimeout(late);
            done(true);
        });
    });

/** An open document: the page one types in, its saves, and the copy of unsaved words on this device. */
export function openPage(host: HTMLElement, options: LiveOptions): Live {
    const { client, account, path, share, owner } = options;
    const api = shareApi(account);
    let version = typeof options.head.base === "number" ? options.head.base : undefined;
    let revision: number | undefined;
    let opened: Awaited<ReturnType<typeof openEditDraft>> | undefined;
    /** The draft that has this page's words. */
    let place: string | undefined;
    /** Where they were until they became one text with an earlier page's. */
    let beside: string | undefined;
    /** An earlier page's draft that is not in this page, or not yet. Nothing may replace it. */
    let waiting: string | undefined;
    let forgotten = false;
    let kept: EditDraft | undefined;
    let ended: Promise<Closed> | undefined;
    const show = holdPage(path);
    /** This device has no room for the words. */
    let full = false;
    /** The reader has these words outside the app. */
    let copied: string | undefined;
    const write = async () => {
        if (!place) return;
        const value = kept;
        const instead = beside;
        const held = await writeEditDraft(client, account, path, place, value, instead).catch(() => false);
        if (held && beside === instead) beside = undefined;
        // A newer one is on its way.
        if (value !== kept) return;
        const was = full;
        full = !!value && !held;
        if (was === full) return;
        show({ full });
        // Then only the server can have them, and it should at once.
        if (full && !ended) void sitting.flush();
    };
    const markdown = () => joinTitle(line, engine.saved().markdown, title);
    const words = () => withTitle({ markdown: markdown(), title: options.named ? title : undefined });
    /** Somebody deleted it meanwhile. */
    let gone = false;
    const noted = (failure: unknown): never => {
        if (failure instanceof JournalApiError && failure.status === 404) gone = !share;
        throw failure;
    };
    const unload = (event: BeforeUnloadEvent) => {
        if (full && !sitting.done() && copied !== words()) event.preventDefault();
    };
    window.addEventListener("beforeunload", unload);

    // Saves of one stay in the page count as one version: the server knows them by this.
    const stay = crypto.randomUUID();
    // A journal that went back to an older release refuses it. Its saves are versions of their own then.
    let apart = false;
    const joins = () => !apart && options.joins();
    let title = options.head.title;
    // The title stands above the page. A text that begins with it goes on doing so.
    let { line, body } = splitTitle(options.head);

    const engine = createEngine(host, {
        ...options,
        markdown: body,
        changed(now, typed) {
            options.changed(now, typed);
            if (!typed) return;
            sitting.typed();
            // A box ticked without the caret in the page.
            if (!engine.focused()) sitting.left();
        },
        choose: (id, theirs) => sitting.choose(id, theirs),
        whole: () => !line,
    });
    const sitting = new Sitting({
        head: options.head,
        page: {
            quiet: engine.quiet,
            catchUp: engine.catchUp,
            saved() {
                const { markdown, exact } = engine.saved();
                return { markdown: joinTitle(line, markdown, title), title, exact };
            },
            take(doc, asked, chosen) {
                if (doc.title !== undefined && doc.title !== title) options.renamed(doc.title);
                title = doc.title;
                ({ line, body } = splitTitle(doc));
                engine.take(body, asked.lines, chosen);
                options.titles(asked.title);
            },
            ask(asked) {
                engine.ask(asked.lines);
                options.titles(asked.title);
            },
        },
        owner,
        share,
        joins,
        async put({ base, markdown, title, mutation }, signal) {
            const send = (sitting?: string) =>
                api<{ version?: number; revision?: number; doc?: { version: number } }>(path, {
                    method: "PUT",
                    body: {
                        ...(typeof base === "number" ? { base_version: base } : { base }),
                        ...(options.named && { title }),
                        markdown,
                        mutation_key: mutation,
                        ...(sitting && { sitting }),
                    },
                    signal,
                }).catch(noted);
            let answer;
            if (!joins()) answer = await send();
            else
                try {
                    answer = await send(stay);
                } catch (failure) {
                    if (!(failure instanceof JournalApiError) || failure.code !== "bad_request") throw failure;
                    answer = await send();
                    apart = true;
                }
            revision = answer.revision;
            return answer.doc?.version ?? answer.version;
        },
        async read(signal) {
            const value = await api<DocVersion>(path, { signal }).catch(noted);
            const head = options.received ? options.received(value) : { ...value, base: value.version };
            if (!head) throw new JournalApiError("The document can't be edited here", 403, "edit_not_allowed");
            return head;
        },
        async who({ base, by }) {
            if (by !== undefined || typeof base !== "number") return by ?? "";
            return (await api<{ by_name?: string }>(`${path}/versions/${base}`)).by_name ?? "";
        },
        draft(value) {
            kept = value && { ...value, at: Date.now() };
            void write();
        },
        show,
        saved(next) {
            version = next ?? version;
            options.saved(revision);
        },
        refused: options.refused,
    });
    const lost = () => {
        kept = undefined;
        sitting.stop();
    };
    /** The reader wants it gone, with the words they were told are not saved. */
    const drop = () => {
        if (waiting) void writeEditDraft(client, account, path, waiting).catch(() => undefined);
    };
    const flush = async () => ((await sitting.flush()) ? (version ?? 0) : undefined);
    const leave = async () => {
        engine.catchUp();
        if (sitting.done()) return true;
        sitting.keep();
        if (!(await answers(ready.then(write)))) show({ full: (full = true) });
        if (!full || copied === words()) return true;
        await flush();
        // A line that waits for a choice is nowhere else either.
        return sitting.done();
    };
    show({
        flush,
        leave,
        forget() {
            forgotten = true;
            lost();
            void write();
            drop();
        },
        text: words,
        copied: (text) => (copied = text),
        async settle() {
            if (!(await answers(opening))) return;
            const next = await flush();
            // Another page's words would go with the document, too.
            const others = unsentDrafts(account, path).filter(({ id }) => id !== place && id !== beside);
            return sitting.done() && !others.length ? next : undefined;
        },
        name: () => title,
    });
    watchEditDrafts(client);
    if (editShareEnded(account, share)) lost();
    const stopWatching = watchSharing(
        client,
        account,
        (frame) => {
            if (share && frame?.op === "ended" && frame.share_id === share) lost();
        },
        // Nothing can be saved here any more, but the words are still the reader's.
        () => {
            sitting.keep();
            sitting.stop();
        },
        (frame) => {
            if (!share && frame.kind === "docs" && frame.op === "changed" && docPath(frame.doc_id) === path)
                gone ||= frame.deleted === true;
            return false;
        },
        undefined,
        (state) => state.docsEditEnabled === true,
    );
    /** This device has answered, and words typed here have a place on it. */
    let answered = () => {};
    const ready = new Promise<void>((done) => (answered = done));
    const opening = openEditDraft(client, account, path, undefined, true)
        .then(async (next) => {
            opened = next;
            // A draft that is not free belongs to a page in another window.
            const left = next.id === next.source ? next.draft : undefined;
            if (!left) {
                place = next.id;
                return write();
            }
            waiting = next.id;
            // What was typed before this was found has a place of its own until the two are one text.
            if (kept || !sitting.saved()) {
                place = await next.another();
                void write();
            }
            const taken = !ended && sitting.resume(left);
            answered();
            if (!(await taken)) return forgotten ? drop() : undefined;
            sitting.keep();
            [beside, place, waiting] = [place, next.id, undefined];
            return write();
        })
        .catch(() => {
            // The device then says itself that it takes nothing.
            place ??= crypto.randomUUID();
            return write();
        })
        .finally(() => answered());

    const release = async () => {
        const held = await answers(opening.then(write).finally(() => opened?.release()));
        if (!held) full = !!kept;
        window.removeEventListener("beforeunload", unload);
    };
    const close = (after?: () => void) =>
        (ended ??= (async () => {
            // The last letters may still be on their way from the keyboard.
            engine.catchUp();
            const mine = words() === copied;
            const last = sitting.close();
            stopWatching();
            engine.destroy();
            const done = await last;
            after?.();
            await release();
            show();
            if (done || !kept) return "saved";
            if (full) return mine ? "copied" : "lost";
            // With nothing left to send, nothing has told yet whether the document is still there.
            if (sitting.saved() && !share)
                await api(path)
                    .catch(noted)
                    .catch(() => undefined);
            if (gone) return "gone";
            return !sitting.open() || !sitting.saved() ? "kept" : "asked";
        })());
    return {
        engine,
        head(next) {
            if (typeof next.base === "number") version = Math.max(version ?? 0, next.base);
            engine.quiet(() => sitting.head(next));
        },
        markdown,
        words,
        title(text) {
            const next = cleanTitle(text);
            if (next === title) return;
            title = next;
            sitting.typed();
        },
        left: sitting.left,
        back: sitting.back,
        choose: sitting.choose,
        flush,
        async holds(find) {
            // A line that waits for a choice is not in any version.
            const state = () => {
                const range = find();
                return !range ? "gone" : engine.disputed(range) ? "open" : undefined;
            };
            const next = state() ? undefined : await flush();
            const now = state();
            return now === "gone" ? now : now ? undefined : next;
        },
        leave,
        close: () => close(),
        async hand() {
            await close(() => {
                // Without its starting text it is a draft of the Markdown window.
                kept &&= asMarkdown(kept);
            });
        },
    };
}
