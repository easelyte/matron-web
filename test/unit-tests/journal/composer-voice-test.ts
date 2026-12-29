/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { TextEncoder as NodeTextEncoder } from "node:util";
import React, { act, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";

import { MatronJournalClient } from "../../../src/journal/client";
import { MatronApp } from "../../../src/journal/components";
import { loadChatsSkin } from "../../../src/journal/chats-look";
import { reloadLooks, setLook } from "../../../src/journal/look";
import { addQuote, makeQuote, quotesFor, resetQuotesForTests } from "../../../src/journal/quote-lists";
import { quoteDraftKey, syncQuoteAccount } from "../../../src/journal/quote-reply";
import * as voiceRecorder from "../../../src/journal/voice-recorder";
import type { ClientState, Conversation, PendingMessage, Session } from "../../../src/journal/types";

jest.mock("../../../res/matron-logo-simple.svg", () => "matron-logo.svg");

const SESSION: Session = {
    serverUrl: "https://journal.example",
    token: "token",
    deviceId: 1,
    userId: 2,
    username: "alice",
};

const CONVERSATIONS: Conversation[] = [
    {
        id: "A",
        title: "A",
        session_state: "running",
        last_seq: 1,
        unread_count: 0,
        snippet: "",
        created_at: 1,
        read_up_to_seq: 0,
    },
    {
        id: "B",
        title: "B",
        session_state: "running",
        last_seq: 1,
        unread_count: 0,
        snippet: "",
        created_at: 2,
        read_up_to_seq: 0,
    },
];

interface ClientInternals {
    state: ClientState;
    sessionGen: number;
    database?: {
        events: (conversationId: string) => Promise<[]>;
        outbox: (conversationId?: string) => Promise<PendingMessage[]>;
    };
}

interface RecorderConfig {
    autoStart?: boolean;
    autoStopEvents?: boolean;
    finalChunk?: string;
    finalMime?: string;
    initialMime?: string;
    startDelay?: number;
    startMime?: string;
}

interface Deferred<T> {
    promise: Promise<T>;
    reject: (reason: unknown) => void;
    resolve: (value: T) => void;
}

function deferred<T>(): Deferred<T> {
    let resolve!: (value: T) => void;
    let reject!: (reason: unknown) => void;
    const promise = new Promise<T>((resolvePromise, rejectPromise) => {
        resolve = resolvePromise;
        reject = rejectPromise;
    });
    return { promise, reject, resolve };
}

function internals(client: MatronJournalClient): ClientInternals {
    return client as unknown as ClientInternals;
}

class MockTrack extends EventTarget {
    public readonly stop = jest.fn();

    /** The device went away (unplugged, permission withdrawn). */
    public end(): void {
        this.dispatchEvent(new Event("ended"));
    }
}

class MockStream {
    public readonly track = new MockTrack();

    public getTracks(): MediaStreamTrack[] {
        return [this.track as unknown as MediaStreamTrack];
    }
}

class MockRecorder {
    public static harness: MediaHarness;

    public readonly id: number;
    public readonly start = jest.fn((timeslice?: number) => {
        this.startTimeslice = timeslice;
        this.state = "recording";
        if (this.config.autoStart !== false) {
            setTimeout(() => {
                this.mimeType = this.config.startMime ?? this.mimeType;
                this.onstart?.call(this as unknown as MediaRecorder, new Event("start"));
            }, this.config.startDelay ?? 0);
        }
    });
    public readonly stop = jest.fn(() => {
        if (this.state === "inactive") throw new DOMException("Already inactive", "InvalidStateError");
        this.state = "inactive";
        if (this.config.autoStopEvents !== false) setTimeout(() => this.dispatchFinalEvents(), 0);
    });

    public state: RecordingState = "inactive";
    public mimeType: string;
    public startTimeslice: number | undefined;
    public ondataavailable: ((this: MediaRecorder, event: BlobEvent) => unknown) | null = null;
    public onerror: ((this: MediaRecorder, event: Event) => unknown) | null = null;
    public onstart: ((this: MediaRecorder, event: Event) => unknown) | null = null;
    public onstop: ((this: MediaRecorder, event: Event) => unknown) | null = null;

    private readonly config: RecorderConfig;
    private finalEventsDispatched = false;

    public constructor(_stream: MediaStream, options?: MediaRecorderOptions) {
        const harness = MockRecorder.harness;
        this.id = harness.instances.length + 1;
        this.config = harness.configs.shift() ?? {};
        this.mimeType = this.config.initialMime ?? options?.mimeType ?? "";
        harness.instances.push(this);
    }

    public dispatchFinalEvents(): void {
        if (this.finalEventsDispatched) return;
        this.finalEventsDispatched = true;
        const finalChunk = this.config.finalChunk ?? `FINAL-${this.id}`;
        if (finalChunk.length > 0) this.emitData(finalChunk, this.config.finalMime ?? this.mimeType);
        this.onstop?.call(this as unknown as MediaRecorder, new Event("stop"));
    }

    public emitData(contents: string, type = this.mimeType): void {
        const data = new Blob([contents], { type });
        this.ondataavailable?.call(this as unknown as MediaRecorder, { data } as BlobEvent);
    }

    public emitError(): void {
        this.onerror?.call(this as unknown as MediaRecorder, new Event("error"));
    }
}

class MockAudioContext {
    public state: AudioContextState = "running";
    public readonly analyser = {
        fftSize: 0,
        frequencyBinCount: 8,
        getByteTimeDomainData: jest.fn(),
    };
    public readonly close = jest.fn(async () => {
        this.state = "closed";
    });
    public readonly createAnalyser = jest.fn(() => this.analyser as unknown as AnalyserNode);
    public readonly createMediaStreamSource = jest.fn(
        () => ({ connect: jest.fn() }) as unknown as MediaStreamAudioSourceNode,
    );
}

class MediaHarness {
    public readonly configs: RecorderConfig[] = [];
    public readonly instances: MockRecorder[] = [];
    public readonly streams: MockStream[] = [];
    public readonly getUserMedia = jest.fn<Promise<MediaStream>, [MediaStreamConstraints]>(() =>
        Promise.resolve(this.stream()),
    );
    public readonly isTypeSupported = jest.fn((type: string) => this.supportedMimes.has(type));
    public supportedMimes = new Set(["audio/webm;codecs=opus", "audio/webm"]);

    public stream(): MediaStream {
        const stream = new MockStream();
        this.streams.push(stream);
        return stream as unknown as MediaStream;
    }

    public queue(config: RecorderConfig): void {
        this.configs.push(config);
    }

    public get latest(): MockRecorder {
        const recorder = this.instances.at(-1);
        if (!recorder) throw new Error("No MediaRecorder instance");
        return recorder;
    }
}

interface Rendered {
    client: MatronJournalClient;
    container: HTMLDivElement;
    root: Root;
}

let harness: MediaHarness;
let rendered: Rendered | undefined;
let mediaDevicesDescriptor: PropertyDescriptor | undefined;
let mediaRecorderDescriptor: PropertyDescriptor | undefined;
let audioContextDescriptor: PropertyDescriptor | undefined;
let requestAnimationFrameDescriptor: PropertyDescriptor | undefined;
let cancelAnimationFrameDescriptor: PropertyDescriptor | undefined;

function makeClient(): MatronJournalClient {
    const client = new MatronJournalClient();
    internals(client).state = {
        ...client.getSnapshot(),
        phase: "signed-in",
        session: SESSION,
        conversations: CONVERSATIONS,
        selectedConversationId: "A",
        events: [],
        pendingMessages: [],
        connection: "online",
    };
    internals(client).database = {
        events: jest.fn().mockResolvedValue([]),
        outbox: jest.fn().mockResolvedValue([]),
    };
    return client;
}

async function renderComposer(strict = false, client = makeClient(), review?: boolean): Promise<Rendered> {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const app = React.createElement(MatronApp, { client });
    const content =
        review !== undefined && voiceRecorder.VoiceReviewContext
            ? React.createElement(voiceRecorder.VoiceReviewContext.Provider, { value: review }, app)
            : app;
    await act(async () => {
        root.render(strict ? React.createElement(StrictMode, null, content) : content);
    });
    rendered = { client, container, root };
    return rendered;
}

function button(container: HTMLElement, label: string): HTMLButtonElement {
    const match = container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
    if (!match) throw new Error(`Missing button: ${label}`);
    return match;
}

function voiceError(container: HTMLElement): string | null {
    return container.querySelector('.mj_VoiceError [role="status"]')?.textContent ?? null;
}

async function click(container: HTMLElement, label: string): Promise<void> {
    await act(async () => button(container, label).click());
}

async function advance(ms: number): Promise<void> {
    await act(async () => {
        await jest.advanceTimersByTimeAsync(ms);
    });
}

function composerTextarea(container: HTMLElement): HTMLTextAreaElement {
    const match = container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message your agent"]');
    if (!match) throw new Error("Missing composer textarea");
    return match;
}

async function typeDraft(container: HTMLElement, value: string): Promise<void> {
    const textarea = composerTextarea(container);
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
    await act(async () => {
        setter?.call(textarea, value);
        textarea.dispatchEvent(new Event("input", { bubbles: true }));
    });
}

async function startRecording(container: HTMLElement): Promise<MockRecorder> {
    await click(container, "Record voice message");
    expect(button(container, "Stop and send voice message")).toBe(document.activeElement);
    return harness.latest;
}

async function select(client: MatronJournalClient, conversationId: string | undefined): Promise<void> {
    await act(async () => {
        if (conversationId) await client.selectConversation(conversationId);
        else patch(client, { selectedConversationId: undefined });
    });
}

function patch(client: MatronJournalClient, update: Partial<ClientState>): void {
    (client as unknown as { patch: (update: Partial<ClientState>) => void }).patch(update);
}

function indicatorText(container: HTMLElement): string | null {
    return container.querySelector(".mj_VoiceNoteBar")?.textContent ?? null;
}

async function unmount(): Promise<void> {
    if (!rendered) return;
    const current = rendered;
    rendered = undefined;
    await act(async () => current.root.unmount());
    current.container.remove();
}

beforeAll(() => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    // Draft persistence measures UTF-8 length; jsdom has no TextEncoder.
    if (typeof globalThis.TextEncoder === "undefined") {
        Object.defineProperty(globalThis, "TextEncoder", { configurable: true, value: NodeTextEncoder });
    }
});

