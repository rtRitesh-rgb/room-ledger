-- Run once in the SQL editor of the Supabase project that holds your receipts (or any project).
-- Public bucket for the Android APK + version.json. Only scripts/publish-update.mjs (service_role key) can write to it;
-- no policies are added, so the anon key cannot upload, overwrite or delete anything.
-- Note: Supabase's free plan caps a single file at 50 MB (Project settings → Storage). A debug APK is usually below that.
insert into storage.buckets (id, name, public)
values ('app-updates', 'app-updates', true)
on conflict (id) do update set public = true;
