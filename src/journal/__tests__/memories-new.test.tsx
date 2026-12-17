/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { TextDecoder as NodeTextDecoder, TextEncoder as NodeTextEncoder } from "node:util";

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

import type { MatronJournalClient } from "../client";
import { reloadLooks, setLook } from "../look";
import { DETAIL_MIN, LIST_WIDTH_KEY, MemoriesScreen, type MemoriesScreenProps } from "../new/memories/MemoriesScreen";
import * as model from "../new/memories/model";
import { inScopeTab, placeLabel, scopeTabCounts, visibleSections } from "../new/memories/model";
import { clearMemoryDrafts } from "../tracker/memory-draft";
import { MemoryDetail } from "../tracker/MemoryDetail";
import { TrackerPane } from "../tracker/TrackerPane";
import type { ClientState, DeviceDTO, Memory, RpcReply } from "../types";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NOW = Date.UTC(2026, 0, 15, 12, 0, 0);
const HOUR = 3_600_000;

function memory(over: Partial<Memory> & { name: string }): Memory {
    return {
        id: `me_${over.name}`,
        type: "feedback",
        description: `Rule for ${over.name}`,
        body: "",
        scope: "global",
        origin_convo_id: null,
        origin_device_id: null,
        created_by: "agent",
        updated_by: "user",
        created_at: NOW - 48 * HOUR,
        updated_at: NOW - 2 * HOUR,
        ...over,
    };
}

const MEMORIES: Memory[] = [
    memory({ name: "ask-before-deploy", description: "Ask before any deploy to box-a", scope: "box:box-a" }),
    memory({
        name: "commit-style",
        description: "Write commit messages in the imperative",
        body: "**Why:** history reads as a list of changes.",
    }),
    memory({ name: "coord-digest", type: "project", description: "Send a digest every morning", scope: "coordinator" }),
    memory({ name: "lint-first", description: "Run the linter first", scope: "coordinator,repo:web-app" }),
    memory({ name: "tz", type: "user", description: "Works in UTC", updated_by: "agent" }),
];

let container: HTMLDivElement;
let root: Root;

beforeAll(() => {
    globalThis.TextEncoder = NodeTextEncoder as typeof TextEncoder;
    globalThis.TextDecoder = NodeTextDecoder as typeof TextDecoder;
});

beforeEach(() => {
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
});

afterEach(() => {
    act(() => root.unmount());
    container.remove();
    document.body.innerHTML = "";
    window.localStorage.clear();
    reloadLooks({ fresh: true });
    clearMemoryDrafts();
});

function writer(memories: Memory[] = MEMORIES): MemoriesScreenProps["writer"] & {
    saveMemory: jest.Mock;
    deleteMemory: jest.Mock;
    loadMemories: jest.Mock;
    getSnapshot: jest.Mock;
} {
    return {
        saveMemory: jest.fn().mockResolvedValue(true),
        deleteMemory: jest.fn().mockResolvedValue(true),
        loadMemories: jest.fn().mockResolvedValue(undefined),
        getSnapshot: jest.fn().mockReturnValue({ memories }),
    } as never;
}

function render(props: Partial<MemoriesScreenProps> = {}): MemoriesScreenProps {
    const full: MemoriesScreenProps = {
        memories: MEMORIES,
        now: NOW,
        writer: writer(),
        onOpen: jest.fn(),
        onNew: jest.fn(),
        onClose: jest.fn(),
        onCreated: jest.fn(),
        ...props,
    };
    act(() => root.render(<MemoriesScreen {...full} />));
    return full;
}

const $ = <T extends Element = HTMLElement>(selector: string): T => container.querySelector<T>(selector)!;
const $$ = (selector: string): HTMLElement[] => [...container.querySelectorAll<HTMLElement>(selector)];
const sectionLabels = (): string[] => $$(".mn_MemSection_label").map((el) => el.textContent!);
const rowNames = (): string[] => $$(".mn_MemRow").map((el) => el.getAttribute("data-name")!);

function click(el: Element): void {
    act(() => (el as HTMLElement).click());
}

async function clickAsync(el: Element): Promise<void> {
    await act(async () => (el as HTMLElement).click());
}

function type(el: HTMLInputElement | HTMLTextAreaElement, value: string): void {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    act(() => {
        Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, value);
        el.dispatchEvent(new Event("input", { bubbles: true }));
    });
}

describe("Memories model", () => {
    it("puts a memory for several places under each of their tabs", () => {
        const several = MEMORIES[3];
        expect(inScopeTab(several, "coordinator")).toBe(true);
        expect(inScopeTab(several, "repo")).toBe(true);
        expect(inScopeTab(several, "global")).toBe(false);
        expect(scopeTabCounts(MEMORIES)).toEqual({ all: 5, global: 2, coordinator: 2, repo: 1, box: 1 });
    });

    it("labels places the way the design does", () => {
        expect(placeLabel("global")).toBe("Global");
        expect(placeLabel("coordinator")).toBe("Coordinator");
        expect(placeLabel("repo:web-app")).toBe("Repo: web-app");
        expect(placeLabel("box:box-a")).toBe("Box: box-a");
    });

    it("searches the rule, the name and the notes", () => {
        const names = (query: string): string[] =>
            visibleSections(MEMORIES, "all", "all", query).flatMap((s) => s.memories.map((m) => m.name));
        expect(names("imperative")).toEqual(["commit-style"]);
        expect(names("coord-dig")).toEqual(["coord-digest"]);
        expect(names("list of changes")).toEqual(["commit-style"]);
    });
});

