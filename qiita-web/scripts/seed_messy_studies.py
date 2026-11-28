"""Seed a local Qiita with studies whose sample metadata is wrong in the ways real
sheets are wrong, as a testing ground for metadata review and repair.

Each study has its own kind of mess (spelling and case drift, Excel damage, units in
numbers, legacy missing-value terms, controls dressed as hosts, unknown sample types).
The sheets are generated from a fixed seed, so a run is reproducible; a study whose
title already exists is skipped, so a rerun only adds what is missing.

    uv run --no-project python scripts/seed_messy_studies.py \
        --base http://127.0.0.1:8180 --token-file ~/.qiita-local/v2/secrets/admin.token

`--out DIR` also writes each sheet as a TSV (to drop into Add samples); `--dry-run`
writes the TSVs and touches no server. Local stacks only: it creates studies.
"""

from __future__ import annotations

import argparse
import csv
import json
import random
import sys
import urllib.error
import urllib.request
from collections.abc import Callable
from pathlib import Path

TITLE_PREFIX = "Seed: "
# The bulk import's caps (qiita_common.models.biosample); a sheet over either is sent
# in several requests.
MAX_ROWS = 2_000
MAX_VALUES = 25_000

Sheet = tuple[list[str], list[dict[str, str]]]


def pick(rng: random.Random, weighted: list[tuple[str, int]]) -> str:
    values, weights = zip(*weighted, strict=True)
    return rng.choices(values, weights)[0]


def human_gut(rng: random.Random) -> Sheet:
    """Spelling and case drift, units inside numbers, mixed date formats, and
    blanks filled in with the hosts' values."""
    headers = [
        "sample_name",
        "sample_type",
        "host_common_name",
        "host_taxid",
        "host_subject_id",
        "sex",
        "age",
        "age_units",
        "bmi",
        "collection_timestamp",
        "geo_loc_name",
        "latitude",
        "longitude",
        "elevation",
        "env_biome",
        "env_feature",
        "env_material",
        "env_package",
        "empo_1",
        "empo_2",
        "empo_3",
        "scientific_name",
        "taxon_id",
        "physical_specimen_remaining",
        "dna_extracted",
        "description",
        "title",
    ]
    rows = []
    for i in range(1, 121):
        blank = i % 24 == 0
        subj = f"HG{(i - 1) // 3 + 1:03d}"
        r = {"sample_name": f"HG.{i:04d}" if i % 17 else f"hg.{i:04d}"}
        if blank:
            r |= {
                "sample_type": pick(
                    rng, [("control blank", 2), ("blank", 2), ("BLANK", 1), ("water", 1)]
                ),
                "host_common_name": pick(rng, [("human", 2), ("not applicable", 1)]),
                "host_taxid": "9606",
                "host_subject_id": "blank",
                "description": "extraction blank",
            }
        else:
            r |= {
                "sample_type": pick(
                    rng,
                    [("stool", 8), ("Stool", 3), ("feces", 2), ("stool ", 1), ("Stool sample", 1)],
                ),
                "host_common_name": pick(
                    rng, [("human", 8), ("Human", 3), ("homo sapiens", 1), ("humna", 1)]
                ),
                "host_taxid": pick(rng, [("9606", 10), ("9606.0", 2), ("human", 1)]),
                "host_subject_id": subj,
                "sex": pick(
                    rng,
                    [("male", 4), ("female", 4), ("M", 2), ("F", 2), ("Female", 1), ("unknown", 1)],
                ),
                "age": pick(
                    rng,
                    [
                        (str(rng.randint(18, 80)), 8),
                        (f"{rng.randint(18, 80)} years", 2),
                        ("NA", 1),
                        (">65", 1),
                    ],
                ),
                "age_units": pick(rng, [("years", 8), ("yrs", 1), ("Years", 1)]),
                "bmi": pick(
                    rng,
                    [
                        (f"{rng.uniform(18, 35):.1f}", 7),
                        (f"{rng.uniform(18, 35):.1f}".replace(".", ","), 2),
                        ("unknown", 1),
                    ],
                ),
                "description": f"stool from {subj}",
            }
        day = rng.randint(1, 28)
        r["collection_timestamp"] = pick(
            rng,
            [
                (f"2019-03-{day:02d} 09:30", 6),
                (f"3/{day}/19", 3),
                (f"{day}/03/2019", 1),
                ("March 2019", 1),
                ("2019", 1),
            ],
        )
        r["geo_loc_name"] = pick(
            rng,
            [
                ("USA:CA:San Diego", 6),
                ("USA", 2),
                ("United States of America", 1),
                ("USA: CA", 1),
                ("San Diego", 1),
            ],
        )
        lat, lon = 32.88 + rng.uniform(-0.05, 0.05), -117.23 + rng.uniform(-0.05, 0.05)
        if i % 29 == 0:
            lat, lon = lon, lat  # swapped
        r["latitude"] = pick(rng, [(f"{lat:.4f}", 8), (f"{abs(lat):.2f}N", 1), ("not provided", 1)])
        r["longitude"] = pick(rng, [(f"{lon:.4f}", 8), (f"{abs(lon):.2f}W", 1), ("0", 1)])
        r["elevation"] = pick(rng, [("120", 6), ("120m", 2), ("120.0 m", 1)])
        r["env_biome"] = pick(rng, [("urban biome", 3), ("ENVO:urban biome", 2), ("urban", 1)])
        r["env_feature"] = pick(rng, [("human-associated habitat", 3), ("human-associated", 1)])
        r["env_material"] = pick(rng, [("feces", 5), ("fecal material", 2), ("Feces", 1)])
        r["env_package"] = pick(rng, [("human-gut", 5), ("human gut", 2), ("host-associated", 1)])
        r["empo_1"] = pick(rng, [("Host-associated", 5), ("host-associated", 2), ("Animal", 1)])
        r["empo_2"] = pick(rng, [("Animal", 6), ("animal", 2)])
        r["empo_3"] = pick(
            rng, [("Animal distal gut", 5), ("Animal Distal Gut", 2), ("animal gut", 1)]
        )
        r["scientific_name"] = pick(
            rng, [("human gut metagenome", 6), ("Human gut metagenome", 2), ("metagenome", 1)]
        )
        r["taxon_id"] = pick(rng, [("408170", 7), ("408170.0", 1), ("human gut metagenome", 1)])
        r["physical_specimen_remaining"] = pick(
            rng, [("TRUE", 4), ("Y", 2), ("yes", 2), ("false", 1)]
        )
        r["dna_extracted"] = pick(rng, [("TRUE", 5), ("Yes", 2), ("1", 1)])
        r["title"] = "Human gut cohort"
        rows.append(r)
    return headers, rows


