/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/
import { useState } from "react";
import { PillButton } from "../primitives/primitives";
import { googleLink, shortLink, whoHas, type OlderFile } from "./google-api";
import type { GoogleStore } from "./google-store";

/** Google Docs from earlier rounds that people can still open. Stopping asks once more, in place. */
export function GoogleOlder({ files, store, busy }: { files: OlderFile[]; store: GoogleStore; busy: boolean }) {
    const [asking, ask] = useState<string>();
    return files.map((file) => {
        const { name, to } = whoHas(file);
        const who = file.people.length ? name : "Anyone with the link";
        const which = `v${file.copied_version}`;
        const confirm = asking === file.file_id;
        return (
            <div className="mn_Google_note" key={file.file_id}>
                <p>
                    {confirm
                        ? `${file.people.length ? to : "People with the link"} will lose access to the earlier Google Doc.`
                        : `${who} can still open an earlier Google Doc with ${which}: `}
                    {!confirm && (
                        <a
                            className="mn_DocsRoute"
                            href={googleLink(file.link)}
                            target="_blank"
                            rel="noopener noreferrer"
                        >
                            {shortLink(file.link)}
                        </a>
                    )}
                </p>
                <div className="mn_DocShare_actions">
                    {confirm && (
                        <button type="button" className="mn_DocsAction" onClick={() => ask(undefined)}>
                            Cancel
                        </button>
                    )}
                    <PillButton
                        variant="outline"
                        className="mn_PillButton_answer"
                        disabled={busy}
                        aria-label={`Stop sharing the Google Doc with ${which}`}
                        onClick={() => {
                            if (!confirm) return ask(file.file_id);
                            ask(undefined);
                            void store.tap("doc", {
                                kind: "stop",
                                path: store.path,
                                method: "DELETE",
                                body: { file_id: file.file_id },
                            });
                        }}
                    >
                        Stop sharing
                    </PillButton>
                </div>
            </div>
        );
    });
}