describe("MemoriesScreen list", () => {
    it("shows the rows in scope sections, Global first, with the rule, name, type and age", () => {
        render();
        expect(sectionLabels()).toEqual(["Global", "Coordinator", "Box: box-a", "Coordinator, Repo: web-app"]);
        expect(rowNames()).toEqual(["commit-style", "tz", "coord-digest", "ask-before-deploy", "lint-first"]);
        const row = $('.mn_MemRow[data-name="commit-style"]');
        expect(row.querySelector(".mn_MemRow_title")!.textContent).toBe("Write commit messages in the imperative");
        expect(row.querySelector(".mn_MemRow_name")!.textContent).toBe("commit-style");
        expect(row.querySelector(".mn_MemPill")!.textContent).toBe("How to work");
        expect(row.querySelector(".mn_MemRow_time")!.textContent).toBe("2h ago");
        expect($(".mn_MemHeader_count").textContent).toBe("5");
    });

    it("filters by scope tab (sections by type there), by type, and by search", () => {
        render();
        expect($$(".mn_MemTab").map((tab) => tab.textContent)).toEqual([
            "All5",
            "Global2",
            "Coordinator2",
            "Repo1",
            "Box1",
        ]);
        click($('.mn_MemTab[data-tab="coordinator"]'));
        expect(sectionLabels()).toEqual(["How to work", "Project"]);
        expect(rowNames()).toEqual(["lint-first", "coord-digest"]);
        click($('.mn_MemTab[data-tab="all"]'));
        click($('.mn_MemType[data-type="user"]'));
        expect(rowNames()).toEqual(["tz"]);
        expect($('.mn_MemType[data-type="user"]').getAttribute("aria-pressed")).toBe("true");
        click($('.mn_MemType[data-type="all"]'));
        type($(".mn_MemSearch input"), "nothing like this");
        expect(rowNames()).toEqual([]);
        expect($(".mn_MemEmpty_title").textContent).toBe("No memories match");
    });

    it("searches with the shared search capsule", () => {
        render();
        expect(container.querySelector(".mn_MemSearch .mn_SearchCapsule.mn_SearchCapsule_field")).not.toBeNull();
        expect($(".mn_MemSearch input").getAttribute("aria-label")).toBe("Memories search");
    });

    it("hides the Repo and Box tabs when no memory is for one", () => {
        render({ memories: [MEMORIES[1], MEMORIES[2]] });
        expect($$(".mn_MemTab").map((tab) => tab.getAttribute("data-tab"))).toEqual(["all", "global", "coordinator"]);
    });

    it("opens a memory from its row and a new one from New memory and the bar's plus", () => {
        const props = render();
        click($('.mn_MemRow[data-name="tz"]'));
        expect(props.onOpen).toHaveBeenCalledWith("tz");
        click($(".mn_MemNew"));
        click($('.mn_MemBarCapsule_button[aria-label="New memory"]'));
        expect(props.onNew).toHaveBeenCalledTimes(2);
    });

    it("says when there are no memories, while the list loads, and when a load failed", () => {
        render({ memories: [] });
        expect($(".mn_MemScroll .mn_ScreenEmpty > span").textContent).toBe("No memories yet");
        render({ memories: undefined, listStatus: { title: "Loading…" } });
        expect($(".mn_MemScroll .mn_ScreenEmpty > span").textContent).toBe("Loading…");
        const retry = jest.fn();
        render({ memories: undefined, listStatus: { title: "Couldn't load memories", retry } });
        click($(".mn_ScreenEmpty .mn_MemLink"));
        expect(retry).toHaveBeenCalled();
        render({ notices: [{ text: "Couldn't refresh memories, so they may be out of date.", retry }] });
        expect($(".mn_MemNotice").textContent).toContain("may be out of date");
        expect(rowNames()).toHaveLength(5);
    });

    it("resizes the list, keeps the width for the next load, and resets it on double-click", () => {
        render();
        const divider = $(".mn_MemDivider");
        expect(divider.getAttribute("aria-valuenow")).toBe("435");
        act(() => divider.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true })));
        expect(divider.getAttribute("aria-valuenow")).toBe("419");
        expect(window.localStorage.getItem(LIST_WIDTH_KEY)).toBe("419");
        act(() => root.unmount());
        root = createRoot(container);
        render();
        expect($(".mn_MemDivider").getAttribute("aria-valuenow")).toBe("419");
        act(() => $(".mn_MemDivider").dispatchEvent(new MouseEvent("dblclick", { bubbles: true })));
        expect($(".mn_MemDivider").getAttribute("aria-valuenow")).toBe("435");
        expect(window.localStorage.getItem(LIST_WIDTH_KEY)).toBeNull();
    });
});

