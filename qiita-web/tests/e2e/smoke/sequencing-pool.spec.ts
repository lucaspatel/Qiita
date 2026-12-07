import { readFile } from "node:fs/promises";
import { expect } from "@playwright/test";
import { expectAccessible, expectFitsViewport, expectTapTargets } from "../checks";
import {
  poolSample,
  prepProtocol,
  qcDoc,
  qcMate,
  qcReport,
  sequencedSample,
  sequencingLab,
} from "../data/sequencing";
import { test } from "../fixtures";
import type { FakeApi } from "../api";
import { smokePage } from "../smoke";

/** Pool 1 as an amplicon pool with QC reports: a good sample, one whose R2 quality is
 *  low, one with no reads, one with no report, one whose GC is unlike the pool's (a
 *  mixed well), and a blank with sample-level reads. Each sample's tube is 03630000
 *  and its sequenced_sample_idx. */
function qcPool(api: FakeApi) {
  sequencingLab(api);
  const item = (n: number, id: string, o: Parameters<typeof poolSample>[0] = {}) =>
    poolSample({
      sequenced_sample_idx: n,
      prep_sample_idx: n,
      biosample_idx: n,
      sequenced_pool_item_id: id,
      ...o,
    });
  const items = [
    item(1, "S1"),
    item(2, "S2"),
    item(3, "S3", {
      raw_read_count_r1r2: 0,
      biological_read_count_r1r2: 0,
      quality_filtered_read_count_r1r2: 0,
    }),
    item(4, "S4"),
    item(5, "B1", { host_filter: { outcome: "control", reason: "a control" } }),
    item(6, "S5"),
  ];
  const mixed = qcMate({ gc: { "30": 20_000, "70": 20_000 } });
  const docs: Record<string, unknown> = {
    S1: qcDoc(),
    S2: qcDoc(qcMate({ reads: 30_000 }), qcMate({ reads: 30_000, q: 18 })),
    S3: qcDoc(null, null),
    B1: qcDoc(qcMate({ reads: 9000 }), qcMate({ reads: 9000 })),
    S5: qcDoc(mixed, mixed),
  };
  api
    .on(
      "get",
      "/api/v1/sequencing-run/{sequencing_run_idx}/sequenced-pool/{sequenced_pool_idx}/sequenced-sample/list",
      () => ({
        samples: items,
        count: items.length,
        truncated: false,
        caller_system_role: "system_admin" as const,
      }),
    )
    .reply(
      "get",
      "/api/v1/sequencing-run/{sequencing_run_idx}/sequenced-pool/{sequenced_pool_idx}/qc-report",
      qcReport({
        sample_count: items.length,
        samples_with_qc_report: 5,
        samples: items.map((x) => ({
          prep_sample_idx: x.prep_sample_idx,
          sequenced_pool_item_id: x.sequenced_pool_item_id,
          raw_qc_report:
            (docs[x.sequenced_pool_item_id] as Record<string, unknown>) ?? null,
          filtered_qc_report: null,
        })),
      }),
    )
    .reply(
      "get",
      "/api/v1/sequenced-sample/{sequenced_sample_idx}",
      sequencedSample(),
    )
    .reply("get", "/api/v1/prep-protocol", [prepProtocol()]);
}

smokePage("sequencing pool", {
  path: "/sequencing/pool/1/1",
  loaded: {
    setup: qcPool,
    ready: async (page) => {
      await expect(
        page.getByRole("heading", { name: "Pool #1" }),
      ).toBeVisible();
      await expect(page.getByText("plate_1_preflight.tsv")).toBeVisible();
      await expect(page.getByTestId("pool-summary")).toContainText(
        "4 samples · 1 blanks",
      );
      await expect(
        page.getByRole("heading", { name: "Samples" }),
      ).toBeVisible();
    },
  },
});

