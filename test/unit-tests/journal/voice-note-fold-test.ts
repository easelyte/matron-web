/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import type { JournalEvent } from "../../../src/journal/types";
import {
    copiedVoiceNoteWords,
    foldVoiceNotes,
    isVoiceNote,
    voiceNotePayloadTranscript,
} from "../../../src/journal/voice-note-fold";

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

let nextSeq = 1;

function note(ts: number, payload: Record<string, unknown> = {}): JournalEvent {
    return {
        seq: nextSeq++,
        convo_id: "c1",
        ts,
        sender: "user:1",
        type: "file",
        payload: {
            blob_ref: `blob-${nextSeq}`,
            name: "voice-note.m4a",
            content_type: "audio/mp4",
            size: 1000,
            ...payload,
        },
    };
}

function text(ts: number, body: string, sender = "agent:box-a"): JournalEvent {
    return { seq: nextSeq++, convo_id: "c1", ts, sender, type: "text", payload: { body } };
}

const copy = (...words: string[]): string => words.map((w) => `[Voice note transcription]: ${w}`).join("\n\n");

beforeEach(() => {
    nextSeq = 1;
});

describe("isVoiceNote", () => {
    it("is the user's own recorded audio only", () => {
        expect(isVoiceNote(note(0))).toBe(true);
        expect(isVoiceNote(note(0, { content_type: "AUDIO/webm" }))).toBe(true);
        expect(isVoiceNote(note(0, { as_file: true }))).toBe(false);
        expect(isVoiceNote(note(0, { content_type: "application/pdf" }))).toBe(false);
        expect(isVoiceNote(note(0, { content_type: undefined }))).toBe(false);
        expect(isVoiceNote({ ...note(0), sender: "agent:box-a" })).toBe(false);
        expect(isVoiceNote({ ...note(0), type: "image" })).toBe(false);
    });
});

describe("voiceNotePayloadTranscript", () => {
    it("reads the journal's words off an expired note", () => {
        expect(voiceNotePayloadTranscript(note(0, { expired: true, transcript: "  kept words " }))).toBe("kept words");
        expect(voiceNotePayloadTranscript(note(0, { transcript: "  " }))).toBeUndefined();
        expect(voiceNotePayloadTranscript(note(0))).toBeUndefined();
    });
});

describe("copiedVoiceNoteWords", () => {
    it("reads one paragraph per note", () => {
        expect(copiedVoiceNoteWords("[Voice note transcription]: hello there")).toEqual(["hello there"]);
        expect(copiedVoiceNoteWords(copy("one", "two\nstill two", "three"))).toEqual([
            "one",
            "two\nstill two",
            "three",
        ]);
    });

    it("is not a copy without the prefix or with an empty paragraph", () => {
        expect(copiedVoiceNoteWords("hello [Voice note transcription]: x")).toBeUndefined();
        expect(copiedVoiceNoteWords("[Voice note transcription]:   ")).toBeUndefined();
        expect(copiedVoiceNoteWords(copy("one", ""))).toBeUndefined();
    });
});

