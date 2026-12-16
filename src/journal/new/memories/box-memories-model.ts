/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import type { DeviceDTO, RpcReply } from "../../types";

export interface BoxNotesSource {
    listDevices(): Promise<DeviceDTO[]>;
    boxMemoryRequest(
        box: number,
        method: "local_memories" | "local_memory_get",
        params: object,
        signal: AbortSignal,
    ): Promise<RpcReply>;
}

export interface BoxFile {
    path: string;
    file: string;
    title: string;
    summary?: string;
    type?: string;
    mtime?: number;
    repo?: string;
    instructions: boolean;
}

export type BoxIndex = { files: BoxFile[]; partial: boolean } | { error: string };

type Fields = Record<string, unknown>;
const fields = (value: unknown): Fields | undefined =>
    value && typeof value === "object" && !Array.isArray(value) ? (value as Fields) : undefined;
const rows = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const str = (value: unknown): string | undefined => (typeof value === "string" && value ? value : undefined);
const basename = (path: string): string => path.split("/").filter(Boolean).at(-1) ?? path;
const count = (value: unknown): number => (Number.isSafeInteger(value) && Number(value) > 0 ? Number(value) : 0);

async function ask(
    source: BoxNotesSource,
    box: number,
    method: "local_memories" | "local_memory_get",
    params: object,
    signal: AbortSignal,
): Promise<Fields> {
    signal.throwIfAborted();
    if (document.visibilityState === "hidden") throw new Error("aborted");
    const result = await source.boxMemoryRequest(box, method, params, signal);
    signal.throwIfAborted();
    if (!result.ok) throw new Error(result.code);
    const page = fields(result.result);
    if (!page) throw new Error("malformed");
    return page;
}

export async function boxIndex(source: BoxNotesSource, box: number, signal: AbortSignal): Promise<BoxIndex> {
    const files = new Map<string, BoxFile>();
    const projects = new Map<string, number>();
    const record = (file: BoxFile, row: Fields): void => {
        if (!files.has(file.path))
            files.set(file.path, {
                ...file,
                mtime: count(row.mtime) <= 8.64e15 ? count(row.mtime) || undefined : undefined,
            });
    };
    const addInstructions = (page: Fields): number => {
        const entries = rows(page.claude_md);
        for (const raw of entries) {
            const row = fields(raw);
            const path = str(row?.path);
            if (!row || !path?.startsWith("/")) continue;
            const folder = str(row.folder);
            record(
                {
                    path,
                    file: "CLAUDE.md",
                    title: folder ? "Repo instructions" : "Box instructions",
                    repo: folder && basename(folder),
                    instructions: true,
                },
                row,
            );
        }
        // Wire cursors count rows even when an individual row is unusable.
        return entries.length;
    };
    const addProject = (raw: unknown, offset: number, expected?: string): boolean => {
        const project = fields(raw);
        const dir = str(project?.dir);
        const folder = str(project?.path);
        const memoryDir = str(project?.memory_dir);
        if (!project || !dir || !memoryDir?.startsWith("/") || (expected && dir !== expected)) return false;
        if (project.offset !== offset) return false;
        const entries = rows(project.memories);
        for (const raw of entries) {
            const row = fields(raw);
            const file = str(row?.file);
            if (!row || !file?.endsWith(".md") || file.includes("/")) continue;
            record(
                {
                    file,
                    path: `${memoryDir}/${file}`,
                    title: str(row.title) ?? str(row.name) ?? file,
                    summary: str(row.hook) ?? str(row.description),
                    type: str(row.type),
                    repo: folder ? basename(folder) : dir,
                    instructions: false,
                },
                row,
            );
        }
        const more = count(project.more);
        if (more && !entries.length) return false;
        projects.set(dir, more ? offset + entries.length : -1);
        return true;
    };
    let remaining = 60;
    const page = (params: object): Promise<Fields> => {
        if (!remaining--) throw new Error("page_limit");
        return ask(source, box, "local_memories", params, signal);
    };
    let first: Fields;
    try {
        first = await page({});
        if (!Array.isArray(first.claude_md) || !Array.isArray(first.projects)) throw new Error("malformed");
    } catch (error) {
        return { error: (error as Error).message };
    }

    let partial = false;
    let offset = addInstructions(first);
    for (const project of rows(first.projects)) addProject(project, 0);
    try {
        let more = count(first.more_claude_md);
        while (more) {
            if (!offset) throw new Error("stalled");
            const next = await page({ claude_md_offset: offset });
            if (next.claude_md_offset !== offset) throw new Error("stalled");
            const length = addInstructions(next);
            if (!length) throw new Error("stalled");
            offset += length;
            more = count(next.more_claude_md);
        }
    } catch {
        partial = true;
    }
    const projectPage = async (dir: string, offset: number): Promise<void> => {
        const next = await page({ project: dir, offset });
        if (!addProject(rows(next.projects)[0], offset, dir)) throw new Error("stalled");
    };
    for (const dir of new Set(rows(first.more_projects))) {
        if (typeof dir !== "string" || !dir || projects.has(dir)) continue;
        if (signal.aborted || remaining <= 0) {
            partial = true;
            break;
        }
        try {
            await projectPage(dir, 0);
        } catch {
            partial = true;
        }
    }
    for (const [dir, start] of projects) {
        let offset = start;
        if (offset < 0) continue;
        if (signal.aborted || remaining <= 0) {
            partial = true;
            break;
        }
        try {
            while (offset >= 0) {
                await projectPage(dir, offset);
                offset = projects.get(dir)!;
            }
        } catch {
            partial = true;
        }
    }
    return { files: [...files.values()], partial };
}

export async function boxBody(source: BoxNotesSource, box: number, path: string, signal: AbortSignal): Promise<string> {
    let offset = 0;
    let body = "";
    for (let i = 0; i < 80; i++) {
        const page = await ask(source, box, "local_memory_get", { path, offset }, signal);
        if (page.path !== path || page.offset !== offset || typeof page.body !== "string") throw new Error("malformed");
        body += page.body;
        if (page.next_offset == null) return body.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, "").trim();
        if (page.next_offset !== body.length || body.length <= offset) throw new Error("malformed");
        offset = body.length;
    }
    throw new Error("page_limit");
}
