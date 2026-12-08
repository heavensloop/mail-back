import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';

import { BackupStore } from '../src/store/backup-store.ts';
import { backupAccount } from '../src/sync/backup.ts';
import { exportBackup } from '../src/sync/export.ts';
import { FakeServer, TEST_KDF_COST } from './fake-server.ts';

async function encryptedBackup(): Promise<BackupStore> {
    const server = new FakeServer().addFolder('INBOX');

    server.addMessage('INBOX', '<a@x>');

    const store = await BackupStore.openForAccount(
        await mkdtemp(join(tmpdir(), 'backups-')),
        { email: 'info@example.com', host: 'mail.example.com', port: 993, secure: true, username: 'info@example.com', encrypt: true },
        'a long passphrase',
        TEST_KDF_COST,
    );

    await backupAccount(server, store);

    return store;
}

describe('exportBackup', () => {
    it('writes an encrypted backup out as plain .eml files', async () => {
        const store = await encryptedBackup();
        const out = join(await mkdtemp(join(tmpdir(), 'export-')), 'out');

        assert.equal(await exportBackup(store, out), 1);
        assert.deepEqual(await readdir(join(out, 'INBOX')), ['1-1.eml']);
        assert.match(await readFile(join(out, 'INBOX', '1-1.eml'), 'utf8'), /Message-ID: <a@x>/);
    });

    it('refuses a directory that already has files', async () => {
        const store = await encryptedBackup();
        const out = await mkdtemp(join(tmpdir(), 'export-'));

        await writeFile(join(out, 'keep.txt'), 'x');

        await assert.rejects(exportBackup(store, out), /not empty/);
    });
});
