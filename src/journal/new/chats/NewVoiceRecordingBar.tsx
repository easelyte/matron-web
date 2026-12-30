/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { useEffect, useLayoutEffect, useRef, useState } from "react";

import { type VoiceRecorder } from "../../voice-recorder";
import { PrototypeIcon, type PrototypeIconName } from "../prototype-icon";

import { decodeVoiceEnvelope, durationLabel, liveVoiceLevel, VoiceWave } from "./voice-wave";

export function NewVoiceRecordingBar({
    recorder,
    sendLabel = "Stop and send voice message",
}: {
    recorder: VoiceRecorder;
    sendLabel?: string;
}): React.ReactElement {
    const { reviewEnabled } = recorder;
    const reviewing = recorder.voiceState === "review";
    const playRef = useRef<HTMLButtonElement>(null);
    const focusReview = useRef(false);
    const audioRef = useRef<HTMLAudioElement>(null);
    const [live, setLive] = useState<number[]>([]);
    const [decoded, setDecoded] = useState<number[] | null>(null);
    const [url, setUrl] = useState<string>();
    const [duration, setDuration] = useState(0);
    const [position, setPosition] = useState(-1);
    const [playing, setPlaying] = useState(false);
    const [failed, setFailed] = useState(false);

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
            const measured = liveVoiceLevel(values);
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
        const decodeWhenVisible = (): void => {
            if (document.hidden) return;
            document.removeEventListener("visibilitychange", decodeWhenVisible);
            void decodeVoiceEnvelope(() => reviewBlob.arrayBuffer()).then((result) => {
                if (!cancelled && result) {
                    setDecoded(result.bars);
                    setDuration(result.duration);
                }
            });
        };
        document.addEventListener("visibilitychange", decodeWhenVisible);
        decodeWhenVisible();
        return () => {
            cancelled = true;
            document.removeEventListener("visibilitychange", decodeWhenVisible);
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
    const totalLabel = durationLabel(total)!;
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
            <VoiceWave
                bars={reviewing ? (decoded ?? undefined) : live}
                playback={
                    reviewing
                        ? {
                              name: "voice recording",
                              duration: total,
                              position: Math.max(0, position),
                              failed,
                              seek: (next) => {
                                  setPosition(next);
                                  if (audioRef.current) audioRef.current.currentTime = next;
                              },
                          }
                        : undefined
                }
            />
            <span className="mj_VoiceRecording_time" style={{ minWidth: `${totalLabel.length}ch` }} aria-hidden="true">
                {reviewing
                    ? playing || position >= 0
                        ? durationLabel(Math.max(0, position))
                        : totalLabel
                    : recorder.elapsedLabel}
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
                    setPosition(-1);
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
                    onEnded={() => {
                        setPlaying(false);
                        setPosition(-1);
                    }}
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
