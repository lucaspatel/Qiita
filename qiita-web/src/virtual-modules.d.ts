// Modules vite.config.ts serves.

declare module 'virtual:emp-barcodes' {
  /** Golay barcodes by `<primer plate>:<well>`, or null without kl-metapool. */
  const barcodes: Record<string, string> | null;
  export default barcodes;
}

declare module 'virtual:amplicon-spec' {
  /** The amplicon prep template's columns, from kl-run-preflight's get_amplicon_spec. */
  const spec: {
    name: string;
    required: boolean;
    grain: 'run' | 'project' | 'plate' | 'sample' | 'library';
    source: 'fixed' | 'identity' | 'assigned' | 'entered' | 'derived';
    home: string | null;
    description: string;
    value: string;
  }[];
  export default spec;
}
