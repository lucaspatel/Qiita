import { expect } from "@playwright/test";
import { expectAccessible, expectFitsViewport } from "../checks";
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
 *  low, one with no reads, one with no report, and a blank. */
function qcPool(api: FakeApi) {
  sequencingLab(api);
  const items = [
    poolSample({
      sequenced_sample_idx: 1,
      sequenced_pool_item_id: "S1",
      biosample_accession: "SAMEA1000001",
    }),
    poolSample({
      sequenced_sample_idx: 2,
      sequenced_pool_item_id: "S2",
      biosample_accession: "SAMEA1000002",
    }),
    poolSample({
      sequenced_sample_idx: 3,
      sequenced_pool_item_id: "S3",
      raw_read_count_r1r2: 0,
      biological_read_count_r1r2: 0,
      quality_filtered_read_count_r1r2: 0,
    }),
    poolSample({ sequenced_sample_idx: 4, sequenced_pool_item_id: "S4" }),
    poolSample({
      sequenced_sample_idx: 5,
      sequenced_pool_item_id: "B1",
      host_filter: { outcome: "control", reason: "a control" },
    }),
  ];
  const docs: Record<string, unknown> = {
    S1: qcDoc(),
    S2: qcDoc(qcMate({ reads: 30_000 }), qcMate({ reads: 30_000, q: 18 })),
    S3: qcDoc(null, null),
    B1: qcDoc(qcMate({ reads: 9000 }), qcMate({ reads: 9000 })),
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
        sample_count: 5,
        samples_with_qc_report: 4,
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
      await expect(page.getByText("+ 1 blanks")).toBeVisible();
      await expect(
        page.getByRole("heading", { name: "FastQC (5)" }),
      ).toBeVisible();
    },
  },
});

test("sequencing pool: the samples worth a look, worst first, and a report from the table", async ({
  page,
  api,
}) => {
  qcPool(api);
  await page.goto("/sequencing/pool/1/1");
  const look = page
    .getByRole("heading", { name: /Worth a look/ })
    .locator('xpath=ancestor::div[contains(@class,"rounded-lg")][1]');
  await expect(look.getByText("No reads")).toBeVisible();
  await expect(look.getByText("High blank")).toBeVisible();
  // The table puts no reads first, then S2's failing R2.
  const rows = page.getByRole("row");
  await expect(rows.nth(1)).toContainText("S3");
  await expect(rows.nth(2)).toContainText("S2");
  await expect(rows.last()).toContainText("No report");
  await page.getByRole("link", { name: "S2", exact: true }).click();
  await expect(page).toHaveURL(/\?sample=S2$/);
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
  await expect(page.getByRole("heading", { name: "FastQC (5)" })).toBeVisible();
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

test("sequencing pool: GC on an amplicon pool is expected, not counted", async ({
  page,
  api,
}) => {
  qcPool(api);
  await page.goto("/sequencing/pool/1/1");
  await expect(page.getByText("Expected for amplicons")).toBeVisible();
  await page.goto("/sequencing/pool/1/1?sample=S1");
  await expect(
    page.getByRole("heading", { name: "Basic Statistics" }),
  ).toBeVisible();
});

test("sequencing pool: a sample not in the pool says so", async ({
  page,
  api,
}) => {
  qcPool(api);
  await page.goto("/sequencing/pool/1/1?sample=nope");
  await expect(page.getByText("No sample nope in this pool.")).toBeVisible();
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
