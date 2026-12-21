-- Candidate tenant names only. Check DNS routing before issuing certificates.
SELECT host FROM store_domains WHERE verified_at <= now() ORDER BY host;
