/**
 * Backs up every folder of one account. Only messages the backup doesn't
 * have yet are downloaded; flags of stored messages are refreshed.
 */

import type { MailServer, MessageInfo } from '../mail/server.ts';
import type { BackupStore } from '../store/backup-store.ts';
import { getMessageFileName, getOrAddFolder, planFolderSync } from '../store/manifest.ts';

export type BackupProgress =
    | { type: 'folder'; path: string; index: number; total: number; toDownload: number }
    | { type: 'message'; path: string; done: number; total: number };

export interface FolderFailure {
    path: string;
    error: string;
}

export interface BackupResult {
    folders: number;
    downloaded: number;
    updated: number;
    failed: FolderFailure[];
}

export interface BackupOptions {
    onProgress?: (progress: BackupProgress) => void;
    /** Save the manifest every this many messages, so an interrupted run keeps its progress. */
    saveEvery?: number;
}

export async function backupAccount(server: MailServer, store: BackupStore, options: BackupOptions = {}): Promise<BackupResult> {
    const { onProgress = () => {}, saveEvery = 50 } = options;
    const namespace = server.getNamespace();
    const manifest = await store.readManifest(namespace);
    const folders = (await server.listFolders()).filter((folder) => folder.selectable);
    const result: BackupResult = { folders: folders.length, downloaded: 0, updated: 0, failed: [] };

    manifest.namespace = namespace;

    for (const [index, folder] of folders.entries()) {
        try {
            const stored = getOrAddFolder(manifest, folder);
            const listing = await server.listMessages(folder.path);
            const plan = planFolderSync(stored, listing.uidValidity, listing.messages);
            const wanted = new Map<number, MessageInfo>(plan.download.map((message) => [message.uid, message]));
            let done = 0;

            result.updated += plan.updated;
            onProgress({ type: 'folder', path: folder.path, index, total: folders.length, toDownload: wanted.size });

            await server.downloadMessages(folder.path, [...wanted.keys()], async (uid, source) => {
                const info = wanted.get(uid);

                if (!info) {
                    return;
                }

                const file = getMessageFileName(listing.uidValidity, uid, store.encrypted);

                await store.writeMessage(stored, file, source);
                stored.messages.push({ ...info, uidValidity: listing.uidValidity, file });
                wanted.delete(uid);
                result.downloaded++;
                done++;
                onProgress({ type: 'message', path: folder.path, done, total: plan.download.length });

                if (done % saveEvery === 0) {
                    await store.writeManifest(manifest);
                }
            });

            if (wanted.size > 0) {
                result.failed.push({ path: folder.path, error: `${wanted.size} message(s) could not be downloaded.` });
            }
        } catch (error) {
            result.failed.push({ path: folder.path, error: (error as Error).message });
        } finally {
            await store.writeManifest(manifest);
        }
    }

    manifest.lastBackupAt = new Date().toISOString();
    await store.writeManifest(manifest);

    return result;
}
