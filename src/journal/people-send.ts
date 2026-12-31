/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Files and voice notes in a people chat. Unlike in a normal chat they are not messages of their
 * own: they upload first, and one text message carries them.
 */

import { JournalApi } from "./api";
import { uploadTimeoutMsFor, voiceNoteFile, type MatronJournalClient } from "./client";
import { checkPeopleChatText, sessionDrafts } from "./people-chat-model";
import { asString } from "./types";
import type { JournalEvent, MessageTo, PeopleFile, Session } from "./types";

const FILES_MAX = 10;
const FILE_MAX_BYTES = 50_000_000;

/** Whom the box of each chat writes to: a voice note can finish on another page. */
const boxes = new Map<string, MessageTo>();
export const boxWritesTo = (convoId: string, to: MessageTo): void => void boxes.set(convoId, to);

/** The box on screen: a send that outlived its own box resets this one. */
let shown: { session: Session | null | undefined; convoId: string; reset: () => void } | undefined;

/** Names the box on screen; the answer takes it off again. */
export function boxOnScreen(box: NonNullable<typeof shown>): () => void {
    shown = box;
    return () => {
        if (shown === box) shown = undefined;
    };
}

/** After something was sent the box writes to the own agent again, unless other text waits in it. */
export function boxBackToOwn(session: Session, convoId: string): void {
    if (sessionDrafts(session).read(convoId).text) return;
    if (shown?.session === session && shown.convoId === convoId) shown.reset();
}

/** What went up already, so that a second try sends only the rest. */
const uploaded = new WeakMap<Blob, PeopleFile>();

async function upload(
    api: JournalApi,
    source: Blob,
    file: File,
    progress?: (fraction: number) => void,
): Promise<PeopleFile> {
    const known = uploaded.get(source);
    if (known) return known;
    const { media_id: ref } = await api.uploadMedia(
        await file.arrayBuffer(),
        file.type || "application/octet-stream",
        AbortSignal.timeout(uploadTimeoutMsFor(file.size)),
        progress,
    );
    if (!ref) throw new Error("An upload without an id.");
    const sent = { blob_ref: ref, name: file.name };
    uploaded.set(source, sent);
    return sent;
}

/**
 * Uploads what waits in the box's tray. `done` takes the files out of it once their message is on
 * its way, or gives them back when it isn't. An error is what to say above the box.
 */
export async function uploadTray(
    client: MatronJournalClient,
    convoId: string,
): Promise<{ files?: PeopleFile[]; done: (sent: boolean) => void; error?: string }> {
    const { session, composerAttachments } = client.getSnapshot();
    const items = composerAttachments[convoId] ?? [];
    const none = (): void => undefined;
    if (!items.length || !session) return { done: none };
    if (items.length > FILES_MAX) return { done: none, error: `A message can have at most ${FILES_MAX} files.` };
    const here = (): boolean => client.getSnapshot().session === session;
    const change = (id: string, next: Partial<(typeof items)[number]> | undefined): void => {
        if (!here()) return;
        const tray = client.getSnapshot().composerAttachments[convoId] ?? [];
        client.setTray(
            convoId,
            tray.flatMap((item) => (item.id === id ? (next ? { ...item, error: undefined, ...next } : []) : item)),
        );
    };
    const api = new JournalApi(session.serverUrl, session.token);
    for (const { id } of items) change(id, { state: "queued", progress: 0 });
    const files: PeopleFile[] = [];
    let failed = false;
    for (const { id, file } of items) {
        if (file.size > FILE_MAX_BYTES) {
            change(id, { state: "failed", error: "A file can be at most 50 MB.", unsendable: true });
            failed = true;
            continue;
        }
        change(id, { state: "uploading" });
        try {
            files.push(await upload(api, file, file, (progress) => change(id, { progress })));
            change(id, { state: "queued", progress: 1 });
        } catch {
            change(id, { state: "failed", error: "Couldn't upload it. Try again." });
            failed = true;
        }
        if (!here()) return { done: none };
    }
    const done = (sent: boolean): void => {
        for (const { id } of items) {
            const now = client.getSnapshot().composerAttachments[convoId]?.find((item) => item.id === id);
            if (now?.state === "queued") change(id, sent ? undefined : { state: "staged" });
        }
    };
    if (!failed) return { files, done };
    done(false);
    return { done: none };
}

/** A recording goes out with its words when they come in time, and without them when they don't. */
export async function sendPeopleVoice(
    client: MatronJournalClient,
    blob: Blob,
    convoId: string,
    caption = "",
): Promise<"sent" | "persist-failed" | "skipped"> {
    const { session, peopleChatTo } = client.getSnapshot();
    const typed = caption.trim();
    const to = peopleChatTo ? (boxes.get(convoId) ?? "own") : undefined;
    if (!session) return "skipped";
    const api = new JournalApi(session.serverUrl, session.token);
    const file = await upload(api, blob, voiceNoteFile(blob)).catch(() => undefined);
    if (!file) return "persist-failed";
    const heard = await api.mediaTranscript(file.blob_ref, 30).then(
        ({ status, transcript }): string => (status === "done" && typeof transcript === "string" ? transcript : ""),
        () => "",
    );
    if (client.getSnapshot().session !== session) return "skipped";
    const words = [typed, heard.trim()].filter(Boolean).join("\n\n");
    const body = words && checkPeopleChatText(words) ? typed : words;
    if (!(await client.sendMessage(body, convoId, undefined, to, undefined, [file]))) return "persist-failed";
    boxBackToOwn(session, convoId);
    return "sent";
}

const isRecording = (name: string): boolean => /^voice-note\.(?:webm|m4a|ogg)$/.test(name);

/** The files a people chat message carries, each as the event a chat's own file is. */
export function carriedFiles(event: JournalEvent): JournalEvent[] {
    const { files } = event.payload;
    if (!Array.isArray(files)) return [];
    return files.flatMap((file: Record<string, unknown> | null) => {
        if (typeof file?.blob_ref !== "string") return [];
        const { blob_ref, id, mime, size, width, height } = file;
        return {
            ...event,
            type: asString(mime).startsWith("image/") ? "image" : "file",
            payload: {
                id,
                // Only what was recorded here is a voice note, not every sound that was attached.
                as_file: !isRecording(asString(file.name)),
                blob_ref,
                name: asString(file.name).replace(/[\p{Cc}\p{Cf}]/gu, "") || "file",
                content_type: mime,
                size,
                dims: { width, height },
            },
        };
    });
}