beforeEach(() => {
    jest.useFakeTimers();
    localStorage.clear();
    reloadLooks({ fresh: true });
    harness = new MediaHarness();
    MockRecorder.harness = harness;

    mediaDevicesDescriptor = Object.getOwnPropertyDescriptor(navigator, "mediaDevices");
    mediaRecorderDescriptor = Object.getOwnPropertyDescriptor(window, "MediaRecorder");
    audioContextDescriptor = Object.getOwnPropertyDescriptor(window, "AudioContext");
    requestAnimationFrameDescriptor = Object.getOwnPropertyDescriptor(window, "requestAnimationFrame");
    cancelAnimationFrameDescriptor = Object.getOwnPropertyDescriptor(window, "cancelAnimationFrame");

    Object.defineProperty(navigator, "mediaDevices", {
        configurable: true,
        value: { getUserMedia: harness.getUserMedia },
    });
    Object.defineProperty(window, "MediaRecorder", {
        configurable: true,
        value: Object.assign(MockRecorder, { isTypeSupported: harness.isTypeSupported }),
    });
    Object.defineProperty(window, "AudioContext", { configurable: true, value: MockAudioContext });
    Object.defineProperty(window, "requestAnimationFrame", {
        configurable: true,
        value: jest.fn(() => 1),
    });
    Object.defineProperty(window, "cancelAnimationFrame", { configurable: true, value: jest.fn() });
    jest.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
        beginPath: jest.fn(),
        clearRect: jest.fn(),
        lineTo: jest.fn(),
        moveTo: jest.fn(),
        stroke: jest.fn(),
        strokeStyle: "",
        lineWidth: 1,
    } as unknown as CanvasRenderingContext2D);
});

afterEach(async () => {
    await unmount();
    jest.clearAllTimers();
    jest.useRealTimers();
    jest.restoreAllMocks();

    if (mediaDevicesDescriptor) Object.defineProperty(navigator, "mediaDevices", mediaDevicesDescriptor);
    else Reflect.deleteProperty(navigator, "mediaDevices");
    if (mediaRecorderDescriptor) Object.defineProperty(window, "MediaRecorder", mediaRecorderDescriptor);
    else Reflect.deleteProperty(window, "MediaRecorder");
    if (audioContextDescriptor) Object.defineProperty(window, "AudioContext", audioContextDescriptor);
    else Reflect.deleteProperty(window, "AudioContext");
    if (requestAnimationFrameDescriptor) {
        Object.defineProperty(window, "requestAnimationFrame", requestAnimationFrameDescriptor);
    } else {
        Reflect.deleteProperty(window, "requestAnimationFrame");
    }
    if (cancelAnimationFrameDescriptor) {
        Object.defineProperty(window, "cancelAnimationFrame", cancelAnimationFrameDescriptor);
    } else {
        Reflect.deleteProperty(window, "cancelAnimationFrame");
    }
});

describe("new look voice review", () => {
    async function newComposer(review?: boolean): Promise<Rendered> {
        setLook("chats", "new");
        await loadChatsSkin();
        return renderComposer(false, makeClient(), review);
    }

    it("with review on, Stop opens review, releases the microphone, and Send delivers the blob", async () => {
        const { container, client } = await newComposer(true);
        const send = jest.spyOn(client, "sendVoiceNote").mockResolvedValue("sent");
        await click(container, "Record voice message");
        await click(container, "Stop recording");
        await advance(0);
        expect(send).not.toHaveBeenCalled();
        expect(harness.streams[0].track.stop).toHaveBeenCalled();
        expect(button(container, "Play")).toBeTruthy();
        await click(container, "Send voice message");
        expect(send).toHaveBeenCalledTimes(1);
        expect(send.mock.calls[0][0].size).toBeGreaterThan(0);
        expect(send.mock.calls[0][1]).toBe("A");
        expect(button(container, "Record voice message")).toBeTruthy();
    });

    it("ships with review on: Stop opens review instead of sending", async () => {
        expect(voiceRecorder.VOICE_REVIEW_DEFAULT).toBe(true);
        const { container, client } = await newComposer();
        const send = jest.spyOn(client, "sendVoiceNote").mockResolvedValue("sent");
        await click(container, "Record voice message");
        await click(container, "Stop recording");
        await advance(0);
        expect(send).not.toHaveBeenCalled();
        expect(button(container, "Play")).toBeTruthy();
    });

    it("the switch off sends immediately without review", async () => {
        const { container, client } = await newComposer(false);
        const send = jest.spyOn(client, "sendVoiceNote").mockResolvedValue("sent");
        await click(container, "Record voice message");
        expect(container.querySelector(".mn_VoiceRecording")).not.toBeNull();
        await click(container, "Stop and send voice message");
        await advance(0);
        expect(send).toHaveBeenCalledTimes(1);
        expect(button(container, "Record voice message")).toBeTruthy();
    });

    it("discards a finalized review without sending, leaving the draft intact", async () => {
        const { container, client } = await newComposer(true);
        const send = jest.spyOn(client, "sendVoiceNote").mockResolvedValue("sent");
        await typeDraft(container, "caption");
        await click(container, "Record voice message");
        await click(container, "Stop recording");
        await advance(0);
        await click(container, "Discard recording");
        expect(send).not.toHaveBeenCalled();
        expect(composerTextarea(container).value).toBe("caption");
    });

    it("reaches the recording limit in review without sending unconfirmed audio", async () => {
        const { container, client } = await newComposer(true);
        const send = jest.spyOn(client, "sendVoiceNote").mockResolvedValue("sent");
        await click(container, "Record voice message");
        // A tab returning after the cap reconciles wall-clock time without replaying all 3000 samples.
        await act(async () => {
            jest.setSystemTime(Date.now() + 5 * 60 * 1000);
            document.dispatchEvent(new Event("visibilitychange"));
        });
        await advance(1);
        expect(harness.latest.state).toBe("inactive");
        expect(harness.streams[0].track.stop).toHaveBeenCalled();
        expect(send).not.toHaveBeenCalled();
        expect(button(container, "Play")).toBeTruthy();
        expect(container.querySelector(".mj_VoiceRecording_time")?.textContent).toBe("5:00");
        await click(container, "Send voice message");
        expect(send).toHaveBeenCalledTimes(1);
    });

    it("keeps the review bound to its original conversation when navigating away", async () => {
        const { container, client } = await newComposer(true);
        const send = jest.spyOn(client, "sendVoiceNote").mockResolvedValue("sent");
        await click(container, "Record voice message");
        await click(container, "Stop recording");
        await advance(0);
        await select(client, "B");
        expect(indicatorText(container)).toContain("Review recording");
        expect(container.querySelector(".mj_VoiceNoteBar .mj_VoiceRecording_dot")).toBeNull();
        expect(send).not.toHaveBeenCalled();
        await select(client, "A");
        expect(button(container, "Play")).toBeTruthy();
        expect(indicatorText(container)).toBeNull();
        await click(container, "Send voice message");
        expect(send.mock.calls[0][1]).toBe("A");
    });

    it("re-record discards the first blob and only sends the second recording", async () => {
        const { container, client } = await newComposer(true);
        const send = jest.spyOn(client, "sendVoiceNote").mockResolvedValue("sent");
        harness.queue({ finalChunk: "first" });
        harness.queue({ finalChunk: "second recording" });
        await click(container, "Record voice message");
        await click(container, "Stop recording");
        await advance(0);
        await click(container, "Re-record");
        expect(harness.instances).toHaveLength(2);
        expect(send).not.toHaveBeenCalled();
        await click(container, "Stop recording");
        await advance(0);
        await click(container, "Send voice message");
        expect(send).toHaveBeenCalledTimes(1);
        expect(send.mock.calls[0][0].size).toBe("second recording".length);
    });
});

