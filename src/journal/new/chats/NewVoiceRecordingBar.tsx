/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { useEffect, useLayoutEffect, useRef, useState } from "react";

import { type VoiceRecorder } from "../../voice-recorder";
import { PrototypeIcon, type PrototypeIconName } from "../prototype-icon";

/** 3px bars, 2px between them. Sample the actual input envelope at 10Hz. */
const BAR_PITCH = 5;

function level(values: Uint8Array<ArrayBuffer>): number {
    let peak = 0;
    for (const value of values) peak = Math.max(peak, Math.abs(value - 128) / 128);
    return Math.max(6, Math.min(100, peak * 100));
}

/** One amplitude bucket per tenth of a second of the finalized audio, across all channels. */
function envelope(buffer: AudioBuffer): number[] {
    const size = Math.max(1, Math.floor(buffer.sampleRate / 10));
    const peaks = Array<number>(Math.ceil(buffer.length / size)).fill(0);
    for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
        const data = buffer.getChannelData(channel);
        for (let i = 0; i < data.length; i++) {
            const bucket = Math.floor(i / size);
            peaks[bucket] = Math.max(peaks[bucket], Math.abs(data[i]) * 100);
        }
    }
    return peaks.map((peak) => Math.max(6, Math.min(100, peak)));
}

