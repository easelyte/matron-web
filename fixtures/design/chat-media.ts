/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import type { JournalEvent } from "../../src/journal/types";

export function chatMediaEvents(now: number, convoId: string, cases?: string | null): JournalEvent[] {
    const events: JournalEvent[] = [];
    let ts = now - 40 * 60_000;
    const add = (type: string, payload: Record<string, unknown>) => {
        events.push({
            seq: events.length + 1,
            ts: (ts += 1000),
            convo_id: convoId,
            sender: "agent:alice",
            type,
            payload,
        });
    };
    if (cases === "audio") {
        const audio = (id: string, filename: string, duration?: number, caption?: string) =>
            add("file", {
                blob_ref: "fixture-audio-" + id,
                filename,
                content_type: "audio/wav",
                size: 96000,
                duration,
                caption,
            });
        audio("mix", "mixed-landscape-review-with-a-very-long-name.wav", 30);
        // Sent as files: a user's audio without as_file counts as a voice note.
        audio("a", "track-a.wav", 30);
        events.at(-1)!.sender = "user:alice";
        events.at(-1)!.payload.as_file = true;
        audio("b", "track-b.wav", undefined, "Two options for the short cut");
        events.at(-1)!.sender = "user:alice";
        events.at(-1)!.payload.as_file = true;
        audio("voice", "voice-note.wav", 30, "Use the quieter option.");
        events.at(-1)!.sender = "user:alice";
        return events;
    }
    if (cases === "audio-words") {
        // A voice note whose words the journal kept (payload transcript): they fold into its bubble,
        // once from each side.
        for (const [sender, words] of [
            ["agent:alice", "The polling change is in. Wakeups are down to twelve a minute."],
            ["user:alice", "Sam, can you send Priya the photos from Friday? Thank you."],
        ]) {
            add("file", {
                blob_ref: "fixture-audio-words-" + events.length,
                filename: "voice-note.wav",
                content_type: "audio/wav",
                size: 96000,
                duration: 7,
                transcript: words,
            });
            events.at(-1)!.sender = sender;
        }
        return events;
    }
    let imageId = 0;
    const image = (width: number, height: number, caption?: string) => {
        const id = ++imageId;
        add("image", {
            blob_ref: `fixture-landscape-${width}-${height}-${id}`,
            dims: { width, height },
            content_type: "image/png",
            filename: `Landscape ${id}.png`,
            caption,
        });
    };
    if (cases === "reservation-user") {
        for (const caption of [undefined, "A readable caption."]) {
            for (const [width, height] of [
                [640, 480],
                [960, 540],
                [80, 60],
            ]) {
                image(width, height, caption);
                events.at(-1)!.sender = "user:alice";
                ts += 180_000;
            }
        }
        return events;
    }
    if (cases === "unknown-user") {
        image(16, 16, "A readable caption.");
        delete events.at(-1)!.payload.dims;
        events.at(-1)!.sender = "user:alice";
        return events;
    }
    if (cases?.startsWith("aspect-")) {
        const sender = cases.endsWith("user") ? "user:alice" : "agent:alice";
        for (const [width, height] of [
            [120, 1600],
            [2400, 200],
            [16, 16],
            [40, 24],
        ]) {
            image(width, height, "A readable caption for this image.");
            events.at(-1)!.sender = sender;
        }
        return events;
    }
    const video = (id: number, size: number, caption?: string) =>
        add("file", {
            blob_ref: `fixture-clip-${id}`,
            filename: `Clip ${id}.webm`,
            content_type: "video/webm",
            size,
            caption,
        });
    if (cases === "captions") {
        // One captioned message per shape, from both sides: the caption is its own text bubble under the media.
        const one = "Why not move this title into the header above?";
        const long =
            "The list is close. Two things before it ships: the title should move into the window header so the table starts higher, and the status column needs a fixed width so the bars line up across rows.";
        const file = (name: string, caption: string) =>
            add("file", { blob_ref: `fixture-${name}`, name, filename: name, size: 92_000, caption });
        for (const sender of ["user:alice", "agent:alice"]) {
            const from = events.length;
            image(1600, 700, one);
            ts += 180_000;
            image(390, 844, long);
            ts += 180_000;
            for (let i = 0; i < 3; i++) image(640, 480, i === 2 ? "Three views of the same ridge." : undefined);
            ts += 180_000;
            video(1, 1000, "Screen recording of the bug, it starts at 0:12.");
            ts += 180_000;
            file("plan.docx", "Here is the plan we discussed. The dates in section 3 are still open.");
            ts += 180_000;
            for (const event of events.slice(from)) event.sender = sender;
        }
        return events;
    }
    image(360, 600, "Portrait landscape with a long caption that wraps at the edge of the picture.");
    image(960, 240, "Wide landscape");
    for (let i = 0; i < 3; i++) image(640, 480, i === 2 ? "Three views" : undefined);
    for (let i = 0; i < 5; i++) image(640, 480, i === 4 ? "Five views" : undefined);
    video(1, 1000, "A short clip");
    video(2, 3_000_000);
    image(640, 480, "A clip and a landscape");
    const failureImage = (id: string, filename: string) =>
        add("image", {
            blob_ref: `fixture-${id}`,
            dims: { width: 640, height: 480 },
            content_type: "image/png",
            filename,
            caption: filename,
        });
    failureImage("preview-missing", "Original only.png");
    failureImage("preview-failed", "Unavailable.png");
    failureImage("preview-bad-bytes", "Original decodes.png");
    failureImage("image-bad-bytes", "Undecodable.png");
    video(3, 1000, "Undecodable clip");
    video(5, 1000, "Failed download");
    video(6, 12_400_000, "Large clip");
    video(4, 1000, "Slow clip");
    // The strict checks exercise each section separately to keep every row mounted in the
    // windowed transcript at both viewport sizes. media=1 itself still includes all cases.
    if (cases === "normal") return events.slice(0, 13);
    if (cases === "images") return events.slice(13, 17);
    if (cases === "videos") return events.slice(17);
    return events;
}