describe("MemoriesScreen detail", () => {
    it("shows the open memory beside the list: type and scope, rule, name, notes and facts", () => {
        render({ selectedName: "commit-style" });
        expect($(".mn_Memories").getAttribute("data-has-detail")).toBe("true");
        expect($('.mn_MemRow[data-name="commit-style"]').getAttribute("aria-current")).toBe("true");
        const view = $(".mn_MemView");
        expect([...view.querySelectorAll(".mn_MemView_head .mn_MemPill")].map((el) => el.textContent)).toEqual([
            "How to work",
            "Global",
        ]);
        expect(view.querySelector(".mn_MemView_updated")!.textContent).toBe("Updated 2h ago by you");
        expect(view.querySelector(".mn_MemView_title")!.textContent).toBe("Write commit messages in the imperative");
        expect(view.querySelector(".mn_MemView_name")!.textContent).toBe("commit-style");
        expect(view.querySelector(".mn_MemView_body strong")!.textContent).toBe("Why:");
        expect([...view.querySelectorAll(".mn_MemFacts dt")].map((el) => el.textContent)).toEqual(["Scope", "Created"]);
        expect(view.querySelector(".mn_MemFacts dd")!.textContent).toBe("Global");
    });

    it("renders the same scrollable markdown tables in memory notes", () => {
        const note = memory({ name: "example-note", body: "| Box | Status |\n| --- | --- |\n| devbox1 | Ready |" });
        render({ memories: [note], selectedName: note.name });
        const region = $(".mn_MemView_body .mn_MarkdownTable");
        expect(region.getAttribute("role")).toBe("region");
        expect(region.querySelector("tbody td")?.textContent).toBe("devbox1");
    });

    it("shows the list alone for a name that is no longer there", () => {
        render({ selectedName: "gone" });
        expect($(".mn_Memories").getAttribute("data-has-detail")).toBeNull();
        expect($(".mn_MemDetail .mn_ScreenEmpty").textContent).toBe("Select a memory");
    });

    it("goes back to the list from the bar's back circle", () => {
        const props = render({ selectedName: "tz" });
        click($(".mn_MemBar_back"));
        expect(props.onClose).toHaveBeenCalled();
    });

    it("asks before deleting, and deletes through the client", async () => {
        const w = writer();
        render({ selectedName: "tz", writer: w });
        click($(".mn_MemView_actions .mn_MemButton_danger"));
        expect(document.querySelector(".mn_Sheet_title")!.textContent).toBe("Delete this memory?");
        click(document.querySelector(".mn_Sheet_footer button:first-child")!);
        expect(document.querySelector(".mn_Sheet_confirm")).toBeNull();
        expect(w.deleteMemory).not.toHaveBeenCalled();
        click($('.mn_MemBar_actions [aria-label="Delete"]'));
        await clickAsync(document.querySelector(".mn_Sheet_footer .mn_PillButton_danger")!);
        expect(w.deleteMemory).toHaveBeenCalledWith("tz");
    });

    it("keeps the confirm closed after a failed delete", async () => {
        const w = writer();
        w.deleteMemory.mockResolvedValue(false);
        render({ selectedName: "tz", writer: w });
        click($(".mn_MemView_actions .mn_MemButton_danger"));
        await clickAsync(document.querySelector(".mn_Sheet_footer .mn_PillButton_danger")!);
        expect(document.querySelector(".mn_Sheet_confirm")).toBeNull();
        expect(container.querySelector(".mn_MemView")).not.toBeNull();
    });
});

describe("MemoriesScreen editor", () => {
    it("edits a memory: same write as the current look, no scope when it did not change, then back to the view", async () => {
        const w = writer();
        render({ selectedName: "commit-style", writer: w });
        click($(".mn_MemView_actions .mn_MemButton"));
        const editor = $(".mn_MemEditor");
        expect(editor.querySelector(".mn_MemEditor_title")!.textContent).toBe("commit-style");
        // No name field for an existing memory.
        expect(editor.querySelector(".mn_MemInput_mono")).toBeNull();
        click($('.mn_MemSegment [data-type="reference"]'));
        type($('input[maxlength="200"]'), "Write commit messages in the imperative mood");
        type($(".mn_MemTextarea"), "Short subject.");
        await clickAsync($(".mn_MemSave"));
        expect(w.saveMemory).toHaveBeenCalledWith("commit-style", {
            description: "Write commit messages in the imperative mood",
            body: "Short subject.",
            type: "reference",
        });
        expect(container.querySelector(".mn_MemEditor")).toBeNull();
        expect(container.querySelector(".mn_MemView")).not.toBeNull();
    });

    it("sends the scope when the places change, and refuses no places", async () => {
        const w = writer();
        render({ selectedName: "commit-style", writer: w, initialEditing: true });
        click($('.mn_MemSegment [data-scope="some"]'));
        await clickAsync($(".mn_MemSave"));
        expect($(".mn_MemError").textContent).toBe("Add at least one place, or choose Every session.");
        expect(w.saveMemory).not.toHaveBeenCalled();
        const select = $<HTMLSelectElement>(".mn_MemAddPlace");
        act(() => {
            select.value = "coordinator";
            select.dispatchEvent(new Event("change", { bubbles: true }));
        });
        expect($$(".mn_MemPlace").map((el) => el.getAttribute("data-place"))).toEqual(["coordinator"]);
        act(() => {
            $<HTMLSelectElement>(".mn_MemAddPlace").value = "type:repo";
            $<HTMLSelectElement>(".mn_MemAddPlace").dispatchEvent(new Event("change", { bubbles: true }));
        });
        type($('input[aria-label="Repo name"]'), "web-app");
        await clickAsync($(".mn_MemSave"));
        expect(w.saveMemory).toHaveBeenCalledWith(
            "commit-style",
            expect.objectContaining({ scope: "coordinator,repo:web-app" }),
        );
    });

    it("removes a place", () => {
        render({ selectedName: "lint-first", initialEditing: true });
        expect($$(".mn_MemPlace").map((el) => el.getAttribute("data-place"))).toEqual(["coordinator", "repo:web-app"]);
        click($('.mn_MemPlace_remove[aria-label="Remove Coordinator"]'));
        expect($$(".mn_MemPlace").map((el) => el.getAttribute("data-place"))).toEqual(["repo:web-app"]);
    });

    it("cancels an edit back to the view without saving", () => {
        const w = writer();
        render({ selectedName: "tz", writer: w, initialEditing: true });
        click($(".mn_MemEditor_actions .mn_MemButton_quiet"));
        expect(container.querySelector(".mn_MemView")).not.toBeNull();
        expect(w.saveMemory).not.toHaveBeenCalled();
    });

    it("previews the notes as markdown", () => {
        render({ selectedName: "commit-style", initialEditing: true });
        click($('.mn_MemSegment [data-mode="preview"]'));
        expect($(".mn_MemPreview strong").textContent).toBe("Why:");
    });

    it("creates a new memory, refusing a bad or taken name first", async () => {
        const w = writer();
        const props = render({ selectedName: "", writer: w });
        expect($(".mn_MemEditor_title").textContent).toBe("New memory");
        type($(".mn_MemInput_mono"), "Bad Name");
        type($('input[maxlength="200"]'), "Keep replies short");
        await clickAsync($(".mn_MemSave"));
        expect($(".mn_MemError").textContent).toMatch(/lowercase/);
        type($(".mn_MemInput_mono"), "tz");
        await clickAsync($(".mn_MemSave"));
        expect($(".mn_MemError").textContent).toMatch(/already exists/);
        expect(w.saveMemory).not.toHaveBeenCalled();
        type($(".mn_MemInput_mono"), "short-replies");
        await clickAsync($(".mn_MemSave"));
        expect(w.saveMemory).toHaveBeenCalledWith("short-replies", {
            description: "Keep replies short",
            body: "",
            type: "feedback",
        });
        expect(props.onCreated).toHaveBeenCalledWith("short-replies");
    });

    it("saves on Enter from a single-line field, never from the notes, where Enter is a new line", async () => {
        const w = writer();
        render({ selectedName: "commit-style", writer: w, initialEditing: true });
        const notes = $<HTMLTextAreaElement>(".mn_MemTextarea");
        expect(notes.tagName).toBe("TEXTAREA");
        await act(async () => {
            notes.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
        });
        expect(w.saveMemory).not.toHaveBeenCalled();
        // Enter in a single-line field submits its form (the browser's implicit submission).
        const description = $<HTMLInputElement>('input[maxlength="200"]');
        expect(description.form).toBe($(".mn_MemEditor"));
        await act(async () => description.form!.requestSubmit());
        expect(w.saveMemory).toHaveBeenCalledTimes(1);
    });

    it("leaves the new-memory form from Cancel", () => {
        const props = render({ selectedName: "" });
        click($(".mn_MemEditor_actions .mn_MemButton_quiet"));
        expect(props.onClose).toHaveBeenCalled();
    });
});

