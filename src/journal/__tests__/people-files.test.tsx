/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { act } from "react";
import { createRoot } from "react-dom/client";
import { JournalApi } from "../api";
import { MatronApp } from "../components";
import { MatronJournalClient } from "../client";
import { loadChatsSkin } from "../chats-look";
import { setAllLooks } from "../look";
import { buildMediaCorpus } from "../media-viewer";
import { boxWritesTo, carriedFiles, sendPeopleVoice } from "../people-send";
import type { ClientState, Conversation, JournalEvent, PendingMessage, PeopleChat } from "../types";

jest.mock("../../../res/matron-logo-simple.svg", () => "matron-logo.svg");
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const now = Date.now();
const chat: PeopleChat = {
    id: "pr_test",
    convo_id: "chat",
    state: "open",
    role: "starter",
    updated_at: 1,
    people: [
        { name: "Sam", me: true },
        { name: "Priya", me: false },
    ],
    agents: [
        {
            ref: "pa_mine",
            name: "Claude",
            label: "Your agent",
            mine: true,
            state: "active",
            session: { convo_id: null, state: "none", kind: "claude" },
        },
    ],
};
const row = {
    id: "chat",
    title: "Priya",
    unread_count: 0,
    snippet: "",
    session_state: "done",
    created_at: 1,
    last_seq: 1,
    read_up_to_seq: 1,
    chat_kind: "people",
    people_chat: chat,
} as Conversation;
const list = {
    id: "cf_1",
    blob_ref: "blob_1",
    name: "price\u202e-list.pdf",
    mime: "application/pdf",
    size: 210_000,
};
const event = (seq: number, sender: string, body: string, payload: JournalEvent["payload"] = {}): JournalEvent =>
    ({ seq, ts: now + seq, convo_id: "chat", type: "text", sender, payload: { body, ...payload } }) as JournalEvent;

let close: (() => Promise<void>) | undefined;
beforeAll(async () => void (await loadChatsSkin()));
beforeEach(() => {
    setAllLooks("new");
    AbortSignal.timeout ??= () => new AbortController().signal;
    File.prototype.arrayBuffer ??= async () => new ArrayBuffer(4);
});
afterEach(async () => {
    await close?.();
    close = undefined;
    setAllLooks("current");
    localStorage.clear();
    jest.restoreAllMocks();
});

async function open(events: JournalEvent[], overrides: Partial<ClientState> = {}) {
    const node = document.createElement("div");
    document.body.append(node);
    const root = createRoot(node);
    const client = new MatronJournalClient();
    const internal = client as unknown as { state: ClientState; patch(patch: Partial<ClientState>): void };
    jest.spyOn(client, "canReadTimeline", "get").mockReturnValue(true);
    jest.spyOn(client, "mediaUrl").mockReturnValue(new Promise(() => undefined));
    internal.state = {
        ...client.getSnapshot(),
        phase: "signed-in",
        connection: "online",
        peopleChatEnabled: true,
        peopleChatTo: true,
        features: { people_chat_session: 1 },
        conversations: [row],
        selectedConversationId: row.id,
        session: { serverUrl: "https://work.test", token: "test", username: "Sam", userId: 1, deviceId: 1 },
        events,
        ...overrides,
    };
    Object.assign(client, { api: new JournalApi("https://work.test", "test") });
    jest.spyOn(JournalApi.prototype, "request").mockResolvedValue({
        body: new TextEncoder().encode('{"docs":[],"incomplete":false}'),
    } as never);
    let count = 0;
    const upload = jest
        .spyOn(JournalApi.prototype, "uploadMedia")
        .mockImplementation(async () => ({ media_id: `up_${++count}` }) as never);
    const send = jest.spyOn(client, "sendMessage").mockResolvedValue(true);
    const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 30)));
    await act(async () => root.render(<MatronApp client={client} />));
    await settle();
    close = async () => {
        await act(async () => root.unmount());
        node.remove();
    };
    return {
        node,
        client,
        upload,
        send,
        settle,
        timeline: () => node.querySelector(".mj_ChatView_timeline")?.textContent ?? "",
        stage: (...files: File[]) => act(async () => client.stageFiles(files)),
        press: async (name: string) => {
            const found = [...document.querySelectorAll<HTMLButtonElement>("button")].find(
                (item) => (item.getAttribute("aria-label") ?? item.textContent) === name,
            );
            if (!found) throw new Error(`Missing button: ${name}`);
            await act(async () => found.click());
            await settle();
        },
    };
}

test("a file under a message is the card any chat has, without hidden characters in its name", async () => {
    const view = await open([
        event(1, "agent:chat", "Here is the price list.", { agent_ref: "pa_mine", to: "own", files: [list] }),
    ]);
    const card = view.node.querySelector(".mn_FileCard")!;
    expect(card.querySelector("b")?.textContent).toBe("price-list.pdf");
    expect(card.textContent).toContain("210 KB");
    const rows = [...view.node.querySelectorAll(".mj_PeopleMessage")];
    expect(rows).toHaveLength(2);
    expect(rows[1].contains(card)).toBe(true);
    expect(view.timeline()).toContain("Here is the price list.");
});