export function chatMediaBlob(id: string): Blob | undefined {
    if (id.startsWith("fixture-audio-")) {
        const voice = id.startsWith("fixture-audio-words-");
        const rate = 8000;
        const seconds = voice ? 7 : 30;
        const bytes = new Uint8Array(44 + rate * seconds);
        const view = new DataView(bytes.buffer);
        const str = (offset: number, value: string) =>
            bytes.set(
                [...value].map((c) => c.charCodeAt(0)),
                offset,
            );
        str(0, "RIFF");
        view.setUint32(4, bytes.length - 8, true);
        str(8, "WAVEfmt ");
        view.setUint32(16, 16, true);
        view.setUint16(20, 1, true);
        view.setUint16(22, 1, true);
        view.setUint32(24, 8000, true);
        view.setUint32(28, 8000, true);
        view.setUint16(32, 1, true);
        view.setUint16(34, 8, true);
        str(36, "data");
        view.setUint32(40, bytes.length - 44, true);
        if (voice) {
            // Invented syllables with varying pitch, stresses and gaps between phrases.
            const syllables = [
                [0.12, 0.38, 0.24],
                [0.66, 0.22, 0.16],
                [0.95, 0.19, 0.2],
                [1.2, 0.29, 0.32],
                [1.58, 0.3, 0.38],
                [1.87, 0.19, 0.23],
                [2.14, 0.17, 0.16],
                [2.36, 0.24, 0.37],
                [2.6, 0.24, 0.26],
                [3.0, 0.29, 0.23],
                [3.35, 0.38, 0.44],
                [3.76, 0.22, 0.22],
                [4.75, 0.42, 0.33],
                [5.24, 0.38, 0.22],
                [6.02, 0.04, 0.91],
            ];
            bytes.fill(128, 44);
            syllables.forEach(([start, length, stress], index) => {
                const pitch = 110 + ((index * 17) % 46);
                for (let i = 0; i < length * rate; i++) {
                    const t = i / rate;
                    const phase = 2 * Math.PI * (pitch * t - 7 * t * t);
                    const vowel = 0.65 * Math.sin(phase) + 0.23 * Math.sin(2 * phase) + 0.12 * Math.sin(5 * phase);
                    const attack = Math.sin(Math.PI * (t / length)) ** 0.7;
                    bytes[44 + Math.round(start * rate) + i] = 128 + Math.round(127 * stress * attack * vowel);
                }
            });
        } else {
            for (let i = 0; i < rate * seconds; i++) {
                const loud = 0.15 + 0.85 * Math.abs(Math.sin(i / rate / 1.7));
                bytes[44 + i] = 128 + Math.round(Math.sin(i / 9) * 100 * loud);
            }
        }
        return new Blob([bytes], { type: "audio/wav" });
    }
    const match = /^fixture-landscape-(\d+)-(\d+)-(\d+)$/.exec(id);
    if (match) {
        const [, width, height, index] = match;
        return new Blob(
            [
                `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 100 100" preserveAspectRatio="none">
            <rect width="100" height="100" fill="#9cc5d2"/>
            <circle cx="${20 + Number(index) * 5}" cy="25" r="12" fill="#fff2cf"/>
            <path d="M0 75L28 35 51 72 78 40 100 63V100H0Z" fill="#547b85"/>
            <path d="M0 83L34 65 67 84 100 71V100H0Z" fill="#9cb68e"/>
        </svg>`,
            ],
            { type: "image/svg+xml" },
        );
    }
    if (["fixture-preview-missing", "fixture-preview-bad-bytes"].includes(id))
        return chatMediaBlob("fixture-landscape-640-480-1");
    if (id === "fixture-image-bad-bytes" || id === "fixture-clip-3")
        return new Blob(["Not a media file"], { type: id === "fixture-clip-3" ? "video/webm" : "image/png" });
    if (id.startsWith("fixture-clip-")) {
        // A tiny three-second generated landscape, with no audio or external bytes.
        return new Blob([Uint8Array.from(atob(CLIP), (c) => c.charCodeAt(0))], { type: "video/webm" });
    }
}

