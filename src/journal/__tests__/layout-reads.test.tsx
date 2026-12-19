/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

// Layout reads that run while a screen mounts force a full style and layout pass of the page each
// time. On a phone with a long chat list each pass costs tens of milliseconds, so these paths must
// read layout once, not once per icon or per render.

import React, { act } from "react";
import { createRoot } from "react-dom/client";

import { rootWidth, subscribeRootWidth } from "../root-width";
import { PrototypeIcon } from "../new/prototype-icon";
import { prototypeDrawings, type PrototypeIconName } from "../new/prototype-drawings";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const centred = (Object.keys(prototypeDrawings) as PrototypeIconName[]).filter(
    (name) => !name.startsWith("kind_") && !name.startsWith("status_") && name !== "download" && name !== "inlineStop",
);

describe("PrototypeIcon centring", () => {
    const proto = window.SVGElement.prototype as unknown as { getBBox?: () => DOMRect };
    let measured: number[];
    let bodyInserts: number;
    let append: jest.SpyInstance;

    beforeEach(() => {
        measured = [];
        bodyInserts = 0;
        // jsdom has no SVG geometry. Each call records how many samples were in the page with it:
        // all of them means one layout served every icon.
        proto.getBBox = function () {
            measured.push(document.body.querySelectorAll(':scope > div[style*="-9999px"] > svg').length);
            return { x: 2, y: 4, width: 18, height: 16 } as DOMRect;
        };
        const original = document.body.appendChild.bind(document.body);
        append = jest.spyOn(document.body, "appendChild").mockImplementation(<T extends Node>(node: T): T => {
            bodyInserts++;
            return original(node);
        });
    });
    afterEach(() => {
        delete proto.getBBox;
        append.mockRestore();
    });

    test("icons mounting together are measured in one layout and not again on re-render", async () => {
        const names = centred.slice(0, 6);
        expect(names).toHaveLength(6);
        const host = document.createElement("div");
        document.body.append(host);
        const root = createRoot(host);
        const render = (label: string): Promise<void> =>
            act(async () =>
                root.render(
                    <div aria-label={label}>
                        {names.map((name) => (
                            <PrototypeIcon key={name} name={name} />
                        ))}
                        {/* The same drawing twice is measured once. */}
                        <PrototypeIcon name={names[0]} />
                    </div>,
                ),
            );
        await render("first");
        expect(bodyInserts).toBe(1);
        expect(measured).toEqual(names.map(() => names.length));
        const boxes = [...host.querySelectorAll("svg")].map((svg) => svg.getAttribute("viewBox"));
        expect(boxes).toEqual(Array(names.length + 1).fill("-1.000 0.000 24 24"));
        expect(document.body.querySelectorAll(':scope > div[style*="-9999px"] > svg')).toHaveLength(0);

        // A re-render neither measures again nor rewrites the boxes.
        const writes: string[] = [];
        const observer = new MutationObserver((records) => records.forEach((r) => writes.push(r.attributeName!)));
        observer.observe(host, { subtree: true, attributes: true, attributeFilter: ["viewBox"] });
        await render("second");
        await act(async () => undefined);
        observer.disconnect();
        expect(writes).toEqual([]);
        expect(measured).toHaveLength(names.length);
        expect(bodyInserts).toBe(1);

        await act(async () => root.unmount());
        host.remove();
    });

    test("an icon whose drawing was measured before takes the cached box at once", async () => {
        const [name, other] = centred.slice(6, 8);
        const host = document.createElement("div");
        document.body.append(host);
        const root = createRoot(host);
        await act(async () => root.render(<PrototypeIcon name={name} />));
        expect(measured).toHaveLength(1);
        await act(async () =>
            root.render(
                <>
                    <PrototypeIcon name={name} />
                    <PrototypeIcon name={name} className="again" />
                    <PrototypeIcon name={other} />
                </>,
            ),
        );
        // Only the new drawing is measured.
        expect(measured).toEqual([1, 1]);
        expect(host.querySelector("svg.again")?.getAttribute("viewBox")).toBe("-1.000 0.000 24 24");
        await act(async () => root.unmount());
        host.remove();
    });
});

describe("rootWidth", () => {
    test("reads the page's width once, and again only on a resize", () => {
        let reads = 0;
        let width = 390;
        const element = document.documentElement;
        const descriptor = Object.getOwnPropertyDescriptor(element, "clientWidth");
        Object.defineProperty(element, "clientWidth", {
            configurable: true,
            get: () => {
                reads++;
                return width;
            },
        });
        try {
            const changed = jest.fn();
            const unsubscribe = subscribeRootWidth(changed);
            for (let i = 0; i < 5; i++) expect(rootWidth()).toBe(390);
            expect(reads).toBe(1);
            width = 844;
            window.dispatchEvent(new Event("resize"));
            expect(changed).toHaveBeenCalledTimes(1);
            expect(rootWidth()).toBe(844);
            expect(rootWidth()).toBe(844);
            expect(reads).toBe(2);
            unsubscribe();
            // Resized while nobody listened: a new subscriber reads it afresh.
            width = 600;
            subscribeRootWidth(changed)();
            expect(rootWidth()).toBe(600);
        } finally {
            if (descriptor) Object.defineProperty(element, "clientWidth", descriptor);
            else delete (element as unknown as { clientWidth?: number }).clientWidth;
        }
    });
});

// Keep React in scope for the JSX runtime used by this file's transform.
void React;