def mouse_excel(rng: random.Random) -> Sheet:
    """A sheet that went through Excel: serial dates, scientific notation, error
    cells, booleans, and a host taxid that disagrees with the host name."""
    headers = [
        "sample_name",
        "sample_type",
        "host_common_name",
        "host_taxid",
        "host_subject_id",
        "cage_id",
        "genotype",
        "collection_timestamp",
        "days_post_colonization",
        "weight_g",
        "cfu_per_g",
        "geo_loc_name",
        "latitude",
        "longitude",
        "env_biome",
        "env_feature",
        "env_material",
        "empo_1",
        "empo_2",
        "empo_3",
        "scientific_name",
        "taxon_id",
        "physical_specimen_remaining",
        "dna_extracted",
        "description",
        "title",
    ]
    rows = []
    for i in range(1, 97):
        mouse = f"M{(i - 1) // 4 + 1:02d}"
        r = {
            "sample_name": f"MX.{mouse}.d{(i - 1) % 4 * 7}",
            "sample_type": pick(
                rng, [("stool", 6), ("cecal content", 2), ("Cecum", 1), ("fecal culture", 1)]
            ),
            "host_common_name": pick(rng, [("mouse", 7), ("Mouse", 2), ("Mus musculus", 1)]),
            "host_taxid": pick(rng, [("10090", 7), ("10091", 1), ("1.01E+04", 1), ("#N/A", 1)]),
            "host_subject_id": mouse,
            "cage_id": pick(rng, [(str(rng.randint(1, 6)), 8), ("#REF!", 1)]),
            "genotype": pick(rng, [("WT", 4), ("wild type", 2), ("KO", 3), ("Il10-/-", 1)]),
            "collection_timestamp": pick(
                rng,
                [
                    (str(43500 + i), 4),
                    (f"2019-02-{i % 28 + 1:02d}", 4),
                    (f"2/{i % 28 + 1}/2019 0:00", 2),
                ],
            ),
            "days_post_colonization": str((i - 1) % 4 * 7),
            "weight_g": pick(
                rng,
                [
                    (f"{rng.uniform(18, 28):.1f}", 7),
                    (f"{rng.uniform(18, 28):.1f} g", 2),
                    ("#VALUE!", 1),
                ],
            ),
            "cfu_per_g": pick(
                rng,
                [
                    (f"{rng.uniform(1, 9):.2f}E+0{rng.randint(6, 9)}", 6),
                    (str(rng.randint(10**6, 10**9)), 3),
                ],
            ),
            "geo_loc_name": "USA:CA:San Diego",
            "latitude": "32.88",
            "longitude": "-117.23",
            "env_biome": "urban biome",
            "env_feature": "animal-associated habitat",
            "env_material": pick(rng, [("feces", 6), ("fecal material", 2), ("caecum content", 1)]),
            "empo_1": "Host-associated",
            "empo_2": "Animal",
            "empo_3": pick(rng, [("Animal distal gut", 6), ("Animal corpus", 1)]),
            "scientific_name": pick(rng, [("mouse gut metagenome", 7), ("Mus musculus", 1)]),
            "taxon_id": pick(rng, [("410661", 7), ("10090", 1)]),
            "physical_specimen_remaining": pick(rng, [("TRUE", 5), ("FALSE", 3)]),
            "dna_extracted": "TRUE",
            "description": f"mouse {mouse}",
            "title": "Mouse colonization",
        }
        rows.append(r)
    return headers, rows


