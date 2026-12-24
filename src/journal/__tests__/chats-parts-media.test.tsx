/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

import { ChatsLookContext, loadChatsSkin } from "../chats-look";
import { MatronJournalClient } from "../client";
import { SubtaskLine } from "../subtask-link";
import { SubChatPane } from "../subchat-pane";
import { MatronApp } from "../components";
import { reloadLooks, setLook } from "../look";
import { mediaPartsEvents } from "../new/chats/parts-fixtures-media";
import { sidePanelMemory } from "../new/side-panel/side-panel";
import type { ClientState, Conversation } from "../types";

jest.mock("../../../res/matron-logo-simple.svg", () => "matron-logo.svg");

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const parent: Conversation = {
    id: "chat",
    title: "Notes",
    agent_device_id: 7,
    session_state: "running",
    last_seq: 5,
    unread_count: 0,
    snippet: "",
    created_at: 1,
    read_up_to_seq: 5,
};
const child: Conversation = {
    ...parent,
    id: "child",
    title: "Review the notes",
    parent_convo_id: parent.id,
    agent_kind: "codex",
};

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
});

afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    window.localStorage.clear();
    reloadLooks({ fresh: true });
    jest.restoreAllMocks();
});

async function render(newLook: boolean, selected = parent.id): Promise<MatronJournalClient> {
    if (newLook) {
        setLook("chats", "new");
        await loadChatsSkin();
    }
    const client = new MatronJournalClient();
    const events = mediaPartsEvents(1782000000000, selected);
    (client as unknown as { state: ClientState }).state = {
        ...client.getSnapshot(),
        phase: "signed-in",
        session: { serverUrl: "https://example.com", token: "t", deviceId: 1, userId: 2, username: "alice" },
        conversations: [parent, child],
        selectedConversationId: selected,
        agents: [{ device_id: 7, name: "box-a" }],
        events,
        pendingMessages: [],
        connection: "online",
        // Quiet (the default) keeps the helper pills out of the header.
        userSettings: { notices: true, display_mode: "standard" },
    };
    jest.spyOn(client, "mediaUrl").mockResolvedValue("blob:fixture");
    jest.spyOn(client, "conversationEvents").mockResolvedValue(mediaPartsEvents(1782000000000, child.id));
    await act(async () => root.render(<MatronApp client={client} />));
    return client;
}

it("loads media styles only with the Chats skin", () => {
    expect(readFileSync(join(__dirname, "../new/chats/skin.ts"), "utf8")).toContain('import "./media-parts.pcss";');
});