describe("foldVoiceNotes", () => {
    it("folds a copy straight after its note", () => {
        const n = note(0);
        const c = text(MINUTE, copy("buy more milk"));
        const fold = foldVoiceNotes([n, c]);
        expect(fold.words.get(n.seq)).toBe("buy more milk");
        expect([...fold.hiddenCopies]).toEqual([c.seq]);
    });

    it("pairs a busy turn's copy with the notes sent during it, in order", () => {
        const a = note(0);
        const reply = text(MINUTE, "Working on it");
        const b = note(2 * MINUTE);
        const c = note(3 * MINUTE);
        const end = text(4 * MINUTE, copy("first", "second"));
        const fold = foldVoiceNotes([a, reply, b, c, end]);
        expect(fold.words.get(b.seq)).toBe("first");
        expect(fold.words.get(c.seq)).toBe("second");
        expect(fold.words.has(a.seq)).toBe(false);
        expect(fold.hiddenCopies).toEqual(new Set([end.seq]));
    });

    it("keeps a note that never got a copy from stealing the next note's words", () => {
        const failed = note(0);
        const next = note(MINUTE);
        const c = text(2 * MINUTE, copy("the second note"));
        const fold = foldVoiceNotes([failed, next, c]);
        expect(fold.words.get(next.seq)).toBe("the second note");
        expect(fold.words.has(failed.seq)).toBe(false);
    });

    it("leaves a copy alone when it has more paragraphs than waiting notes", () => {
        const n = note(0);
        const c = text(MINUTE, copy("one", "two"));
        const fold = foldVoiceNotes([n, c]);
        expect(fold.words.size).toBe(0);
        expect(fold.hiddenCopies.size).toBe(0);
    });

    it("does not pair a note more than a day older than the copy", () => {
        const old = note(0);
        const c = text(24 * HOUR + MINUTE, copy("late words"));
        expect(foldVoiceNotes([old, c]).hiddenCopies.size).toBe(0);
        const recent = note(0);
        const onTime = text(24 * HOUR, copy("on time"));
        expect(foldVoiceNotes([recent, onTime]).words.get(recent.seq)).toBe("on time");
    });

    it("pairs each note once", () => {
        const n = note(0);
        const first = text(MINUTE, copy("words"));
        const second = text(2 * MINUTE, copy("words"));
        const fold = foldVoiceNotes([n, first, second]);
        expect(fold.hiddenCopies).toEqual(new Set([first.seq]));
    });

    it("ignores the user's own text, picked audio files and malformed copies", () => {
        const picked = note(0, { as_file: true });
        const typed = text(MINUTE, copy("typed by the user"), "user:1");
        const bad = text(2 * MINUTE, `${copy("one")}\n\n[Voice note transcription]:`);
        expect(foldVoiceNotes([picked, typed]).hiddenCopies.size).toBe(0);
        const n = note(3 * MINUTE);
        expect(foldVoiceNotes([n, bad]).hiddenCopies.size).toBe(0);
    });

    it("pairs a note whose audio expired by the words it keeps", () => {
        const n = note(0, { expired: true, transcript: "journal words" });
        const c = text(MINUTE, copy("journal words"));
        const fold = foldVoiceNotes([n, c]);
        expect(fold.words.get(n.seq)).toBe("journal words");
        expect(fold.copyNote.get(c.seq)).toBe(n.seq);
    });

    it("lets the journal's words fix copies that order alone would swap", () => {
        const first = note(0);
        const second = note(MINUTE);
        const copyOfFirst = text(2 * MINUTE, copy("first note words"));
        const copyOfSecond = text(3 * MINUTE, copy("second note words"));
        const events = [first, second, copyOfFirst, copyOfSecond];

        // By order alone the first copy goes to the most recent note: swapped.
        const byOrder = foldVoiceNotes(events);
        expect(byOrder.words.get(second.seq)).toBe("first note words");
        expect(byOrder.words.get(first.seq)).toBe("second note words");

        const journal = new Map([
            [first.seq, "first note words"],
            [second.seq, "second note words"],
        ]);
        const byText = foldVoiceNotes(events, (n) => journal.get(n.seq));
        expect(byText.words.get(first.seq)).toBe("first note words");
        expect(byText.words.get(second.seq)).toBe("second note words");
        expect(byText.hiddenCopies).toEqual(new Set([copyOfFirst.seq, copyOfSecond.seq]));
        expect(byText.copyNote.get(copyOfFirst.seq)).toBe(first.seq);
        expect(byText.copyNote.get(copyOfSecond.seq)).toBe(second.seq);
    });

    it("gives a copy by order only to notes whose words are unknown", () => {
        const first = note(0);
        const second = note(MINUTE);
        const c = text(2 * MINUTE, copy("first note words"));
        // The second note's words are known and differ: it never takes the paragraph by order.
        const fold = foldVoiceNotes([first, second, c], (n) => (n.seq === second.seq ? "something else" : undefined));
        expect(fold.words.get(first.seq)).toBe("first note words");
        expect(fold.words.has(second.seq)).toBe(false);
    });

    it("matches a batched copy by text first, then the rest by order", () => {
        const a = note(0);
        const failed = note(MINUTE);
        const b = note(2 * MINUTE);
        const end = text(3 * MINUTE, copy("note a", "note b"));
        // A failed note between the two: known words place `a`; `b` takes the rest by order.
        const known = new Map([[a.seq, "note a"]]);
        const fold = foldVoiceNotes([a, failed, b, end], (n) => known.get(n.seq));
        expect(fold.words.get(a.seq)).toBe("note a");
        expect(fold.words.get(b.seq)).toBe("note b");
        expect(fold.words.has(failed.seq)).toBe(false);
    });

    it("keeps the copy's order when filling the rest by order", () => {
        const a = note(0);
        const b = note(MINUTE);
        const failed = note(2 * MINUTE);
        const end = text(3 * MINUTE, copy("note a", "note b"));
        // `b` matches by text; the paragraph before it goes to a note sent before `b`, not to the
        // newer failed note.
        const known = new Map([[b.seq, "note b"]]);
        const fold = foldVoiceNotes([a, b, failed, end], (n) => known.get(n.seq));
        expect(fold.words.get(a.seq)).toBe("note a");
        expect(fold.words.get(b.seq)).toBe("note b");
        expect(fold.words.has(failed.seq)).toBe(false);
    });

    it("leaves a copy alone when a paragraph has no unknown note on its side of a matched one", () => {
        const b = note(0);
        const failed = note(MINUTE);
        const end = text(2 * MINUTE, copy("note a", "note b"));
        const known = new Map([[b.seq, "note b"]]);
        expect(foldVoiceNotes([b, failed, end], (n) => known.get(n.seq)).hiddenCopies.size).toBe(0);
    });

    it("keeps repeated words in sending order around a note whose words are unknown", () => {
        const first = note(0);
        const middle = note(MINUTE);
        const last = note(2 * MINUTE);
        const end = text(3 * MINUTE, copy("yes", "middle words", "yes"));
        const known = new Map([
            [first.seq, "yes"],
            [last.seq, "yes"],
        ]);
        const fold = foldVoiceNotes([first, middle, last, end], (n) => known.get(n.seq));
        expect(fold.hiddenCopies.has(end.seq)).toBe(true);
        expect(fold.words.get(first.seq)).toBe("yes");
        expect(fold.words.get(middle.seq)).toBe("middle words");
        expect(fold.words.get(last.seq)).toBe("yes");
        expect(fold.copyNote.get(end.seq)).toBe(first.seq);
    });

    it("tries an earlier note with the same words when the most recent leaves no room", () => {
        const first = note(0);
        const middle = note(MINUTE);
        const last = note(2 * MINUTE);
        const end = text(3 * MINUTE, copy("yes", "middle words"));
        const known = new Map([
            [first.seq, "yes"],
            [last.seq, "yes"],
        ]);
        const fold = foldVoiceNotes([first, middle, last, end], (n) => known.get(n.seq));
        expect(fold.words.get(first.seq)).toBe("yes");
        expect(fold.words.get(middle.seq)).toBe("middle words");
        expect(fold.words.has(last.seq)).toBe(false);
    });

    it("takes the most recent note when several have the same words", () => {
        const older = note(0);
        const newer = note(MINUTE);
        const c = text(2 * MINUTE, copy("yes"));
        const fold = foldVoiceNotes([older, newer, c], () => "yes");
        expect(fold.words.get(newer.seq)).toBe("yes");
        expect(fold.words.has(older.seq)).toBe(false);
    });

    it("leaves a copy alone when no note matches by text and none is unknown", () => {
        const n = note(0, { expired: true, transcript: "journal words" });
        const c = text(MINUTE, copy("different words"));
        expect(foldVoiceNotes([n, c]).hiddenCopies.size).toBe(0);
    });
});