def soil_transect(rng: random.Random) -> Sheet:
    """No host, and the host columns filled every way 'none' can be written; depth
    with units, coordinates in degrees-minutes, and no collection_timestamp at all."""
    headers = [
        "sample_name",
        "sample_type",
        "host_common_name",
        "host_taxid",
        "host_subject_id",
        "depth",
        "sampling_depth",
        "ph",
        "elevation",
        "geo_loc_name",
        "latitude",
        "longitude",
        "env_biome",
        "env_feature",
        "env_material",
        "env_package",
        "empo_1",
        "empo_2",
        "empo_3",
        "scientific_name",
        "taxon_id",
        "description",
        "title",
    ]
    rows = []
    for i in range(1, 61):
        site = (i - 1) // 6 + 1
        lat, lon = 33.0 + site * 0.01, -116.5 - site * 0.01
        r = {
            "sample_name": f"SOIL.T{site}.{(i - 1) % 6 + 1}",
            "sample_type": pick(rng, [("soil", 6), ("Soil", 2), ("sediment", 2), ("sand?", 1)]),
            "host_common_name": pick(
                rng, [("not applicable", 4), ("NA", 2), ("none", 1), ("n/a", 1)]
            ),
            "host_taxid": pick(rng, [("not applicable", 4), ("NA", 2), ("0", 1)]),
            "host_subject_id": pick(rng, [(f"T{site}", 6), ("not applicable", 2)]),
            # `depth` is a numeric global field, which refuses a value it cannot
            # parse (and with it the whole sheet); the unit mess goes alongside.
            "depth": pick(rng, [("10", 3), ("20", 2), ("0.1", 1)]),
            "sampling_depth": pick(
                rng, [("10", 3), ("10cm", 3), ("0.1 m", 1), ("10-20", 2), ("surface", 1)]
            ),
            "ph": pick(rng, [(f"{rng.uniform(5.5, 8):.1f}", 6), ("6.5-7", 1), ("neutral", 1)]),
            "elevation": pick(
                rng, [(str(400 + site * 12), 6), ("sea level", 1), (f"{400 + site * 12} ft", 1)]
            ),
            "geo_loc_name": pick(
                rng, [("USA:CA:Anza-Borrego", 5), ("USA:California", 2), ("Anza Borrego Desert", 1)]
            ),
            "latitude": pick(rng, [(f"{lat:.4f}", 6), (f"{int(lat)}°{(lat % 1) * 60:.1f}'N", 2)]),
            "longitude": pick(
                rng, [(f"{lon:.4f}", 6), (f"{int(abs(lon))}°{(abs(lon) % 1) * 60:.1f}'W", 2)]
            ),
            "env_biome": pick(rng, [("desert biome", 5), ("hot desert biome", 2), ("Desert", 1)]),
            "env_feature": pick(rng, [("desert", 4), ("sand dune", 2)]),
            "env_material": pick(rng, [("soil", 5), ("sand", 2), ("sediment", 2)]),
            "env_package": pick(rng, [("soil", 5), ("sediment", 2), ("Soil", 1)]),
            "empo_1": pick(rng, [("Free-living", 6), ("free living", 2)]),
            "empo_2": pick(rng, [("Non-saline", 6), ("Saline", 1)]),
            "empo_3": pick(
                rng, [("Soil (non-saline)", 5), ("Soil", 2), ("Sediment (non-saline)", 2)]
            ),
            "scientific_name": pick(
                rng, [("soil metagenome", 6), ("Soil metagenome", 1), ("sediment metagenome", 1)]
            ),
            "taxon_id": pick(rng, [("410658", 6), ("749907", 2)]),
            "description": f"transect {site}",
            "title": "Desert soil transect",
        }
        rows.append(r)
    return headers, rows