describe("Memories in the tracker pane", () => {
    function fakeClient(): MatronJournalClient & {
        loadMemories: jest.Mock;
        deleteMemory: jest.Mock;
        openTrackerMemory: jest.Mock;
        closeTrackerMemory: jest.Mock;
    } {
        return {
            loadMissions: jest.fn().mockResolvedValue(undefined),
            loadInbox: jest.fn().mockResolvedValue(undefined),
            loadMemories: jest.fn().mockResolvedValue(undefined),
            saveMemory: jest.fn().mockResolvedValue(true),
            deleteMemory: jest.fn().mockResolvedValue(true),
            closeTrackerView: jest.fn(),
            openTrackerView: jest.fn(),
            openTrackerMemory: jest.fn(),
            closeTrackerMemory: jest.fn(),
            getSnapshot: jest.fn().mockReturnValue({ memories: MEMORIES, conversations: [] }),
        } as never;
    }

    async function renderPane(client: MatronJournalClient, extra: Partial<ClientState> = {}): Promise<void> {
        const state = {
            agents: [],
            memories: MEMORIES,
            trackerView: { open: true, view: "memories" },
            ...extra,
        } as unknown as ClientState;
        await act(async () => root.render(<TrackerPane client={client} state={state} />));
        // The new screen's module loads on demand: let the import settle.
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 0));
        });
    }

    it("shows the current Memories view by default", async () => {
        await renderPane(fakeClient());
        expect(container.querySelector(".mn_Memories")).toBeNull();
        expect(container.querySelectorAll(".mj_TrackerMemoryRow")).toHaveLength(5);
    });

    it("shows the new Memories when look.memories is new, and back when set to current", async () => {
        setLook("memories", "new");
        const client = fakeClient();
        await renderPane(client);
        expect(container.querySelector(".mn_Memories")).not.toBeNull();
        expect(container.querySelector(".mj_TrackerMemoryRow")).toBeNull();
        expect(container.querySelector(".mj_TrackerPane_body")!.getAttribute("data-look")).toBe("new");
        expect(client.loadMemories).toHaveBeenCalled();
        act(() => setLook("memories", "current"));
        expect(container.querySelector(".mn_Memories")).toBeNull();
        expect(container.querySelectorAll(".mj_TrackerMemoryRow")).toHaveLength(5);
    });

    it("makes the same client calls as the current view", async () => {
        setLook("memories", "new");
        const client = fakeClient();
        await renderPane(client);
        click($('.mn_MemRow[data-name="tz"]'));
        expect(client.openTrackerMemory).toHaveBeenCalledWith("tz");
        click($(".mn_MemNew"));
        expect(client.openTrackerMemory).toHaveBeenCalledWith("");
        await renderPane(client, { trackerView: { open: true, view: "memories", selectedMemoryName: "tz" } } as never);
        click($(".mn_MemBar_back"));
        expect(client.closeTrackerMemory).toHaveBeenCalled();
        click($(".mn_MemView_actions .mn_MemButton_danger"));
        await clickAsync(document.querySelector(".mn_Sheet_footer .mn_PillButton_danger")!);
        expect(client.deleteMemory).toHaveBeenCalledWith("tz");
    });

    it("shows the list's load failure with a retry that reloads memories", async () => {
        setLook("memories", "new");
        const client = fakeClient();
        await renderPane(client, { memories: undefined, memoriesError: "Failed" } as never);
        expect($(".mn_MemScroll .mn_ScreenEmpty > span").textContent).toBe("Couldn't load memories");
        client.loadMemories.mockClear();
        click($(".mn_ScreenEmpty .mn_MemLink"));
        expect(client.loadMemories).toHaveBeenCalled();
    });

    it("keeps the other tracker views in the current look", async () => {
        setLook("memories", "new");
        await renderPane(fakeClient(), {
            inboxItems: [],
            conversations: [],
            trackerView: { open: true, view: "inbox" },
        } as never);
        expect(container.querySelector(".mn_Memories")).toBeNull();
    });
});

