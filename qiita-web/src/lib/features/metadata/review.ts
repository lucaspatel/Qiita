// metameq's findings, one per cell, as static/metadata_review.py restates them.

export type IssueKind = 'error' | 'type';

/** A proposed value; `rule` names what proposed it (`llm`: the metadata assistant). */
export type Suggestion = { value: string; label: string; rule: string };

export type Issue = {
  sample: string;
  field: string;
  value: string | null;
  kind: IssueKind;
  message: string;
  /** The values the field takes, when the finding is that the value is not one. */
  allowed?: string[];
  suggestions: Suggestion[];
};

export type Review = {
  processed: boolean;
  errors: { message: string }[];
  issues: Issue[];
  hostColumn?: string;
  sampleTypeColumn?: string;
};