def legacy_export(rng: random.Random) -> Sheet:
    """A legacy Qiita sample-information file: prefixed sample names, qiita_ columns,
    and every case and spelling of the missing-value terms."""
    headers = [
        "sample_name",
        "anonymized_name",
        "qiita_study_id",
        "qiita_empo_1",
        "sample_type",
        "host_common_name",
        "host_taxid",
        "host_subject_id",
        "host_age",
        "host_age_units",
        "sex",
        "collection_timestamp",
        "geo_loc_name",
        "latitude",
        "longitude",
        "env_biome",
        "env_feature",
        "env_material",
        "env_package",
        "empo_1",
        "empo_2",
        "empo_3",
        "physical_specimen_location",
        "scientific_name",
        "taxon_id",
        "description",
        "title",
    ]
    missing = [
        ("missing: not provided", 4),
        ("Missing: Not provided", 2),
        ("not provided", 2),
        ("missing: not collected", 2),
        ("Not applicable", 1),
        ("missing", 1),
        ("unknown", 1),
    ]
    rows = []
    for i in range(1, 81):
        r = {
            "sample_name": f"10317.{i:06d}",
            "anonymized_name": f"{i:06d}",
            "qiita_study_id": "10317",
            "qiita_empo_1": "Host-associated",
            "sample_type": pick(rng, [("Stool", 6), ("stool", 2), ("Oral", 1), ("Skin", 1)]),
            "host_common_name": pick(rng, [("human", 8), ("dog", 1)]),
            "host_taxid": pick(rng, [("9606", 8), ("9615", 1)]),
            "host_subject_id": f"{rng.randint(10**8, 10**9 - 1)}",
            "host_age": pick(rng, [(str(rng.randint(2, 90)), 6)] + missing),
            "host_age_units": pick(rng, [("years", 6)] + missing),
            "sex": pick(rng, [("male", 4), ("female", 4)] + missing),
            "collection_timestamp": pick(
                rng, [(f"2016-{rng.randint(1, 12):02d}-{rng.randint(1, 28):02d}", 6)] + missing
            ),
            "geo_loc_name": pick(rng, [("USA:CO", 3), ("United Kingdom", 2), ("USA", 1)] + missing),
            "latitude": pick(rng, [(f"{rng.uniform(25, 55):.1f}", 5)] + missing),
            "longitude": pick(rng, [(f"{rng.uniform(-120, 0):.1f}", 5)] + missing),
            "env_biome": "dense settlement biome",
            "env_feature": "human-associated habitat",
            "env_material": pick(rng, [("feces", 6), ("oral cavity", 1), ("sebum", 1)]),
            "env_package": pick(rng, [("human-gut", 6), ("human-oral", 1), ("human-skin", 1)]),
            "empo_1": "Host-associated",
            "empo_2": "Animal",
            "empo_3": pick(
                rng, [("Animal distal gut", 6), ("Animal secretion", 1), ("Animal surface", 1)]
            ),
            "physical_specimen_location": pick(rng, [("UCSDMI", 6), ("ucsd", 1)] + missing),
            "scientific_name": pick(
                rng,
                [
                    ("human gut metagenome", 6),
                    ("human oral metagenome", 1),
                    ("human skin metagenome", 1),
                ],
            ),
            "taxon_id": pick(rng, [("408170", 6), ("447426", 1), ("539655", 1)]),
            "description": pick(rng, [("American Gut Project sample", 6)] + missing),
            "title": "American Gut Project",
        }
        rows.append(r)
    return headers, rows