describe("unsaved edits", () => {
    function editDescription(value: string): void {
        type($<HTMLInputElement>('input[maxlength="200"]'), value);
    }

    it("asks before a row tap, New memory or Back leaves an editor with unsaved edits", () => {
        const props = render({ selectedName: "commit-style", initialEditing: true });
        click($('.mn_MemRow[data-name="tz"]'));
        // Nothing changed yet: no question.
        expect(props.onOpen).toHaveBeenCalledWith("tz");
        (props.onOpen as jest.Mock).mockClear();
        editDescription("Changed");
        click($('.mn_MemRow[data-name="tz"]'));
        expect(props.onOpen).not.toHaveBeenCalled();
        expect($(".mn_MemConfirm_text").textContent).toBe("Discard changes? Your edits are not saved.");
        expect(document.activeElement).toBe($('[role="alertdialog"]'));
        click($('[data-action="keep-editing"]'));
        expect(container.querySelector('[role="alertdialog"]')).toBeNull();
        click($(".mn_MemNew"));
        expect(props.onNew).not.toHaveBeenCalled();
        click($('[data-action="discard"]'));
        expect(props.onNew).toHaveBeenCalled();
    });

    it("asks before Cancel drops the edits of an open memory", () => {
        render({ selectedName: "commit-style", initialEditing: true });
        editDescription("Changed");
        click($(".mn_MemEditor_actions .mn_MemButton_quiet"));
        expect(container.querySelector(".mn_MemEditor")).not.toBeNull();
        click($('[data-action="discard"]'));
        expect(container.querySelector(".mn_MemView")).not.toBeNull();
    });

    it("keeps the draft of an editor that goes away unasked (history, a look switch), and says so on return", () => {
        render({ selectedName: "commit-style", initialEditing: true });
        editDescription("Half-written rule");
        // The history arrows close the memory: the screen just renders without it.
        render({ selectedName: undefined });
        expect(container.querySelector(".mn_MemEditor")).toBeNull();
        render({ selectedName: "commit-style" });
        expect($<HTMLInputElement>('input[maxlength="200"]').value).toBe("Half-written rule");
        expect($('[data-notice="restored"]').textContent).toContain("Unsaved changes from earlier are back.");
        click($('[data-notice="restored"] .mn_MemLink'));
        expect($<HTMLInputElement>('input[maxlength="200"]').value).toBe("Write commit messages in the imperative");
    });

    it("guards the page's unload only while there are unsaved edits", () => {
        render({ selectedName: "commit-style", initialEditing: true });
        const unload = (): boolean => {
            const event = new Event("beforeunload", { cancelable: true });
            window.dispatchEvent(event);
            return event.defaultPrevented;
        };
        expect(unload()).toBe(false);
        editDescription("Changed");
        expect(unload()).toBe(true);
        editDescription("Write commit messages in the imperative");
        expect(unload()).toBe(false);
    });

    it("keeps the form when the memory is deleted elsewhere, and a save creates it again with its scope", async () => {
        const w = writer();
        render({ selectedName: "lint-first", writer: w, initialEditing: true });
        editDescription("Run the linter first, always");
        const without = MEMORIES.filter((memory) => memory.name !== "lint-first");
        render({ selectedName: "lint-first", writer: w, memories: without });
        expect($('[data-notice="gone"]').textContent).toContain("deleted elsewhere");
        expect($<HTMLInputElement>('input[maxlength="200"]').value).toBe("Run the linter first, always");
        await clickAsync($(".mn_MemSave"));
        expect(w.saveMemory).toHaveBeenCalledWith("lint-first", {
            description: "Run the linter first, always",
            body: "",
            type: "feedback",
            scope: "coordinator,repo:web-app",
        });
    });

    it("leaves a memory deleted elsewhere for the list when it is only being viewed", () => {
        render({ selectedName: "lint-first" });
        render({ selectedName: "lint-first", memories: MEMORIES.filter((memory) => memory.name !== "lint-first") });
        expect($(".mn_MemDetail .mn_ScreenEmpty").textContent).toBe("Select a memory");
    });
});

