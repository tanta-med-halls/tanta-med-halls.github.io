# Database backups

The portal database (Supabase free plan) has no automatic backups, so this repo runs its own:
a GitHub Action (`.github/workflows/backup.yml`) dumps the database every night at 04:15 Cairo
time, encrypts it with a passphrase, and keeps the last 30 days as GitHub artifacts.
Everything used is free.

## One-time setup (owner, ~5 minutes)

1. In Supabase: Project Settings -> Database -> Connection string -> copy the "Direct connection"
   URI. It looks like
   `postgresql://postgres:[YOUR-PASSWORD]@db.ocncsotmcvxxetsduihh.supabase.co:5432/postgres`.
   Replace `[YOUR-PASSWORD]` with the database password chosen when the project was created.
2. In this GitHub repo: Settings -> Secrets and variables -> Actions -> New repository secret:
   - Name `SUPABASE_DB_URL`, value: the full URI from step 1 (with the real password).
   - Name `BACKUP_PASSPHRASE`, value: a long random passphrase. Save a copy of it somewhere safe
     (it is what decrypts every backup; losing it means the backups are useless).
3. Test it: Actions tab -> "Daily encrypted database backup" -> Run workflow. A green run with an
   artifact named `portal-db-backup-N` means it works.

## Restoring

1. Download an artifact from the Actions tab.
2. Decrypt: `gpg --decrypt backup.sql.gpg > backup.sql` (asks for the passphrase).
3. Restore into a fresh Supabase project (or a local Postgres 17):
   `psql "postgresql://postgres:[password]@db.NEWPROJECT.supabase.co:5432/postgres" -f backup.sql`
4. Re-point the portal's Supabase URL/keys in `attendance/index.html` if the project changed.

## Restore test

Before launch, run the restore steps once into a throwaway Supabase project to prove the backup
actually opens. After that, repeat roughly once a month. RPO: 24 hours (nightly dump).
RTO: about an hour (create project, restore, update the page config).

## What is NOT in these backups

- Student profile photos live in Supabase Storage, not the database. The dump includes the
  database rows only. Photos can be re-uploaded by students; backing them up too is a follow-up.
- GitHub artifacts expire after 30 days, so anything older than 30 days is gone by design.