def zoo(rng: random.Random) -> Sheet:
    """Several hosts, some named by common name, some by species, some unknown to
    the standard; taxids that don't match the name."""
    hosts = [
        ("dog", "9615"),
        ("Dog", "9615"),
        ("canine", "9615"),
        ("Canis lupus familiaris", "9615"),
        ("cat", "9685"),
        ("Cat", "9615"),
        ("horse", "9796"),
        ("tortoise", "8478"),
        ("giraffe", "9894"),
    ]
    headers = [
        "sample_name",
        "sample_type",
        "host_common_name",
        "host_taxid",
        "host_scientific_name",
        "host_subject_id",
        "body_site",
        "collection_timestamp",
        "geo_loc_name",
        "latitude",
        "longitude",
        "env_biome",
        "env_feature",
        "env_material",
        "empo_1",
        "empo_2",
        "empo_3",
        "scientific_name",
        "taxon_id",
        "description",
        "title",
    ]
    rows = []
    for i in range(1, 73):
        host, taxid = rng.choice(hosts)
        st = pick(
            rng,
            [
                ("stool", 4),
                ("saliva", 2),
                ("Oral swab", 1),
                ("skin", 2),
                ("skin swab", 1),
                ("fur", 1),
            ],
        )
        r = {
            "sample_name": f"ZOO.{i:03d}",
            "sample_type": st,
            "host_common_name": host,
            "host_taxid": taxid,
            "host_scientific_name": pick(
                rng,
                [
                    ("Canis lupus familiaris", 2),
                    ("Felis catus", 2),
                    ("Equus caballus", 1),
                    ("not provided", 1),
                ],
            ),
            "host_subject_id": f"animal{rng.randint(1, 30)}",
            "body_site": pick(
                rng, [("UBERON:feces", 3), ("UBERON:mouth", 1), ("UBERON:skin", 1), ("gut", 1)]
            ),
            "collection_timestamp": f"2021-0{rng.randint(1, 9)}-{rng.randint(10, 28)}",
            "geo_loc_name": pick(rng, [("USA:CA:San Diego", 5), ("USA:CA:Escondido", 2)]),
            "latitude": f"{32.7 + rng.uniform(0, 0.4):.3f}",
            "longitude": f"{-117.1 + rng.uniform(-0.1, 0.1):.3f}",
            "env_biome": "urban biome",
            "env_feature": "animal-associated habitat",
            "env_material": pick(rng, [("feces", 4), ("saliva", 1), ("skin", 1)]),
            "empo_1": "Host-associated",
            "empo_2": "Animal",
            "empo_3": pick(
                rng, [("Animal distal gut", 4), ("Animal secretion", 1), ("Animal surface", 1)]
            ),
            "scientific_name": pick(
                rng, [("gut metagenome", 4), ("oral metagenome", 1), ("skin metagenome", 1)]
            ),
            "taxon_id": pick(rng, [("749906", 4), ("1903409", 1), ("539655", 1)]),
            "description": f"{host} {st}",
            "title": "Zoo and companion animals",
        }
        rows.append(r)
    return headers, rows


