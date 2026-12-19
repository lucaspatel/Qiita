// The pre-flight's rule for which sample names are controls: kl-run-preflight's
// `control_context_type_for`, which presubmit creates controls by. controlName.test.ts
// runs that function to keep this copy in step.

const CONTROL_PREFIXES = ['BLANK.', 'KATHARO.'];

/** Whether presubmit will create this sample as a control. A metadata name's study
 *  prefix (`12345.`) is not part of the pre-prep's name, so it is dropped first. */
export function isPreflightControl(sampleName: string): boolean {
  const name = sampleName.replace(/^\d+\./, '').toUpperCase();
  return CONTROL_PREFIXES.some((p) => name.startsWith(p));
}
