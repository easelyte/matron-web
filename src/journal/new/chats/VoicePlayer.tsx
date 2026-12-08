/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { useEffect, useState, type RefObject } from "react";
import type { MatronJournalClient } from "../../client";
import { formatMediaSize, pauseOtherAudio, useRenderableObjectUrl, type MediaItem } from "../../media-viewer";
import { splitFilenameForMiddleTruncation } from "../../tracker/format";
import { MediaActionPair } from "../media-actions";
import { PrototypeIcon } from "../prototype-icon";

export function durationLabel(seconds: number): string | undefined {
    if (!Number.isFinite(seconds) || seconds < 0) return;
    const total = Math.floor(seconds);
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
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
    // Until the first play gesture the shared URL loader receives no item.
    const source = useRenderableObjectUrl(file?.client, loaded ? file?.item : undefined);
    // A browser may decline asynchronous autoplay; the loaded file remains playable on tap.
    useEffect(() => {
        if (source.url) void audioRef.current?.play()?.catch(() => undefined);
    }, [source.url, audioRef]);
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
    // Decorative bars, as in the prototype; no audio amplitude metadata is available.
    let seed = 0;
    for (const ch of name) seed = (seed * 31 + ch.charCodeAt(0)) % 997;
    const bars = Array.from({ length: 22 }, (_, i) => {
        seed = (seed * 73 + 41 + i * 17) % 997;
        return 18 + (seed % 70);
    });
    return (
        <div className="mn_VoicePlayer" title={name}>
            {play}
            <span className="mn_VoicePlayer_wave" aria-hidden="true">
                {bars.map((height, i) => (
                    <i key={i} style={{ height: `${height}%` }} />
                ))}
            </span>
            <span className="mn_VoicePlayer_duration" role={failed ? "status" : undefined}>
                {failed ? "Audio unavailable" : (durationLabel(duration) ?? "–:––")}
            </span>
            {audio}
        </div>
    );
}
