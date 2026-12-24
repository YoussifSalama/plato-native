// "Skip" / "Remove" on a job this panel does not hold: the server lets it go only if nothing could have been sent
// (still waiting, or taken but not armed). An armed or settled one (another browser has it at Submit) is refused with
// dropped 0: the panel then must not say "Skipped. Nothing was sent." — it reads the server again instead.
export async function dropOne(api: { dropFromQueue(ids: string[]): Promise<{ dropped: number }> }, itemId: string): Promise<boolean> {
  const r = await api.dropFromQueue([itemId]);
  return (r?.dropped ?? 0) > 0;
}
