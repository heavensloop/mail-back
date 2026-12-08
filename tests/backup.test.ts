import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';

import type { Account } from '../src/config/accounts.ts';
import { BackupStore, listBackups } from '../src/store/backup-store.ts';
import { WrongPassphraseError } from '../src/store/crypto.ts';
import { countMessages } from '../src/store/manifest.ts';
import { backupAccount } from '../src/sync/backup.ts';
import { FakeServer, TEST_KDF_COST } from './fake-server.ts';

const account = (encrypt = false): Account => ({
    email: 'info@example.com',
    host: 'mail.example.com',
    port: 993,
    secure: true,
    username: 'info@example.com',
    encrypt,
});

function siteGround(): FakeServer {
    const server = new FakeServer()
        .addFolder('INBOX')
        .addFolder('INBOX.Sent', { specialUse: '\\Sent' })
        .addFolder('INBOX.Parent', { selectable: false });

    server.addMessage('INBOX', '<a@x>', ['\\Seen']);
    server.addMessage('INBOX', '<b@x>');
    server.addMessage('INBOX.Sent', '<c@x>', ['\\Seen']);

    return server;
}

const tempRoot = () => mkdtemp(join(tmpdir(), 'backups-'));

describe('backupAccount', () => {
    it('saves every message as an .eml file with a manifest', async () => {
        const root = await tempRoot();
        const server = siteGround();
        const store = await BackupStore.openForAccount(root, account());
        const result = await backupAccount(server, store);

        assert.deepEqual(result, { folders: 2, downloaded: 3, updated: 0, failed: [] });

        const manifest = await store.readManifest();
        const inbox = manifest.folders.find((folder) => folder.path === 'INBOX')!;

        assert.equal(countMessages(manifest), 3);
        assert.deepEqual(manifest.namespace, { prefix: 'INBOX.', delimiter: '.' });
        assert.ok(manifest.lastBackupAt);
        assert.deepEqual(inbox.messages[0]?.flags, ['\\Seen']);
        assert.deepEqual(await readdir(join(store.dir, 'folders', 'INBOX')), ['1-1.eml', '1-2.eml']);
        assert.match(await readFile(join(store.dir, 'folders', 'INBOX', '1-1.eml'), 'utf8'), /Message-ID: <a@x>/);
    });

    it('only downloads new messages on the next run', async () => {
        const root = await tempRoot();
        const server = siteGround();
        const store = await BackupStore.openForAccount(root, account());

        await backupAccount(server, store);
        server.addMessage('INBOX', '<d@x>');
        server.getMessages('INBOX')[1]!.info.flags = ['\\Flagged'];

        const result = await backupAccount(server, store);

        assert.equal(result.downloaded, 1);
        assert.equal(result.updated, 1);
        assert.equal(countMessages(await store.readManifest()), 4);
    });

    it('keeps going when one folder fails, and keeps the rest', async () => {
        const root = await tempRoot();
        const server = siteGround();

        server.broken.add('INBOX');

        const store = await BackupStore.openForAccount(root, account());
        const result = await backupAccount(server, store);

        assert.deepEqual(result.failed, [{ path: 'INBOX', error: 'INBOX is broken' }]);
        assert.equal(result.downloaded, 1);
        assert.equal(countMessages(await store.readManifest()), 1);
    });

    it('encrypts every file of an encrypted backup', async () => {
        const root = await tempRoot();
        const store = await BackupStore.openForAccount(root, account(true), 'a long passphrase', TEST_KDF_COST);

        await backupAccount(siteGround(), store);

        const files = await readdir(join(store.dir, 'folders', 'INBOX'));
        const raw = await readFile(join(store.dir, 'folders', 'INBOX', files[0]!), 'utf8');

        assert.deepEqual(files, ['1-1.eml.enc', '1-2.eml.enc']);
        assert.doesNotMatch(raw, /Message-ID/);
        assert.deepEqual(await readdir(store.dir), ['backup.json', 'folders', 'manifest.json.enc']);
        assert.doesNotMatch(await readFile(join(store.dir, 'manifest.json.enc'), 'utf8'), /a@x/);

        const reopened = await BackupStore.open(store.dir, 'a long passphrase');
        const manifest = await reopened.readManifest();

        assert.match((await reopened.readMessage(manifest.folders[0]!, manifest.folders[0]!.messages[0]!)).toString(), /Message-ID: <a@x>/);
        await assert.rejects(BackupStore.open(store.dir, 'the wrong passphrase'), WrongPassphraseError);
        await assert.rejects(BackupStore.open(store.dir), /passphrase is needed/);
    });

    it('needs a passphrase to start an encrypted backup', async () => {
        await assert.rejects(BackupStore.openForAccount(await tempRoot(), account(true)), /passphrase is needed/);
    });

    it('lists backups with their email and whether they are encrypted', async () => {
        const root = await tempRoot();

        await BackupStore.openForAccount(root, account(true), 'a long passphrase', TEST_KDF_COST);
        await BackupStore.openForAccount(root, { ...account(), email: 'sales@example.com' });

        const backups = await listBackups(root);

        assert.deepEqual(backups.map((backup) => [backup.info.email, Boolean(backup.info.key)]), [
            ['info@example.com', true],
            ['sales@example.com', false],
        ]);
    });
});
