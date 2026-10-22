-- =============================================================
-- AkiDoct — 0003: chat attachments bucket (photos + test reports)
--
-- Attachments are a chat feature: the user can attach a photo of a
-- visible symptom or a test report; the AI extracts a short observation
-- that is fed into the interview and the report.
--
-- Retention: identical to everything else — the backend only stores bytes
-- under {userId}/{conversationId}/..., and the 24h cleanup job deletes the
-- whole conversation folder (this bucket included) along with the rows and
-- report PDF. No data outlives 24 hours.
-- =============================================================

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'chat-attachments',
  'chat-attachments',
  false,
  5242880,
  array['image/jpeg', 'image/png', 'image/webp', 'application/pdf']::text[]
)
on conflict (id) do nothing;

-- NO policies grant select/insert to anon or authenticated on this bucket.
-- Only the backend service role can read/write attachments; the client
-- fetches short-lived signed URLs through POST /api/chat/attachment/sign,
-- which re-verifies ownership and expiry server-side.
