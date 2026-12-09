-- The published-namespace index assumes an observed feature carries no accession; this
-- enforces it. Also names the observed kind and the renamed CHECK in the table and
-- detach-trigger comments.

-- migrate:up

-- Not exempt when retired, unlike the shape CHECKs: the namespace index keeps a retired
-- row's published accession reserved, so an accession here would be one the mint never
-- offered and a retirement could release.
ALTER TABLE qiita.exported_feature
    ADD CONSTRAINT exported_feature_observed_has_no_accession
    CHECK (entity_kind <> 'observed_feature' OR accession IS NULL);

COMMENT ON FUNCTION qiita.retire_detached_exported_feature() IS
    'Retires an exported_feature whose entity FK was just nulled by an ON DELETE '
    'SET NULL. Required for those FK actions to satisfy the one_kind and '
    'reference-iff-feature-kind CHECKs — without it, deleting a reference or a genome fails. '
    'Also rejects any UPDATE to entity_kind, accession or accession_published: the '
    'published namespace is computed from all three, and the CHECKs that guard them '
    'are exempt on the retired rows where an edit would release a reserved accession.';

COMMENT ON TABLE qiita.exported_feature IS
    'Public handle (export_feature_id) for one published feature-axis entity — a '
    'genome, a (reference, feature) membership, or a feature Qiita observed itself. '
    'Hybrid by design: the real '
    'accession wins wherever one exists and is unique, and a minted ''QF<idx>'' is '
    'the fallback for an entity with no accession or one whose accession another '
    'entity already published. Never deleted, only retired, so a published citation '
    'keeps resolving. The migration that creates this table is the single copy of '
    'the reasoning — why the accession is snapshotted, why the fallback cannot be a '
    'generated expression, why the namespace index treats a retired genome and a '
    'retired feature differently, and what a new entity kind has to update.';

-- migrate:down

COMMENT ON FUNCTION qiita.retire_detached_exported_feature() IS
    'Retires an exported_feature whose entity FK was just nulled by an ON DELETE '
    'SET NULL. Required for those FK actions to satisfy the one_kind and '
    'reference-pairs CHECKs — without it, deleting a reference or a genome fails. '
    'Also rejects any UPDATE to entity_kind, accession or accession_published: the '
    'published namespace is computed from all three, and the CHECKs that guard them '
    'are exempt on the retired rows where an edit would release a reserved accession.';

COMMENT ON TABLE qiita.exported_feature IS
    'Public handle (export_feature_id) for one published feature-axis entity — a '
    'genome, or a (reference, feature) membership. Hybrid by design: the real '
    'accession wins wherever one exists and is unique, and a minted ''QF<idx>'' is '
    'the fallback for an entity with no accession or one whose accession another '
    'entity already published. Never deleted, only retired, so a published citation '
    'keeps resolving. The migration that creates this table is the single copy of '
    'the reasoning — why the accession is snapshotted, why the fallback cannot be a '
    'generated expression, why the namespace index treats a retired genome and a '
    'retired feature differently, and what a new entity kind has to update.';

ALTER TABLE qiita.exported_feature
    DROP CONSTRAINT exported_feature_observed_has_no_accession;
