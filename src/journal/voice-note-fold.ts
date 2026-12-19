/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import type { JournalEvent } from "./types";

/** What the bridge writes before a voice note's words when it copies them into the chat. */
export const VOICE_NOTE_COPY_PREFIX = "[Voice note transcription]:";

/** How long after a voice note its copy may arrive and still be paired with it. */
export const VOICE_NOTE_MAX_COPY_DELAY_MS = 24 * 60 * 60 * 1000;

/**
 * A voice note: audio the user recorded in the composer and sent, which the bridge transcribes for
 * the agent. An audio file of the user's own that was picked as a file (`as_file`) is not one.
 */
export function isVoiceNote(event: JournalEvent): boolean {
    if (event.type !== "file" || !event.sender.startsWith("user:")) return false;
    const contentType = event.payload.content_type;
    if (typeof contentType !== "string" || !contentType.toLowerCase().startsWith("audio/")) return false;
    return event.payload.as_file !== true;
}

/** The words a voice note carries itself: the journal keeps them on the event once the audio has
 *  been deleted. */
export function voiceNotePayloadTranscript(event: JournalEvent): string | undefined {
    const words = event.payload.transcript;
    if (typeof words !== "string") return undefined;
    const trimmed = words.trim();
    return trimmed || undefined;
}

/**
 * The words in a bridge copy, one entry per voice note in the order they were sent, or `undefined`
 * when `body` is not a copy. A copy made at the end of a busy agent turn holds every voice note
 * queued during it, one `[Voice note transcription]:` paragraph each. A paragraph with no words
 * makes the whole body not a copy.
 */
export function copiedVoiceNoteWords(body: string): string[] | undefined {
    if (!body.startsWith(VOICE_NOTE_COPY_PREFIX)) return undefined;
    const parts = body.slice(VOICE_NOTE_COPY_PREFIX.length).split(`\n\n${VOICE_NOTE_COPY_PREFIX}`);
    const words: string[] = [];
    for (const part of parts) {
        const trimmed = part.trim();
        if (!trimmed) return undefined;
        words.push(trimmed);
    }
    return words;
}

export interface VoiceNoteFold {
    /** The copied words per voice-note seq. */
    words: ReadonlyMap<number, string>;
    /** Seqs of the bridge copies folded into a voice note, which the timeline leaves out. */
    hiddenCopies: ReadonlySet<number>;
    /** For each folded copy, the seq of the (first) voice note it was folded into: where a jump to
     *  the copy lands instead. */
    copyNote: ReadonlyMap<number, number>;
}

export const EMPTY_VOICE_NOTE_FOLD: VoiceNoteFold = { words: new Map(), hiddenCopies: new Set(), copyNote: new Map() };

/** The journal's own words for a voice note, where the client knows them (its transcript lookup,
 *  or the words an expired note carries), else `undefined`. */
export type VoiceNoteJournalWords = (note: JournalEvent) => string | undefined;

/**
 * Pairs each of the bridge's "[Voice note transcription]: …" copies with the voice notes it
 * repeats, so the words show in the note's own bubble and the copy is not drawn on its own.
 *
 * The copy names no note. The bridge posts it once the words reach the agent: straight after the
 * note or, while the agent is busy, at the end of its turn with one paragraph per note queued
 * during it, in the order they were sent. A note whose words never arrive (an empty recording, a
 * failed transcription) gets no copy at all.
 *
 * Text first: the bridge copies the journal's words verbatim, so a paragraph goes to the waiting
 * note (at most a day older than the copy) whose known journal words are exactly that paragraph,
 * the most recent if several are (an earlier one when that leaves no room for the rest), sent
 * before the note matched to the next paragraph. The paragraphs left then go, in order, to the most recent waiting
 * notes whose words are not known yet, within the notes sent between the ones matched to the
 * paragraphs on either side; a note whose known words matched nothing never takes a paragraph by
 * order. Taking the most recent rather than the oldest keeps a note that never got a
 * copy from stealing the next note's words. A copy that cannot place every paragraph stays a
 * message of its own.
 *
 * Only the rendering changes: the copy stays in the journal, and agents read it as before.
 * `events` must be in timeline order, oldest first.
 */