/** Whether closing or reloading the page goes ahead without the browser asking first. */
const canLeave = (): boolean => window.dispatchEvent(new Event("beforeunload", { cancelable: true }));

describe("Leaving the page with a voice note or a file that is not saved", () => {
    it("asks while recording or reviewing, and not once the note is sent", async () => {
        setLook("chats", "new");
        await loadChatsSkin();
        const { container, client } = await renderComposer(false, makeClient(), true);
        jest.spyOn(client, "sendVoiceNote").mockResolvedValue("sent");
        expect(canLeave()).toBe(true);
        await click(container, "Record voice message");
        expect(canLeave()).toBe(false);
        await click(container, "Stop recording");
        await advance(0);
        expect(button(container, "Play")).toBeTruthy();
        expect(canLeave()).toBe(false);
        await click(container, "Send voice message");
        await advance(0);
        expect(canLeave()).toBe(true);
    });

    it.each(["Retry", "Discard"])("asks while a note that did not send is kept, until %s", async (action) => {
        const client = makeClient();
        const sendVoiceNote = jest.spyOn(client, "sendVoiceNote").mockResolvedValueOnce("persist-failed");
        const { container } = await renderComposer(false, client);
        await startRecording(container);
        await click(container, "Stop and send voice message");
        await advance(0);
        expect(indicatorText(container)).toContain("Couldn't save the recording.");
        expect(canLeave()).toBe(false);

        const upload = deferred<"sent">();
        sendVoiceNote.mockReturnValueOnce(upload.promise);
        await act(async () => {
            [...container.querySelectorAll<HTMLButtonElement>(".mj_VoiceNoteBar button")]
                .find((candidate) => candidate.textContent === action)
                ?.click();
        });
        if (action === "Retry") {
            expect(canLeave()).toBe(false);
            await act(async () => upload.resolve("sent"));
        }
        expect(indicatorText(container)).toBeNull();
        expect(canLeave()).toBe(true);
    });

    it("does not ask while a stored voice note uploads: the note is safe", async () => {
        // jsdom's files cannot be read.
        const readable = Object.assign(File.prototype, { arrayBuffer: async () => new ArrayBuffer(14) });
        const client = makeClient();
        const stored: PendingMessage[] = [];
        const database = internals(client).database as Record<string, unknown>;
        database.queueMedia = jest.fn(async (entries: { message: PendingMessage }[]) => {
            stored.push(...entries.map(({ message }) => message));
        });
        database.mediaBytes = jest.fn(async () => new ArrayBuffer(14));
        database.outbox = jest.fn(async () => stored);
        const uploadMedia = jest.fn(() => new Promise<never>(() => undefined));
        (internals(client) as unknown as { api: object }).api = { uploadMedia };
        const { container } = await renderComposer(false, client);
        const recorder = await startRecording(container);
        recorder.emitData("recorded audio");
        await click(container, "Stop and send voice message");
        await advance(0);

        expect(stored).toHaveLength(1);
        expect(uploadMedia).toHaveBeenCalledTimes(1);
        expect(canLeave()).toBe(true);
        delete (readable as { arrayBuffer?: unknown }).arrayBuffer;
    });

    it("keeps a voice note the device has no room to queue, saying why, and queues nothing", async () => {
        const client = makeClient();
        const database = internals(client).database as Record<string, unknown>;
        database.addToOutbox = jest.fn().mockRejectedValue(new DOMException("quota", "QuotaExceededError"));
        (internals(client) as unknown as { api: object }).api = {};
        const { container } = await renderComposer(false, client);
        const recorder = await startRecording(container);
        recorder.emitData("recorded audio");
        await click(container, "Stop and send voice message");
        await advance(0);

        expect(database.addToOutbox).toHaveBeenCalledTimes(1);
        // Nothing half-saved is left behind: no row in the timeline, nothing held in memory.
        expect(client.getSnapshot().pendingMessages).toEqual([]);
        expect(client.hasUnsavedAttachments()).toBe(false);
        expect(container.textContent).toContain("Not enough storage on this device to keep the recording.");
        expect(canLeave()).toBe(false);

        // The recording is kept too: with room made, Retry queues it.
        database.addToOutbox = jest.fn().mockResolvedValue(undefined);
        await act(async () => {
            [...container.querySelectorAll<HTMLButtonElement>(".mj_VoiceNoteBar button")]
                .find((candidate) => candidate.textContent === "Retry")
                ?.click();
        });
        await advance(0);
        expect(database.addToOutbox).toHaveBeenCalledWith(expect.objectContaining({ convoId: "A" }));
        expect(indicatorText(container)).toBeNull();
    });

    it("asks while a waiting image's bytes are only in memory", async () => {
        const client = makeClient();
        const database = internals(client).database as Record<string, unknown>;
        // A store with no room for bytes: the row is saved, the file stays in memory.
        database.discardOutboxRow = jest.fn().mockResolvedValue(undefined);
        const saved: PendingMessage[] = [];
        database.outbox = jest.fn(async () => saved);
        database.addToOutbox = jest.fn(async (message: PendingMessage) => {
            saved.splice(0, saved.length, message);
        });
        (internals(client) as unknown as { api: object }).api = {
            uploadMedia: jest.fn().mockRejectedValue(new Error("network down")),
        };
        await renderComposer(false, client);
        const image = new File(["pixels"], "shot.png", { type: "image/png" });
        image.arrayBuffer = async () => new ArrayBuffer(6);
        await act(async () => {
            await client.sendAttachment(image, "A");
        });

        // No network is not a failure: it waits for another try.
        expect(saved[0]).toMatchObject({ attachState: "uploading" });
        expect(saved[0].errorKind).toBeUndefined();
        expect(client.hasUnsavedAttachments()).toBe(true);
        expect(canLeave()).toBe(false);

        await act(async () => client.dismissAttachment(saved[0].localId));
        expect(client.hasUnsavedAttachments()).toBe(false);
        expect(canLeave()).toBe(true);
    });

    it("asks while an attachment is still being stored, and not once its bytes are safe", async () => {
        const client = makeClient();
        const database = internals(client).database as Record<string, unknown>;
        const stored = deferred<undefined>();
        const saved: PendingMessage[] = [];
        database.queueMedia = jest.fn(async (entries: { message: PendingMessage }[]) => {
            await stored.promise;
            saved.push(...entries.map((entry) => entry.message));
        });
        database.outbox = jest.fn(async () => saved);
        database.addToOutbox = jest.fn().mockResolvedValue(undefined);
        (internals(client) as unknown as { api: object }).api = {
            uploadMedia: jest.fn().mockRejectedValue(new Error("network down")),
        };
        await renderComposer(false, client);
        const file = new File(["notes"], "notes.txt", { type: "text/plain" });
        file.arrayBuffer = async () => new ArrayBuffer(5);

        let sending: Promise<unknown> | undefined;
        await act(async () => {
            sending = client.sendAttachment(file, "A");
            await Promise.resolve();
        });
        expect(canLeave()).toBe(false);

        await act(async () => {
            stored.resolve(undefined);
            await sending;
        });
        // Stored with its bytes: it will send after a reload, so there is nothing to ask about,
        // even though the upload has not gone through.
        expect(saved).toHaveLength(1);
        expect(canLeave()).toBe(true);
    });

    it("asks while a file waits in the tray", async () => {
        const client = makeClient();
        await renderComposer(false, client);
        await act(async () => client.stageFiles([new File(["notes"], "notes.txt", { type: "text/plain" })], "A"));
        expect(canLeave()).toBe(false);
        const [staged] = client.getSnapshot().composerAttachments.A;
        await act(async () => client.removeStagedFile("A", staged.id));
        expect(canLeave()).toBe(true);
    });
});

