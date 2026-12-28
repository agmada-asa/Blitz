/**
 * Decides when a message's files fold into one pill, and what that pill and the
 * upload messages say. Drawn by `components/chat/attachment-list.tsx`.
 */

/** Most files shown as chips of their own; one more folds them all together. */
const MAX_FILE_CHIPS = 3

/** Whether this many files fold into one pill. */
export function foldsAttachments(count: number): boolean {
  return count > MAX_FILE_CHIPS
}

/**
 * Names a group of files by what they are, such as `28 images`.
 *
 * @param items - The files; an image is one with a preview.
 */
export function attachmentCountLabel(
  items: readonly { kind: string; previewUrl?: string }[]
): string {
  const [one, many] = items.every((item) => item.previewUrl)
    ? ["image", "images"]
    : items.every((item) => item.kind === "file")
      ? ["file", "files"]
      : ["attachment", "attachments"]
  return `${items.length} ${items.length === 1 ? one : many}`
}

/**
 * Says which files of a batch couldn't be attached, and why the first couldn't.
 *
 * @param failures - Each file's name and what went wrong, in order; never empty.
 */
export function failedFilesMessage(
  failures: readonly { name: string; reason: string }[]
): string {
  const [first] = failures
  if (failures.length === 1) return `${first.name} wasn't attached. ${first.reason}`
  const named = failures.slice(0, 3).map(({ name }) => name)
  const more = failures.length - named.length
  const names = more
    ? `${named.join(", ")} and ${more} more`
    : `${named.slice(0, -1).join(", ")} and ${named.at(-1)}`
  return `${failures.length} files weren't attached: ${names}. ${first.reason}`
}
