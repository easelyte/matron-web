/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { JournalApiError } from "../../../api";
import type { MatronJournalClient } from "../../../client";
import type { Session } from "../../../types";
import { editShareEnded, openEditDraft, watchEditDrafts, writeEditDraft, type EditDraft } from "../edit-drafts";
import type { DocVersion } from "../source";
import { shareApi } from "../share-api";
import { watchSharing } from "../share-view";
import { createEngine, type Engine, type EngineOptions } from "./engine";
import { holdPage } from "./save-state";
import { Sitting, type Head } from "./sitting";

export interface LiveOptions extends Omit<EngineOptions, "markdown"> {
    client: MatronJournalClient;
    account: Session;
    /** The document's address on the server. */
    path: string;
    head: Head;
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
    left(): void;
    back(): void;
    /** The version that holds every word typed so far; nothing where they could not be saved. */
    flush(): Promise<number | undefined>;
    /** Ends the sitting. False if words could not be saved; they wait on this device. */
    close(): Promise<boolean>;
    /** Ends it for the Markdown window, which takes over whatever could not be saved. */
    hand(): Promise<void>;
}

/** An open document: the page one types in, its saves, and the copy of unsaved words on this device. */
export function openPage(host: HTMLElement, options: LiveOptions): Live {
    const { client, account, path, share, owner } = options;
    const api = shareApi(account);
    let version = typeof options.head.base === "number" ? options.head.base : undefined;
    let revision: number | undefined;
    let place: Awaited<ReturnType<typeof openEditDraft>> | undefined;
    let kept: EditDraft | undefined;
    let ended: Promise<boolean> | undefined;
    const show = holdPage(path);
    const write = () => (place ? writeEditDraft(client, account, path, place.id, kept) : Promise.resolve());

    const engine = createEngine(host, {
        ...options,
        markdown: options.head.markdown,
        changed(now, typed) {
            options.changed(now, typed);
            if (!typed) return;
            sitting.typed();
            // A box ticked without the caret in the page.
            if (!engine.focused()) sitting.left();
        },
    });
    const sitting = new Sitting({
        head: options.head,
        page: engine,
        owner,
        share,
        joins: options.joins,
        async put({ base, markdown, mutation }, signal) {
            const answer = await api<{ version?: number; revision?: number; doc?: { version: number } }>(path, {
                method: "PUT",
                body: {
                    ...(typeof base === "number" ? { base_version: base } : { base }),
                    markdown,
                    mutation_key: mutation,
                },
                signal,
            });
            revision = answer.revision;
            return answer.doc?.version ?? answer.version;
        },
        async read(signal) {
            const value = await api<DocVersion>(path, { signal });
            const head = options.received ? options.received(value) : { base: value.version, markdown: value.markdown };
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
    const flush = async () => ((await sitting.flush()) ? version : undefined);
    show({ flush });
    watchEditDrafts(client);
    if (editShareEnded(account, share)) lost();
    const stopWatching = watchSharing(
        client,
        account,
        (frame) => {
            if (share && frame?.op === "ended" && frame.share_id === share) lost();
        },
        lost,
        undefined,
        undefined,
        (state) => state.docsEditEnabled === true,
    );
    const opening = openEditDraft(client, account, path, undefined, true).then((next) => {
        place = next;
        // A draft that is not free belongs to a page in another window.
        const left = next.id === next.source ? next.draft : undefined;
        if (!left) return write();
        if (!ended) return sitting.resume(left);
        // Closed at once: nothing typed here may replace what waits there.
        if (kept) place = { ...next, id: crypto.randomUUID() };
    });

    const release = async () => {
        await opening.catch(() => undefined);
        await write().catch(() => undefined);
        place?.release();
    };
    const close = (after?: () => void) =>
        (ended ??= (async () => {
            const last = sitting.close();
            stopWatching();
            engine.destroy();
            const done = await last;
            after?.();
            await release();
            show();
            return done || !kept;
        })());
    return {
        engine,
        head(next) {
            if (typeof next.base === "number") version = Math.max(version ?? 0, next.base);
            engine.quiet(() => sitting.head(next));
        },
        left: sitting.left,
        back: sitting.back,
        flush,
        close: () => close(),
        async hand() {
            // Without its starting text it is a draft of the Markdown window.
            await close(() => kept && (kept = { ...kept, from: undefined }));
        },
    };
}
