/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import type { JournalEvent } from "../../src/journal/types";

export function chatMediaEvents(now: number, convoId: string): JournalEvent[] {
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
    const video = (id: number, size: number, caption?: string) =>
        add("file", {
            blob_ref: `fixture-clip-${id}`,
            filename: `Clip ${id}.webm`,
            content_type: "video/webm",
            size,
            caption,
        });
    image(360, 600, "Portrait landscape with a long caption that wraps at the edge of the picture.");
    image(960, 240, "Wide landscape");
    for (let i = 0; i < 3; i++) image(640, 480, i === 2 ? "Three views" : undefined);
    for (let i = 0; i < 5; i++) image(640, 480, i === 4 ? "Five views" : undefined);
    video(1, 1000, "A short clip");
    video(2, 10_000_000);
    image(640, 480, "A clip and a landscape");
    return events;
}

export function chatMediaBlob(id: string): Blob | undefined {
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
    if (id.startsWith("fixture-clip-")) {
        // A tiny three-second generated landscape, with no audio or external bytes.
        return new Blob([Uint8Array.from(atob(CLIP), (c) => c.charCodeAt(0))], { type: "video/webm" });
    }
}

const CLIP =
    "GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwEAAAAAAALDEU2bdLpNu4tTq4QVSalmU6yBoU27i1OrhBZUrmtTrIHYTbuMU6uEElTDZ1OsggEeTbuMU6uEHFO7a1OsggKt7AEAAAAAAABZAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmsirXsYMPQkBNgI1MYXZmNjAuMTYuMTAwV0GNTGF2ZjYwLjE2LjEwMESJiECncAAAAAAAFlSua8GuAQAAAAAAADjXgQFzxYj30Om7sumStJyBACK1nIN1bmSIgQCGhVZfVlA5g4EBI+ODhB3NZQDgibCBQLqBJJqBAhJUw2dAgHNzoGPAgGfImkWjh0VOQ09ERVJEh41MYXZmNjAuMTYuMTAwc3PaY8CLY8WI99Dpu7LpkrRnyKVFo4dFTkNPREVSRIeYTGF2YzYwLjMxLjEwMiBsaWJ2cHgtdnA5Z8ihRaOIRFVSQVRJT05Eh5MwMDowMDowMy4wMDAwMDAwMDAAH0O2dUED54EAo0CPgQAAgIJJg0IAA/ACNgg4JBwYQgAAsHyxfxg3D+e6DAAAfI/5ONMn9wOOtlihfQI/cXvhWHi4gNkPpveLpeVxO1rACtkb9yr39afL2rpu+Tl5HVEqtTnEEJPY5QxLtvQ0E7UjT4NEHA6wokLD+pZGzkycDvvwYSIwTbZNWO0R8N78cmbsQHrawhJNrlo+2gCjlIEB9ACGAECSnBBJQAADIAAAVAAAo5SBA+gAhgBAkpwQSsAAAyAAAFQAAKOUgQXcAIYAQJKcEEnAAAMgAABUAACjlIEH0ACGAECSnBBIoAADIAAAVAAAo5SBCcQAhgBAkpwQR4AAAyAAAFQAABxTu2uRu4+zgQC3iveBAfGCAaTwgQM=";