describe("a save over a newer version", () => {
    it("refetches first, and offers Reload or Overwrite when the memory changed since it was opened", async () => {
        const w = writer();
        const newer = { ...MEMORIES[1], description: "Imperative mood, under 72 characters", updated_at: NOW };
        w.loadMemories.mockImplementation(async () => {
            w.getSnapshot.mockReturnValue({ memories: [MEMORIES[0], newer, ...MEMORIES.slice(2)] });
        });
        render({ selectedName: "commit-style", writer: w, initialEditing: true });
        type($<HTMLInputElement>('input[maxlength="200"]'), "Mine");
        await clickAsync($(".mn_MemSave"));
        expect(w.loadMemories).toHaveBeenCalled();
        expect(w.saveMemory).not.toHaveBeenCalled();
        expect($('[data-notice="conflict"]').textContent).toContain("Changed since you opened it.");
        expect(document.activeElement).toBe($('[data-notice="conflict"]'));
        await clickAsync($('[data-action="overwrite"]'));
        expect(w.saveMemory).toHaveBeenCalledWith("commit-style", expect.objectContaining({ description: "Mine" }));
    });

    it("reloads the newer version into the form", async () => {
        const w = writer();
        const newer = { ...MEMORIES[1], description: "Imperative mood, under 72 characters", updated_at: NOW };
        w.loadMemories.mockImplementation(async () => {
            w.getSnapshot.mockReturnValue({ memories: [newer] });
        });
        render({ selectedName: "commit-style", writer: w, initialEditing: true });
        type($<HTMLInputElement>('input[maxlength="200"]'), "Mine");
        await clickAsync($(".mn_MemSave"));
        click($('[data-action="reload"]'));
        expect($<HTMLInputElement>('input[maxlength="200"]').value).toBe("Imperative mood, under 72 characters");
        expect(container.querySelector('[data-notice="conflict"]')).toBeNull();
        await clickAsync($(".mn_MemSave"));
        expect(w.saveMemory).toHaveBeenCalledTimes(1);
    });
});

describe("the editor's keys and focus", () => {
    it("does not add a typed place on an input method's Enter", () => {
        render({ selectedName: "lint-first", initialEditing: true });
        act(() => {
            const select = $<HTMLSelectElement>(".mn_MemAddPlace");
            select.value = "type:box";
            select.dispatchEvent(new Event("change", { bubbles: true }));
        });
        const input = $<HTMLInputElement>('input[aria-label="Box name"]');
        type(input, "box-b");
        act(() => {
            input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", isComposing: true, bubbles: true }));
        });
        expect($$(".mn_MemPlace").map((el) => el.getAttribute("data-place"))).not.toContain("box:box-b");
        act(() => {
            input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
        });
        expect($$(".mn_MemPlace").map((el) => el.getAttribute("data-place"))).toContain("box:box-b");
    });

    it("does not save while an input method is composing", async () => {
        const w = writer();
        render({ selectedName: "commit-style", writer: w, initialEditing: true });
        const description = $<HTMLInputElement>('input[maxlength="200"]');
        act(() => {
            description.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
        });
        await act(async () => description.form!.requestSubmit());
        expect(w.saveMemory).not.toHaveBeenCalled();
        act(() => {
            description.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
        });
        await act(async () => description.form!.requestSubmit());
        expect(w.saveMemory).toHaveBeenCalledTimes(1);
    });

    it("keeps the fields focusable while a save is in flight, and focuses the error when it fails", async () => {
        const w = writer();
        let finish: (ok: boolean) => void = () => undefined;
        w.saveMemory.mockImplementation(() => new Promise<boolean>((resolve) => (finish = resolve)));
        render({ selectedName: "commit-style", writer: w, initialEditing: true });
        const description = $<HTMLInputElement>('input[maxlength="200"]');
        description.focus();
        await clickAsync($(".mn_MemSave"));
        expect(description.disabled).toBe(false);
        expect(description.readOnly).toBe(true);
        expect(description.getAttribute("aria-disabled")).toBe("true");
        expect($(".mn_MemSave").hasAttribute("disabled")).toBe(false);
        expect(document.activeElement).toBe(description);
        // A second Save while busy is ignored.
        await clickAsync($(".mn_MemSave"));
        expect(w.saveMemory).toHaveBeenCalledTimes(1);
        await act(async () => finish(false));
        expect($(".mn_MemError").textContent).toBe("Couldn't save this memory. Check the connection and try again.");
        expect(document.activeElement).toBe($(".mn_MemError"));
        expect(description.readOnly).toBe(false);
    });

    it("focuses a validation error", async () => {
        render({ selectedName: "", initialEditing: true });
        await clickAsync($(".mn_MemSave"));
        expect(document.activeElement).toBe($(".mn_MemError"));
    });
});

