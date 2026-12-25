-- The author decides who can read a novel and can delete it. Until now the worker published
-- every novel that passed the quality gate without asking.

ALTER TABLE novels
    -- private | link (anyone with the address) | public (also listed in the library).
    -- Written by the web app only.
    ADD COLUMN IF NOT EXISTS visibility TEXT NOT NULL DEFAULT 'private',
    -- Set by the web app. The worker then stops the running job and erases the content; the
    -- row itself stays because usage_ledger still needs it.
    ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;

UPDATE novels SET visibility = 'public' WHERE published_at IS NOT NULL;
