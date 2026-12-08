/**
 * The restore command: pick a backup, the folders to restore, and the
 * mailbox to upload them to, then confirm the plan before anything is sent.
 */

import { confirm, log, multiselect, note, spinner } from '@clack/prompts';

import { getAccountId, loadAccounts } from '../config/accounts.ts';
import type { Account } from '../config/accounts.ts';
import type { BackupSummary } from '../store/backup-store.ts';
import { listBackups } from '../store/backup-store.ts';
import { countMessages } from '../store/manifest.ts';
import { planRestore, runRestore } from '../sync/restore.ts';
import { answer, askAccountDetails, askChoice, connectWithPassword, openBackup } from './prompts.ts';

export interface RestoreCommandOptions {
    accountsFile: string;
    backupsDir: string;
}

const OTHER_SERVER = '__other__';

export async function runRestoreCommand(options: RestoreCommandOptions): Promise<boolean> {
    const backups = await listBackups(options.backupsDir);

    if (backups.length === 0) {
        log.warn(`There are no backups in ${options.backupsDir} yet.`);

        return false;
    }

    const backup = await chooseBackup(backups, 'Restore which backup?');
    const store = await openBackup(backup.dir, backup.info.email, Boolean(backup.info.key));

    if (!store) {
        return false;
    }

    const manifest = await store.readManifest();
    const folders = manifest.folders.filter((folder) => folder.messages.length > 0);

    if (folders.length === 0) {
        log.warn(`${backup.info.email}'s backup has no messages.`);

        return false;
    }

    log.info(`${backup.info.email}: ${countMessages(manifest)} message(s), last backed up ${manifest.lastBackupAt ?? 'never (incomplete)'}.`);

    const paths = answer(await multiselect({
        message: 'Restore which folders?',
        options: folders.map((folder) => ({ value: folder.path, label: folder.path, hint: `${folder.messages.length}` })),
        initialValues: folders.map((folder) => folder.path),
        required: true,
    }));

    const target = await chooseTarget(backup, await loadAccounts(options.accountsFile));
    const signedIn = await connectWithPassword(target);

    if (!signedIn) {
        return false;
    }

    const { server } = signedIn;

    try {
        const steps = planRestore(manifest, paths, await server.listFolders(), server.getNamespace());
        const total = steps.reduce((sum, step) => sum + step.source.messages.length, 0);

        note(
            steps.map((step) => `${step.source.path} → ${step.target}${step.exists ? '' : ' (new)'}  ${step.source.messages.length}`).join('\n'),
            `Restore to ${target.email}`,
        );

        if (!answer(await confirm({
            message: `Upload up to ${total} message(s) to ${target.email}? Messages already there are skipped.`,
            initialValue: false,
        }))) {
            log.info('Nothing was uploaded.');

            return true;
        }

        const progress = spinner();

        progress.start('Restoring');

        const result = await runRestore(store, server, steps, {
            skipDuplicates: true,
            onProgress: (event) => {
                progress.message(event.type === 'folder'
                    ? `${event.target} (${event.index + 1}/${event.total})`
                    : `${event.target}: ${event.done}/${event.total}`);
            },
        });

        if (result.failed.length > 0) {
            progress.error('Finished with errors');
            log.error(result.failed.slice(0, 20).map((failure) => `${failure.target}: ${failure.error}`).join('\n')
                + (result.failed.length > 20 ? `\n…and ${result.failed.length - 20} more` : ''));
        } else {
            progress.stop('Restored');
        }

        note(`Uploaded: ${result.uploaded}\nSkipped (already there): ${result.skipped}\nFailed: ${result.failed.length}`, target.email);

        return result.failed.length === 0;
    } finally {
        await server.close();
    }
}

export async function chooseBackup(backups: BackupSummary[], message: string): Promise<BackupSummary> {
    const id = await askChoice(message, backups.map((backup) => ({
        value: backup.id,
        label: backup.info.email,
        ...(backup.info.key ? { hint: 'encrypted' } : {}),
    })));

    return backups.find((backup) => backup.id === id)!;
}

/** The mailbox to restore into: a saved account, or one entered now. */
async function chooseTarget(backup: BackupSummary, accounts: Account[]): Promise<Account> {
    const sourceId = getAccountId(backup.info.email);
    const sorted = [...accounts].sort((a, b) => Number(getAccountId(b.email) === sourceId) - Number(getAccountId(a.email) === sourceId));
    const choice = await askChoice('Restore into which mailbox?', [
        ...sorted.map((account) => ({
            value: account.email,
            label: account.email,
            ...(getAccountId(account.email) === sourceId ? { hint: 'the original account' } : {}),
        })),
        { value: OTHER_SERVER, label: 'Another mailbox or server…' },
    ]);

    if (choice !== OTHER_SERVER) {
        return accounts.find((account) => account.email === choice)!;
    }

    return askAccountDetails(undefined, { askEncrypt: false });
}
