/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { useLayoutEffect, useRef, useState } from "react";
import "./voice-wave.pcss";

const FINE_SLICES = 160;
const SILENCE = 0.003;

function height(rms: number, reference: number): number {
    return rms <= SILENCE ? 0 : Math.sqrt(Math.min(1, (rms - SILENCE) / reference)) * 100;
}

export function scaleVoiceLevels(levels: number[]): number[] {
    const audible = levels.filter((level) => level > SILENCE).sort((a, b) => a - b);
    const reference = Math.max(0.025, audible[Math.floor((audible.length - 1) * 0.92)] ?? 0);
    return levels.map((rms) => height(rms, reference));
}

export function liveVoiceLevel(samples: Uint8Array): number {
    let squares = 0;
    for (const sample of samples) squares += ((sample - 128) / 128) ** 2;
    return height(Math.sqrt(squares / samples.length), 0.16);
}

export async function decodeVoiceEnvelope(read: () => Promise<ArrayBuffer>) {
    try {
        const Context =
            window.OfflineAudioContext ??
            (window as Window & { webkitOfflineAudioContext?: typeof OfflineAudioContext }).webkitOfflineAudioContext;
        if (!Context) return;
        const buffer = await new Context(1, 1, 44100).decodeAudioData(await read());
        const count = Math.min(FINE_SLICES, buffer.length);
        const levels = Array<number>(count).fill(0);
        for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
            const samples = buffer.getChannelData(channel);
            for (let i = 0; i < count; i++) {
                const start = Math.floor((i * samples.length) / count);
                const end = Math.floor(((i + 1) * samples.length) / count);
                let squares = 0;
                for (let j = start; j < end; j++) squares += samples[j] ** 2;
                levels[i] += squares / ((end - start) * buffer.numberOfChannels);
            }
        }
        return { duration: buffer.duration, bars: scaleVoiceLevels(levels.map(Math.sqrt)) };
    } catch {
        // Some containers can play in the media element but cannot be decoded by Web Audio.
    }
}

export function resampleVoiceLevels(levels: number[], count: number): number[] {
    return Array.from({ length: count }, (_, i) => {
        if (!levels.length) return 0;
        const start = (i * levels.length) / count;
        const end = ((i + 1) * levels.length) / count;
        let sum = 0;
        for (let j = Math.floor(start); j < end; j++) {
            sum += levels[j] * (Math.min(j + 1, end) - Math.max(j, start));
        }
        return sum / (end - start);
    });
}

export function durationLabel(seconds: number): string | undefined {
    if (!Number.isFinite(seconds) || seconds < 0) return;
    const total = Math.floor(seconds);
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

export function VoiceWave({
    bars = [],
    playback,
}: {
    bars?: number[];
    playback?: { name: string; duration: number; position: number; seek: (time: number) => void; failed: boolean };
}): React.ReactElement {
    const ref = useRef<HTMLSpanElement>(null);
    const [count, setCount] = useState(0);
    useLayoutEffect(() => {
        const wave = ref.current!;
        const measure = () => setCount(Math.floor((wave.getBoundingClientRect().width + 2) / 5));
        measure();
        if (typeof ResizeObserver === "undefined") return;
        const observer = new ResizeObserver(measure);
        observer.observe(wave);
        return () => observer.disconnect();
    }, []);
    const levels = playback ? resampleVoiceLevels(bars, count) : bars.slice(Math.max(0, bars.length - count));
    const length = playback?.duration ?? 0;
    const duration = Number.isFinite(length) ? length : 0;
    const position = Math.min(playback?.position ?? 0, duration);
    const played = duration ? Math.round((position / duration) * count) : 0;
    const seek = (value: number) => playback?.seek(Math.max(0, Math.min(duration, value)));
    // Safari on iPhone moves a range only by its thumb, so a tap or a sideways drag is read here too.
    const downX = useRef<number>(undefined);
    const seekAt = (event: React.MouseEvent) => {
        const { left, width } = ref.current!.getBoundingClientRect();
        if (width && duration && !playback?.failed) seek(((event.clientX - left) / width) * duration);
    };

    return (
        <span className="mn_VoiceWave">
            <span className="mn_VoiceWave_bars" ref={ref} aria-hidden="true">
                {Array.from({ length: count }, (_, i) => (
                    <i
                        key={i}
                        className={!playback || i < played ? "mn_VoicePlayed" : undefined}
                        style={{ height: `${levels[i] ?? 0}%` }}
                    />
                ))}
            </span>
            {playback && (
                <input
                    type="range"
                    aria-label={`Seek ${playback.name}`}
                    aria-valuetext={`${durationLabel(position)} of ${durationLabel(duration)}`}
                    min={0}
                    max={duration}
                    step="any"
                    value={position}
                    disabled={!duration || playback.failed}
                    onChange={(event) => seek(Number(event.target.value))}
                    onPointerDown={(event) => (downX.current = event.clientX)}
                    onPointerMove={(event) => {
                        if (event.buttons && Math.abs(event.clientX - (downX.current ?? event.clientX)) > 6)
                            seekAt(event);
                    }}
                    onClick={(event) => event.detail > 0 && seekAt(event)}
                    onKeyDown={(event) => {
                        if (/^Arrow(Left|Down|Right|Up)$/.test(event.key)) {
                            event.preventDefault();
                            seek(position + (event.key === "ArrowLeft" || event.key === "ArrowDown" ? -1 : 1));
                        }
                    }}
                />
            )}
        </span>
    );
}