test("a message of files alone shows no words of the journal's, and the viewer knows its files", async () => {
    const picture = { id: "cf_2", blob_ref: "blob_2", name: "cover.png", mime: "image/png", width: 800, height: 600 };
    const sent = event(1, "user:Sam", "Sent a file.", { auto_body: true, to: "peer", files: [list, picture] });
    const view = await open([sent]);
    expect(view.timeline()).not.toContain("Sent a file.");
    expect(view.node.querySelectorAll(".mj_PeopleMessage")).toHaveLength(2);
    expect(buildMediaCorpus(carriedFiles(sent), true)).toMatchObject([
        { mediaId: "blob_1", kind: "pdf" },
        { mediaId: "blob_2", isImageEvent: true, dims: { width: 800, height: 600 } },
    ]);
});

test("files wait in the box and leave as one message once all are uploaded", async () => {
    const view = await open([]);
    await view.stage(new File(["one"], "one.txt", { type: "text/plain" }), new File(["two"], "two.txt"));
    expect(view.node.querySelector(".mj_Composer")?.textContent).toContain("Priya can open this too.");
    view.upload.mockResolvedValueOnce({ media_id: "up_a" } as never).mockRejectedValueOnce(new Error("offline"));
    await view.press("Send message");
    expect(view.send).not.toHaveBeenCalled();
    expect(view.node.querySelector(".mj_AttachmentTray_status")?.textContent).toContain("Couldn't upload it.");
    await view.press("Send message");
    // The first one was up already.
    expect(view.upload).toHaveBeenCalledTimes(3);
    expect(view.send).toHaveBeenCalledTimes(1);
    expect(view.send).toHaveBeenCalledWith("", "chat", [], "own", undefined, [
        { blob_ref: "up_a", name: "one.txt" },
        { blob_ref: "up_1", name: "two.txt" },
    ]);
    expect(view.node.querySelector(".mj_AttachmentTray")).toBeNull();
    await view.press("Talk to Priya");
    await view.stage(new File(["one"], "one.txt"));
    expect(view.node.querySelector(".mj_Composer")?.textContent).not.toContain("can open this too");
});

const away = (state: Partial<PeopleChat> = {}): Partial<ClientState> => ({
    conversations: [
        {
            ...row,
            people_chat: {
                ...chat,
                people: [chat.people[0], { name: "Priya", address: "priya@home.example", me: false }],
                ...state,
            },
        },
    ],
});

test("where files don't reach the other person the box and the message say so", async () => {
    const view = await open(
        [
            event(1, "user:Sam", "Our prices", { to: "own", files: [list] }),
            event(2, "agent:chat", "Here they are.", { agent_ref: "pa_mine", to: "own", files: [list] }),
            event(3, "user:Sam", "thanks", { to: "peer" }),
        ],
        away(),
    );
    const said = [...view.node.querySelectorAll(".mj_PeopleMessage .mj_SendingLabel")].map((note) => note.textContent);
    expect(said).toEqual(["Priya got the name, not the file", "Priya got the name, not the file", "To Priya"]);
    await view.stage(new File(["one"], "one.txt"));
    const box = view.node.querySelector(".mj_Composer")!;
    expect(box.textContent).toContain("Priya gets the name, not the file.");
    await view.press("Talk to Priya");
    expect(box.textContent).toContain("Priya gets the name, not the file.");
});

const voice = { id: "cf_3", blob_ref: "blob_3", name: "voice-note.webm", mime: "audio/webm", size: 900 };

test("a voice note shows its words once, also where the recording itself can't be opened", async () => {
    jest.spyOn(JournalApi.prototype, "mediaTranscript").mockResolvedValue({
        status: "done",
        transcript: "Move it  to June.",
    } as never);
    const mine = event(1, "user:Sam", "Move it to June.", { to: "peer", files: [voice] });
    const line = "voice-note.webm is ready. Your Matron can't open files here yet.";
    const theirs = event(2, "person:Priya", `June is fine.\n${line}`, { via: "user", to: "peer" });
    const view = await open([mine, theirs, event(3, "person:Priya", line, { via: "user", to: "peer" })], away());
    expect(view.node.querySelector(".mj_VoiceNoteTranscript")?.textContent).toBe("Move it to June.");
    expect(view.timeline().match(/Move it to June\./g)).toHaveLength(1);
    expect(view.timeline()).not.toMatch(/got the name|no words/);
    const texts = [...view.node.querySelectorAll('[data-self="false"] .mj_Markdown')].map((text) => text.textContent);
    expect(texts).toEqual(["June is fine.", line]);
});

