/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { createRef } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

import { VoicePlayer } from "../new/chats/VoicePlayer";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
});

afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    delete (window as unknown as Record<string, unknown>).OfflineAudioContext;
    jest.restoreAllMocks();
});

/** A recording 12 seconds long whose loudness rises over its length. */
function stubDecoding(): void {
    const samples = Float32Array.from({ length: 2200 }, (_, i) => (i / 2200) * (i % 2 ? 1 : -1));
    (global as unknown as { fetch: unknown }).fetch = jest.fn().mockResolvedValue({
        arrayBuffer: async () => new ArrayBuffer(8),
    });
    (window as unknown as Record<string, unknown>).OfflineAudioContext = class {
        public decodeAudioData = async (): Promise<unknown> => ({
            length: samples.length,
            duration: 12.4,
            numberOfChannels: 1,
            getChannelData: () => samples,
        });
    };
}

it("shows the recording's real wave and length, though the audio element reports no length", async () => {
    stubDecoding();
    const audioRef = createRef<HTMLAudioElement>();
    await act(async () => root.render(<VoicePlayer url="blob:voice" name="Voice note" audioRef={audioRef} />));
    const audio = container.querySelector("audio")!;
    // A recording made in the browser has no length in its header.
    Object.defineProperty(audio, "duration", { value: Infinity });
    await act(async () => audio.dispatchEvent(new Event("durationchange")));

    expect(container.querySelector(".mn_VoicePlayer_duration")?.textContent).toBe("0:12");
    const heights = [...container.querySelectorAll<HTMLElement>(".mn_VoicePlayer_wave i")].map((bar) =>
        parseFloat(bar.style.height),
    );
    expect(heights).toHaveLength(22);
    // Quiet at the start, loudest at the end: not the evenly random placeholder bars.
    expect(heights[0]).toBeLessThan(25);
    expect(heights[21]).toBeCloseTo(88, 0);
    expect(heights[21]).toBeGreaterThan(heights[10]);
});

it("keeps the placeholder bars and an unknown length when the recording cannot be decoded", async () => {
    const audioRef = createRef<HTMLAudioElement>();
    await act(async () => root.render(<VoicePlayer url="blob:voice" name="Voice note" audioRef={audioRef} />));
    expect(container.querySelectorAll(".mn_VoicePlayer_wave i")).toHaveLength(22);
    expect(container.querySelector(".mn_VoicePlayer_duration")?.textContent).toBe("–:––");
});