describe("Composer voice recording", () => {
    it("disables voice capture with a browser-unsupported tooltip when capability is missing", async () => {
        Object.defineProperty(window, "MediaRecorder", { configurable: true, value: undefined });
        const { container } = await renderComposer();

        const mic = button(container, "Record voice message");
        expect(mic.disabled).toBe(true);
        expect(mic.title).toBe("Voice recording isn't supported in this browser.");
        expect(mic.getAttribute("aria-disabled")).toBe("true");
    });

    it("starts under StrictMode, requests audio, and records with a 1000 ms timeslice", async () => {
        const { container } = await renderComposer(true);

        const recorder = await startRecording(container);

        expect(harness.getUserMedia).toHaveBeenCalledWith({ audio: true });
        expect(recorder.start).toHaveBeenCalledWith(1000);
        expect(recorder.startTimeslice).toBe(1000);
    });

    it("continues recording with a static indicator when AudioContext initialization fails", async () => {
        Object.defineProperty(window, "AudioContext", {
            configurable: true,
            value: class {
                public constructor() {
                    throw new Error("Web Audio unavailable");
                }
            },
        });
        const { container } = await renderComposer();

        const recorder = await startRecording(container);

        expect(recorder.state).toBe("recording");
        expect(harness.streams[0].track.stop).not.toHaveBeenCalled();
        expect(voiceError(container)).toBeNull();
        expect(container.querySelector(".mj_VoiceRecording_waveformFallback")).not.toBeNull();
        expect(container.querySelector(".mj_VoiceRecording_waveform")).toBeNull();
    });

    it("maps microphone permission denial to an inline error", async () => {
        harness.getUserMedia.mockRejectedValueOnce(new DOMException("denied", "NotAllowedError"));
        const { container } = await renderComposer();

        await click(container, "Record voice message");

        expect(voiceError(container)).toBe("Microphone access denied.");
    });

    it("discards without sending and commits a stop exactly once", async () => {
        const sendVoiceNote = jest.spyOn(MatronJournalClient.prototype, "sendVoiceNote").mockResolvedValue("sent");
        const { container } = await renderComposer();
        const recorder = await startRecording(container);

        await click(container, "Discard recording");
        button(container, "Discard recording").click();
        expect(recorder.state).toBe("inactive");
        expect(recorder.stop).toHaveBeenCalledTimes(1);
        await advance(0);

        expect(sendVoiceNote).not.toHaveBeenCalled();
        expect(container.querySelector(".mj_VoiceRecording")).toBeNull();
    });

    it("restores focus to the mic after send completion", async () => {
        jest.spyOn(MatronJournalClient.prototype, "sendVoiceNote").mockResolvedValue("sent");
        const { container } = await renderComposer();

        await startRecording(container);
        await click(container, "Stop and send voice message");
        await advance(0);

        expect(button(container, "Record voice message")).toBe(document.activeElement);
    });

    it("sends the typed draft with the voice note and clears it once the note is in the outbox", async () => {
        const client = makeClient();
        const sendVoiceNote = jest.spyOn(client, "sendVoiceNote").mockResolvedValue("sent");
        const { container } = await renderComposer(false, client);
        await typeDraft(container, "  look at https://example.com  ");

        await startRecording(container);
        await click(container, "Stop and send voice message");
        await advance(0);

        expect(sendVoiceNote).toHaveBeenCalledTimes(1);
        expect(sendVoiceNote.mock.calls[0][1]).toBe("A");
        expect(sendVoiceNote.mock.calls[0][3]).toBe("look at https://example.com");
        expect(composerTextarea(container).value).toBe("");
        await advance(300);
        const stored = Object.keys(localStorage).map((key) => localStorage.getItem(key) ?? "");
        expect(stored.join("\n")).not.toContain("example.com");
    });

    it("records a sent caption for Up recall as it goes, and a note sent mid-walk ends the walk", async () => {
        const client = makeClient();
        const upload = deferred<"sent">();
        jest.spyOn(client, "sendVoiceNote").mockReturnValue(upload.promise);
        jest.spyOn(client, "sendMessage").mockResolvedValue(true);
        const { container } = await renderComposer(false, client);
        const up = async (): Promise<void> => {
            await act(async () => {
                composerTextarea(container).dispatchEvent(
                    new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true, cancelable: true }),
                );
            });
        };
        await typeDraft(container, "older");
        await act(async () => {
            composerTextarea(container).dispatchEvent(
                new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
            );
        });
        await typeDraft(container, "newer");
        await act(async () => {
            composerTextarea(container).dispatchEvent(
                new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
            );
        });

        // Walk back to "older" and send it as the caption of a voice note.
        await up();
        await up();
        expect(composerTextarea(container).value).toBe("older");
        await startRecording(container);
        await click(container, "Stop and send voice message");
        await advance(0);
        expect(composerTextarea(container).value).toBe("");

        // The walk is over, so Up starts afresh from the newest line: the caption, recallable
        // while the upload is still running.
        await up();
        expect(composerTextarea(container).value).toBe("older");
        // The upload finishing doesn't disturb a walk under way.
        await act(async () => upload.resolve("sent"));
        await up();
        expect(composerTextarea(container).value).toBe("newer");
    });

    it("clears the draft as the send starts, not when the upload finishes", async () => {
        const client = makeClient();
        const upload = deferred<"sent">();
        jest.spyOn(client, "sendVoiceNote").mockReturnValue(upload.promise);
        const { container } = await renderComposer(false, client);
        await typeDraft(container, "typed");

        await startRecording(container);
        await click(container, "Stop and send voice message");
        await advance(0);

        expect(composerTextarea(container).value).toBe("");
        await act(async () => upload.resolve("sent"));
        expect(composerTextarea(container).value).toBe("");
    });

    it("does not overwrite a new draft when the voice note fails", async () => {
        const client = makeClient();
        const upload = deferred<"persist-failed">();
        jest.spyOn(client, "sendVoiceNote").mockReturnValue(upload.promise);
        const { container } = await renderComposer(false, client);
        await typeDraft(container, "first");

        await startRecording(container);
        await click(container, "Stop and send voice message");
        await advance(0);
        await typeDraft(container, "second");
        await act(async () => upload.resolve("persist-failed"));

        expect(composerTextarea(container).value).toBe("second");
    });

    it("keeps the typed draft when the voice note can't be saved", async () => {
        const client = makeClient();
        jest.spyOn(client, "sendVoiceNote").mockResolvedValue("persist-failed");
        const { container } = await renderComposer(false, client);
        await typeDraft(container, "keep me");

        await startRecording(container);
        await click(container, "Stop and send voice message");
        await advance(0);

        expect(composerTextarea(container).value).toBe("keep me");
        expect(indicatorText(container)).toContain("A: Couldn't save the recording.");
    });

    it("keeps the typed draft when the recording is discarded", async () => {
        const client = makeClient();
        const sendVoiceNote = jest.spyOn(client, "sendVoiceNote").mockResolvedValue("sent");
        const { container } = await renderComposer(false, client);
        await typeDraft(container, "keep me");

        await startRecording(container);
        await click(container, "Discard recording");
        await advance(0);

        expect(sendVoiceNote).not.toHaveBeenCalled();
        expect(composerTextarea(container).value).toBe("keep me");
    });

    it("has one send while recording: the composer's own send gives way to the recording bar", async () => {
        const { container } = await renderComposer();
        await typeDraft(container, "look at this");
        expect(button(container, "Send message")).toBeTruthy();

        await startRecording(container);

        expect(container.querySelector('button[aria-label="Send message"]')).toBeNull();
        expect(container.querySelector('button[aria-label="Record voice message"]')).toBeNull();
        expect(container.querySelector('textarea[aria-label="Message your agent"]')).toBeNull();
    });

    it("holds the typed send while the microphone starts, then sends the text with the note", async () => {
        const request = deferred<MediaStream>();
        const stream = harness.stream();
        harness.getUserMedia.mockReturnValueOnce(request.promise);
        const client = makeClient();
        const sendMessage = jest.spyOn(client, "sendMessage").mockResolvedValue(true);
        const sendVoiceNote = jest.spyOn(client, "sendVoiceNote").mockResolvedValue("sent");
        const { container } = await renderComposer(false, client);
        await typeDraft(container, "look at this");

        await click(container, "Record voice message");

        expect(button(container, "Send message").disabled).toBe(true);
        await act(async () => {
            composerTextarea(container).dispatchEvent(
                new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
            );
        });
        expect(sendMessage).not.toHaveBeenCalled();
        expect(composerTextarea(container).value).toBe("look at this");

        await act(async () => request.resolve(stream));
        await click(container, "Stop and send voice message");
        await advance(0);

        expect(sendMessage).not.toHaveBeenCalled();
        expect(sendVoiceNote).toHaveBeenCalledTimes(1);
        expect(sendVoiceNote.mock.calls[0][3]).toBe("look at this");
    });

    it("sends no caption when the draft is empty", async () => {
        const client = makeClient();
        const sendVoiceNote = jest.spyOn(client, "sendVoiceNote").mockResolvedValue("sent");
        const { container } = await renderComposer(false, client);

        await startRecording(container);
        await click(container, "Stop and send voice message");
        await advance(0);

        expect(sendVoiceNote.mock.calls[0][3]).toBeUndefined();
    });

    it("never takes the quotes waiting above the field: the note sends the typed caption, the chips stay", async () => {
        resetQuotesForTests();
        syncQuoteAccount(SESSION);
        const draft = quoteDraftKey(SESSION, "A")!;
        addQuote(
            makeQuote({
                draft,
                convoId: "A",
                seq: 4,
                author: "Opus",
                label: "Opus",
                time: "9:00",
                text: "Ready?",
                passage: false,
            })!,
        );
        const client = makeClient();
        const sendVoiceNote = jest.spyOn(client, "sendVoiceNote").mockResolvedValue("sent");
        const { container } = await renderComposer(false, client);
        await typeDraft(container, "yes");

        await startRecording(container);
        await click(container, "Stop and send voice message");
        await advance(0);

        expect(sendVoiceNote.mock.calls[0][3]).toBe("yes");
        expect(quotesFor(draft).map((quote) => quote.text)).toEqual(["Ready?"]);
    });

    it("restores focus to the mic after discard completion", async () => {
        const { container } = await renderComposer();
        await startRecording(container);
        button(container, "Discard recording").focus();

        await click(container, "Discard recording");
        await advance(0);

        expect(button(container, "Record voice message")).toBe(document.activeElement);
    });

    it("keeps the async stop gap across a conversation switch and sends every queued chunk to the captured convo", async () => {
        harness.queue({ finalChunk: "FINAL-A", finalMime: "audio/webm" });
        const client = makeClient();
        const sendVoiceNote = jest.spyOn(client, "sendVoiceNote").mockResolvedValue("sent");
        const { container } = await renderComposer(false, client);
        const recorder = await startRecording(container);
        recorder.emitData("HEAD", "audio/webm");

        await click(container, "Stop and send voice message");
        expect(recorder.state).toBe("inactive");
        expect(sendVoiceNote).not.toHaveBeenCalled();
        await act(async () => {
            await client.selectConversation("B");
        });
        expect(recorder.state).toBe("inactive");

        await advance(0);

        expect(sendVoiceNote).toHaveBeenCalledTimes(1);
        const [blob, convoId] = sendVoiceNote.mock.calls[0];
        expect(convoId).toBe("A");
        expect(blob.size).toBe("HEAD".length + "FINAL-A".length);
        expect(blob.type).toBe("audio/webm");
    });

    it("uses the watchdog to send partial audio exactly once when onstop is absent", async () => {
        harness.queue({ autoStopEvents: false, finalChunk: "UNUSED" });
        const client = makeClient();
        const sendVoiceNote = jest.spyOn(client, "sendVoiceNote").mockResolvedValue("sent");
        const warn = jest.spyOn(console, "warn").mockImplementation(() => undefined);
        const { container } = await renderComposer(false, client);
        const recorder = await startRecording(container);
        recorder.emitData("PARTIAL", "audio/webm");

        await click(container, "Stop and send voice message");
        await advance(3000);

        expect(sendVoiceNote).toHaveBeenCalledTimes(1);
        expect(sendVoiceNote.mock.calls[0][0].size).toBe("PARTIAL".length);
        expect(sendVoiceNote.mock.calls[0][1]).toBe("A");
        expect(voiceError(container)).toBeNull();
        expect(warn).toHaveBeenCalledWith(
            "voice: onstop absent — watchdog finalizing",
            expect.objectContaining({ rid: 1, chunks: 1 }),
        );
        await act(async () => recorder.dispatchFinalEvents());
        expect(sendVoiceNote).toHaveBeenCalledTimes(1);
    });

    it("drops a completed recording if the client session changed before onstop", async () => {
        harness.queue({ autoStopEvents: false, finalChunk: "FINAL-A" });
        const client = makeClient();
        const sendVoiceNote = jest.spyOn(client, "sendVoiceNote").mockResolvedValue("sent");
        const warn = jest.spyOn(console, "warn").mockImplementation(() => undefined);
        const { container } = await renderComposer(false, client);
        const recorder = await startRecording(container);

        await click(container, "Stop and send voice message");
        internals(client).sessionGen += 1;
        await act(async () => recorder.dispatchFinalEvents());

        expect(sendVoiceNote).not.toHaveBeenCalled();
        expect(warn).toHaveBeenCalledWith("voice: session changed before finalize — recording not sent", { rid: 1 });
        expect(harness.streams[0].track.stop).toHaveBeenCalledTimes(1);
    });

    it("keeps recorder errors visible after discard finalization", async () => {
        const { container } = await renderComposer();
        const recorder = await startRecording(container);

        await act(async () => recorder.emitError());
        expect(harness.streams[0].track.stop).toHaveBeenCalledTimes(1);
        expect(voiceError(container)).toBe("Recording stopped unexpectedly.");
        await advance(0);

        expect(voiceError(container)).toBe("Recording stopped unexpectedly.");
    });

    it("drops a mic acquisition that resolves after the client session changed and returns to idle", async () => {
        const request = deferred<MediaStream>();
        const staleStream = harness.stream() as unknown as MockStream;
        harness.getUserMedia.mockReturnValueOnce(request.promise);
        const client = makeClient();
        const { container } = await renderComposer(false, client);

        await click(container, "Record voice message");
        expect(button(container, "Requesting microphone access").disabled).toBe(true);
        internals(client).sessionGen += 1; // logout / session replacement while the mic request is pending
        await act(async () => request.resolve(staleStream as unknown as MediaStream));

        // The late stream is released and no recorder is adopted by the replacement session,
        // so the note cannot send under the wrong session generation.
        expect(staleStream.track.stop).toHaveBeenCalledTimes(1);
        expect(harness.instances).toHaveLength(0);
        // The bail-out is a cancelled request, not a hung one: the mic button is usable again.
        expect(button(container, "Record voice message").disabled).toBe(false);
    });

    it("ignores a late recorder error after the watchdog already sent the note", async () => {
        harness.queue({ autoStopEvents: false, finalChunk: "UNUSED" });
        const client = makeClient();
        const sendVoiceNote = jest.spyOn(client, "sendVoiceNote").mockResolvedValue("sent");
        const warn = jest.spyOn(console, "warn").mockImplementation(() => undefined);
        const { container } = await renderComposer(false, client);
        const recorder = await startRecording(container);
        recorder.emitData("PARTIAL", "audio/webm");

        await click(container, "Stop and send voice message");
        await advance(3000); // watchdog finalizes + sends (onstop absent)
        expect(sendVoiceNote).toHaveBeenCalledTimes(1);
        expect(voiceError(container)).toBeNull();

        // A late error after finalize must not flip the sent note to a false error.
        await act(async () => recorder.emitError());
        expect(voiceError(container)).toBeNull();
        expect(sendVoiceNote).toHaveBeenCalledTimes(1);
        expect(warn).toHaveBeenCalledWith(
            "voice: onstop absent — watchdog finalizing",
            expect.objectContaining({ rid: 1 }),
        );
    });

    it("shows an error when a committed recording finalizes without audio", async () => {
        harness.queue({ finalChunk: "" });
        const sendVoiceNote = jest.spyOn(MatronJournalClient.prototype, "sendVoiceNote").mockResolvedValue("sent");
        const warn = jest.spyOn(console, "warn").mockImplementation(() => undefined);
        const { container } = await renderComposer();

        await startRecording(container);
        await click(container, "Stop and send voice message");
        await advance(0);

        expect(sendVoiceNote).not.toHaveBeenCalled();
        expect(voiceError(container)).toBe("Recording failed to save.");
        expect(warn).toHaveBeenCalledWith(
            "voice: committed recording contained no audio",
            expect.objectContaining({ disposition: "send", chunks: 0 }),
        );
    });

    it("surfaces a fast artifact-less send outcome using the synchronous voice-state mirror", async () => {
        const client = makeClient();
        jest.spyOn(client, "sendVoiceNote").mockResolvedValue("persist-failed");
        const { container } = await renderComposer(false, client);

        await startRecording(container);
        await click(container, "Stop and send voice message");
        await advance(0);

        expect(indicatorText(container)).toContain("A: Couldn't save the recording.");
    });

    it("surfaces a rejected send after switching conversations when the composer is idle", async () => {
        const pendingSend = deferred<"sent">();
        const client = makeClient();
        jest.spyOn(client, "sendVoiceNote").mockReturnValue(pendingSend.promise);
        const { container } = await renderComposer(false, client);

        await startRecording(container);
        await click(container, "Stop and send voice message");
        await advance(0);
        await act(async () => {
            await client.selectConversation("B");
        });
        await act(async () => pendingSend.reject(new Error("failed")));

        expect(indicatorText(container)).toContain("A: Couldn't save the recording.");
    });

    it("surfaces a rejected send without a conversation switch", async () => {
        const client = makeClient();
        jest.spyOn(client, "sendVoiceNote").mockRejectedValue(new Error("failed"));
        const { container } = await renderComposer(false, client);

        await startRecording(container);
        await click(container, "Stop and send voice message");
        await advance(0);

        expect(indicatorText(container)).toContain("A: Couldn't save the recording.");
    });

    it("allows a committed send promise to settle after unmount", async () => {
        const pendingSend = deferred<"sent">();
        const client = makeClient();
        const sendVoiceNote = jest.spyOn(client, "sendVoiceNote").mockReturnValue(pendingSend.promise);
        const { container } = await renderComposer(false, client);

        await startRecording(container);
        await click(container, "Stop and send voice message");
        await advance(0);
        await unmount();
        await act(async () => pendingSend.resolve("sent"));

        expect(sendVoiceNote).toHaveBeenCalledTimes(1);
        expect(sendVoiceNote.mock.calls[0][1]).toBe("A");
    });

    it("does not let an older send rejection clobber a new recording", async () => {
        const pendingSend = deferred<"sent">();
        const client = makeClient();
        jest.spyOn(client, "sendVoiceNote").mockReturnValueOnce(pendingSend.promise).mockResolvedValue("sent");
        const { container } = await renderComposer(false, client);

        await startRecording(container);
        await click(container, "Stop and send voice message");
        await advance(0);
        await startRecording(container);
        await act(async () => pendingSend.reject(new Error("failed")));

        expect(container.querySelector(".mj_VoiceRecording")).not.toBeNull();
        expect(voiceError(container)).toBeNull();
    });

    it("does not let an older send rejection clobber a newer microphone request", async () => {
        const pendingSend = deferred<"sent">();
        const pendingPermission = deferred<MediaStream>();
        const client = makeClient();
        jest.spyOn(client, "sendVoiceNote").mockReturnValue(pendingSend.promise);
        const { container } = await renderComposer(false, client);

        await startRecording(container);
        await click(container, "Stop and send voice message");
        await advance(0);
        harness.getUserMedia.mockReturnValueOnce(pendingPermission.promise);
        await click(container, "Record voice message");
        await act(async () => pendingSend.reject(new Error("failed")));

        expect(button(container, "Requesting microphone access").getAttribute("aria-busy")).toBe("true");
        expect(voiceError(container)).toBeNull();
    });

    it("keeps a microphone request across a conversation switch and records for the conversation it came from", async () => {
        const request = deferred<MediaStream>();
        const stream = harness.stream() as unknown as MockStream;
        harness.getUserMedia.mockReturnValueOnce(request.promise);
        const client = makeClient();
        const sendVoiceNote = jest.spyOn(client, "sendVoiceNote").mockResolvedValue("sent");
        const { container } = await renderComposer(false, client);

        await click(container, "Record voice message");
        await select(client, "B");
        // B's composer is free; A's request is still out.
        expect(button(container, "Record voice message").disabled).toBe(false);
        await act(async () => request.resolve(stream as unknown as MediaStream));

        expect(stream.track.stop).not.toHaveBeenCalled();
        expect(harness.latest.state).toBe("recording");
        expect(container.querySelector(".mj_VoiceRecording")).toBeNull();
        expect(indicatorText(container)).toContain("For A");
        await click(container, "Send voice note");
        await advance(0);

        expect(sendVoiceNote).toHaveBeenCalledTimes(1);
        expect(sendVoiceNote.mock.calls[0][1]).toBe("A");
    });

    it("times out acquisition, stops a stale resolve, and does not let it clear the next request timer", async () => {
        const requestA = deferred<MediaStream>();
        const requestB = deferred<MediaStream>();
        const staleStream = harness.stream() as unknown as MockStream;
        harness.getUserMedia.mockReturnValueOnce(requestA.promise).mockReturnValueOnce(requestB.promise);
        const { container } = await renderComposer();

        await click(container, "Record voice message");
        await advance(20_000);
        expect(voiceError(container)).toBe("Microphone request timed out — try again.");
        await click(container, "Record voice message");
        await act(async () => requestA.resolve(staleStream as unknown as MediaStream));
        expect(staleStream.track.stop).toHaveBeenCalledTimes(1);
        expect(button(container, "Requesting microphone access").disabled).toBe(true);
        await advance(20_000);

        expect(voiceError(container)).toBe("Microphone request timed out — try again.");
    });

    it("updates elapsed time and auto-stops once through the guarded send path", async () => {
        const client = makeClient();
        const sendVoiceNote = jest.spyOn(client, "sendVoiceNote").mockResolvedValue("sent");
        const { container } = await renderComposer(false, client);
        const recorder = await startRecording(container);

        await advance(1500);
        expect(container.querySelector(".mj_VoiceRecording_time")?.textContent).toBe("0:01");
        await advance(5 * 60 * 1000 - 1500);
        expect(recorder.state).toBe("inactive");
        document.dispatchEvent(new Event("visibilitychange"));
        expect(recorder.stop).toHaveBeenCalledTimes(1);
        await advance(1);

        expect(sendVoiceNote).toHaveBeenCalledTimes(1);
    });

    it("does not resend on late recording-A callbacks and keeps recording-B chunks isolated", async () => {
        harness.queue({ autoStopEvents: false, finalChunk: "AAAA-FINAL" });
        harness.queue({ autoStopEvents: false, finalChunk: "BB", finalMime: "audio/webm" });
        const client = makeClient();
        const sendVoiceNote = jest.spyOn(client, "sendVoiceNote").mockResolvedValue("sent");
        const warn = jest.spyOn(console, "warn").mockImplementation(() => undefined);
        const { container } = await renderComposer(false, client);
        const recorderA = await startRecording(container);
        recorderA.emitData("AAAA", "audio/webm");
        await click(container, "Stop and send voice message");
        await advance(3000);
        expect(sendVoiceNote).toHaveBeenCalledTimes(1);
        expect(sendVoiceNote.mock.calls[0][0].size).toBe("AAAA".length);
        expect(voiceError(container)).toBeNull();

        const recorderB = await startRecording(container);
        recorderB.emitData("B", "audio/webm");
        await act(async () => recorderA.dispatchFinalEvents());
        expect(sendVoiceNote).toHaveBeenCalledTimes(1);
        await click(container, "Stop and send voice message");
        await act(async () => recorderB.dispatchFinalEvents());

        expect(sendVoiceNote).toHaveBeenCalledTimes(2);
        expect(sendVoiceNote.mock.calls[1][0].size).toBe("B".length + "BB".length);
        expect(sendVoiceNote.mock.calls[1][0].type).toBe("audio/webm");
        expect(warn).toHaveBeenCalledWith(
            "voice: onstop absent — watchdog finalizing",
            expect.objectContaining({ rid: 1 }),
        );
    });

    it("captures a fallback MIME from onstart after start initially reports no type", async () => {
        harness.supportedMimes.clear();
        harness.queue({ initialMime: "", startMime: "audio/mp4", finalMime: "audio/mp4" });
        const client = makeClient();
        const sendVoiceNote = jest.spyOn(client, "sendVoiceNote").mockResolvedValue("sent");
        const { container } = await renderComposer(false, client);

        const recorder = await startRecording(container);
        expect(recorder.mimeType).toBe("");
        await advance(0);
        expect(recorder.mimeType).toBe("audio/mp4");
        await click(container, "Stop and send voice message");
        await advance(0);

        expect(sendVoiceNote.mock.calls[0][0].type).toBe("audio/mp4");
    });

    it("uses a chunk MIME when stopped before onstart and defaults only when no real MIME arrives", async () => {
        harness.supportedMimes.clear();
        harness.queue({
            initialMime: "",
            startDelay: 100,
            startMime: "audio/mp4",
            finalChunk: "",
            finalMime: "",
        });
        harness.queue({ autoStart: false, initialMime: "", finalChunk: "UNTYPED", finalMime: "" });
        const client = makeClient();
        const sendVoiceNote = jest.spyOn(client, "sendVoiceNote").mockResolvedValue("sent");
        const { container } = await renderComposer(false, client);

        const fastRecorder = await startRecording(container);
        fastRecorder.emitData("MP4", "audio/mp4");
        await click(container, "Stop and send voice message");
        await advance(0);
        expect(sendVoiceNote.mock.calls[0][0].type).toBe("audio/mp4");

        await startRecording(container);
        await click(container, "Stop and send voice message");
        await advance(0);
        expect(sendVoiceNote.mock.calls[1][0].type).toBe("audio/webm");
    });

    it("stops a permission stream that resolves after unmount without starting a recorder", async () => {
        const request = deferred<MediaStream>();
        const lateStream = harness.stream() as unknown as MockStream;
        harness.getUserMedia.mockReturnValueOnce(request.promise);
        const { container } = await renderComposer();

        await click(container, "Record voice message");
        await unmount();
        await act(async () => request.resolve(lateStream as unknown as MediaStream));

        expect(lateStream.track.stop).toHaveBeenCalledTimes(1);
        expect(harness.instances).toHaveLength(0);
    });
});

