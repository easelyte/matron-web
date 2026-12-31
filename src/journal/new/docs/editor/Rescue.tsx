/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { useEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import { copyText } from "../../../clipboard";
import { PillButton, Sheet } from "../../primitives/primitives";

/** The reader left a page whose words neither the server nor this device took: the last chance to copy them. */
export function rescue(title: string, text: string, copied: (ok: boolean) => void): void {
    const root = createRoot(document.createElement("div"));
    root.render(<Rescue title={title} text={text} copied={copied} close={() => root.unmount()} />);
}

function Rescue({
    title,
    text,
    copied,
    close,
}: {
    title: string;
    text: string;
    copied: (ok: boolean) => void;
    close: () => void;
}) {
    const copy = useRef<HTMLButtonElement>(null);
    // Return must not throw the words away.
    useEffect(() => copy.current?.focus(), []);
    return (
        <Sheet
            confirmation
            // Only its two buttons close it: a stray tap would lose the words.
            busy
            className="mn_DocsConfirm mn_DocRescue"
            title="Not saved"
            onClose={close}
            footer={
                <>
                    <PillButton variant="outline" onClick={close}>
                        Discard
                    </PillButton>
                    <PillButton
                        ref={copy}
                        onClick={() =>
                            void copyText(text).then((ok) => {
                                copied(ok);
                                if (ok) close();
                            })
                        }
                    >
                        Copy
                    </PillButton>
                </>
            }
        >
            <p className="mn_SheetText">
                “{title}” isn’t saved, and this device’s storage is full. Copy your words, or they are lost.
            </p>
        </Sheet>
    );
}
