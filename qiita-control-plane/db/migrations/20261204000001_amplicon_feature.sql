-- migrate:up
-- =============================================================================
-- AMPLICON FEATURE (an amplicon run's claim on each ASV feature it observed)
-- =============================================================================
-- A reference delete keeps a feature a run claims here
-- (`actions.reference.delete_reference_cascade` says why it must).
--
-- Written by `finalize-amplicon-sample` in the transaction that closes the run's gate,
-- so every prep_sample the gate holds 'completed' has its ASVs claimed. Runs that
-- finished before this table get theirs from `qiita-admin backfill amplicon-feature`.
-- A claim is never released: a re-run that no longer observes an ASV leaves its claim,
-- which only keeps a feature row.
CREATE TABLE qiita.amplicon_feature (
    -- RESTRICT, like qiita.amplicon_sample: a delete that would drop a claimed feature,
    -- or the run, fails rather than leave the lake naming nothing.
    processing_idx BIGINT NOT NULL
        REFERENCES qiita.processing(processing_idx) ON DELETE RESTRICT,
    feature_idx    BIGINT NOT NULL REFERENCES qiita.feature(feature_idx) ON DELETE RESTRICT,
    PRIMARY KEY (processing_idx, feature_idx)
);

-- The reference delete reads by feature; the PRIMARY KEY leads with processing_idx.
CREATE INDEX amplicon_feature_feature_idx ON qiita.amplicon_feature (feature_idx);

COMMENT ON TABLE qiita.amplicon_feature IS
    'An amplicon run''s claim on each ASV feature it observed, which a reference delete '
    'keeps. Written by finalize-amplicon-sample with the run''s qiita.amplicon_sample '
    'gate; never released.';

-- migrate:down
DROP TABLE IF EXISTS qiita.amplicon_feature;
