-- Seed verification: any row returned rejects the seed. Run after every `task seed`.
-- Keep statement separators out of comments. The harness splits this file on
-- them before it strips comment-only lines.
-- Q1: orphan edges. Q2: orphan evidence. Q3: confirmed claims without a source.
-- Q4: URLs the handlers would reject. Seeds bypass the API, so the scheme gate
-- has to be repeated here, and http stays valid only for archived citations.
-- The length/space bounds catch a deliberately malformed `https://` value that
-- a prefix test alone would wave through.
SELECT 'orphan_edge' AS chk, id FROM band_members WHERE band_id NOT IN (SELECT id FROM bands) OR member_id NOT IN (SELECT id FROM members) UNION ALL SELECT 'orphan_edge', id FROM releases WHERE band_id NOT IN (SELECT id FROM bands) UNION ALL SELECT 'orphan_edge', id FROM media_links WHERE (release_id IS NULL) = (band_id IS NULL) OR (release_id NOT IN (SELECT id FROM releases)) OR (band_id NOT IN (SELECT id FROM bands)) UNION ALL SELECT 'orphan_edge', id FROM band_links WHERE band_id NOT IN (SELECT id FROM bands);
SELECT 'orphan_evidence' AS chk, id FROM claim_sources WHERE entity_id NOT IN (SELECT id FROM bands UNION ALL SELECT id FROM members UNION ALL SELECT id FROM band_members UNION ALL SELECT id FROM releases UNION ALL SELECT id FROM media_links);
SELECT 'unsourced_confirmed' AS chk, id FROM claim_sources WHERE status='confirmed' AND (source_url IS NULL OR source_url='' OR accessed_at IS NULL OR accessed_at='');
SELECT 'insecure_url' AS chk, id FROM claim_sources WHERE (source_url NOT LIKE 'http://%' AND source_url NOT LIKE 'https://%') OR length(source_url) <= 8 OR instr(source_url, ' ') > 0 UNION ALL SELECT 'insecure_url', id FROM media_links WHERE url NOT LIKE 'https://%' OR length(url) <= 8 OR instr(url, ' ') > 0 OR (embed_url IS NOT NULL AND embed_url<>'' AND (embed_url NOT LIKE 'https://%' OR length(embed_url) <= 8 OR instr(embed_url, ' ') > 0)) UNION ALL SELECT 'insecure_url', id FROM band_links WHERE url NOT LIKE 'https://%' OR length(url) <= 8 OR instr(url, ' ') > 0;
