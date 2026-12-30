/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { act, createRef } from "react";
import { createRoot, type Root } from "react-dom/client";

import { VoicePlayer } from "../new/chats/VoicePlayer";
import { resampleVoiceLevels, scaleVoiceLevels } from "../new/chats/voice-wave";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
let width: number;
let resize: () => void;
const { fetch, OfflineAudioContext, ResizeObserver } = window;

beforeEach(() => {
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    width = 98;
    jest.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(() => new DOMRect(0, 0, width, 28));
    window.ResizeObserver = class {
        public constructor(callback: ResizeObserverCallback) {
            resize = () => callback([], this);
        }
        public observe = jest.fn();
        public unobserve = jest.fn();
        public disconnect = jest.fn();
    };
    window.fetch = jest.fn().mockResolvedValue({ arrayBuffer: async () => new ArrayBuffer(8) });
});

afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    Object.assign(window, { fetch, OfflineAudioContext, ResizeObserver });
    jest.restoreAllMocks();
});

const heights = () =>
    [...container.querySelectorAll<HTMLElement>(".mn_VoiceWave_bars i")].map((bar) => parseFloat(bar.style.height));

function stubDecoder() {
    const samples = Float32Array.from({ length: 2200 }, (_, i) => (i / 2200) * (i % 2 ? 0.1 : -0.1));
    const decodeAudioData = jest.fn().mockResolvedValue({
        length: samples.length,
        duration: 12.4,
        numberOfChannels: 1,
        getChannelData: () => samples,
    });
    Object.assign(window, {
        OfflineAudioContext: class {
            public decodeAudioData = decodeAudioData;
        },
    });
    return decodeAudioData;
}

it("preserves speech levels despite a spike and leaves silence and near-silence flat", () => {
    const levels = scaleVoiceLevels([0, ...Array(25).fill(0.06), 0.95]);
    expect(levels[0]).toBe(0);
    expect(levels[1]).toBeGreaterThan(85);
    expect(levels.at(-1)).toBe(100);
    expect(scaleVoiceLevels([0, 0.0001, 0.002])).toEqual([0, 0, 0]);
});

it("resamples the envelope without moving the loud and quiet parts", () => {
    expect(resampleVoiceLevels([0, 20, 80, 100, 20, 0], 3)).toEqual([10, 90, 10]);
    expect(resampleVoiceLevels([0, 40, 100], 6)).toEqual([0, 0, 40, 40, 100, 100]);
});

it("uses the recording's envelope and duration for endless WebM and resizes without decoding again", async () => {
    const decode = stubDecoder();
    const audioRef = createRef<HTMLAudioElement>();
    await act(async () => root.render(<VoicePlayer url="blob:voice" name="Voice note" audioRef={audioRef} />));
    const audio = audioRef.current!;
    Object.defineProperty(audio, "duration", { value: Infinity });
    await act(async () => audio.dispatchEvent(new Event("durationchange")));

    expect(container.querySelector(".mn_VoicePlayer_duration")?.textContent).toBe("0:12");
    expect(heights()).toHaveLength(20);
    expect(heights()[0]).toBeLessThan(20);
    expect(heights().at(-1)).toBeGreaterThan(heights()[10]);

    width = 48;
    await act(async () => resize());
    expect(heights()).toHaveLength(10);
    expect(heights().at(-1)).toBeGreaterThan(heights()[5]);
    expect(decode).toHaveBeenCalledTimes(1);
});

it("seeks by tap and sideways drag where the browser's own slider ignores them", async () => {
    stubDecoder();
    const audioRef = createRef<HTMLAudioElement>();
    await act(async () => root.render(<VoicePlayer url="blob:voice" name="Voice note" audioRef={audioRef} />));
    const audio = audioRef.current!;
    const input = container.querySelector<HTMLInputElement>("input")!;
    const mouse = (type: string, clientX: number, init: MouseEventInit = {}) =>
        act(async () => {
            input.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX, ...init }));
        });

    await mouse("click", 49, { detail: 1 });
    expect(audio.currentTime).toBeCloseTo(6.2);
    // A screen reader's press has no place on the wave.
    await mouse("click", 0, { detail: 0 });
    expect(audio.currentTime).toBeCloseTo(6.2);

    await mouse("pointerdown", 49, { buttons: 1 });
    await mouse("pointermove", 52, { buttons: 1 });
    expect(audio.currentTime).toBeCloseTo(6.2);
    await mouse("pointermove", 73.5, { buttons: 1 });
    expect(audio.currentTime).toBeCloseTo(9.3);
});

it("seeks before play and with the keyboard, and follows timeupdate", async () => {
    stubDecoder();
    const audioRef = createRef<HTMLAudioElement>();
    await act(async () => root.render(<VoicePlayer url="blob:voice" name="Voice note" audioRef={audioRef} />));
    const audio = audioRef.current!;
    const input = container.querySelector<HTMLInputElement>("input")!;
    expect(input.getAttribute("aria-label")).toBe("Seek Voice note");
    expect(input.getAttribute("aria-valuetext")).toBe("0:00 of 0:12");
    expect(container.querySelectorAll(".mn_VoicePlayed")).toHaveLength(0);

    await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "3.1");
        input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(audio.paused).toBe(true);
    expect(audio.currentTime).toBe(3.1);
    expect(input.getAttribute("aria-valuetext")).toBe("0:03 of 0:12");
    expect(container.querySelectorAll(".mn_VoicePlayed")).toHaveLength(5);

    await act(async () => input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })));
    expect(audio.currentTime).toBe(4.1);
    await act(async () => {
        audio.currentTime = 6.2;
        audio.dispatchEvent(new Event("timeupdate"));
    });
    expect(container.querySelector(".mn_VoicePlayer_duration")?.textContent).toBe("0:06");
    expect(container.querySelectorAll(".mn_VoicePlayed")).toHaveLength(10);

    await act(async () => audio.dispatchEvent(new Event("ended")));
    expect(container.querySelector(".mn_VoicePlayer_duration")?.textContent).toBe("0:12");
    expect(container.querySelectorAll(".mn_VoicePlayed")).toHaveLength(0);
});

it("keeps the same number of flat dots while decoding and after decoding fails", async () => {
    stubDecoder();
    let fail!: (error: Error) => void;
    jest.mocked(window.fetch).mockImplementation(() => new Promise((_, reject) => (fail = reject)));
    await act(async () => root.render(<VoicePlayer url="blob:voice" name="Voice note" audioRef={createRef()} />));
    expect(heights()).toEqual(Array(20).fill(0));
    await act(async () => fail(new Error("Cannot decode")));
    expect(heights()).toEqual(Array(20).fill(0));
    expect(container.querySelector(".mn_VoicePlayer_duration")?.textContent).toBe("–:––");
    expect(container.querySelector("input")?.disabled).toBe(true);
});
