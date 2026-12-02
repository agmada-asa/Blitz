/**
 * Shared between the server's `units.setSourcePlacement` mutation and the
 * Sources page's units dialog, so both sides agree on how a save refused
 * because the file moved elsewhere is recognised.
 */

/**
 * `ConvexError` data code for a placement save refused because the file was
 * moved (another window, a re-upload into another unit) after the dialog
 * opened. The dialog reloads the file's current units when it sees it.
 */
export const PLACEMENT_CHANGED = "placement-changed"
