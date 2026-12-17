/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { boxBody, boxIndex, type BoxNotesSource } from "../new/memories/box-memories-model";

const reply = (result: object) => ({ ok: true, origin: "agent", result }) as const;
const source = () => ({
    listDevices: jest.fn().mockResolvedValue([]),
    boxMemoryRequest: jest.fn<
        ReturnType<BoxNotesSource["boxMemoryRequest"]>,
        Parameters<BoxNotesSource["boxMemoryRequest"]>
    >(),
});

const instruction = { path: "/workspace/.claude/CLAUDE.md" };
const project = (dir: string, offset: number, memories: unknown[], more = 0) => ({
    dir,
    memory_dir: `/workspace/projects/${dir}/memory`,
    offset,
    more,
    memories,
});

it("pages instructions, a dropped project and each project's notes by wire row count", async () => {
    const box = source();
    box.boxMemoryRequest
        .mockResolvedValueOnce(
            reply({
                claude_md: [instruction, null],
                more_claude_md: 1,
                projects: [project("first", 0, [{ file: "note.md" }, null], 1)],
                more_projects: ["second", "second"],
            }),
        )
        .mockResolvedValueOnce(
            reply({
                claude_md_offset: 2,
                claude_md: [instruction, { path: "/workspace/repo/CLAUDE.md", folder: "/workspace/repo" }],
            }),
        )
        .mockResolvedValueOnce(reply({ projects: [project("second", 0, [{ file: "only.md" }])] }))
        .mockResolvedValueOnce(reply({ projects: [project("first", 2, [{ file: "last.md" }])] }));
    const signal = new AbortController().signal;
    expect(await boxIndex(box, 7, signal)).toEqual({
        files: [
            expect.objectContaining({ path: instruction.path, repo: undefined }),
            expect.objectContaining({ path: "/workspace/projects/first/memory/note.md", repo: "first" }),
            expect.objectContaining({ path: "/workspace/repo/CLAUDE.md", repo: "repo" }),
            expect.objectContaining({ path: "/workspace/projects/second/memory/only.md" }),
            expect.objectContaining({ path: "/workspace/projects/first/memory/last.md" }),
        ],
        partial: false,
    });
    expect(box.boxMemoryRequest.mock.calls).toEqual([
        [7, "local_memories", {}, signal],
        [7, "local_memories", { claude_md_offset: 2 }, signal],
        [7, "local_memories", { project: "second", offset: 0 }, signal],
        [7, "local_memories", { project: "first", offset: 2 }, signal],
    ]);
});

it("keeps the first page when a continuation repeats a cursor", async () => {
    const box = source();
    box.boxMemoryRequest
        .mockResolvedValueOnce(
            reply({
                claude_md: [instruction],
                projects: [project("first", 0, [{ file: "note.md" }], 1)],
            }),
        )
        .mockResolvedValue(reply({ projects: [project("first", 0, [{ file: "note.md" }], 1)] }));
    expect(await boxIndex(box, 7, new AbortController().signal)).toMatchObject({
        files: [expect.objectContaining({ path: instruction.path }), expect.objectContaining({ file: "note.md" })],
        partial: true,
    });
    expect(box.boxMemoryRequest).toHaveBeenCalledTimes(2);
});

it("joins UTF-16 body pages and trims frontmatter after joining", async () => {
    const box = source();
    const path = instruction.path;
    const first = "---\ntype: user\n---\n🌿";
    box.boxMemoryRequest
        .mockResolvedValueOnce(reply({ path, offset: 0, body: first, next_offset: first.length }))
        .mockResolvedValueOnce(reply({ path, offset: first.length, body: " notes", next_offset: null }));
    const signal = new AbortController().signal;
    await expect(boxBody(box, 7, path, signal)).resolves.toBe("🌿 notes");
    expect(box.boxMemoryRequest).toHaveBeenLastCalledWith(
        7,
        "local_memory_get",
        { path, offset: first.length },
        signal,
    );
});

it("drops a body page that arrives after cancellation and asks for no continuation", async () => {
    const box = source();
    let deliver!: (value: ReturnType<typeof reply>) => void;
    box.boxMemoryRequest.mockReturnValue(
        new Promise((resolve) => {
            deliver = resolve;
        }),
    );
    const controller = new AbortController();
    const pending = boxBody(box, 7, instruction.path, controller.signal);
    controller.abort();
    deliver(reply({ path: instruction.path, offset: 0, body: "text", next_offset: 4 }));
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(box.boxMemoryRequest).toHaveBeenCalledTimes(1);
});
