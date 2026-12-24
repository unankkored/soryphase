import { useStore } from "../store";

export function SelectVisible({ ids }: { ids: string[] }) {
  const selection = useStore((s) => s.selection);
  const allSelected = ids.length > 0 && ids.every((id) => selection.has(id));
  return <button className="btn" disabled={!ids.length && !selection.size}
    title={allSelected ? "Clear the selection" : "Select all items in the current view"}
    onClick={() => useStore.getState().select(allSelected || !ids.length ? [] : ids)}>
    {allSelected || (!ids.length && selection.size) ? "Clear selection" : "Select visible"}
  </button>;
}
