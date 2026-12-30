/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { useEffect, useState, type RefObject } from "react";
import type { MatronJournalClient } from "../../client";
import { useRenderableObjectUrl } from "../../media-playback";
import { formatMediaSize, pauseOtherAudio, type MediaItem } from "../../media-viewer";
import { splitFilenameForMiddleTruncation } from "../../tracker/format";
import { MediaActionPair } from "../media-actions";
import { PrototypeIcon } from "../prototype-icon";

export function durationLabel(seconds: number): string | undefined {
    if (!Number.isFinite(seconds) || seconds < 0) return;
    const total = Math.floor(seconds);
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

/** Bars in a voice note's wave. */
const WAVE_BARS = 22;

/** What decoding a recording tells: its length, and the loudness in each of WAVE_BARS slices. */
export interface VoiceEnvelope {
    duration: number;
    /** Bar heights in percent, 18 (quiet) to 88 (loudest). */
    bars: number[];
}

type OfflineContext = new (
    channels: number,
    length: number,
    sampleRate: number,
) => {
    decodeAudioData(data: ArrayBuffer): Promise<AudioBuffer>;
};

/**
 * Decodes a recording into its real length and wave. The browser's own duration is not enough: a
 * recording made in the browser (MediaRecorder) has no length in its header, so the audio element
 * reports Infinity. Resolves `undefined` when the recording cannot be decoded.
 */
export async function decodeVoiceEnvelope(url: string): Promise<VoiceEnvelope | undefined> {
    const Context: OfflineContext | undefined =
        window.OfflineAudioContext ??
        (window as unknown as { webkitOfflineAudioContext?: OfflineContext }).webkitOfflineAudioContext;
    if (!Context || typeof fetch !== "function") return undefined;
    try {
        const data = await (await fetch(url)).arrayBuffer();
        const buffer = await new Context(1, 1, 44100).decodeAudioData(data);
        const slice = Math.max(1, Math.ceil(buffer.length / WAVE_BARS));
        const peaks = Array<number>(WAVE_BARS).fill(0);
        for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
            const samples = buffer.getChannelData(channel);
            for (let i = 0; i < samples.length; i++) {
                const bar = Math.min(WAVE_BARS - 1, Math.floor(i / slice));
                peaks[bar] = Math.max(peaks[bar], Math.abs(samples[i]));
            }
        }
        const loudest = Math.max(...peaks);
        // A silent recording keeps flat quiet bars rather than dividing by nothing.
        const bars = peaks.map((peak) => 18 + (loudest > 0 ? (peak / loudest) * 70 : 0));
        return { duration: buffer.duration, bars };
    } catch {
        return undefined;
    }
}

