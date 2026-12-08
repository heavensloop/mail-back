/**
 * The manifest records every message a backup holds, so the next backup
 * only downloads what's new, and a restore can put back each message's
 * folder, flags and received date.
 */

import type { Folder, MessageInfo, Namespace } from '../mail/server.ts';

export const MANIFEST_VERSION = 1;

export interface StoredMessage {
    uid: number;
    /** The folder's UIDVALIDITY when the uid was read. */
    uidValidity: string;
    /** File name inside the folder's directory. */
    file: string;
    messageId?: string;
    flags: string[];
    internalDate: string;
    size: number;
}

export interface StoredFolder {
    path: string;
    delimiter: string;
    specialUse?: string;
    /** Directory name inside the backup's folders/ directory. */
    dir: string;
    uidValidity?: string;
    messages: StoredMessage[];
}

export interface Manifest {
    version: number;
    email: string;
    namespace: Namespace;
    lastBackupAt?: string;
    folders: StoredFolder[];
}

export function createManifest(email: string, namespace: Namespace): Manifest {
    return { version: MANIFEST_VERSION, email, namespace, folders: [] };
}

/** A folder path made safe as a single directory name. */
export function sanitizeDirName(path: string): string {
    const safe = path
        .replace(/[\\/:*?"<>|\x00-\x1f]/g, '_')
        .replace(/^\.+/, '_')
        .trim();

    return safe === '' ? '_' : safe;
}

/** Picks a directory for a folder that no other folder in the manifest uses. */
export function assignFolderDir(manifest: Manifest, path: string): string {
    const base = sanitizeDirName(path);
    const taken = new Set(manifest.folders.map((folder) => folder.dir.toLowerCase()));
    let dir = base;

    for (let n = 2; taken.has(dir.toLowerCase()); n++) {
        dir = `${base}-${n}`;
    }

    return dir;
}

/** The manifest's entry for a server folder, added if it's new. */
export function getOrAddFolder(manifest: Manifest, folder: Folder): StoredFolder {
    const existing = manifest.folders.find((stored) => stored.path === folder.path);

    if (existing) {
        existing.delimiter = folder.delimiter;
        existing.specialUse = folder.specialUse;

        return existing;
    }

    const added: StoredFolder = {
        path: folder.path,
        delimiter: folder.delimiter,
        specialUse: folder.specialUse,
        dir: assignFolderDir(manifest, folder.path),
        messages: [],
    };

    manifest.folders.push(added);

    return added;
}

export function getMessageFileName(uidValidity: string, uid: number, encrypted: boolean): string {
    return `${uidValidity}-${uid}.eml${encrypted ? '.enc' : ''}`;
}

export interface FolderSyncPlan {
    /** Messages on the server that the backup doesn't have. */
    download: MessageInfo[];
    /** Stored messages whose flags were refreshed or whose uid was re-matched. */
    updated: number;
}

/**
 * Works out what a folder's backup is missing, and refreshes flags on what
 * it already has. Messages deleted from the server stay in the backup.
 *
 * When the server reset the folder's UIDs (UIDVALIDITY changed), stored
 * messages are matched back up by Message-ID instead of downloaded again.
 */
export function planFolderSync(folder: StoredFolder, uidValidity: string, serverMessages: MessageInfo[]): FolderSyncPlan {
    const current = new Map<number, StoredMessage>();
    const unmatched = new Map<string, StoredMessage>();

    for (const stored of folder.messages) {
        if (stored.uidValidity === uidValidity) {
            current.set(stored.uid, stored);
        } else if (stored.messageId && !unmatched.has(stored.messageId)) {
            unmatched.set(stored.messageId, stored);
        }
    }

    const download: MessageInfo[] = [];
    let updated = 0;

    for (const message of serverMessages) {
        const known = current.get(message.uid);

        if (known) {
            if (!sameFlags(known.flags, message.flags)) {
                known.flags = [...message.flags];
                updated++;
            }

            continue;
        }

        const rematched = message.messageId ? unmatched.get(message.messageId) : undefined;

        if (rematched) {
            unmatched.delete(message.messageId!);
            rematched.uid = message.uid;
            rematched.uidValidity = uidValidity;
            rematched.flags = [...message.flags];
            current.set(message.uid, rematched);
            updated++;

            continue;
        }

        download.push(message);
    }

    folder.uidValidity = uidValidity;

    return { download, updated };
}

function sameFlags(a: string[], b: string[]): boolean {
    if (a.length !== b.length) {
        return false;
    }

    const set = new Set(a);

    return b.every((flag) => set.has(flag));
}

export function countMessages(manifest: Manifest): number {
    return manifest.folders.reduce((total, folder) => total + folder.messages.length, 0);
}

export function parseManifest(json: string): Manifest {
    const parsed = JSON.parse(json) as Manifest;

    if (parsed.version !== MANIFEST_VERSION || !Array.isArray(parsed.folders)) {
        throw new Error(`Unsupported manifest version ${String(parsed.version)}.`);
    }

    return parsed;
}
