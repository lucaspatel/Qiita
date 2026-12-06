### Added

- **The pool's sample list says where each sample sat (#N).** `GET
  /sequencing-run/{run}/sequenced-pool/{pool}/sequenced-sample/list` items carry
  `input_plate`, `input_well` and `prepped_well`, read from the pool's stored pre-flight.
  All three are null for a pool with no readable pre-flight (an ENA import); `input_well`
  is null on a PacBio sheet, which records none.