def controls_batch(rng: random.Random) -> Sheet:
    """An extraction batch that is mostly controls, each kind written several ways,
    with host and environment columns filled in for them anyway."""
    kinds = [
        ("control blank", 3),
        ("extraction blank", 3),
        ("Extraction Blank", 1),
        ("PCR blank", 2),
        ("NTC", 1),
        ("water", 1),
        ("mock community", 2),
        ("ZymoBIOMICS", 1),
        ("positive control", 1),
    ]
    headers = [
        "sample_name",
        "sample_type",
        "control_type",
        "host_common_name",
        "host_taxid",
        "collection_timestamp",
        "geo_loc_name",
        "latitude",
        "longitude",
        "env_biome",
        "env_feature",
        "env_material",
        "empo_1",
        "empo_2",
        "empo_3",
        "scientific_name",
        "taxon_id",
        "description",
        "title",
    ]
    rows = []
    for i in range(1, 49):
        real = i % 4 == 0
        kind = "stool" if real else pick(rng, kinds)
        r = {
            "sample_name": f"BATCH7.{'S' if real else 'C'}{i:02d}",
            "sample_type": kind,
            "control_type": "not applicable"
            if real
            else pick(rng, [("negative", 3), ("positive", 1), (kind, 1)]),
            "host_common_name": "human"
            if real
            else pick(rng, [("not applicable", 3), ("human", 2), ("none", 1)]),
            "host_taxid": "9606" if real else pick(rng, [("not applicable", 3), ("9606", 2)]),
            "collection_timestamp": pick(
                rng, [("2022-05-04", 5), ("5/4/22", 2), ("not applicable", 1)]
            ),
            "geo_loc_name": pick(rng, [("USA:CA:San Diego", 5), ("not applicable", 1)]),
            "latitude": pick(rng, [("32.88", 5), ("not applicable", 1), ("0", 1)]),
            "longitude": pick(rng, [("-117.23", 5), ("not applicable", 1), ("0", 1)]),
            "env_biome": pick(rng, [("urban biome", 3), ("not applicable", 1)]),
            "env_feature": pick(
                rng, [("research facility", 2), ("laboratory", 1), ("not applicable", 1)]
            ),
            "env_material": pick(rng, [("sterile water", 2), ("feces", 1), ("not applicable", 1)]),
            "empo_1": pick(rng, [("Control", 4), ("control", 1), ("Host-associated", 1)]),
            "empo_2": pick(rng, [("Negative", 3), ("Positive", 1), ("negative", 1)]),
            "empo_3": pick(rng, [("Sterile water blank", 3), ("Mock community", 1), ("blank", 1)]),
            "scientific_name": pick(
                rng, [("metagenome", 3), ("synthetic metagenome", 1), ("human gut metagenome", 1)]
            ),
            "taxon_id": pick(rng, [("256318", 3), ("412755", 1), ("408170", 1)]),
            "description": kind,
            "title": "Extraction batch 7",
        }
        rows.append(r)
    return headers, rows


def almost_clean(rng: random.Random) -> Sheet:
    """Valid but for a handful of cells, so a fix shows as a small change."""
    headers, rows = human_gut(random.Random(0))
    clean = {
        "sample_type": "stool",
        "host_common_name": "human",
        "host_taxid": "9606",
        "sex": "female",
        "age_units": "years",
        "geo_loc_name": "USA:CA:San Diego",
        "elevation": "120",
        "env_biome": "urban biome",
        "env_feature": "human-associated habitat",
        "env_material": "feces",
        "env_package": "human-gut",
        "empo_1": "Host-associated",
        "empo_2": "Animal",
        "empo_3": "Animal distal gut",
        "scientific_name": "human gut metagenome",
        "taxon_id": "408170",
        "physical_specimen_remaining": "TRUE",
        "dna_extracted": "TRUE",
    }
    out = []
    for i, r in enumerate(rows[:40], start=1):
        r = r | clean
        r["sample_name"] = f"AC.{i:03d}"
        r["host_subject_id"] = f"AC{(i - 1) // 2 + 1:02d}"
        r["age"] = str(20 + i)
        r["bmi"] = f"{21 + (i % 7) * 0.5:.1f}"
        r["collection_timestamp"] = f"2023-06-{i % 28 + 1:02d} 10:00"
        r["latitude"], r["longitude"] = "32.8801", "-117.2340"
        r["title"] = "Almost clean cohort"
        out.append(r)
    out[4]["sex"] = "Female"
    out[11]["host_common_name"] = "Human"
    out[17]["collection_timestamp"] = "6/18/23"
    out[23]["env_material"] = "fecal material"
    out[31]["taxon_id"] = "408170.0"
    return headers, out


