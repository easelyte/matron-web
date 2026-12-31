/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/
import { useState } from "react";
import { accessKey, whoHas, type OlderFile } from "./google-api";
import { useVersionTime } from "./google-feedback";
import type { GoogleStore } from "./google-store";
import { Answer, OutLink, TextAction } from "./google-ui";
import { movedText, textTime } from "./google-words";

/** Google Docs from earlier rounds that people can still open. Stopping asks once more, in place. */
export function GoogleOlder({ files, store, busy }: { files: OlderFile[]; store: GoogleStore; busy: boolean }) {
    /** The Google Doc asked about, as it was then. */
    const [asking, ask] = useState<{ id: string; key: string }>();
    const writtenAt = useVersionTime(store, files.length > 0);
    return files.map((file) => {
        const { name, to } = whoHas(file);
        const who = file.people.length ? name : "Anyone with the link";
        const at = writtenAt(file.copied_version);
        const which = `Google Doc${at ? ` from ${textTime(at)}` : ""}`;
        const key = accessKey(file);
        const confirm = asking?.key === key;
        return (
            <div className="mn_Google_note" key={file.file_id}>
                <p>
                    {confirm
                        ? `${file.people.length ? to : "People with the link"} will lose access to the earlier Google Doc.`
                        : `${who} can still open an earlier ${which}: `}
                    {!confirm && <OutLink link={file.link} />}
                </p>
                {!confirm && asking?.id === file.file_id && <p role="alert">{movedText}</p>}
                <div className="mn_DocShare_actions">
                    {confirm && <TextAction onClick={() => ask(undefined)}>Cancel</TextAction>}
                    <Answer
                        disabled={busy}
                        aria-label={`Stop sharing the ${which}`}
                        onClick={() => {
                            if (!confirm) return ask({ id: file.file_id, key });
                            ask(undefined);
                            void store.tap("doc", {
                                kind: "stop",
                                body: { file_id: file.file_id },
                            });
                        }}
                    >
                        Stop sharing
                    </Answer>
                </div>
            </div>
        );
    });
}