export function VoicePlayer({
    url,
    name,
    audioRef,
    file,
}: {
    url?: string;
    name: string;
    audioRef: RefObject<HTMLAudioElement | null>;
    file?: { client: MatronJournalClient; item: MediaItem; duration: number };
}): React.ReactElement {
    const [playing, setPlaying] = useState(false);
    const [failed, setFailed] = useState(false);
    const [duration, setDuration] = useState(file?.duration ?? NaN);
    const [loaded, setLoaded] = useState(false);
    const [time, setTime] = useState(0);
    const [envelope, setEnvelope] = useState<VoiceEnvelope>();
    // Until the first play gesture the shared URL loader receives no item.
    const source = useRenderableObjectUrl(file?.client, loaded ? file?.item : undefined);
    // A browser may decline asynchronous autoplay; the loaded file remains playable on tap.
    useEffect(() => {
        if (source.url) void audioRef.current?.play()?.catch(() => undefined);
    }, [source.url, audioRef]);
    // The wave and length come from the recording itself, whatever sits under the player.
    useEffect(() => {
        if (file || !url) return;
        let current = true;
        void decodeVoiceEnvelope(url).then((decoded) => {
            if (current) setEnvelope(decoded);
        });
        return () => {
            current = false;
        };
    }, [file, url]);
    const play = (
        <button
            type="button"
            className={file ? "mn_AudioPlay" : "mn_VoicePlayer_play"}
            disabled={!file && failed}
            aria-label={`${playing ? "Pause" : "Play"} ${name}`}
            onClick={() => {
                const audio = audioRef.current;
                if (!audio) return;
                if (file && !audio.src) {
                    setFailed(false);
                    if (source.error) source.retry();
                    setLoaded(true);
                } else if (audio.paused) {
                    setFailed(false);
                    void audio.play()?.catch(() => undefined);
                } else audio.pause();
            }}
        >
            <PrototypeIcon name={playing ? "pause" : "play"} />
        </button>
    );
    const audio = (
        // eslint-disable-next-line jsx-a11y/media-has-caption
        <audio
            ref={audioRef}
            src={url ?? source.url}
            preload={file ? "none" : "metadata"}
            aria-label={`Play ${name}`}
            hidden
            onError={() => {
                setFailed(true);
                setPlaying(false);
            }}
            onDurationChange={(e) => setDuration(e.currentTarget.duration)}
            onLoadedMetadata={
                file
                    ? (e) => {
                          e.currentTarget.currentTime = time;
                      }
                    : undefined
            }
            onTimeUpdate={file ? (e) => setTime(e.currentTarget.currentTime) : undefined}
            onPlay={(e) => {
                pauseOtherAudio(e);
                setPlaying(true);
            }}
            onPause={() => setPlaying(false)}
            onEnded={() => setPlaying(false)}
        />
    );
    if (file) {
        const { head, tail } = splitFilenameForMiddleTruncation(name);
        const seek = (value: number) => {
            const next = Math.max(0, Math.min(Number.isFinite(duration) ? duration : 0, value));
            setTime(next);
            if (audioRef.current?.readyState) audioRef.current.currentTime = next;
        };
        return (
            <>
                {play}
                <div className="mn_AudioInfo">
                    <div className="mn_AudioName mj_TrackerImageName_name" title={name}>
                        <span className="mj_TrackerImageName_head">{head}</span>
                        <span className="mj_TrackerImageName_tail">{tail}</span>
                    </div>
                    <small>
                        {failed || source.error
                            ? "Audio unavailable"
                            : [durationLabel(duration), formatMediaSize(file.item.size)].filter(Boolean).join(" · ")}
                    </small>
                    <label
                        className="mn_AudioTrack"
                        style={{ backgroundSize: `${duration ? (time / duration) * 100 : 0}% 100%` }}
                    >
                        <input
                            type="range"
                            aria-label={`Seek ${name}`}
                            min={0}
                            max={Number.isFinite(duration) ? duration : 0}
                            step="any"
                            value={time}
                            onChange={(e) => seek(Number(e.target.value))}
                            onKeyDown={(e) => {
                                if (/^Arrow(Left|Down|Right|Up)$/.test(e.key)) {
                                    e.preventDefault();
                                    seek(time + (e.key === "ArrowLeft" || e.key === "ArrowDown" ? -5 : 5));
                                }
                            }}
                        />
                    </label>
                </div>
                <MediaActionPair client={file.client} item={file.item} />
                {audio}
            </>
        );
    }
    // The decoded wave once known; until then (or if decoding fails) the prototype's decorative bars.
    let seed = 0;
    for (const ch of name) seed = (seed * 31 + ch.charCodeAt(0)) % 997;
    const placeholder = Array.from({ length: WAVE_BARS }, (_, i) => {
        seed = (seed * 73 + 41 + i * 17) % 997;
        return 18 + (seed % 70);
    });
    const bars = envelope?.bars ?? placeholder;
    // The element's own length is Infinity for a recording made in the browser: use the decoded one.
    const length = Number.isFinite(duration) ? duration : (envelope?.duration ?? NaN);
    return (
        <div className="mn_VoicePlayer" title={name}>
            {play}
            <span className="mn_VoicePlayer_wave" aria-hidden="true">
                {bars.map((height, i) => (
                    <i key={i} style={{ height: `${height}%` }} />
                ))}
            </span>
            <span className="mn_VoicePlayer_duration" role={failed ? "status" : undefined}>
                {failed ? "Audio unavailable" : (durationLabel(length) ?? "–:––")}
            </span>
            {audio}
        </div>
    );
}