def junk_columns(rng: random.Random) -> Sheet:
    """Headers as people type them: spaces, capitals, units, an Excel 'Unnamed'
    column, and two columns that mean the same thing."""
    headers = [
        "Sample Name",
        "Sample Type",
        "Host",
        "Collection Date",
        "Lat.",
        "Long.",
        "Weight (kg)",
        "Temp °C",
        "Unnamed: 8",
        "sex",
        "Gender",
        "Notes",
    ]
    rows = []
    for i in range(1, 33):
        rows.append(
            {
                "Sample Name": f"JUNK-{i:02d}",
                "Sample Type": pick(rng, [("stool", 4), ("Stool", 1), ("saliva", 1)]),
                "Host": pick(rng, [("human", 4), ("Homo sapiens", 1)]),
                "Collection Date": pick(rng, [(f"2024-01-{i:02d}", 3), (f"1/{i}/2024", 2)]),
                "Lat.": f"{32.7 + i * 0.001:.3f}",
                "Long.": f"{-117.1 - i * 0.001:.3f}",
                "Weight (kg)": pick(
                    rng,
                    [(f"{rng.uniform(50, 100):.0f}", 4), (f"{rng.uniform(110, 220):.0f} lbs", 1)],
                ),
                "Temp °C": f"{rng.uniform(-80, -70):.0f}",
                "Unnamed: 8": pick(rng, [("x", 1), ("", 4)]),
                "sex": pick(rng, [("M", 1), ("F", 1)]),
                "Gender": pick(rng, [("male", 1), ("female", 1)]),
                "Notes": pick(rng, [("", 4), ("redo extraction", 1), ("tube cracked", 1)]),
            }
        )
    return headers, rows


# (title, alias, description, legacy Qiita id or None, sheet builder)
STUDIES: list[tuple[str, str, str, str | None, Callable[[random.Random], Sheet]]] = [
    (
        "Human gut cohort",
        "messy-human-gut",
        "Spelling and case drift, units in numbers, mixed dates, blanks with host values.",
        None,
        human_gut,
    ),
    (
        "Mouse colonization",
        "messy-mouse-excel",
        "A sheet that went through Excel.",
        None,
        mouse_excel,
    ),
    (
        "Desert soil transect",
        "messy-soil",
        "No host; 'none' written every way; depth with units; no collection date.",
        None,
        soil_transect,
    ),
    (
        "American Gut Project (legacy export)",
        "messy-legacy",
        "A legacy Qiita sample-information file.",
        "10317",
        legacy_export,
    ),
    (
        "Zoo and companion animals",
        "messy-zoo",
        "Hosts named every way, some unknown to the standard.",
        None,
        zoo,
    ),
    (
        "Extraction batch 7",
        "messy-controls",
        "Mostly controls, each kind written several ways.",
        None,
        controls_batch,
    ),
    ("Almost clean cohort", "messy-almost-clean", "Valid but for five cells.", None, almost_clean),
    ("Hand-typed headers", "messy-headers", "Headers as people type them.", None, junk_columns),
]


class Api:
    def __init__(self, base: str, token: str) -> None:
        self.base = base.rstrip("/") + "/api/v1"
        self.token = token

    def __call__(self, method: str, path: str, body: object | None = None):
        req = urllib.request.Request(
            self.base + path,
            method=method,
            data=None if body is None else json.dumps(body).encode(),
            headers={"Authorization": f"Bearer {self.token}", "Content-Type": "application/json"},
        )
        try:
            with urllib.request.urlopen(req) as r:
                return json.loads(r.read() or b"{}")
        except urllib.error.HTTPError as e:
            sys.exit(f"{method} {path}: HTTP {e.code}: {e.read().decode()[:2000]}")


