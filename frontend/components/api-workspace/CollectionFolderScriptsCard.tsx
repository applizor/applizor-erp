'use client';

/**
 * Reusable Collection / Folder Scripts Card so Postman Collection-level and
 * Folder-level Before-request / After-response scripts can be viewed & saved.
 */

import React, { useEffect, useState } from 'react';
import type { ApiScripts } from '@/lib/api/api-workspace';
import { ScriptsEditorPanel } from './ScriptsEditorPanel';

export function CollectionFolderScriptsCard({
    title,
    initialScripts,
    canEdit,
    onSave,
}: {
    title: string;
    initialScripts?: ApiScripts | null;
    canEdit: boolean;
    onSave: (scripts: ApiScripts | null) => Promise<void>;
}) {
    const [draft, setDraft] = useState<ApiScripts>({
        preRequest: initialScripts?.preRequest ?? '',
        postResponse: initialScripts?.postResponse ?? '',
    });
    const [saving, setSaving] = useState(false);

    useEffect(() => {
        setDraft({
            preRequest: initialScripts?.preRequest ?? '',
            postResponse: initialScripts?.postResponse ?? '',
        });
    }, [initialScripts]);

    const handleSave = async () => {
        setSaving(true);
        try {
            const payload: ApiScripts = {};
            if (draft.preRequest?.trim()) payload.preRequest = draft.preRequest;
            if (draft.postResponse?.trim()) payload.postResponse = draft.postResponse;
            await onSave(Object.keys(payload).length > 0 ? payload : null);
        } finally {
            setSaving(false);
        }
    };

    return (
        <div className="ent-card p-4">
            <ScriptsEditorPanel
                title={title}
                value={draft}
                disabled={!canEdit}
                onChange={setDraft}
                onSave={canEdit ? handleSave : undefined}
                saving={saving}
            />
        </div>
    );
}
