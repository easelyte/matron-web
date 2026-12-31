/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/** The journal's answer to `GET /media/<blob>/transcript`. */
export interface MediaTranscriptResponse {
    status?: unknown;
    transcript?: unknown;
}

/** Where the app is with a voice note's words, as the journal transcribed them at upload. */
export type VoiceNoteLookup =
    /** Asked, no answer yet. */
    | { state: "asking" }
    /** The journal is still transcribing it. */
    | { state: "transcribing" }
    | { state: "words"; words: string }
    /** Nothing to show: transcription off, failed, a journal without the route, still
     *  transcribing after every round of asking, or (for a while) no answer at all. */
    | { state: "none"; unanswered?: true };

export type MediaTranscriptFetcher = (blobRef: string, waitSeconds: number) => Promise<MediaTranscriptResponse>;

const ASKING: VoiceNoteLookup = { state: "asking" };
const TRANSCRIBING: VoiceNoteLookup = { state: "transcribing" };
const NONE: VoiceNoteLookup = { state: "none" };
const UNANSWERED: VoiceNoteLookup = { state: "none", unanswered: true };

/**
 * Asks the journal for the words of voice notes whose bridge copy is not in the timeline (yet), a
 * few at a time, and remembers each answer per blob. A note the journal is still transcribing is
 * asked about again with a long poll, a bounded number of times.
 */
export class VoiceNoteLookups {
    private readonly results = new Map<string, VoiceNoteLookup>();
    private readonly queue: string[] = [];
    private readonly listeners = new Set<() => void>();
    private inFlight = 0;
    private generation = 0;
    private changes = 0;

    public constructor(
        private readonly fetcher: MediaTranscriptFetcher,
        private readonly options: {
            maxInFlight: number;
            rounds: number;
            waitSeconds: number;
            /** How long a lookup that got no answer (a network error, a 5xx) is remembered as
             *  "nothing" before a later render may ask again. */
            retryAfterMs: number;
        } = {
            maxInFlight: 3,
            rounds: 6,
            waitSeconds: 20,
            retryAfterMs: 30_000,
        },
    ) {}

    /** Bumped on every change, so a caller that folds with the answers can tell when to redo it.
     *  Bound, for useSyncExternalStore. */
    public readonly version = (): number => this.changes;

    public get(blobRef: string): VoiceNoteLookup | undefined {
        return this.results.get(blobRef);
    }

    /** Starts asking about `blobRef` unless it already has been. */
    public request(blobRef: string): void {
        if (!blobRef || this.results.has(blobRef)) return;
        this.queue.push(blobRef);
        this.set(blobRef, ASKING);
        this.pump();
    }

    /** Bound, so React's useSyncExternalStore can take it as is. */
    public readonly subscribe = (listener: () => void): (() => void) => {
        this.listeners.add(listener);
        return () => {
            this.listeners.delete(listener);
        };
    };

    /** Forgets every answer (sign-out); answers still on their way are dropped. */
    public clear(): void {
        this.generation += 1;
        this.results.clear();
        this.queue.length = 0;
        this.inFlight = 0;
        this.notify();
    }

    private pump(): void {
        while (this.inFlight < this.options.maxInFlight && this.queue.length > 0) {
            const blobRef = this.queue.shift()!;
            this.inFlight += 1;
            void this.lookUp(blobRef, this.generation);
        }
    }

    private async lookUp(blobRef: string, generation: number): Promise<void> {
        let answer: VoiceNoteLookup = NONE;
        let wait = 0;
        for (let round = 0; round < this.options.rounds; round += 1) {
            let response: MediaTranscriptResponse;
            try {
                response = await this.fetcher(blobRef, wait);
            } catch (error) {
                if (generation !== this.generation) return;
                // A 404 is a journal without the route (or the blob gone): settled. Anything else
                // got no answer, so it is forgotten after a while, and listeners are told so the
                // note's row renders again and asks again.
                if (!isNotFound(error)) {
                    this.set(blobRef, UNANSWERED);
                    this.inFlight -= 1;
                    setTimeout(() => {
                        if (generation === this.generation && this.results.get(blobRef) === UNANSWERED) {
                            this.results.delete(blobRef);
                            this.notify();
                        }
                    }, this.options.retryAfterMs);
                    this.pump();
                    return;
                }
                answer = NONE;
                break;
            }
            if (generation !== this.generation) return;
            answer = readAnswer(response);
            if (answer.state !== "transcribing") break;
            this.set(blobRef, TRANSCRIBING);
            wait = this.options.waitSeconds;
        }
        if (generation !== this.generation) return;
        // Still transcribing after every round: say nothing rather than "Transcribing…" for ever.
        this.set(blobRef, answer.state === "transcribing" ? NONE : answer);
        this.inFlight -= 1;
        this.pump();
    }

    private set(blobRef: string, value: VoiceNoteLookup): void {
        if (this.results.get(blobRef) === value) return;
        this.results.set(blobRef, value);
        this.notify();
    }

    private notify(): void {
        this.changes += 1;
        for (const listener of this.listeners) listener();
    }
}

function isNotFound(error: unknown): boolean {
    return typeof error === "object" && error !== null && (error as { status?: unknown }).status === 404;
}

function readAnswer(response: MediaTranscriptResponse): VoiceNoteLookup {
    if (response.status === "pending") return TRANSCRIBING;
    if (response.status === "done" && typeof response.transcript === "string") {
        const words = response.transcript.trim();
        if (words) return { state: "words", words };
    }
    return NONE;
}