it.each([false, true])("renders the media fixtures and scopes the source sheet (new=%s)", async (newLook) => {
    await render(newLook);
    expect(container.querySelector('.mj_MediaExpired[role="img"]')?.textContent).toContain("Image expired");
    expect(container.querySelector('.mj_File_expired[role="group"]')?.textContent).toContain("notes.pdf");
    const audio = container.querySelector<HTMLAudioElement>('audio[aria-label="Play voice.wav"]')!;
    expect(audio).not.toBeNull();
    expect(audio.controls).toBe(!newLook);
    expect(container.querySelectorAll(".mn_VoicePlayer_wave i")).toHaveLength(newLook ? 22 : 0);
    expect(container.querySelector(".mn_VoicePlayer_play") !== null).toBe(newLook);
    if (newLook) {
        Object.defineProperty(audio, "duration", { value: 65 });
        await act(async () => audio.dispatchEvent(new Event("durationchange")));
        expect(container.querySelector(".mn_VoicePlayer_duration")?.textContent).toBe("1:05");
        const play = jest.spyOn(audio, "play").mockResolvedValue(undefined);
        const pause = jest.spyOn(audio, "pause").mockImplementation(() => undefined);
        const chip = container.querySelector<HTMLButtonElement>(".mn_VoicePlayer_play")!;
        await act(async () => chip.click());
        expect(play).toHaveBeenCalledTimes(1);
        Object.defineProperty(audio, "paused", { value: false });
        await act(async () => audio.dispatchEvent(new Event("play")));
        expect(chip.getAttribute("aria-label")).toBe("Pause voice.wav");
        await act(async () => chip.click());
        expect(pause).toHaveBeenCalledTimes(1);
        await act(async () => audio.dispatchEvent(new Event("pause")));
        expect(chip.getAttribute("aria-label")).toBe("Play voice.wav");
    }
    expect(container.querySelector('button[aria-label="Play recording.wav"]')).not.toBeNull();
    const play = container.querySelector('button[aria-label="Play recording.wav"]')!;
    expect(play).not.toBeNull();
    const paths = [...play.querySelectorAll("path")].map((path) => path.getAttribute("d"));
    if (newLook) expect(paths).toEqual(["M8 5.5l10 6.5-10 6.5z"]);
    else expect(paths).not.toContain("M8 5.5l10 6.5-10 6.5z");

    const row = container.querySelector('[data-event-id="1"]')!;
    await act(async () => row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })));
    expect(
        [...container.querySelectorAll('.mj_EventRowMenu [role="menuitem"]')].map((item) => item.textContent),
    ).toEqual(["View source"]);
    const source = [...container.querySelectorAll<HTMLButtonElement>('.mj_EventRowMenu [role="menuitem"]')].find(
        (button) => button.textContent === "View source",
    )!;
    await act(async () => source.click());
    const sheet = container.querySelector('[role="dialog"][aria-label="Event source"]')!;
    expect(sheet.getAttribute("data-look")).toBe(newLook ? "new" : null);
    expect(sheet.className).toBe(newLook ? "mj_EventSource_scrim mn_Sheet_scrim" : "mj_EventSource_scrim");
    for (const [selector, primitive] of [
        [".mj_EventSource", "mn_Sheet"],
        [".mj_EventSource_header", "mn_Sheet_header"],
        ["h2", "mn_Sheet_title"],
        [".mj_EventSource_close", "mn_Sheet_close"],
        [".mj_EventSource_body", "mn_Sheet_body"],
        [".mj_EventSource_footer", "mn_Sheet_footer"],
    ]) {
        expect(sheet.querySelector(selector)?.classList.contains(primitive)).toBe(newLook);
    }
    expect(document.activeElement?.textContent).toBe("Copy JSON");
});

it.each([false, true])("scopes the sibling subagent pane (new=%s)", async (newLook) => {
    await render(newLook);
    // The new look shows a matched subagent once (its helper card), not also as a Subtask
    // card, so open it from the header's subagent chip there.
    const card = container.querySelector<HTMLButtonElement>(
        newLook
            ? '.mj_SubagentPill[aria-label^="Open subagent Review the notes"]'
            : '.mj_SubtaskCard[aria-label="Open subagent Review the notes, running"]',
    )!;
    await act(async () => card.click());
    const pane = container.querySelector("aside.mj_SubChatPane")!;
    expect(pane.getAttribute("data-look")).toBe(newLook ? "new" : null);
    expect(pane.closest(".mj_ChatView_body")).toBeNull();
    expect(pane.querySelector(".mj_SubChatPane_titleText")?.textContent).toBe(child.title);
    expect(pane.querySelector('[aria-label="Subagent transcript"]')).not.toBeNull();
});

it.each([
    [999, "sheet"],
    [1000, "over"],
    [1099, "over"],
    [1100, "beside"],
] as const)("places the new Helper pane at %ipx in %s mode", async (width, mode) => {
    jest.replaceProperty(window, "innerWidth", width);
    jest.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
        const left = this.classList.contains("mj_ChatView_wrapper") ? 100 : 0;
        return new DOMRect(left, 0, width - left, 800);
    });
    const client = await render(true);
    await act(async () => client.openSubChat(child.id));
    const pane = container.querySelector("aside.mj_SubChatPane")!;
    expect(pane.getAttribute("aria-modal")).toBe(mode === "sheet" ? "true" : null);
    expect(container.querySelector(".mj_ChatView_wrapper")?.hasAttribute("inert")).toBe(mode === "sheet");
    const divider = pane.querySelector('[role="separator"]');
    expect(divider?.getAttribute("aria-valuenow") ?? null).toBe(mode === "sheet" ? null : "380");
    expect(pane.getAttribute("data-mode")).toBe(mode);
});

