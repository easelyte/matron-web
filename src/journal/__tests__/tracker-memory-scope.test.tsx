/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { TextDecoder as NodeTextDecoder, TextEncoder as NodeTextEncoder } from "node:util";

import React from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";

import type { MatronJournalClient } from "../client";
import { clearMemoryDrafts } from "../tracker/memory-draft";
import { MemoriesList } from "../tracker/MemoriesList";
import { draftScope, memoryFormError, MemoryDetail } from "../tracker/MemoryDetail";
import {
    isGlobalScope,
    memoryScope,
    scopeError,
    scopeLabel,
    scopeParts,
    scopeSuggestions,
    scopeSummary,
} from "../tracker/memory-scope";
import type { Memory } from "../types";

function memory(over: Partial<Memory> = {}): Memory {
    return {
        id: "me_1",
        name: "avoid-box-b",
        type: "feedback",
        description: "Never start sessions on box-b.",
        body: "",
        origin_convo_id: "c1",
        origin_device_id: 2,
        created_by: "agent",
        updated_by: "agent",
        created_at: Date.now() - 60_000,
        updated_at: Date.now() - 30_000,
        ...over,
    };
}

function fakeClient(): MatronJournalClient {
    return {
        saveMemory: jest.fn().mockResolvedValue(true),
        deleteMemory: jest.fn().mockResolvedValue(true),
        openTrackerMemory: jest.fn(),
        loadMemories: jest.fn().mockResolvedValue(undefined),
        // No list loaded: a save has nothing to check a newer version against.
        getSnapshot: jest.fn().mockReturnValue({ memories: undefined }),
    } as unknown as MatronJournalClient;
}

async function mount(element: React.ReactElement): Promise<HTMLElement> {
    const container = document.createElement("div");
    document.body.append(container);
    await act(async () => {
        createRoot(container).render(element);
    });
    return container;
}

