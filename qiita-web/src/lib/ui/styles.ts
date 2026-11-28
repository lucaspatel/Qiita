// Class strings shared by the form components, for the few places that must style a raw
// element themselves (an input inside a grid cell, a third-party widget).

/** Text inputs, textareas and selects: one border, radius, padding and focus ring. */
export const FIELD =
  'block w-full rounded-md border border-gray-300 bg-white px-3 py-1.5 text-sm text-gray-900 placeholder:text-gray-400 focus:border-teal-500 focus:ring-1 focus:ring-teal-500 focus:outline-none disabled:cursor-not-allowed disabled:bg-gray-50 disabled:text-gray-500';
export const FIELD_XS = 'px-2 py-1 text-xs';
export const FIELD_INVALID = 'border-red-400 focus:border-red-500 focus:ring-red-500';

/** Checkboxes and radios. */
export const CHECK = 'size-4 rounded border-gray-300 text-teal-600 focus:ring-teal-600';

/** Floating panels: menus, popovers, chart tooltips. */
export const POPOVER = 'rounded-md bg-white shadow-lg ring-1 ring-gray-900/10';