describe("Voice note across conversations", () => {
    it("keeps recording when the user switches conversation, with an indicator for where it is going", async () => {
        const { client, container } = await renderComposer();
        const recorder = await startRecording(container);
        expect(indicatorText(container)).toBeNull();

        await select(client, "B");

        expect(recorder.state).toBe("recording");
        expect(harness.streams[0].track.stop).not.toHaveBeenCalled();
        // B's composer is its own: the normal row, not A's recording bar.
        expect(container.querySelector(".mj_VoiceRecording")).toBeNull();
        expect(composerTextarea(container)).not.toBeNull();
        expect(indicatorText(container)).toContain("Recording");
        expect(indicatorText(container)).toContain("For A");
        await advance(2000);
        expect(container.querySelector(".mj_VoiceNoteIndicator_time")?.textContent).toBe("0:02");

        await select(client, "A");

        expect(container.querySelector(".mj_VoiceRecording")).not.toBeNull();
        expect(indicatorText(container)).toBeNull();
    });

    it("sends a note stopped from another conversation to the one it was recorded in, leaving drafts alone", async () => {
        const client = makeClient();
        const sendVoiceNote = jest.spyOn(client, "sendVoiceNote").mockResolvedValue("sent");
        const { container } = await renderComposer(false, client);
        await startRecording(container);
        await select(client, "B");
        await typeDraft(container, "for B only");

        await click(container, "Send voice note");
        await advance(0);

        expect(sendVoiceNote).toHaveBeenCalledTimes(1);
        expect(sendVoiceNote.mock.calls[0][1]).toBe("A");
        expect(sendVoiceNote.mock.calls[0][3]).toBeUndefined();
        expect(composerTextarea(container).value).toBe("for B only");
        expect(indicatorText(container)).toBeNull();
        expect(harness.streams[0].track.stop).toHaveBeenCalledTimes(1);
    });

    it("never takes a draft for a note sent from the indicator, even if its conversation opens before it finishes", async () => {
        harness.queue({ autoStopEvents: false, finalChunk: "NOTE" });
        const client = makeClient();
        const sendVoiceNote = jest.spyOn(client, "sendVoiceNote").mockResolvedValue("sent");
        const { container } = await renderComposer(false, client);
        await typeDraft(container, "still a draft");
        const recorder = await startRecording(container);
        await select(client, "B");

        await click(container, "Send voice note");
        await select(client, "A");
        await act(async () => recorder.dispatchFinalEvents());
        await advance(0);

        expect(sendVoiceNote).toHaveBeenCalledTimes(1);
        expect(sendVoiceNote.mock.calls[0][1]).toBe("A");
        expect(sendVoiceNote.mock.calls[0][3]).toBeUndefined();
        expect(composerTextarea(container).value).toBe("still a draft");
    });

    it("reports a failed send from the indicator in the indicator, not in the composer on screen", async () => {
        const client = makeClient();
        jest.spyOn(client, "sendVoiceNote").mockResolvedValue("persist-failed");
        const { container } = await renderComposer(false, client);
        await startRecording(container);
        await select(client, "B");

        await click(container, "Send voice note");
        await advance(0);

        expect(voiceError(container)).toBeNull();
        expect(indicatorText(container)).toContain("Voice note didn't send");
    });

    it("cancels from the indicator: nothing is sent and the microphone is released", async () => {
        const client = makeClient();
        const sendVoiceNote = jest.spyOn(client, "sendVoiceNote").mockResolvedValue("sent");
        const { container } = await renderComposer(false, client);
        await startRecording(container);
        await select(client, "B");

        await click(container, "Cancel voice note");
        await advance(0);

        expect(sendVoiceNote).not.toHaveBeenCalled();
        expect(harness.streams[0].track.stop).toHaveBeenCalledTimes(1);
        expect(indicatorText(container)).toBeNull();
    });

    it("refuses a second note for another conversation, naming where the live one is going", async () => {
        const { client, container } = await renderComposer();
        await startRecording(container);
        await select(client, "B");

        await click(container, "Record voice message");

        expect(harness.getUserMedia).toHaveBeenCalledTimes(1);
        expect(voiceError(container)).toBe(
            "Already recording a voice note for \u201CA\u201D. Send or cancel it first.",
        );
        expect(harness.latest.state).toBe("recording");
    });

    it("keeps recording with no composer on screen and sends from the indicator on its own", async () => {
        const client = makeClient();
        const sendVoiceNote = jest.spyOn(client, "sendVoiceNote").mockResolvedValue("sent");
        const { container } = await renderComposer(false, client);
        await typeDraft(container, "kept as the draft");
        await startRecording(container);

        await select(client, undefined);
        expect(container.querySelector('textarea[aria-label="Message your agent"]')).toBeNull();
        expect(harness.latest.state).toBe("recording");
        expect(indicatorText(container)).toContain("For A");

        await click(container, "Send voice note");
        await advance(0);

        expect(sendVoiceNote).toHaveBeenCalledTimes(1);
        expect(sendVoiceNote.mock.calls[0][1]).toBe("A");
        expect(sendVoiceNote.mock.calls[0][3]).toBeUndefined();
        await select(client, "A");
        expect(composerTextarea(container).value).toBe("kept as the draft");
    });

    it("keeps a note that didn't send from the indicator for Retry or Discard", async () => {
        const client = makeClient();
        const sendVoiceNote = jest
            .spyOn(client, "sendVoiceNote")
            .mockResolvedValueOnce("persist-failed")
            .mockResolvedValueOnce("sent");
        const { container } = await renderComposer(false, client);
        harness.queue({ finalChunk: "NOTE" });
        await startRecording(container);
        await select(client, undefined);

        await click(container, "Send voice note");
        await advance(0);

        expect(indicatorText(container)).toContain("Voice note didn't send");
        expect(indicatorText(container)).toContain("A: Couldn't save the recording.");
        await act(async () => {
            [...container.querySelectorAll<HTMLButtonElement>(".mj_VoiceNoteIndicator_textAction")]
                .find((candidate) => candidate.textContent === "Retry")
                ?.click();
        });
        await advance(0);

        expect(sendVoiceNote).toHaveBeenCalledTimes(2);
        expect(sendVoiceNote.mock.calls[1][1]).toBe("A");
        expect(sendVoiceNote.mock.calls[1][0].size).toBe("NOTE".length);
        expect(indicatorText(container)).toBeNull();
    });

    it("goes back to the note's conversation from the indicator", async () => {
        const { client, container } = await renderComposer();
        await startRecording(container);
        await select(client, "B");

        await act(async () => container.querySelector<HTMLButtonElement>(".mj_VoiceNoteIndicator_open")?.click());
        await advance(0);

        expect(client.getSnapshot().selectedConversationId).toBe("A");
        expect(container.querySelector(".mj_VoiceRecording")).not.toBeNull();
    });

    it("releases the microphone and drops the note on sign-out", async () => {
        const client = makeClient();
        const sendVoiceNote = jest.spyOn(client, "sendVoiceNote").mockResolvedValue("sent");
        Object.assign(internals(client).database ?? {}, { reset: jest.fn(async () => undefined), close: jest.fn() });
        const { container } = await renderComposer(false, client);
        await startRecording(container);
        await select(client, "B");

        await act(async () => client.logout());
        await advance(3000);

        expect(harness.streams[0].track.stop).toHaveBeenCalled();
        expect(harness.latest.state).toBe("inactive");
        expect(sendVoiceNote).not.toHaveBeenCalled();
        expect(indicatorText(container)).toBeNull();
    });

    it("keeps a note whose microphone went away for Retry or Discard, sending nothing unasked", async () => {
        const client = makeClient();
        const sendVoiceNote = jest.spyOn(client, "sendVoiceNote").mockResolvedValue("sent");
        const { container } = await renderComposer(false, client);
        harness.queue({ finalChunk: "PART" });
        await advance(0);
        const appTimers = jest.getTimerCount();
        const recorder = await startRecording(container);
        await select(client, "B");

        await act(async () => harness.streams[0].track.end());
        await advance(0);

        expect(recorder.state).toBe("inactive");
        expect(harness.streams[0].track.stop).toHaveBeenCalled();
        expect(sendVoiceNote).not.toHaveBeenCalled();
        expect(indicatorText(container)).toContain("A: The microphone stopped before it was sent.");
        // No recorder, tick, cap or watchdog timer left behind.
        expect(jest.getTimerCount()).toBe(appTimers);

        await act(async () => {
            [...container.querySelectorAll<HTMLButtonElement>(".mj_VoiceNoteIndicator_textAction")]
                .find((candidate) => candidate.textContent === "Retry")
                ?.click();
        });
        await advance(0);

        expect(sendVoiceNote).toHaveBeenCalledTimes(1);
        expect(sendVoiceNote.mock.calls[0][1]).toBe("A");
        expect(sendVoiceNote.mock.calls[0][0].size).toBe("PART".length);
    });

    it("keeps a note for Retry when its composer moved on before the recorder finished and the send failed", async () => {
        harness.queue({ autoStopEvents: false, finalChunk: "NOTE" });
        const client = makeClient();
        jest.spyOn(client, "sendVoiceNote").mockResolvedValue("persist-failed");
        const { container } = await renderComposer(false, client);
        const recorder = await startRecording(container);

        await click(container, "Stop and send voice message");
        await select(client, "B");
        await act(async () => recorder.dispatchFinalEvents());
        await advance(0);

        // Not B's composer error, which would offer nothing to retry.
        expect(voiceError(container)).toBeNull();
        expect(indicatorText(container)).toContain("Voice note didn't send");
    });

    it("announces the recording time once a minute, not every second", async () => {
        const { client, container } = await renderComposer();
        await startRecording(container);
        const live = (): string | undefined =>
            [...container.querySelectorAll('[aria-live="polite"]')]
                .map((region) => region.textContent ?? "")
                .find((text) => text.includes("Recording") || text.includes("recording"));

        await advance(5000);
        expect(live()).toBe("Recording");
        await advance(60_000);
        expect(live()).toBe("Recording, 1 minute");

        await select(client, "B");
        expect(live()).toBe("Voice note recording for A, 1 minute");
    });

    it("releases the microphone when the page goes away", async () => {
        const client = makeClient();
        const sendVoiceNote = jest.spyOn(client, "sendVoiceNote").mockResolvedValue("sent");
        const { container } = await renderComposer(false, client);
        await startRecording(container);
        await select(client, "B");

        await act(async () => window.dispatchEvent(new Event("pagehide")));
        await advance(0);

        expect(harness.streams[0].track.stop).toHaveBeenCalledTimes(1);
        expect(harness.latest.state).toBe("inactive");
        expect(sendVoiceNote).not.toHaveBeenCalled();
    });
});
