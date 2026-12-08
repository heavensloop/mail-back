/**
 * One account's backup on disk:
 *
 *   backups/<account>/
 *     backup.json               email, server, and the key check if encrypted
 *     manifest.json(.enc)       every stored message (see manifest.ts)
 *     folders/<folder>/<uidvalidity>-<uid>.eml(.enc)
 */

import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { getAccountId } from '../config/accounts.ts';
import type { Account } from '../config/accounts.ts';
import type { Namespace } from '../mail/server.ts';
import { createKey, open, seal, unlockKey } from './crypto.ts';
import type { KdfParams, KeyInfo } from './crypto.ts';
import { createManifest, parseManifest } from './manifest.ts';
import type { Manifest, StoredFolder, StoredMessage } from './manifest.ts';

const INFO_FILE = 'backup.json';

export interface BackupInfo {
    email: string;
    host: string;
    port: number;
    createdAt: string;
    /** Present when the backup is encrypted. */
    key?: KeyInfo;
}

export interface BackupSummary {
    id: string;
    dir: string;
    info: BackupInfo;
}

/** Every backup in a backups directory. */
export async function listBackups(root: string): Promise<BackupSummary[]> {
    if (!existsSync(root)) {
        return [];
    }

    const entries = await readdir(root, { withFileTypes: true });
    const backups: BackupSummary[] = [];

    for (const entry of entries) {
        const infoFile = join(root, entry.name, INFO_FILE);

        if (entry.isDirectory() && existsSync(infoFile)) {
            const info = JSON.parse(await readFile(infoFile, 'utf8')) as BackupInfo;

            backups.push({ id: entry.name, dir: join(root, entry.name), info });
        }
    }

    return backups.sort((a, b) => a.info.email.localeCompare(b.info.email));
}

export function getBackupDir(root: string, email: string): string {
    return join(root, getAccountId(email));
}

export async function readBackupInfo(dir: string): Promise<BackupInfo | undefined> {
    const file = join(dir, INFO_FILE);

    return existsSync(file) ? (JSON.parse(await readFile(file, 'utf8')) as BackupInfo) : undefined;
}

export class BackupStore {
    readonly dir: string;
    readonly info: BackupInfo;
    private readonly key: Buffer | undefined;

    private constructor(dir: string, info: BackupInfo, key: Buffer | undefined) {
        this.dir = dir;
        this.info = info;
        this.key = key;
    }

    get encrypted(): boolean {
        return this.key !== undefined;
    }

    /**
     * Opens an account's backup, creating it on first use. A passphrase is
     * needed when the backup is (or, for a new backup, will be) encrypted.
     */
    static async openForAccount(
        root: string,
        account: Account,
        passphrase?: string,
        kdfCost?: Omit<KdfParams, 'salt'>,
    ): Promise<BackupStore> {
        const dir = getBackupDir(root, account.email);
        const existing = await readBackupInfo(dir);

        if (existing) {
            return BackupStore.open(dir, passphrase);
        }

        let key: Buffer | undefined;
        let keyInfo: KeyInfo | undefined;

        if (account.encrypt) {
            if (!passphrase) {
                throw new Error(`A passphrase is needed to encrypt ${account.email}'s backup.`);
            }

            ({ key, info: keyInfo } = await createKey(passphrase, kdfCost));
        }

        const info: BackupInfo = {
            email: account.email,
            host: account.host,
            port: account.port,
            createdAt: new Date().toISOString(),
            ...(keyInfo ? { key: keyInfo } : {}),
        };

        await mkdir(join(dir, 'folders'), { recursive: true });
        await writeFileAtomic(join(dir, INFO_FILE), Buffer.from(`${JSON.stringify(info, null, 4)}\n`));

        return new BackupStore(dir, info, key);
    }

    /** Opens an existing backup. Throws WrongPassphraseError on a bad passphrase. */
    static async open(dir: string, passphrase?: string): Promise<BackupStore> {
        const info = await readBackupInfo(dir);

        if (!info) {
            throw new Error(`No backup in ${dir}.`);
        }

        if (!info.key) {
            return new BackupStore(dir, info, undefined);
        }

        if (!passphrase) {
            throw new Error(`${info.email}'s backup is encrypted: a passphrase is needed.`);
        }

        return new BackupStore(dir, info, await unlockKey(passphrase, info.key));
    }

    private get manifestFile(): string {
        return join(this.dir, this.encrypted ? 'manifest.json.enc' : 'manifest.json');
    }

    async readManifest(namespace?: Namespace): Promise<Manifest> {
        if (!existsSync(this.manifestFile)) {
            return createManifest(this.info.email, namespace ?? { prefix: '', delimiter: '/' });
        }

        return parseManifest(this.decode(await readFile(this.manifestFile)).toString('utf8'));
    }

    async writeManifest(manifest: Manifest): Promise<void> {
        await writeFileAtomic(this.manifestFile, this.encode(Buffer.from(JSON.stringify(manifest))));
    }

    async writeMessage(folder: StoredFolder, file: string, source: Buffer): Promise<void> {
        const folderDir = join(this.dir, 'folders', folder.dir);

        await mkdir(folderDir, { recursive: true });
        await writeFileAtomic(join(folderDir, file), this.encode(source));
    }

    async readMessage(folder: StoredFolder, message: StoredMessage): Promise<Buffer> {
        return this.decode(await readFile(join(this.dir, 'folders', folder.dir, message.file)));
    }

    private encode(plain: Buffer): Buffer {
        return this.key ? seal(this.key, plain) : plain;
    }

    private decode(stored: Buffer): Buffer {
        return this.key ? open(this.key, stored) : stored;
    }
}

/** Writes to a temp file first, so an interrupted run never leaves half a file. */
async function writeFileAtomic(file: string, content: Buffer): Promise<void> {
    const temp = `${file}.tmp`;

    await writeFile(temp, content);
    await rename(temp, file);
}
