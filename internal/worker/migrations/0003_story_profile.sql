-- What the web app needs to match the open-source studio: a real title and synopsis,
-- writing progress, chapters grouped by volume and arc, and the author's story profile.

ALTER TABLE novels
    ADD COLUMN IF NOT EXISTS synopsis        TEXT NOT NULL DEFAULT '',
    -- init | premise | outline | writing | complete, from the engine's meta/progress.json
    ADD COLUMN IF NOT EXISTS phase           TEXT NOT NULL DEFAULT '',
    -- Chapter being written or rewritten now; 0 = none.
    ADD COLUMN IF NOT EXISTS writing_chapter INTEGER NOT NULL DEFAULT 0;

-- 0 / '' for books short enough to have a flat outline.
ALTER TABLE chapters
    ADD COLUMN IF NOT EXISTS volume       INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS volume_title TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS arc          INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS arc_title    TEXT NOT NULL DEFAULT '';

-- Always read and written whole, hence JSONB. Characters describe plans for chapters that
-- are not written yet, so only the author may see this table's content.
CREATE TABLE IF NOT EXISTS novel_profiles (
    novel_id      UUID PRIMARY KEY REFERENCES novels(id) ON DELETE CASCADE,
    characters    JSONB NOT NULL DEFAULT '[]',
    relationships JSONB NOT NULL DEFAULT '[]',
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
