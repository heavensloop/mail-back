/**
 * The decrypt command: writes a backup out as plain .eml files.
 */

import { join } from 'node:path';

import { log, spinner, text } from '@clack/prompts';

import { listBackups } from '../store/backup-store.ts';
import { exportBackup } from '../sync/export.ts';
import { answer, openBackup } from './prompts.ts';
import { chooseBackup } from './restore.ts';

export async function runDecrypt(backupsDir: string, exportsDir: string): Promise<boolean> {
    const backups = (await listBackups(backupsDir)).filter((backup) => backup.info.key);

    if (backups.length === 0) {
        log.warn('There are no encrypted backups. Unencrypted backups are already plain .eml files.');

        return false;
    }

    const backup = await chooseBackup(backups, 'Decrypt which backup?');
    const store = await openBackup(backup.dir, backup.info.email, true);

    if (!store) {
        return false;
    }

    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    const outDir = answer(await text({
        message: 'Write the .eml files to',
        initialValue: join(exportsDir, `${backup.id}-${stamp}`),
        validate: (value) => (value?.trim() ? undefined : 'Enter a directory.'),
    })).trim();

    log.warn('The exported files are not encrypted. Delete them when you are done.');

    const progress = spinner();

    progress.start('Decrypting');

    try {
        const count = await exportBackup(store, outDir, (done, total) => progress.message(`Decrypting ${done}/${total}`));

        progress.stop(`Wrote ${count} message(s) to ${outDir}`);

        return true;
    } catch (error) {
        progress.error((error as Error).message);

        return false;
    }
}