describe("list rendering and the divider", () => {
    it("re-renders a row's age by the minute, not on every render", () => {
        const spy = jest.spyOn(model, "toRow");
        const props = render();
        spy.mockClear();
        act(() => root.render(<MemoriesScreen {...props} now={NOW + 20_000} />));
        expect(spy).not.toHaveBeenCalled();
        act(() => root.render(<MemoriesScreen {...props} now={NOW + 90_000} />));
        expect(spy).toHaveBeenCalledTimes(MEMORIES.length);
        spy.mockRestore();
    });

    it("ends a drag on pointer cancel or a lost capture, keeping the width", () => {
        render();
        const divider = $(".mn_MemDivider");
        for (const end of ["pointercancel", "lostpointercapture"]) {
            act(() => divider.dispatchEvent(new MouseEvent("pointerdown", { clientX: 435, bubbles: true })));
            act(() => divider.dispatchEvent(new MouseEvent("pointermove", { clientX: 400, bubbles: true })));
            act(() => divider.dispatchEvent(new MouseEvent(end, { bubbles: true })));
            const width = divider.getAttribute("aria-valuenow");
            expect(window.localStorage.getItem(LIST_WIDTH_KEY)).toBe(width);
            // Moves after the end do nothing.
            act(() => divider.dispatchEvent(new MouseEvent("pointermove", { clientX: 300, bubbles: true })));
            expect(divider.getAttribute("aria-valuenow")).toBe(width);
        }
    });

    it("clamps a saved list width without forgetting it", () => {
        localStorage.setItem(LIST_WIDTH_KEY, "620");
        let room = 900;
        const width = jest.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => room);
        try {
            render();
            expect($(".mn_MemDivider").getAttribute("aria-valuenow")).toBe("484");
            expect(localStorage.getItem(LIST_WIDTH_KEY)).toBe("620");
            room = 1200;
            act(() => window.dispatchEvent(new Event("resize")));
            expect($(".mn_MemDivider").getAttribute("aria-valuenow")).toBe("620");
        } finally {
            width.mockRestore();
        }
    });

    it("keeps the detail's minimum width: the list grows no wider than the screen less it", () => {
        Object.defineProperty(HTMLElement.prototype, "clientWidth", {
            configurable: true,
            get(this: HTMLElement) {
                return this.classList.contains("mn_Memories") ? 900 : 0;
            },
        });
        try {
            render();
            const divider = $(".mn_MemDivider");
            expect(divider.getAttribute("aria-valuemax")).toBe(String(900 - DETAIL_MIN));
            for (let i = 0; i < 10; i++) {
                act(() => divider.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })));
            }
            expect(divider.getAttribute("aria-valuenow")).toBe(String(900 - DETAIL_MIN));
        } finally {
            // jsdom defines clientWidth on Element; drop the override to fall back to it.
            delete (HTMLElement.prototype as unknown as { clientWidth?: number }).clientWidth;
        }
    });
});

describe("the current look's editor", () => {
    function client(): MatronJournalClient & { saveMemory: jest.Mock; loadMemories: jest.Mock } {
        return {
            saveMemory: jest.fn().mockResolvedValue(true),
            deleteMemory: jest.fn().mockResolvedValue(true),
            loadMemories: jest.fn().mockResolvedValue(undefined),
            openTrackerMemory: jest.fn(),
            getSnapshot: jest.fn().mockReturnValue({ memories: MEMORIES }),
        } as never;
    }

    it("asks before Back drops unsaved edits", () => {
        const onBack = jest.fn();
        act(() => root.render(<MemoryDetail memory={MEMORIES[1]} client={client()} onBack={onBack} />));
        click($(".mj_TrackerDetail_head .mj_TrackerTextButton"));
        expect(onBack).toHaveBeenCalledTimes(1);
        type($<HTMLInputElement>("#mj-memory-description"), "Changed");
        click($(".mj_TrackerDetail_head .mj_TrackerTextButton"));
        expect(onBack).toHaveBeenCalledTimes(1);
        click($('[data-action="discard"]'));
        expect(onBack).toHaveBeenCalledTimes(2);
    });

    it("offers Reload or Overwrite over a newer version", async () => {
        const c = client();
        c.loadMemories.mockImplementation(async () => {
            (c.getSnapshot as jest.Mock).mockReturnValue({ memories: [{ ...MEMORIES[1], updated_at: NOW }] });
        });
        act(() => root.render(<MemoryDetail memory={MEMORIES[1]} client={c} onBack={jest.fn()} />));
        await clickAsync($(".mj_TrackerMemoryForm_save"));
        expect(c.saveMemory).not.toHaveBeenCalled();
        expect($('[data-notice="conflict"]').textContent).toContain("Changed since you opened it.");
        await clickAsync($('[data-action="overwrite"]'));
        expect(c.saveMemory).toHaveBeenCalled();
    });

    it("keeps the editor with a notice when the memory is deleted elsewhere", () => {
        const c = client();
        const state = (memories: Memory[]): ClientState =>
            ({
                agents: [],
                memories,
                trackerView: { open: true, view: "memories", selectedMemoryName: "tz" },
            }) as never;
        act(() => root.render(<TrackerPane client={c} state={state(MEMORIES)} />));
        type($<HTMLInputElement>("#mj-memory-description"), "Works in UTC+1");
        act(() => root.render(<TrackerPane client={c} state={state(MEMORIES.slice(0, 4))} />));
        expect($('[data-notice="gone"]').textContent).toContain("deleted elsewhere");
        expect($<HTMLInputElement>("#mj-memory-description").value).toBe("Works in UTC+1");
    });
});

