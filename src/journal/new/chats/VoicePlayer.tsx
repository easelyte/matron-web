/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { useState, type RefObject } from "react";
import { PrototypeIcon } from "../prototype-icon";

function durationLabel(seconds: number): string {
    if (!Number.isFinite(seconds)) return "–:––";
    const total = Math.floor(seconds);
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

export function VoicePlayer({
    url,
    name,
    audioRef,
}: {
    url: string;
    name: string;
    audioRef: RefObject<HTMLAudioElement | null>;
}): React.ReactElement {
    const [playing, setPlaying] = useState(false);
    const [failed, setFailed] = useState(false);
    const [duration, setDuration] = useState(NaN);
    // Decorative bars, as in the prototype; no audio amplitude metadata is available.
    let seed = 0;
    for (const ch of name) seed = (seed * 31 + ch.charCodeAt(0)) % 997;
    const bars = Array.from({ length: 22 }, (_, i) => {
        seed = (seed * 73 + 41 + i * 17) % 997;
        return 18 + (seed % 70);
    });
    return (
        <div className="mn_VoicePlayer" title={name}>
            <button
                type="button"
                className="mn_VoicePlayer_play"
                disabled={failed}
                aria-label={`${playing ? "Pause" : "Play"} ${name}`}
                onClick={() => {
                    const audio = audioRef.current;
                    if (!audio) return;
                    if (audio.paused) void audio.play()?.catch(() => undefined);
                    else audio.pause();
                }}
            >
                <PrototypeIcon name={playing ? "pause" : "play"} />
            </button>
            <span className="mn_VoicePlayer_wave" aria-hidden="true">
                {bars.map((height, i) => (
                    <i key={i} style={{ height: `${height}%` }} />
                ))}
            </span>
            <span className="mn_VoicePlayer_duration" role={failed ? "status" : undefined}>
                {failed ? "Audio unavailable" : durationLabel(duration)}
            </span>
            {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
            <audio
                ref={audioRef}
                src={url}
                preload="metadata"
                aria-label={`Play ${name}`}
                hidden
                onError={() => {
                    setFailed(true);
                    setPlaying(false);
                }}
                onDurationChange={(event) => setDuration(event.currentTarget.duration)}
                onPlay={() => setPlaying(true)}
                onPause={() => setPlaying(false)}
                onEnded={() => setPlaying(false)}
            />
        </div>
    );
}
