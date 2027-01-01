// A file picked on the landing, handed to /search in the same tab (a File can't travel in an address).
let pending: File | null = null

export const keepCv = (file: File) => void (pending = file)
/** The file, once. */
export function takeCv() {
  const file = pending
  pending = null
  return file
}