describe("Box notes", () => {
    const boxTab = () => $$('[role="tab"]').find((tab) => tab.textContent?.startsWith("Box notes"))!;
    const agent = (id: number, name: string, connected = true): DeviceDTO => ({
        device_id: id,
        kind: "agent",
        connected,
        name,
        is_self: false,
    });
    const goodIndex = { ok: true, origin: "agent", result: { claude_md: [], projects: [] } } as const;

    it("waits for the tab, drops a late roster on leave, and loads on the next visit", async () => {
        let deliver!: (devices: DeviceDTO[]) => void;
        const listDevices = jest
            .fn()
            .mockReturnValueOnce(
                new Promise<DeviceDTO[]>((resolve) => {
                    deliver = resolve;
                }),
            )
            .mockResolvedValue([agent(7, "box-a")]);
        const boxMemoryRequest = jest.fn().mockResolvedValue(goodIndex);
        render({ boxNotes: { listDevices, boxMemoryRequest } });
        expect(listDevices).not.toHaveBeenCalled();

        await clickAsync(boxTab());
        expect(listDevices).toHaveBeenCalledTimes(1);
        click($('[data-tab="all"]'));
        await act(async () => deliver([agent(7, "box-a")]));
        expect(boxMemoryRequest).not.toHaveBeenCalled();

        await clickAsync(boxTab());
        expect(boxMemoryRequest).toHaveBeenCalledTimes(1);
        expect(container.textContent).toContain("This box has no Claude Code memories.");
    });

    it("cancels the in-flight box index on leave and ignores its continuation", async () => {
        let deliver!: (reply: RpcReply) => void;
        const boxMemoryRequest = jest.fn().mockReturnValue(
            new Promise<RpcReply>((resolve) => {
                deliver = resolve;
            }),
        );
        render({ boxNotes: { listDevices: async () => [agent(7, "box-a")], boxMemoryRequest } });
        await clickAsync(boxTab());
        const signal = boxMemoryRequest.mock.calls[0][3] as AbortSignal;
        expect(signal.aborted).toBe(false);

        click($('[data-tab="all"]'));
        expect(signal.aborted).toBe(true);
        await act(async () =>
            deliver({
                ...goodIndex,
                result: {
                    ...goodIndex.result,
                    claude_md: [{ path: "/workspace/CLAUDE.md" }],
                    more_claude_md: 1,
                },
            }),
        );
        expect(boxMemoryRequest).toHaveBeenCalledTimes(1);
    });

    it("drops work when the document is hidden and resumes an unfinished visit", async () => {
        let deliver!: (reply: RpcReply) => void;
        const boxMemoryRequest = jest
            .fn()
            .mockReturnValueOnce(
                new Promise<RpcReply>((resolve) => {
                    deliver = resolve;
                }),
            )
            .mockResolvedValue(goodIndex);
        const visibility = jest.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
        try {
            render({ boxNotes: { listDevices: async () => [agent(7, "box-a")], boxMemoryRequest } });
            await clickAsync(boxTab());
            const signal = boxMemoryRequest.mock.calls[0][3] as AbortSignal;
            visibility.mockReturnValue("hidden");
            act(() => document.dispatchEvent(new Event("visibilitychange")));
            expect(signal.aborted).toBe(true);
            await act(async () => deliver(goodIndex));
            expect(boxMemoryRequest).toHaveBeenCalledTimes(1);

            visibility.mockReturnValue("visible");
            await act(async () => document.dispatchEvent(new Event("visibilitychange")));
            expect(boxMemoryRequest).toHaveBeenCalledTimes(2);
            expect(container.textContent).toContain("This box has no Claude Code memories.");
        } finally {
            visibility.mockRestore();
        }
    });

    it("lists sleeping and outdated boxes by name without chips or reads for them", async () => {
        const boxMemoryRequest = jest
            .fn()
            .mockImplementation(async (id: number) =>
                id === 8 ? { ok: false, origin: "agent", code: "unknown_method" } : goodIndex,
            );
        render({
            memories: undefined,
            listStatus: { title: "Couldn't load memories" },
            boxNotes: {
                listDevices: async () => [agent(7, "box-a"), agent(8, "box-b"), agent(9, "box-c", false)],
                boxMemoryRequest,
            },
        });
        await clickAsync(boxTab());
        expect(container.textContent).toContain("On your boxes");
        expect(container.textContent).toContain("Asleep: box-c");
        expect(container.textContent).toContain("Needs a bridge update: box-b");
        expect($$('[aria-label="Box"] button').map((chip) => chip.textContent)).toEqual(["box-a · 0"]);
        expect(boxMemoryRequest.mock.calls.map(([id]) => id)).toEqual([7, 8]);
        expect($(".mn_MemNew")).toBeNull();
    });

    it("shows more rows, searches only the index, and cancels an open body on Back", async () => {
        const files = Array.from({ length: 10 }, (_, i) => ({ file: `note-${i}.md`, title: `Note ${i}` }));
        let deliver!: (reply: RpcReply) => void;
        const boxMemoryRequest = jest
            .fn()
            .mockResolvedValueOnce({
                ...goodIndex,
                result: {
                    claude_md: [],
                    projects: [{ dir: "repo", memory_dir: "/workspace/memory", offset: 0, memories: files }],
                },
            })
            .mockReturnValueOnce(
                new Promise<RpcReply>((resolve) => {
                    deliver = resolve;
                }),
            );
        render({ boxNotes: { listDevices: async () => [agent(7, "box-a")], boxMemoryRequest } });
        await clickAsync(boxTab());
        expect($$(".mn_BoxNotes .mn_MemRow")).toHaveLength(8);
        click($$(".mn_BoxNotes .mn_MemLink").find((button) => button.textContent?.startsWith("Show 2 more"))!);
        expect($$(".mn_BoxNotes .mn_MemRow")).toHaveLength(10);

        type($('input[aria-label="Memories search"]'), "note-9");
        expect($$(".mn_BoxNotes .mn_MemRow")).toHaveLength(1);
        expect(boxMemoryRequest).toHaveBeenCalledTimes(1);
        await clickAsync($(".mn_BoxNotes .mn_MemRow"));
        expect($(".mn_MemDetail").textContent).toContain("/workspace/memory/note-9.md");
        const signal = boxMemoryRequest.mock.calls[1][3] as AbortSignal;
        click($('[aria-label="Back to Memories"]'));
        expect(signal.aborted).toBe(true);
        await act(async () =>
            deliver({
                ok: true,
                origin: "agent",
                result: {
                    path: "/workspace/memory/note-9.md",
                    offset: 0,
                    body: "late",
                    next_offset: 4,
                },
            }),
        );
        expect(boxMemoryRequest).toHaveBeenCalledTimes(2);
        expect($(".mn_BoxNotes .mn_MemRow").textContent).toContain("Note 9");
    });
});