it.each([false, true])("retains the standalone child header (new=%s)", async (newLook) => {
    await render(newLook, child.id);
    const header = container.querySelector(".mj_SubChatHeader")!;
    expect(header.querySelector(".mj_HeaderSubagentBadge")?.textContent).toBe("subagent");
    expect(header.querySelector(".mj_HeaderParentName")?.textContent).toBe(parent.title);
    expect(header.closest(".mj_ChatView_body")?.getAttribute("data-look")).toBe(newLook ? "new" : null);
});

it("keeps the subagent width for its chat between 320 and 520, clamps for the chat room, and resets", async () => {
    const kept = (): number | undefined => sidePanelMemory.get(parent.id)?.width;
    const client = new MatronJournalClient();
    jest.spyOn(client, "conversationEvents").mockResolvedValue([]);
    const pane = async (room: number) =>
        act(async () =>
            root.render(
                <SubChatPane
                    client={client}
                    conversations={[parent, child]}
                    parentId={parent.id}
                    childId={child.id}
                    area={{ left: 0, top: 0, bottom: 800, width: room, room }}
                    transcript={() => []}
                />,
            ),
        );
    const divider = () => container.querySelector(".mj_SubChatPane_resizer")!;
    await pane(1200);
    expect(divider().getAttribute("aria-valuenow")).toBe("380");
    await act(async () => divider().dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true })));
    expect(divider().getAttribute("aria-valuenow")).toBe("520");
    expect(kept()).toBe(520);
    await act(async () => root.unmount());
    root = createRoot(container);
    await pane(900);
    expect(divider().getAttribute("aria-valuenow")).toBe("480");
    expect(kept()).toBe(520);
    await pane(1200);
    expect(divider().getAttribute("aria-valuenow")).toBe("520");
    await act(async () => divider().dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true })));
    expect(divider().getAttribute("aria-valuenow")).toBe("320");
    await act(async () => divider().dispatchEvent(new MouseEvent("dblclick", { bubbles: true })));
    expect(divider().getAttribute("aria-valuenow")).toBe("380");
    expect(kept()).toBe(380);
});

it("marks a standalone subtask link with the child's backend and status", async () => {
    const client = new MatronJournalClient();
    const skin = await loadChatsSkin();
    jest.spyOn(client, "getSnapshot").mockReturnValue({ ...client.getSnapshot(), conversations: [parent, child] });
    await act(async () =>
        root.render(
            <ChatsLookContext.Provider value={skin}>
                <SubtaskLine client={client} convoId={parent.id} description={child.title}>
                    Task
                </SubtaskLine>
            </ChatsLookContext.Provider>,
        ),
    );
    expect(container.querySelector('.mj_SubtaskCard [data-provider="openai"] .mn_HelperGlyph_running')).not.toBeNull();
    expect(container.querySelector(".mj_SubtaskCard_spinner")).toBeNull();
});

it("draws the new strip as semantic chips and switches the read-only pane", async () => {
    const client = await render(true);
    const chip = container.querySelector<HTMLButtonElement>(".mj_SubagentPill")!;
    expect(chip.querySelector(".mn_HelperGlyph_running")).not.toBeNull();
    expect(chip.querySelector('[data-provider="openai"] .mn_HelperGlyph_running')).not.toBeNull();
    expect(container.querySelector('.mj_SubagentCard [data-provider="openai"] .mn_HelperGlyph_running')).not.toBeNull();
    expect(chip.getAttribute("aria-label")).toMatch(/running/i);
    expect(chip.querySelector(".mj_SessionTag")).toBeNull();
    expect(container.querySelector(".mj_SubagentStripLabel")?.textContent).toBe("Sub-agents");
    await act(async () => chip.click());
    expect(container.querySelector(".mj_SubChatPane_state")?.textContent).toContain("Read-only");
    expect(
        container.querySelector('.mj_SubChatPane_title [data-provider="openai"] .mn_HelperGlyph_running'),
    ).not.toBeNull();
    expect(container.querySelector(".mn_HelperSwitch button")?.getAttribute("aria-current")).toBe("true");
    expect(container.querySelector(".mn_HelperSwitch button")?.getAttribute("aria-label")).toMatch(/running/i);
    expect(container.querySelector('.mn_HelperSwitch [data-provider="openai"] .mn_HelperGlyph_running')).not.toBeNull();
    await act(async () => container.querySelector<HTMLButtonElement>(".mj_SubChatPane_close")!.click());
    expect(client.getSnapshot().subChatPane).toBeUndefined();
});

