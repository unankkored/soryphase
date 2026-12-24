import { api, type FileRow } from "../api";
import { useStore } from "../store";

export function RatingSelect({ files, bulk = false }: { files: FileRow[]; bulk?: boolean }) {
  const first = files[0]?.rating || null;
  const mixed = files.some((file) => (file.rating || null) !== first);
  const label = bulk ? "Rate selected files" : "File rating";
  const value = mixed ? "mixed" : first == null ? "unrated" : String(first);
  return <select className="field w-[108px]" aria-label={label} title={label} value={bulk ? "" : value}
    onChange={(event) => {
      const choice = event.target.value;
      if (!choice || choice === "mixed") return;
      const st = useStore.getState;
      void api.rateFiles(files.map((file) => file.id), choice === "unrated" ? null : Number(choice))
        .then(() => st().refresh()).catch((error) => st().fail(error));
    }}>
    {bulk && <option value="">Set rating…</option>}
    {mixed && !bulk && <option value="mixed" disabled>Mixed ratings</option>}
    <option value="unrated">Unrated</option>
    {[1, 2, 3, 4, 5].map((rating) => <option key={rating} value={rating}>{rating} / 5</option>)}
  </select>;
}
