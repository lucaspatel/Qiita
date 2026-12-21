/**
 * Type definitions for Pyodide and METAMEQ bridge
 */

// Pyodide types (minimal definitions for our use case)
export interface PyodideInterface {
  loadPackage: (packages: string | string[]) => Promise<void>;
  runPythonAsync: (code: string) => Promise<unknown>;
  globals: PyProxy;
  toPy: (value: unknown) => PyProxy;
  FS: {
    writeFile: (path: string, data: Uint8Array | string) => void;
    readFile: (path: string, opts?: { encoding: string }) => string | Uint8Array;
    mkdir: (path: string) => void;
    unlink: (path: string) => void;
  };
}

export interface PyProxy {
  toJs: (options?: { dict_converter?: typeof Object.fromEntries }) => unknown;
  get: (key: string) => unknown;
  set: (key: string, value: unknown) => void;
  destroy: () => void;
}

export interface MicropipInterface {
  install: (packages: string | string[]) => Promise<void>;
}

// Load state for Pyodide initialization
export type PyodideLoadState =
  | 'idle'
  | 'loading-core'
  | 'installing-packages'
  | 'ready'
  | 'error';

// How one axis (host or sample type) is resolved: read an existing column, or apply
// one value to every row; `rows` types single rows (by sample name) over either.
export type AxisResolution = { column?: string; value?: string; rows?: Record<string, string> };
export interface TypeResolution {
  host?: AxisResolution;
  sample?: AxisResolution;
}

// How an axis was resolved on a run. `mode` 'present'/'inferred' is automatic;
// 'column'/'value' is the caller's answer. `unrecognized` names the rows (by sample
// name) left without a type, which metameq does not check.
export interface ResolvedAxisContext {
  mode: 'present' | 'inferred' | 'column' | 'value';
  column?: string;
  value?: string;
  unrecognized?: string[];
  rows?: Record<string, string>;
}

// A column that could hold an axis's type: how many of its rows name one.
export interface TypeColumn {
  column: string;
  recognized: number;
  total: number;
}

// The config's host/sample type vocabulary, for the resolution modal's dropdowns.
export interface TypeTaxonomy {
  hostTypes: string[];
  sampleTypesByHost: Record<string, string[]>;
  hostOfSampleType: Record<string, string[]>;
  hostColumn: string;
  sampleColumn: string;
}

// METAMEQ validation result types
export interface MetameqValidationResult {
  success: boolean;
  processed: boolean;  // True if metameq actually ran and processed data
  errors: { message: string; severity: string }[];  // Only for Python exceptions
  extendedMetadata: Record<string, unknown>[] | null;
  validationErrors: Record<string, unknown>[] | null;  // Combined validation errors + QC failures
  originalColumns: string[] | null;  // Columns from input before metameq extension
  // Host/sample type could not be resolved (from the modal or inference): the
  // caller prompts with `taxonomy` + `originalColumns` and re-validates.
  needsTypeResolution: boolean;
  unresolved: ('host' | 'sample')[];
  taxonomy: TypeTaxonomy | null;
  typeColumns?: { host: TypeColumn[]; sample: TypeColumn[] } | null;
  resolvedContext: { host: ResolvedAxisContext | null; sample: ResolvedAxisContext | null } | null;
  /** The fields metameq rewrites before checking (its pre-transformers). */
  transformedFields?: string[];
  stdout?: string;
  stderr?: string;
  summary: {
    totalRows: number;
    validRows: number;
    errorCount: number;
  };
}

declare global {
  interface Window {
    loadPyodide?: (options?: { indexURL?: string }) => Promise<PyodideInterface>;
  }
}