function durationLabel(milliseconds: number): string {
    const seconds = Math.floor(milliseconds / 1000);
    return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

export function NewVoiceRecordingBar({
    recorder,
    sendLabel = "Stop and send voice message",
}: {
    recorder: VoiceRecorder;
    sendLabel?: string;
}): React.ReactElement {
    const { reviewEnabled } = recorder;
    const reviewing = recorder.voiceState === "review";
    const waveRef = useRef<HTMLDivElement>(null);
    const playRef = useRef<HTMLButtonElement>(null);
    const focusReview = useRef(false);
    const audioRef = useRef<HTMLAudioElement>(null);
    const [capacity, setCapacity] = useState(0);
    const [live, setLive] = useState<number[]>([]);
    const [decoded, setDecoded] = useState<number[] | null>(null);
    const [url, setUrl] = useState<string>();
    const [duration, setDuration] = useState(0);
    const [position, setPosition] = useState(0);
    const [playing, setPlaying] = useState(false);
    const [failed, setFailed] = useState(false);

    useLayoutEffect(() => {
        const wave = waveRef.current;
        if (!wave) return;
        const measure = (): void => setCapacity(Math.floor(wave.clientWidth / BAR_PITCH));
        measure();
        if (typeof ResizeObserver === "undefined") return;
        const observer = new ResizeObserver(measure);
        observer.observe(wave);
        return () => observer.disconnect();
    }, []);

    const { analyser, stopInFlight, reviewBlob } = recorder;
    useEffect(() => {
        if (reviewing || stopInFlight || !analyser) return;
        const values = new Uint8Array(analyser.fftSize);
        const graph = analyser.context as AudioContext | undefined;
        const suspend = (): void => {
            if (graph && graph.state !== "closed") void graph.suspend().catch(() => undefined);
        };
        let timer: ReturnType<typeof setInterval> | undefined;
        const sample = (): void => {
            if (document.hidden) return;
            analyser.getByteTimeDomainData(values);
            const measured = level(values);
            setLive((previous) => [...previous, measured].slice(-3000));
        };
        const reconcile = (): void => {
            clearInterval(timer);
            if (!document.hidden) {
                if (graph && graph.state !== "closed") void graph.resume().catch(() => undefined);
                sample();
                timer = setInterval(sample, 100);
            } else suspend();
        };
        reconcile();
        document.addEventListener("visibilitychange", reconcile);
        return () => {
            clearInterval(timer);
            document.removeEventListener("visibilitychange", reconcile);
            suspend();
        };
    }, [analyser, reviewing, stopInFlight]);

    useEffect(() => {
        if (!reviewBlob) return;
        const objectUrl = URL.createObjectURL?.(reviewBlob);
        setUrl(objectUrl);
        let cancelled = false;
        let context: AudioContext | undefined;
        // Decode the actual recording, not a fabricated decorative waveform. The captured live
        // levels remain available if a browser can play but not decode the container format.
        const decode = async (): Promise<void> => {
            try {
                const bytes = await reviewBlob.arrayBuffer();
                if (cancelled) return;
                context = new AudioContext();
                const buffer = await context.decodeAudioData(bytes);
                if (!cancelled) {
                    setDecoded(envelope(buffer));
                    setDuration(buffer.duration);
                }
            } catch {
                // Some media containers are playable by the element but not by Web Audio.
            } finally {
                if (context && context.state !== "closed") void context.close().catch(() => undefined);
            }
        };
        const decodeWhenVisible = (): void => {
            if (document.hidden) return;
            document.removeEventListener("visibilitychange", decodeWhenVisible);
            void decode();
        };
        document.addEventListener("visibilitychange", decodeWhenVisible);
        decodeWhenVisible();
        return () => {
            cancelled = true;
            document.removeEventListener("visibilitychange", decodeWhenVisible);
            if (context && context.state !== "closed") void context.close().catch(() => undefined);
            if (objectUrl) URL.revokeObjectURL(objectUrl);
        };
    }, [reviewBlob]);

    useLayoutEffect(() => {
        if (reviewing && focusReview.current) playRef.current?.focus();
    }, [reviewing]);

    useEffect(() => {
        const pauseHidden = (): void => {
            if (document.hidden) audioRef.current?.pause();
        };
        document.addEventListener("visibilitychange", pauseHidden);
        return () => document.removeEventListener("visibilitychange", pauseHidden);
    }, []);

    const total = duration || recorder.elapsedMs / 1000;
    const progress = total ? Math.min(1, position / total) : 0;
    const samples = decoded ?? live;
    const displayed = reviewing
        ? Array.from({ length: capacity }, (_, i) => {
              const start = Math.floor((i * samples.length) / capacity);
              const end = Math.max(start + 1, Math.floor(((i + 1) * samples.length) / capacity));
              let peak = 6;
              for (let j = start; j < end; j++) peak = Math.max(peak, samples[j] ?? 6);
              return peak;
          })
        : live.slice(Math.max(0, live.length - capacity));
    const action = (label: string, icon: PrototypeIconName, onClick: () => void, primary = false) => (
        <button
            type="button"
            className={`mj_VoiceRecording_action${primary ? " mj_VoiceRecording_stop" : ""}`}
            aria-label={label}
            title={label}
            ref={primary ? recorder.stopButtonRef : undefined}
            disabled={stopInFlight}
            onClick={onClick}
        >
            <PrototypeIcon name={icon} />
        </button>
    );

    return (
        <div className={`mj_VoiceRecording mn_VoiceRecording${reviewing ? " mn_VoiceReview" : ""}`}>
            {reviewing ? (
                <button
                    type="button"
                    ref={playRef}
                    className="mj_VoiceRecording_action"
                    aria-label={playing ? "Pause" : "Play"}
                    title={playing ? "Pause" : "Play"}
                    disabled={failed}
                    onClick={() => {
                        const audio = audioRef.current;
                        if (!audio) return;
                        if (audio.paused) void audio.play().catch(() => setFailed(true));
                        else audio.pause();
                    }}
                >
                    <PrototypeIcon name={playing ? "pause" : "play"} />
                </button>
            ) : (
                <span className="mj_VoiceRecording_dot" aria-hidden="true" />
            )}
            <div className="mj_VoiceRecording_waveform" ref={waveRef} aria-hidden="true">
                {displayed.map((height, i) => (
                    <i
                        key={i}
                        className={reviewing && i / capacity < progress ? "mn_VoicePlayed" : undefined}
                        style={{ height: `${height}%` }}
                    />
                ))}
                {reviewing && <span className="mn_VoiceHead" style={{ left: `${progress * 100}%` }} />}
            </div>
            <span className="mj_VoiceRecording_time" aria-hidden="true">
                {reviewing ? durationLabel(total * 1000) : recorder.elapsedLabel}
            </span>
            <span className="mj_ScreenReaderOnly" aria-live="polite">
                {reviewing
                    ? failed
                        ? "Playback unavailable"
                        : "Review recording"
                    : `Recording${recorder.spokenElapsed}`}
            </span>
            {reviewing &&
                action("Re-record", "mic", () => {
                    recorder.commitVoiceStop("discard");
                    setLive([]);
                    setDecoded(null);
                    setUrl(undefined);
                    setDuration(0);
                    setPosition(0);
                    setPlaying(false);
                    setFailed(false);
                    recorder.acquireVoice();
                })}
            {action("Discard recording", "trash", () => recorder.commitVoiceStop("discard"))}
            {reviewing
                ? action("Send voice message", "send", () => recorder.commitVoiceStop("send"), true)
                : action(
                      reviewEnabled ? "Stop recording" : sendLabel,
                      "stop",
                      () => {
                          focusReview.current =
                              recorder.containerRef.current?.contains(document.activeElement) ?? false;
                          recorder.commitVoiceStop(reviewEnabled ? "review" : "send");
                      },
                      true,
                  )}
            {reviewing && (
                // eslint-disable-next-line jsx-a11y/media-has-caption
                <audio
                    hidden
                    ref={audioRef}
                    src={url}
                    preload="metadata"
                    onPlay={() => setPlaying(true)}
                    onPause={() => setPlaying(false)}
                    onEnded={() => setPlaying(false)}
                    onTimeUpdate={(event) => setPosition(event.currentTarget.currentTime)}
                    onDurationChange={(event) => {
                        if (Number.isFinite(event.currentTarget.duration)) setDuration(event.currentTarget.duration);
                    }}
                    onError={() => setFailed(true)}
                />
            )}
        </div>
    );
}
