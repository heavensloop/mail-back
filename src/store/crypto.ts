/**
 * Passphrase encryption for backups: a key derived with scrypt, and each
 * file sealed with AES-256-GCM, so a changed or truncated file is caught.
 *
 * Sealed file layout: MAGIC (4 bytes) | IV (12) | auth tag (16) | ciphertext.
 */

import { createCipheriv, createDecipheriv, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

const MAGIC = Buffer.from('EBR1');
const IV_LENGTH = 12;
const TAG_LENGTH = 16;
const KEY_LENGTH = 32;
const CHECK_TEXT = 'email-backup-restore';

export interface KdfParams {
    salt: string;
    N: number;
    r: number;
    p: number;
}

/** What a backup stores so a passphrase can be checked before it's used. */
export interface KeyInfo {
    kdf: KdfParams;
    /** CHECK_TEXT sealed with the key, base64. */
    check: string;
}

export const DEFAULT_KDF_COST = { N: 2 ** 17, r: 8, p: 1 };

export class WrongPassphraseError extends Error {
    constructor() {
        super('The passphrase is wrong.');
    }
}

export function deriveKey(passphrase: string, kdf: KdfParams): Promise<Buffer> {
    return new Promise((resolve, reject) => {
        scrypt(
            passphrase.normalize('NFC'),
            Buffer.from(kdf.salt, 'base64'),
            KEY_LENGTH,
            { N: kdf.N, r: kdf.r, p: kdf.p, maxmem: 256 * kdf.N * kdf.r },
            (error, key) => (error ? reject(error) : resolve(key)),
        );
    });
}

export function seal(key: Buffer, plain: Buffer): Buffer {
    const iv = randomBytes(IV_LENGTH);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    const body = Buffer.concat([cipher.update(plain), cipher.final()]);

    return Buffer.concat([MAGIC, iv, cipher.getAuthTag(), body]);
}

export function open(key: Buffer, sealed: Buffer): Buffer {
    const headerLength = MAGIC.length + IV_LENGTH + TAG_LENGTH;

    if (sealed.length < headerLength || !sealed.subarray(0, MAGIC.length).equals(MAGIC)) {
        throw new Error('Not an encrypted backup file.');
    }

    const iv = sealed.subarray(MAGIC.length, MAGIC.length + IV_LENGTH);
    const tag = sealed.subarray(MAGIC.length + IV_LENGTH, headerLength);
    const decipher = createDecipheriv('aes-256-gcm', key, iv);

    decipher.setAuthTag(tag);

    try {
        return Buffer.concat([decipher.update(sealed.subarray(headerLength)), decipher.final()]);
    } catch {
        throw new WrongPassphraseError();
    }
}

/** Makes a new key from a passphrase, with what's needed to check it later. */
export async function createKey(
    passphrase: string,
    cost: Omit<KdfParams, 'salt'> = DEFAULT_KDF_COST,
): Promise<{ key: Buffer; info: KeyInfo }> {
    const kdf: KdfParams = { salt: randomBytes(16).toString('base64'), ...cost };
    const key = await deriveKey(passphrase, kdf);

    return { key, info: { kdf, check: seal(key, Buffer.from(CHECK_TEXT)).toString('base64') } };
}

/** Rebuilds a backup's key, or throws WrongPassphraseError. */
export async function unlockKey(passphrase: string, info: KeyInfo): Promise<Buffer> {
    const key = await deriveKey(passphrase, info.kdf);
    const check = open(key, Buffer.from(info.check, 'base64'));
    const expected = Buffer.from(CHECK_TEXT);

    if (check.length !== expected.length || !timingSafeEqual(check, expected)) {
        throw new WrongPassphraseError();
    }

    return key;
}
