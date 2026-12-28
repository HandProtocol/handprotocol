-- ZeroBlur is deleted (koH, 2026-12-21: "Delete ZeroBlur altogether").
-- Drops the five tables migration 043 made for it. Nothing else referenced
-- them. Its storage bucket `zeroblur` (empty) was removed through the Storage
-- API, because Supabase refuses SQL deletes on storage tables. Applied to
-- production on 2026-12-21 before this file was committed.

drop table if exists command.zeroblur_login_tokens;
drop table if exists command.zeroblur_revisions;
drop table if exists command.zeroblur_media;
drop table if exists command.zeroblur_content;
drop table if exists command.zeroblur_editors;
