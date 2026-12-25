-- Chapter-by-chapter writing: the author reads, corrects and approves each chapter, as in the
-- open-source studio. Limits move from the web app's code to a table its admin page edits.

ALTER TABLE novels
    -- review: one chapter per run, readers see a chapter once it is approved.
    -- auto: several chapters per run, readers see them at once.
    -- Written by the web app. Novels that already exist keep working the way they did.
    ADD COLUMN IF NOT EXISTS advance_mode TEXT NOT NULL DEFAULT 'auto',
    -- Last approved chapter; only meaningful in review mode.
    ADD COLUMN IF NOT EXISTS approved_through INT NOT NULL DEFAULT 0;
ALTER TABLE novels ALTER COLUMN advance_mode SET DEFAULT 'review';

ALTER TABLE generation_jobs
    -- The author's feedback to act on before anything else. The worker clears it once the
    -- engine has taken it over, so a retry does not apply it twice.
    ADD COLUMN IF NOT EXISTS instruction TEXT NOT NULL DEFAULT '',
    -- What the AI answered to that feedback, for example a question back.
    ADD COLUMN IF NOT EXISTS reply TEXT NOT NULL DEFAULT '',
    -- Counts against the account's daily chapters. The web app sets what was asked for; the
    -- worker lowers it to what was written.
    ADD COLUMN IF NOT EXISTS chapters_charged INT NOT NULL DEFAULT 0;

-- The author's own version of a chapter, waiting for the next run to hand it to the engine.
-- Until then the web app shows it instead of the stored text.
CREATE TABLE IF NOT EXISTS chapter_edits (
    novel_id   UUID NOT NULL REFERENCES novels(id) ON DELETE CASCADE,
    number     INT NOT NULL,
    title      TEXT NOT NULL,
    body       TEXT NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (novel_id, number)
);

-- One row, edited on the web app's /admin page.
CREATE TABLE IF NOT EXISTS platform_settings (
    id                BOOLEAN PRIMARY KEY DEFAULT true CHECK (id),
    chapters_per_day  INT NOT NULL DEFAULT 10,           -- per account
    usd_per_day       NUMERIC(10, 4) NOT NULL DEFAULT 1, -- per account
    chapters_per_run  INT NOT NULL DEFAULT 5,            -- in auto mode
    total_usd_per_day NUMERIC(10, 4),                    -- all accounts; NULL: the worker's DAILY_BUDGET_USD
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO platform_settings DEFAULT VALUES ON CONFLICT DO NOTHING;