const CLIP =
    "GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwEAAAAAAALDEU2bdLpNu4tTq4QVSalmU6yBoU27i1OrhBZUrmtTrIHYTbuMU6uEElTDZ1OsggEeTbuMU6uEHFO7a1OsggKt7AEAAAAAAABZAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmsirXsYMPQkBNgI1MYXZmNjAuMTYuMTAwV0GNTGF2ZjYwLjE2LjEwMESJiECncAAAAAAAFlSua8GuAQAAAAAAADjXgQFzxYj30Om7sumStJyBACK1nIN1bmSIgQCGhVZfVlA5g4EBI+ODhB3NZQDgibCBQLqBJJqBAhJUw2dAgHNzoGPAgGfImkWjh0VOQ09ERVJEh41MYXZmNjAuMTYuMTAwc3PaY8CLY8WI99Dpu7LpkrRnyKVFo4dFTkNPREVSRIeYTGF2YzYwLjMxLjEwMiBsaWJ2cHgtdnA5Z8ihRaOIRFVSQVRJT05Eh5MwMDowMDowMy4wMDAwMDAwMDAAH0O2dUED54EAo0CPgQAAgIJJg0IAA/ACNgg4JBwYQgAAsHyxfxg3D+e6DAAAfI/5ONMn9wOOtlihfQI/cXvhWHi4gNkPpveLpeVxO1rACtkb9yr39afL2rpu+Tl5HVEqtTnEEJPY5QxLtvQ0E7UjT4NEHA6wokLD+pZGzkycDvvwYSIwTbZNWO0R8N78cmbsQHrawhJNrlo+2gCjlIEB9ACGAECSnBBJQAADIAAAVAAAo5SBA+gAhgBAkpwQSsAAAyAAAFQAAKOUgQXcAIYAQJKcEEnAAAMgAABUAACjlIEH0ACGAECSnBBIoAADIAAAVAAAo5SBCcQAhgBAkpwQR4AAAyAAAFQAABxTu2uRu4+zgQC3iveBAfGCAaTwgQM=";
