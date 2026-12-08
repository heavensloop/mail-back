/**
 * Writes a backup out as plain .eml files, e.g. to read an encrypted
 * backup in a mail app.
 */

import { existsSync } from 'node:fs';
import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import type { BackupStore } from '../store/backup-store.ts';

export async function exportBackup(
    store: BackupStore,
    outDir: string,
    onProgress: (done: number, total: number) => void = () => {},
): Promise<number> {
    if (existsSync(outDir) && (await readdir(outDir)).length > 0) {
        throw new Error(`${outDir} is not empty: choose an empty or new directory.`);
    }

    const manifest = await store.readManifest();
    const total = manifest.folders.reduce((sum, folder) => sum + folder.messages.length, 0);
    let done = 0;

    for (const folder of manifest.folders) {
        const folderDir = join(outDir, folder.dir);

        await mkdir(folderDir, { recursive: true });

        for (const message of folder.messages) {
            await writeFile(join(folderDir, message.file.replace(/\.enc$/, '')), await store.readMessage(folder, message));
            onProgress(++done, total);
        }
    }

    return done;
}