test.each([
    ["when they weren't there in time", { status: "done", transcript: "Move it to June." }, { to: "peer" }],
    ["when there are none", { status: "failed" }, { to: "peer" }],
])("a voice note that went without its words says so: %s", async (_when, heard, payload) => {
    jest.spyOn(JournalApi.prototype, "mediaTranscript").mockResolvedValue(heard as never);
    const typed = event(1, "user:Sam", "Listen to this", { ...payload, files: [voice] });
    const view = await open([typed, event(2, "user:Sam", "ok", { to: "peer" })], away());
    expect(view.timeline()).toContain("Priya gets no words for the voice note");
    const text = view.node.querySelector('[data-self="true"] .mj_Markdown');
    expect(text?.textContent).toBe("Listen to this");
    await close?.();
    // On the same server Priya hears it.
    const near = await open([typed]);
    expect(near.timeline()).not.toContain("gets no words");
    expect(near.timeline()).toContain("Listen to this");
    await close?.();
    const silent = await open(
        [event(1, "user:Sam", "Sent a file.", { to: "peer", auto_body: true, files: [voice] })],
        away(),
    );
    expect(silent.timeline()).toContain("Priya gets no words for the voice note");
});

const recipient = (node: HTMLElement) => node.querySelector(".mj_PeopleRecipient [role=status]")?.textContent;

test("after a file or a voice note to the other person the box is the agent's again", async () => {
    const view = await open([]);
    await view.press("Talk to Priya");
    await view.stage(new File(["one"], "one.txt"));
    expect(recipient(view.node)).toBe("To Priya");
    await view.press("Send message");
    expect(view.send).toHaveBeenLastCalledWith("", "chat", [], "peer", undefined, expect.anything());
    expect(recipient(view.node)).toBe("To Claude");
    await view.press("Talk to Priya");
    jest.spyOn(JournalApi.prototype, "mediaTranscript").mockResolvedValue({
        status: "done",
        transcript: "Hi",
    } as never);
    const blob = new Blob(["sound"], { type: "audio/webm" });
    view.send.mockResolvedValueOnce(false);
    await act(async () => void (await sendPeopleVoice(view.client, blob, "chat")));
    expect(recipient(view.node)).toBe("To Priya");
    await act(async () => void (await sendPeopleVoice(view.client, blob, "chat")));
    expect(recipient(view.node)).toBe("To Claude");
});

test("more than ten files stay in the box", async () => {
    const view = await open([]);
    await view.stage(...Array.from({ length: 11 }, (_, index) => new File(["x"], `${index}.txt`)));
    await view.press("Send message");
    expect(view.node.querySelector(".mj_Composer")?.textContent).toContain("A message can have at most 10 files.");
    expect(view.upload).not.toHaveBeenCalled();
});

test("a chat without the agent's session takes no files", async () => {
    const view = await open([], { features: {} });
    await view.stage(new File(["one"], "one.txt"));
    expect(view.client.getSnapshot().composerAttachments).toEqual({});
    expect(view.node.querySelector(".mj_ComposerMic")).toBeNull();
    expect(view.node.querySelector(".mj_ComposerAttach")).toBeNull();
});

test.each([
    ["with its words", { status: "done", transcript: " Move it to June. " }, "Note:\n\nMove it to June."],
    ["without them when they don't come", { status: "pending" }, "Note:"],
])("a voice note goes out %s", async (_what, heard, body) => {
    const view = await open([]);
    const wait = jest.spyOn(JournalApi.prototype, "mediaTranscript").mockResolvedValue(heard as never);
    boxWritesTo("chat", "peer");
    const blob = new Blob(["sound"], { type: "audio/webm" });
    await expect(sendPeopleVoice(view.client, blob, "chat", "Note:")).resolves.toBe("sent");
    expect(wait).toHaveBeenCalledWith("up_1", 30);
    expect(view.send).toHaveBeenCalledWith(body, "chat", undefined, "peer", undefined, [
        { blob_ref: "up_1", name: "voice-note.webm" },
    ]);
});

test("the files go with the message to the journal", async () => {
    const client = new MatronJournalClient();
    const sent = jest.fn().mockReturnValue(true);
    const internal = client as unknown as {
        state: ClientState;
        connection: unknown;
        sendPendingMessage(message: PendingMessage): boolean;
    };
    internal.state = { ...client.getSnapshot(), conversations: [row], peopleChatEnabled: true, peopleChatTo: true };
    internal.connection = { send: sent };
    const files = [{ blob_ref: "up_1", name: "one.txt" }];
    internal.sendPendingMessage({ localId: "l1", convoId: "chat", body: "", createdAt: 1, to: "own", files });
    expect(sent).toHaveBeenCalledWith(
        expect.objectContaining({ type: "text", payload: expect.objectContaining({ files }) }),
    );
    internal.connection = undefined;
});