test("sequencing pool: the samples that need a look, worst first, by tube, and a report from the table", async ({
  page,
  api,
}) => {
  qcPool(api);
  await page.goto("/sequencing/pool/1/1");
  // Depth problems first, then the failing calls; the good sample and the one with
  // no report wait under All.
  const rows = page.getByRole("row");
  await expect(page.getByRole("button", { name: "Needs a look (4)" })).toBeVisible();
  await expect(rows.nth(1)).toContainText("0363000003");
  await expect(rows.nth(1)).toContainText("No reads");
  await expect(rows.nth(2)).toContainText("High blank");
  await expect(page.getByRole("cell", { name: /0363000001/ })).toHaveCount(0);
  await page.getByRole("button", { name: "All (6)" }).click();
  await expect(rows.last()).toContainText("No report");
  await page.getByRole("link", { name: "0363000002", exact: true }).click();
  await expect(page).toHaveURL(/\?sample=S2$/);
  await expect(page.getByRole("heading", { name: "0363000002 · S2" })).toBeVisible();
  // It opens on the worst call: R2's per sequence quality.
  await expect(
    page.getByRole("heading", { name: "Per sequence quality scores" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "R2", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await expectFitsViewport(page);
  await expectAccessible(page);
  await page.goBack();
  await expect(page.getByRole("heading", { name: "Samples" })).toBeVisible();
});

test("sequencing pool: a dot in the reads plot opens its sample", async ({
  page,
  api,
}, info) => {
  test.skip(!!info.project.use.isMobile, "a phone opens samples from the table");
  qcPool(api);
  await page.goto("/sequencing/pool/1/1");
  await page
    .getByRole("group", { name: /per sample/ })
    .getByRole("link", { name: /^0363000005 \(blank\)/ })
    .click();
  await expect(page).toHaveURL(/\?sample=B1$/);
  await expect(page.getByText(/^High blank: 9,000 pairs/)).toBeVisible();
});

test("sequencing pool: a report shows the modules without data, grayed", async ({
  page,
  api,
}, info) => {
  qcPool(api);
  await page.goto("/sequencing/pool/1/1?sample=S1");
  if (info.project.use.isMobile)
    await page
      .getByRole("combobox", { name: "Module" })
      .selectOption({ label: "· Adapter Content (no data)" });
  else
    await page
      .getByRole("navigation", { name: "Modules" })
      .getByRole("button", { name: "Adapter Content" })
      .click();
  await expect(
    page.getByText("Needs the QC report job extended."),
  ).toBeVisible();
  await expectFitsViewport(page);
});

test("sequencing pool: GC on an amplicon pool is judged against the pool's", async ({
  page,
  api,
}) => {
  qcPool(api);
  await page.goto("/sequencing/pool/1/1");
  await expect(page.getByText("Seq GC vs pool")).toBeVisible();
  // The mixed well fails; the samples like the pool's pass.
  await page.goto("/sequencing/pool/1/1?sample=S5");
  await expect(
    page.getByRole("heading", { name: "Per sequence GC content" }),
  ).toBeVisible();
  await expect(
    page.getByText(/100\.0% of reads outside the pool's 48–56%/),
  ).toBeVisible();
  await expectAccessible(page);
});

test("sequencing pool: a sample not in the pool says so", async ({
  page,
  api,
}) => {
  qcPool(api);
  await page.goto("/sequencing/pool/1/1?sample=nope");
  await expect(page.getByText("No sample nope in this pool.")).toBeVisible();
});

test("sequencing pool: the library plate by verdict, a column that failed together, and a well opens its sample", async ({
  page,
  api,
}, info) => {
  sequencingLab(api);
  await page.goto("/sequencing/pool/1/1");
  await expect(page.getByRole("heading", { name: "Plate" })).toBeVisible();
  await expect(page.getByText("384-well, by prepped well")).toBeVisible();
  await expect(page.getByTestId("plate-streaks")).toHaveText(
    "Column 14: 16 of 16 flagged",
  );
  // The sample sheet's plate and well name each sample.
  await page.getByRole("button", { name: "All (384)" }).click();
  await expect(page.getByText("GUT_P1 · A1", { exact: true })).toBeVisible();
  await expectFitsViewport(page);
  await expectAccessible(page);
  if (info.project.use.isMobile) await expectTapTargets(page);
  // Plate 2's A7 sat in the library plate's A14.
  await page
    .getByRole("link", { name: /^A14 0363001145 · GUT_P2 · A7: Low/ })
    .click();
  await expect(page).toHaveURL(/\?sample=145$/);
  await expect(
    page.getByRole("heading", { name: "0363001145 · GUT_P2 · A7" }),
  ).toBeVisible();
});

test("sequencing pool: no plate without wells", async ({ page, api }) => {
  sequencingLab(api);
  await page.goto("/sequencing/pool/2/3");
  await expect(page.getByRole("heading", { name: "Samples" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Plate" })).toHaveCount(0);
});

test("sequencing pool: the re-prep list, by sample plate and well, downloads for the bench", async ({
  page,
  api,
}) => {
  sequencingLab(api);
  await page.goto("/sequencing/pool/1/1");
  await page.getByRole("button", { name: "Re-prep (31)" }).click();
  // A high blank is not a re-prep.
  await expect(page.getByRole("cell", { name: /BLANK/ })).toHaveCount(0);
  const [file] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Download TSV" }).click(),
  ]);
  expect(file.suggestedFilename()).toBe("pool-1-reprep.tsv");
  const lines = (await readFile((await file.path())!, "utf8"))
    .trimEnd()
    .split("\n");
  expect(lines[0]).toBe("input_plate\tinput_well\ttube_barcode\treason");
  expect(lines).toHaveLength(32);
  expect(lines.filter((l) => l.endsWith("\tNo reads"))).toHaveLength(1);
  // By plate, then well, row-major.
  const keys = lines.slice(1).map((l) => l.split("\t").slice(0, 2));
  const at = ([p, w]: string[]) => [p, w.charCodeAt(0), Number(w.slice(1))] as const;
  const sorted = [...keys].sort((a, b) => {
    const [x, y] = [at(a), at(b)];
    return x[0].localeCompare(y[0]) || x[1] - y[1] || x[2] - y[2];
  });
  expect(keys).toEqual(sorted);
  await expectFitsViewport(page);
});

test("sequencing pool: without per-sample access it keeps the pool", async ({
  page,
  api,
}) => {
  sequencingLab(api);
  api.reply("get", "/api/v1/auth/whoami", {
    kind: "human",
    principal_idx: 5,
    email: "lab@example.org",
    system_role: "user",
    scopes: [],
    profile_complete: true,
  });
  for (const p of [
    "/api/v1/sequencing-run/{sequencing_run_idx}/sequenced-pool/{sequenced_pool_idx}/sequenced-sample/list",
    "/api/v1/sequencing-run/{sequencing_run_idx}/sequenced-pool/{sequenced_pool_idx}/qc-report",
  ] as const)
    api.on("get", p, () => ({ status: 403, detail: "forbidden" }));
  await page.goto("/sequencing/pool/1/1");
  await expect(
    page.getByText("Per-sample QC is for wet-lab admins."),
  ).toBeVisible();
  await expect(page.getByText("plate_1_preflight.tsv")).toBeVisible();
});
