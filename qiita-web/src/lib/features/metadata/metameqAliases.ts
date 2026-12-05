// metameq's field names that Qiita spells differently. A Qiita sheet carries the global
// fields under their internal names and some standard fields under the EBI/Qiita
// spelling; metameq checks each under its own name, so a sheet column named here is
// also handed to metameq as that field, and its findings come back to the column.

/** metameq field -> the sheet columns that hold it, first found wins. */
export const METAMEQ_ALIASES: Record<string, string[]> = {
  collection_date: ['collection_timestamp'],
  env_biome: ['broad_scale_environmental_context'],
  env_feature: ['local_environmental_context'],
  env_material: ['environmental_medium'],
  geo_loc_name: ['geographic_location_country_or_sea'],
  host_taxid: ['host_taxon_id'],
  latitude: ['geographic_location_latitude'],
  longitude: ['geographic_location_longitude'],
  sex: ['host_sex']
};
