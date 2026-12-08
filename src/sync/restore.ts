/**
 * Uploads a backup into a mailbox: the account it came from, or another
 * one on any IMAP server. Messages already in the target folder (same
 * Message-ID) are skipped, so a restore can safely be run again.
 */

import type { Folder, MailServer, Namespace } from '../mail/server.ts';
import type { BackupStore } from '../store/backup-store.ts';
import type { Manifest, StoredFolder } from '../store/manifest.ts';

export interface RestoreStep {
    source: StoredFolder;
    target: string;
    /** Whether the target folder is already on the server. */
    exists: boolean;
}

export type RestoreProgress =
    | { type: 'folder'; source: string; target: string; index: number; total: number }
    | { type: 'message'; target: string; done: number; total: number };

export interface FolderRestoreResult {
    source: string;
    target: string;
    uploaded: number;
    skipped: number;
    failed: number;
}

export interface RestoreResult {
    folders: FolderRestoreResult[];
    uploaded: number;
    skipped: number;
    failed: { target: string; error: string }[];
}

const INBOX = 'INBOX';

/**
 * Where a backed-up folder goes on the target server. Special folders
 * (Sent, Trash, ...) go to the target's own; others keep their name, moved
 * into the target's namespace and delimiter, e.g. SiteGround's
 * "INBOX.Projects.2024" becomes "Projects/2024" on a server without a prefix.
 */
export function mapFolderPath(source: StoredFolder, sourceNamespace: Namespace, targetFolders: Folder[], targetNamespace: Namespace): string {
    if (source.specialUse) {
        const special = targetFolders.find((folder) => folder.specialUse === source.specialUse);

        if (special) {
            return special.path;
        }
    }

    if (source.path.toUpperCase() === INBOX) {
        return INBOX;
    }

    const relative = sourceNamespace.prefix !== '' && source.path.startsWith(sourceNamespace.prefix)
        ? source.path.slice(sourceNamespace.prefix.length)
        : source.path;
    const segments = source.delimiter ? relative.split(source.delimiter) : [relative];

    return targetNamespace.prefix + segments.join(targetNamespace.delimiter);
}

export function planRestore(manifest: Manifest, sourcePaths: string[], targetFolders: Folder[], targetNamespace: Namespace): RestoreStep[] {
    const existing = new Set(targetFolders.map((folder) => folder.path));

    return manifest.folders
        .filter((folder) => sourcePaths.includes(folder.path) && folder.messages.length > 0)
        .map((source) => {
            const target = mapFolderPath(source, manifest.namespace, targetFolders, targetNamespace);

            return { source, target, exists: existing.has(target) };
        });
}

export interface RestoreOptions {
    skipDuplicates?: boolean;
    onProgress?: (progress: RestoreProgress) => void;
}

export async function runRestore(store: BackupStore, server: MailServer, steps: RestoreStep[], options: RestoreOptions = {}): Promise<RestoreResult> {
    const { skipDuplicates = true, onProgress = () => {} } = options;
    const result: RestoreResult = { folders: [], uploaded: 0, skipped: 0, failed: [] };
    const created = new Set<string>();

    for (const [index, step] of steps.entries()) {
        const folderResult: FolderRestoreResult = { source: step.source.path, target: step.target, uploaded: 0, skipped: 0, failed: 0 };

        result.folders.push(folderResult);
        onProgress({ type: 'folder', source: step.source.path, target: step.target, index, total: steps.length });

        let present: Set<string>;

        try {
            if (!step.exists && !created.has(step.target)) {
                await server.createFolder(step.target);
                created.add(step.target);
            }

            present = skipDuplicates ? await getMessageIds(server, step.target) : new Set();
        } catch (error) {
            folderResult.failed = step.source.messages.length;
            result.failed.push({ target: step.target, error: (error as Error).message });

            continue;
        }

        for (const [done, message] of step.source.messages.entries()) {
            if (skipDuplicates && message.messageId && present.has(message.messageId)) {
                folderResult.skipped++;
            } else {
                try {
                    const source = await store.readMessage(step.source, message);

                    await server.appendMessage(step.target, source, message.flags, message.internalDate);

                    if (message.messageId) {
                        present.add(message.messageId);
                    }

                    folderResult.uploaded++;
                } catch (error) {
                    folderResult.failed++;
                    result.failed.push({ target: step.target, error: `${message.file}: ${(error as Error).message}` });
                }
            }

            onProgress({ type: 'message', target: step.target, done: done + 1, total: step.source.messages.length });
        }

        result.uploaded += folderResult.uploaded;
        result.skipped += folderResult.skipped;
    }

    return result;
}

async function getMessageIds(server: MailServer, path: string): Promise<Set<string>> {
    const listing = await server.listMessages(path);

    return new Set(listing.messages.flatMap((message) => (message.messageId ? [message.messageId] : [])));
}