export function foldVoiceNotes(
    events: readonly JournalEvent[],
    journalWords: VoiceNoteJournalWords = voiceNotePayloadTranscript,
): VoiceNoteFold {
    const words = new Map<number, string>();
    const hiddenCopies = new Set<number>();
    const copyNote = new Map<number, number>();
    // Voice notes not yet paired with a copy, oldest first, with their known journal words.
    let waiting: WaitingNote[] = [];
    for (const event of events) {
        if (isVoiceNote(event)) {
            waiting.push({ note: event, known: journalWords(event)?.trim() || undefined });
            continue;
        }
        if (event.type !== "text" || event.sender.startsWith("user:")) continue;
        const body = event.payload.body;
        if (typeof body !== "string") continue;
        const copied = copiedVoiceNoteWords(body);
        if (!copied) continue;
        const recent = waiting.filter(({ note }) => event.ts - note.ts <= VOICE_NOTE_MAX_COPY_DELAY_MS);
        const notes = placeCopy(recent, copied);
        if (!notes) continue;
        notes.forEach((note, index) => words.set(note.seq, copied[index]));
        waiting = waiting.filter(({ note }) => !notes.includes(note));
        hiddenCopies.add(event.seq);
        copyNote.set(event.seq, notes[0].seq);
    }
    if (hiddenCopies.size === 0) return EMPTY_VOICE_NOTE_FOLD;
    return { words, hiddenCopies, copyNote };
}

type WaitingNote = { note: JournalEvent; known: string | undefined };

/** How many ways of matching a copy's paragraphs by text are tried before it is left alone. */
const MAX_TEXT_MATCH_TRIES = 64;

/**
 * The note for each paragraph of a copy, or `undefined` when they cannot all be placed. Text
 * matches go from the last paragraph back, each to the most recent note with exactly those words
 * sent before the note the next paragraph matched, so the matches keep the order the notes were
 * sent in even when several have the same words. When the remaining paragraphs then cannot be
 * placed by order (placeByOrder), earlier notes with the same words are tried in turn.
 */
function placeCopy(recent: readonly WaitingNote[], copied: readonly string[]): JournalEvent[] | undefined {
    const placed: (JournalEvent | undefined)[] = new Array(copied.length).fill(undefined);
    let tries = 0;
    const match = (paragraph: number, bound: number): JournalEvent[] | undefined => {
        if (paragraph < 0) {
            tries += 1;
            const taken = new Set(placed.filter((note): note is JournalEvent => note !== undefined));
            return placeByOrder(recent, placed, taken);
        }
        let matched = false;
        for (let index = bound - 1; index >= 0 && tries < MAX_TEXT_MATCH_TRIES; index -= 1) {
            if (recent[index].known !== copied[paragraph]) continue;
            matched = true;
            placed[paragraph] = recent[index].note;
            const notes = match(paragraph - 1, index);
            if (notes) return notes;
        }
        placed[paragraph] = undefined;
        return matched ? undefined : match(paragraph - 1, bound);
    };
    return match(copied.length - 1, recent.length);
}

/**
 * Fills the paragraphs `placed` left unmatched by text with waiting notes whose words are not
 * known, keeping the copy's order: each run of unmatched paragraphs takes the most recent such notes
 * sent after the note matched to the paragraph before the run and before the note matched to the
 * paragraph after it. `undefined` when a run cannot be filled.
 */
function placeByOrder(
    recent: readonly WaitingNote[],
    placed: readonly (JournalEvent | undefined)[],
    taken: Set<JournalEvent>,
): JournalEvent[] | undefined {
    const position = (note: JournalEvent): number => recent.findIndex((entry) => entry.note === note);
    const notes: JournalEvent[] = [];
    let start = 0;
    while (start < placed.length) {
        const matched = placed[start];
        if (matched) {
            notes.push(matched);
            start += 1;
            continue;
        }
        let end = start;
        while (end < placed.length && placed[end] === undefined) end += 1;
        const before = start > 0 ? position(placed[start - 1]!) : -1;
        const after = end < placed.length ? position(placed[end]!) : recent.length;
        const candidates = recent
            .slice(before + 1, Math.max(before + 1, after))
            .filter(({ note, known }) => known === undefined && !taken.has(note));
        const count = end - start;
        if (candidates.length < count) return undefined;
        for (const { note } of candidates.slice(candidates.length - count)) {
            taken.add(note);
            notes.push(note);
        }
        start = end;
    }
    return notes;
}