it("counts completed and failed children in the new sidebar icon", async () => {
    const client = await render(true);
    const conversations = [
        parent,
        child,
        {
            ...child,
            id: "done",
            title: "Done helper",
            session_state: "done",
            session_outcome: "completed",
            unread_count: 2,
        },
        { ...child, id: "failed", title: "Failed helper", session_state: "done", session_outcome: "failed" },
    ];
    await act(async () => {
        (client as unknown as { patch: (update: Partial<ClientState>) => void }).patch({
            conversations,
            collapsedSubagentParentIds: new Set([parent.id]),
        });
    });
    const control = container.querySelector<HTMLButtonElement>(".mn_ChatRow_subs_button")!;
    expect(control.textContent).toBe("3");
    expect(control.getAttribute("aria-label")).toBe("3 subagents, 1 running");
    expect(container.querySelectorAll(".mn_ChatRow_unreadCount")).toHaveLength(1);
    expect(container.querySelector(".mn_ChatRow_unreadCount")?.textContent).toBe("2");
    const select = jest.spyOn(client, "selectConversation");
    expect(container.querySelectorAll(".mj_ConversationListItem_sub")).toHaveLength(0);
    await act(async () => control.click());
    expect(select).toHaveBeenCalledTimes(1);
    expect(client.getSnapshot().subChatPane?.childId).toBe(child.id);
});

it("marks background activity only while the bridge lease lasts", async () => {
    const client = await render(true);
    const dot = (): Element => container.querySelector(".mn_ChatRow .mn_ChatRow_state")!;
    const show = async (conversations: Conversation[]): Promise<void> => {
        await act(async () => {
            (client as unknown as { patch: (update: Partial<ClientState>) => void }).patch({
                conversations,
                collapsedSubagentParentIds: new Set([parent.id]),
            });
        });
    };
    // A child row stuck at running (it never got its last status) is not evidence on its own.
    await show([{ ...parent, session_state: "waiting" }, child]);
    expect(dot().classList.contains("mn_ChatRow_state_running")).toBe(false);
    // The bridge's lease covers background subagents: with it, the background dot.
    await show([{ ...parent, session_state: "waiting", background_until: Date.now() + 60_000 }, child]);
    expect(dot().classList.contains("mn_ChatRow_state_running")).toBe(false);
    expect(dot().classList.contains("mn_ChatRow_state_background")).toBe(true);
    // A running turn has its own dot.
    await show([parent, child]);
    expect(dot().classList.contains("mn_ChatRow_state_running")).toBe(true);
    expect(dot().classList.contains("mn_ChatRow_state_background")).toBe(false);
});

it("switches sibling transcripts and shows only reported context and model", async () => {
    const client = await render(true);
    const sibling = {
        ...child,
        id: "sibling",
        title: "Test helper",
        session_state: "done",
        session_outcome: "completed",
        last_ts: 32001,
    };
    jest.spyOn(client, "cachedSessionStatus").mockImplementation((id) =>
        id === sibling.id
            ? { model: "claude-sonnet-4", context: { tokens: 42000, window: 200000, pct: 21 } }
            : undefined,
    );
    await act(async () => {
        (client as unknown as { patch: (update: Partial<ClientState>) => void }).patch({
            conversations: [parent, child, sibling],
        });
        client.openSubChat(child.id);
    });
    expect(container.querySelector(".mn_HelperContext")).toBeNull();
    const switcher = container.querySelector<HTMLButtonElement>(
        '.mn_HelperSwitch button[aria-label="Test helper, Done"]',
    )!;
    await act(async () => switcher.click());
    expect(container.querySelector(".mj_SubChatPane_titleText")?.textContent).toBe("Test helper");
    expect(container.querySelector(".mj_SubChatPane_state")?.textContent).toContain("Sonnet · Done · 32s");
    expect(container.querySelector(".mn_HelperContext")?.textContent).toContain("42k/200k · 21%");
    expect(switcher.getAttribute("aria-current")).toBe("true");
});
