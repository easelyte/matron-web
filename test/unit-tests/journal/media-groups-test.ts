/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { audioEvent, groupMediaRows, mediaRuns, videoEvent } from "../../../src/journal/new/chats/media-groups";
import type { JournalEvent } from "../../../src/journal/types";

const event = (seq: number, extra: Partial<JournalEvent> = {}): JournalEvent => ({
    seq,
    convo_id: "chat-a",
    sender: "agent:alice",
    ts: seq * 1000,
    type: "image",
    payload: { blob_ref: `image-${seq}` },
    ...extra,
});
const video = (seq: number, content_type: string, filename: string) =>
    event(seq, {
        type: "file",
        payload: { blob_ref: `video-${seq}`, content_type, filename },
    });
const seqs = (events: JournalEvent[], expired = (_id: string) => false) =>
    mediaRuns(events, expired).map((run) => run.map((e) => e.seq));

describe("chat media runs", () => {
    it("groups consecutive images and videos by MIME or extension, including one-item runs", () => {
        expect(
            seqs([
                event(1),
                video(2, "video/mp4", "clip"),
                video(3, "application/octet-stream", "clip.WEBM"),
                event(4, { sender: "agent:bob" }),
            ]),
        ).toEqual([[1, 2, 3], [4]]);
    });
    it("ends at a caption, expired media, another sender, non-media, or a gap over two minutes", () => {
        const events = [
            event(1),
            event(2, { payload: { blob_ref: "image-2", caption: "Landscape" } }),
            event(3),
            event(4, { payload: { blob_ref: "image-4", expired: true } }),
            event(5),
            event(6),
            event(7, { type: "text" }),
            event(8),
            event(9, { ts: 128000 }),
            event(10, { ts: 248001 }),
            event(11, { ts: 248002, sender: "user:alice" }),
            event(12, { ts: 248003, sender: "user:alice" }),
            event(13, { type: "file", payload: { blob_ref: "file-13", filename: "notes.txt" } }),
            event(14, { ts: 248004 }),
        ];
        expect(seqs(events, (id) => id === "image-6")).toEqual([[1, 2], [3], [5], [8, 9], [10], [11, 12], [14]]);
    });
    it("keeps audio runs separate from image/video runs and recorded notes", () => {
        const audio = (seq: number, filename = "track.wav", caption?: string) =>
            event(seq, {
                type: "file",
                payload: { blob_ref: `audio-${seq}`, filename, content_type: "audio/wav", caption },
            });
        const events = [
            audio(1),
            audio(2, "track-b.wav", "Two tracks"),
            audio(3),
            event(4),
            audio(5),
            audio(6, "voice-note.wav"),
            audio(7),
        ];
        expect(seqs(events)).toEqual([[1, 2], [3], [4], [5], [7]]);
        const grouped = groupMediaRows(
            events.map((event) => ({ kind: "event", event })),
            events,
            () => false,
        );
        expect(grouped.map((row) => row.mediaEvents?.map((e) => e.seq))).toEqual([
            [1, 2],
            [3],
            [4],
            [5],
            undefined,
            [7],
        ]);
        const recording = audio(8, "voice-note.wav");
        expect(audioEvent(recording)).toBe(false);
        recording.payload.as_file = true;
        expect(audioEvent(recording)).toBe(true);
    });
    it("keeps any user-sent audio that is not a file out of the media card, as a voice note", () => {
        const memo = event(9, {
            sender: "user:alice",
            type: "file",
            payload: { blob_ref: "audio-9", filename: "memo-from-phone.m4a", content_type: "audio/mp4" },
        });
        expect(audioEvent(memo)).toBe(false);
        memo.payload.as_file = true;
        expect(audioEvent(memo)).toBe(true);
        expect(audioEvent({ ...memo, sender: "agent:alice", payload: { ...memo.payload, as_file: undefined } })).toBe(
            true,
        );
    });
    it("does not join media separated by an event hidden from the rendered rows", () => {
        const a = event(1),
            b = event(3),
            c = event(4);
        const rows = [a, b, c].map((event) => ({ kind: "event", event }));
        const grouped = groupMediaRows(rows, [a, event(2, { type: "text" }), b, c], () => false);
        expect(grouped.map((row) => row.mediaEvents?.map((e) => e.seq))).toEqual([[1], [3, 4]]);
        expect(rows).toHaveLength(3);
    });
});

describe("videoEvent", () => {
    const file = (name: string, type: string): JournalEvent => ({
        seq: 1,
        ts: 0,
        convo_id: "c",
        sender: "agent:alice",
        type: "file",
        payload: { blob_ref: "b", filename: name, content_type: type },
    });

    it("keeps an audio .webm as audio, whatever its extension", () => {
        expect(videoEvent(file("voice-note.webm", "audio/webm"))).toBe(false);
        expect(videoEvent(file("take.webm", "audio/webm;codecs=opus"))).toBe(false);
    });

    it("treats a video MIME, or a video extension with no audio MIME, as video", () => {
        expect(videoEvent(file("clip.webm", "video/webm"))).toBe(true);
        expect(videoEvent(file("clip.mov", "application/octet-stream"))).toBe(true);
        expect(videoEvent(file("notes.txt", "text/plain"))).toBe(false);
    });
});