def existing_studies(api: Api) -> dict[str, dict]:
    by_title: dict[str, dict] = {}
    after = None
    while True:
        page = api("GET", "/study" + (f"?after_study_idx={after}" if after else ""))
        by_title |= {s["title"]: s for s in page["studies"]}
        after = page.get("next_after_study_idx")
        if not after:
            return by_title


def ensure_fields(api: Api, idx: int, names: list[str], globals_: dict[str, int]) -> None:
    """The bulk import writes only to fields the study has. A column named after a
    global field links to it (a local field may not shadow one); every other column
    is a purely-local text field, so the mess reaches the store as written."""
    have = {f["display_name"] for f in api("GET", f"/study/{idx}/biosample-field")}
    for name in names:
        if name in have:
            continue
        body: dict = {"display_name": name}
        if name in globals_:
            body["biosample_global_field_idx"] = globals_[name]
        else:
            body["data_type"] = "text"
        api("POST", f"/study/{idx}/biosample-field", body)


def batches(rows: list[dict]) -> list[list[dict]]:
    out: list[list[dict]] = [[]]
    values = 0
    for r in rows:
        n = len(r["metadata"])
        if len(out[-1]) >= MAX_ROWS or values + n > MAX_VALUES:
            out.append([])
            values = 0
        out[-1].append(r)
        values += n
    return out


def write_tsv(path: Path, headers: list[str], rows: list[dict[str, str]]) -> None:
    with path.open("w", newline="") as f:
        w = csv.DictWriter(f, headers, delimiter="\t", lineterminator="\n")
        w.writeheader()
        w.writerows(rows)


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    p.add_argument("--base", default="http://127.0.0.1:8180")
    p.add_argument(
        "--token-file", type=Path, default=Path.home() / ".qiita-local/v2/secrets/admin.token"
    )
    p.add_argument("--out", type=Path, help="also write each sheet here as a TSV")
    p.add_argument("--dry-run", action="store_true", help="write the TSVs only (needs --out)")
    p.add_argument("--seed", type=int, default=12986)
    a = p.parse_args()
    if a.dry_run and not a.out:
        p.error("--dry-run needs --out")
    if a.out:
        a.out.mkdir(parents=True, exist_ok=True)

    api = None if a.dry_run else Api(a.base, a.token_file.expanduser().read_text().strip())
    owner = api("GET", "/user/me")["principal_idx"] if api else 0
    have = existing_studies(api) if api else {}
    globals_ = (
        {
            g["display_name"]: g["biosample_global_field_idx"]
            for g in api("GET", "/biosample-global-field")
        }
        if api
        else {}
    )

    for n, (title, alias, description, legacy, build) in enumerate(STUDIES):
        headers, sheet = build(random.Random(a.seed + n))
        if a.out:
            write_tsv(a.out / f"{alias}.tsv", headers, sheet)
        full_title = TITLE_PREFIX + title
        if not api:
            print(f"wrote {alias}.tsv ({len(sheet)} rows)")
            continue
        study = have.get(full_title)
        if study is None:
            body: dict = {
                "title": full_title,
                "alias": alias,
                "description": description,
                "default_tier": "member",
            }
            if legacy:
                body["extra_metadata"] = {"old_qiita_study_id": legacy}
            study = api("POST", "/study", body)
        idx = study["study_idx"]
        # A study a failed run created is filled now; one with samples is done.
        if api("GET", f"/study/{idx}/biosample/list-idxs")["idxs"]:
            print(f"skip   {full_title} (has samples)")
            continue
        id_col = headers[0]
        ensure_fields(api, idx, [h for h in headers if h != id_col], globals_)
        rows = [
            {
                "owner_idx": owner,
                "owner_biosample_id_field_name": id_col,
                "owner_biosample_id_value": r[id_col],
                "metadata": {h: v.strip() for h, v in r.items() if h != id_col and v.strip()},
            }
            for r in sheet
        ]
        for b in batches(rows):
            api("POST", f"/study/{idx}/biosample/bulk", {"rows": b})
        print(f"seeded {study.get('export_entity_id', idx)}  {full_title}  ({len(rows)} samples)")


if __name__ == "__main__":
    main()