const setValue = (input: HTMLInputElement | HTMLSelectElement, value: string): void => {
    const proto = input instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(input, value);
    input.dispatchEvent(new Event(input instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
};

const click = async (element: Element | null): Promise<void> => {
    await act(async () => (element as HTMLElement).click());
};

const save = (container: HTMLElement): Promise<void> => click(container.querySelector(".mj_TrackerMemoryForm_save"));

const places = (container: HTMLElement): string[] =>
    Array.from(container.querySelectorAll(".mj_TrackerMemoryScope_place")).map((li) => li.getAttribute("data-place")!);

beforeAll(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    globalThis.TextEncoder = NodeTextEncoder as typeof TextEncoder;
    globalThis.TextDecoder = NodeTextDecoder as typeof TextDecoder;
});

afterEach(() => {
    clearMemoryDrafts();
    document.body.innerHTML = "";
});

describe("memory scope rules", () => {
    it("reads an absent or empty scope as every session", () => {
        expect(memoryScope(memory())).toBe("global");
        expect(memoryScope(memory({ scope: "" }))).toBe("global");
        expect(isGlobalScope(undefined)).toBe(true);
        expect(scopeParts("coordinator,repo:web-app")).toEqual(["coordinator", "repo:web-app"]);
    });

    it("says each place in words", () => {
        expect(scopeLabel("global")).toBe("Every session");
        expect(scopeLabel("coordinator")).toBe("Coordinator");
        expect(scopeLabel("repo:web-app")).toBe("repo web-app");
        expect(scopeLabel("box:box-a")).toBe("box box-a");
        expect(scopeSummary("coordinator,box:box-a")).toBe("Coordinator, box box-a");
    });

    it("mirrors the journal's rules", () => {
        expect(scopeError("global")).toBeNull();
        expect(scopeError("coordinator,repo:web-app,box:box-a")).toBeNull();
        expect(scopeError("repo:")).toMatch(/Each place must be/);
        expect(scopeError("repo:has space")).toMatch(/Each place must be/);
        expect(scopeError("team:x")).toMatch(/Each place must be/);
        expect(scopeError(Array.from({ length: 9 }, (_, i) => `box:b${i}`).join(","))).toMatch(/at most 8/);
        expect(scopeError("global,coordinator")).toMatch(/can't be combined/);
        expect(scopeError("box:Box-A,box:box-a")).toMatch(/only once/);
        expect(
            scopeError(
                `repo:${"a".repeat(123)},repo:${"b".repeat(123)},repo:${"c".repeat(123)},repo:${"d".repeat(123)}`,
            ),
        ).toMatch(/512/);
        expect(draftScope(false, ["coordinator"])).toBe("global");
        expect(draftScope(true, [])).toBeNull();
        expect(memoryFormError({ name: "ok", description: "d", body: "", scope: null })).toMatch(/at least one place/);
    });

    it("suggests the user's boxes and the repos and boxes other memories name", () => {
        const suggestions = scopeSuggestions(
            [memory({ scope: "repo:web-app,box:box-c" }), memory({ scope: "repo:API,repo:web-app" })],
            ["box-b", "box-a", "Box-C", "not valid"],
        );
        expect(suggestions.box).toEqual(["box-a", "box-b", "Box-C"]);
        expect(suggestions.repo).toEqual(["API", "web-app"]);
    });
});

describe("Memories list", () => {
    it("shows who each memory is for", async () => {
        const container = await mount(
            <MemoriesList
                memories={[memory(), memory({ id: "me_2", name: "b", scope: "coordinator,repo:web-app" })]}
                onOpenMemory={jest.fn()}
                onNewMemory={jest.fn()}
            />,
        );
        const scopes = Array.from(container.querySelectorAll(".mj_TrackerMemoryRow_scope")).map((s) => s.textContent);
        expect(scopes).toEqual(["Every session", "Coordinator, repo web-app"]);
    });
});

describe("Memory editor: Who it's for", () => {
    it("sends no scope when it is left as it was opened", async () => {
        const client = fakeClient();
        const container = await mount(
            <MemoryDetail memory={memory({ scope: "box:box-a" })} client={client} onBack={jest.fn()} />,
        );
        expect(places(container)).toEqual(["box:box-a"]);
        await save(container);
        expect(client.saveMemory).toHaveBeenCalledWith("avoid-box-b", {
            description: "Never start sessions on box-b.",
            body: "",
            type: "feedback",
        });
    });

    it("adds places from the menu and by typing, and saves the new scope", async () => {
        const client = fakeClient();
        const container = await mount(
            <MemoryDetail
                memory={memory()}
                client={client}
                onBack={jest.fn()}
                suggestions={{ box: ["box-a", "box-b"], repo: ["web-app"] }}
            />,
        );
        expect(container.querySelector(".mj_TrackerMemoryScope_footer")?.textContent).toBe(
            "Every agent session sees this memory.",
        );
        await click(container.querySelector('button[data-scope="some"]'));
        const add = (): HTMLSelectElement => container.querySelector(".mj_TrackerMemoryScope_add")!;
        const offered = Array.from(add().querySelectorAll("option")).map((o) => o.textContent);
        expect(offered).toEqual([
            "Add a place…",
            "The Coordinator",
            "box-a",
            "box-b",
            "Type a box name…",
            "web-app",
            "Type a repo name…",
        ]);
        await act(async () => setValue(add(), "coordinator"));
        await act(async () => setValue(add(), "box:box-b"));
        await act(async () => setValue(add(), "type:repo"));
        const typed = container.querySelector<HTMLInputElement>(".mj_TrackerMemoryScope_typed input")!;
        await act(async () => setValue(typed, "api-server"));
        await click(container.querySelector(".mj_TrackerMemoryScope_typed .mj_TrackerButton"));
        expect(places(container)).toEqual(["coordinator", "box:box-b", "repo:api-server"]);
        // A place already chosen is not offered again.
        expect(Array.from(add().querySelectorAll("option")).map((o) => o.textContent)).not.toContain("box-b");

        await click(container.querySelector('[aria-label="Remove box box-b"]'));
        await save(container);
        expect(client.saveMemory).toHaveBeenCalledWith(
            "avoid-box-b",
            expect.objectContaining({ scope: "coordinator,repo:api-server" }),
        );
    });

    it("saves a name still in the typing field, and refuses a bad one", async () => {
        const client = fakeClient();
        const container = await mount(
            <MemoryDetail memory={memory({ scope: "coordinator" })} client={client} onBack={jest.fn()} />,
        );
        const add = container.querySelector<HTMLSelectElement>(".mj_TrackerMemoryScope_add")!;
        await act(async () => setValue(add, "type:box"));
        const typed = container.querySelector<HTMLInputElement>(".mj_TrackerMemoryScope_typed input")!;
        await act(async () => setValue(typed, "has space"));
        await save(container);
        expect(container.querySelector(".mj_TrackerMemoryForm_error")?.textContent).toMatch(/Each place must be/);
        expect(client.saveMemory).not.toHaveBeenCalled();
        // A comma can't sneak in more places.
        await act(async () => setValue(typed, "box-a,coordinator"));
        await save(container);
        expect(container.querySelector(".mj_TrackerMemoryForm_error")?.textContent).toMatch(/Each place must be/);
        expect(client.saveMemory).not.toHaveBeenCalled();
        await act(async () => setValue(typed, "box-a"));
        await save(container);
        expect(client.saveMemory).toHaveBeenCalledWith(
            "avoid-box-b",
            expect.objectContaining({ scope: "coordinator,box:box-a" }),
        );
    });

    it("refuses Only some sessions with no places", async () => {
        const client = fakeClient();
        const container = await mount(<MemoryDetail memory={memory()} client={client} onBack={jest.fn()} />);
        await click(container.querySelector('button[data-scope="some"]'));
        await save(container);
        expect(container.querySelector(".mj_TrackerMemoryForm_error")?.textContent).toBe(
            "Add at least one place, or choose Every session.",
        );
        expect(client.saveMemory).not.toHaveBeenCalled();
    });

    it("sends global when a memory for some sessions is set back to every session", async () => {
        const client = fakeClient();
        const container = await mount(
            <MemoryDetail memory={memory({ scope: "coordinator" })} client={client} onBack={jest.fn()} />,
        );
        await click(container.querySelector('button[data-scope="every"]'));
        await save(container);
        expect(client.saveMemory).toHaveBeenCalledWith("avoid-box-b", expect.objectContaining({ scope: "global" }));
    });

    it("keeps an agent's scope change that lands while the editor is open", async () => {
        const client = fakeClient();
        const container = document.createElement("div");
        document.body.append(container);
        const root = createRoot(container);
        const render = (scope?: string): Promise<void> =>
            act(async () => {
                root.render(
                    <MemoryDetail key="avoid-box-b" memory={memory({ scope })} client={client} onBack={jest.fn()} />,
                );
            });
        await render();
        // The list refreshes with a scope an agent set; the open editor keeps its own state.
        await render("box:box-a");
        await save(container);
        expect(client.saveMemory).toHaveBeenCalledTimes(1);
        expect((client.saveMemory as jest.Mock).mock.calls[0][1]).not.toHaveProperty("scope");
    });
});
