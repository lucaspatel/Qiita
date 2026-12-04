-- migrate:up
-- =============================================================================
-- AMPLICON FEATURE (an amplicon run's claim on each ASV feature it observed)
-- =============================================================================
-- An ASV is minted into the shared qiita.feature space, so one whose bytes match a
-- reference sequence shares that sequence's feature_idx. The lake's
-- amplicon_membership names the feature, but a reference delete reads only Postgres
-- (`actions.reference.delete_reference_cascade`), so without this row it would delete
-- the feature of an ASV no table has published yet, and a later table over the run
-- could not name it. The assembly twin is qiita.assembly_membership.
--
-- Written by `finalize-amplicon-sample` with the run's gate, so every sample the gate
-- holds 'completed' has its ASVs claimed. Runs that finished before this table get
-- theirs from `qiita-admin backfill amplicon-feature`.
CREATE TABLE qiita.amplicon_feature (
    -- RESTRICT on both, like qiita.assembly_membership: a delete that would drop a
    -- claimed feature, or the run, fails rather than leave the lake naming nothing.
    processing_idx BIGINT NOT NULL
        REFERENCES qiita.processing(processing_idx) ON DELETE RESTRICT,
    feature_idx    BIGINT NOT NULL REFERENCES qiita.feature(feature_idx) ON DELETE RESTRICT,
    PRIMARY KEY (processing_idx, feature_idx)
);

-- The reference delete reads by feature; the PRIMARY KEY leads with processing_idx.
CREATE INDEX amplicon_feature_feature_idx ON qiita.amplicon_feature (feature_idx);

COMMENT ON TABLE qiita.amplicon_feature IS
    'An amplicon run''s claim on each ASV feature it observed, so a reference delete '
    'keeps a feature an ASV shares with a reference sequence. Written by '
    'finalize-amplicon-sample with the run''s qiita.amplicon_sample gate.';

-- migrate:down
DROP TABLE IF EXISTS qiita.amplicon_feature;
