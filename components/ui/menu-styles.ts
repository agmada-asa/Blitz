/**
 * The look of a row and a group in a menu, shared by the menu a button opens
 * (`dropdown-menu`) and the one a right click or long press opens
 * (`context-menu`), so the same actions look the same in both.
 */

/** One row: its text, spacing and icon size, and how it shows it is pointed at or can't be used. */
export const MENU_ROW =
  "relative flex min-h-10 items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-[15px] outline-none select-none data-[disabled]:pointer-events-none data-[disabled]:opacity-50 data-[highlighted]:bg-muted data-[highlighted]:text-foreground [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4.5"

/** Added to a row that deletes or removes something. */
export const MENU_ROW_DESTRUCTIVE = "text-destructive data-[highlighted]:text-destructive"

/**
 * Rows that belong together. A line is drawn above each group that has one with
 * rows somewhere before it, so a group whose rows are all hidden leaves no line behind.
 */
export const MENU_GROUP =
  "empty:hidden [[data-menu-group]:not(:empty)~&]:before:-mx-1 [[data-menu-group]:not(:empty)~&]:before:my-1 [[data-menu-group]:not(:empty)~&]:before:block [[data-menu-group]:not(:empty)~&]:before:h-px [[data-menu-group]:not(:empty)~&]:before:bg-border"
