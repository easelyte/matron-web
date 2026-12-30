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

import { decodeVoiceEnvelope, durationLabel, VoiceWave } from "./voice-wave";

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
    const [time, setTime] = useState(file ? 0 : -1);
    const [envelope, setEnvelope] = useState<Awaited<ReturnType<typeof decodeVoiceEnvelope>>>();
    // Until the first play gesture the shared URL loader receives no item.
    const source = useRenderableObjectUrl(file?.client, loaded ? file?.item : undefined);
    // A browser may decline asynchronous autoplay; the loaded file remains playable on tap.
    useEffect(() => {
        if (source.url) void audioRef.current?.play()?.catch(() => undefined);
    }, [source.url, audioRef]);
    // The wave and length come from the recording itself, whatever sits under the player.
    useEffect(() => {
        if (file || !url || typeof fetch !== "function") return;
        let current = true;
        void decodeVoiceEnvelope(() => fetch(url).then((response) => response.arrayBuffer())).then((decoded) => {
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
            onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
            onPlay={(e) => {
                pauseOtherAudio(e);
                setPlaying(true);
            }}
            onPause={() => setPlaying(false)}
            onEnded={() => {
                setPlaying(false);
                if (!file) setTime(-1);
            }}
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
    const length = Number.isFinite(duration) ? duration : (envelope?.duration ?? NaN);
    const total = durationLabel(length) ?? "–:––";
    return (
        <div className="mn_VoicePlayer" title={name}>
            {play}
            <VoiceWave
                bars={envelope?.bars}
                playback={{
                    name,
                    duration: length,
                    position: Math.max(0, time),
                    failed,
                    seek: (next) => {
                        setTime(next);
                        if (audioRef.current) audioRef.current.currentTime = next;
                    },
                }}
            />
            <span
                className="mn_VoicePlayer_duration"
                style={{ minWidth: `${total.length}ch` }}
                role={failed ? "status" : undefined}
            >
                {failed ? "Audio unavailable" : playing || time >= 0 ? durationLabel(Math.max(0, time)) : total}
            </span>
            {audio}
        </div>
    );
}
