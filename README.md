# Email backup & restore

Backs up IMAP mailboxes, such as SiteGround email accounts, to local `.eml` files, and restores them later into the same account or into a different mailbox on any IMAP server.

- **Incremental.** Only messages the backup doesn't have yet are downloaded. Flags (read, flagged, …) are refreshed on every run. Messages deleted from the server stay in the backup.
- **Encrypted per account, if you choose.** Encrypted backups use AES-256-GCM with a key derived from your passphrase (scrypt).
- **Safe to re-run restores.** A message whose Message-ID is already in the target folder is skipped.
- **No stored passwords.** Passwords are asked for on every run and never written to disk.

## Requirements

Node.js 24 or newer.

## Usage

```sh
./email-backup.sh            # menu
./email-backup.sh accounts   # add, edit, test or remove accounts
./email-backup.sh backup     # choose accounts to back up
./email-backup.sh backup --all
./email-backup.sh backup --account info@example.com sales@example.com
./email-backup.sh restore    # choose a backup, its folders, and where to restore it
./email-backup.sh decrypt    # export an encrypted backup as plain .eml files
```

The script installs dependencies the first time. `npm start`, `npm run backup` and the other npm scripts work too.

### SiteGround settings

| Setting  | Value                                            |
| -------- | ------------------------------------------------ |
| Server   | `mail.<your domain>`, the default the tool offers |
| Port     | `993` (TLS)                                      |
| Username | the full email address                           |
| Password | the email account's password                     |

A backup asks for every password and passphrase up front, then works through the accounts on its own.

## Where things are kept

| Path                   | What                                    | In git? |
| ---------------------- | --------------------------------------- | ------- |
| `accounts.json`        | the accounts to back up (no passwords)  | no      |
| `backups/<email>/`     | one backup per account                  | no      |
| `exports/`             | the decrypt command's default output    | no      |

Inside a backup:

```
backups/info@example.com/
  backup.json                 email, server, and the passphrase check if encrypted
  manifest.json               every message: folder, flags, received date, Message-ID
  folders/INBOX/1712345-1.eml one file per message: <uidvalidity>-<uid>.eml
```

An encrypted backup has `manifest.json.enc` and `*.eml.enc` files instead. **If you lose the passphrase, the backup can't be recovered.**

An unencrypted backup's `.eml` files open directly in Apple Mail or Thunderbird. To read an encrypted one, run `decrypt` and delete the export when you're done.

Encryption is chosen when an account's backup is first made. To change it later, move that account's backup folder elsewhere and run a new backup.

## Restoring

The restore command:

1. asks which backup to restore, and its passphrase if it's encrypted;
2. asks which folders to restore (all by default);
3. asks which mailbox to restore into: a saved account, or any other IMAP server you enter;
4. shows where each folder will go and asks you to confirm before uploading anything.

Special folders such as Sent, Trash and Drafts go to the target's own (e.g. SiteGround's `INBOX.Sent` goes to Gmail's `[Gmail]/Sent Mail`). Other folders keep their names, rewritten for the target server's folder separator and prefix, and are created if they're missing. Messages keep their flags and received dates.

## Development

```sh
npm test           # node:test, against an in-memory mail server
npm run typecheck
```

The code is split into:

- `src/mail`: the `MailServer` interface and its IMAP version (imapflow)
- `src/store`: the files on disk, the manifest and encryption
- `src/sync`: backup, restore and export logic, which only talks to `MailServer`
- `src/cli`: the prompts (@clack/prompts) and arguments (commander)
