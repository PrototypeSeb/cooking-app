import { useEffect, useMemo, useState } from 'react'
import { fetchIngredientMaster, type IngredientMasterItem } from '../lib/api'

/**
 * Shared multi-select for §6.4's three ingredient inputs (use-up, on
 * special, avoid). Filters the cached 389-row master locally rather than
 * calling `/api/ingredients?q=` per keystroke — the master is already
 * fetched and cached for offline use (§8.4), so this is both faster and
 * one fewer network dependency on a screen that has plenty.
 */
export function IngredientMultiSelect({
  label,
  hint,
  selected,
  onChange,
}: {
  label: string
  hint?: string
  selected: number[]
  onChange: (ids: number[]) => void
}) {
  const [master, setMaster] = useState<IngredientMasterItem[]>([])
  const [query, setQuery] = useState('')

  useEffect(() => {
    fetchIngredientMaster()
      .then(setMaster)
      .catch(() => setMaster([]))
  }, [])

  const byId = useMemo(() => new Map(master.map((i) => [i.id, i])), [master])

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (q.length < 2) return []
    return master.filter((i) => i.name.toLowerCase().includes(q) && !selected.includes(i.id)).slice(0, 8)
  }, [query, master, selected])

  return (
    <div className="flex flex-col gap-2">
      <div>
        <label className="text-sm font-medium text-neutral-700">{label}</label>
        {hint && <p className="text-xs text-neutral-400">{hint}</p>}
      </div>

      {selected.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {selected.map((id) => (
            <button
              key={id}
              type="button"
              onClick={() => onChange(selected.filter((s) => s !== id))}
              className="rounded-full bg-accent-600 px-2.5 py-1 text-xs font-medium text-white"
            >
              {byId.get(id)?.name ?? `#${id}`} ✕
            </button>
          ))}
        </div>
      )}

      <input
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Type to search…"
        className="w-full rounded-lg border border-neutral-200 bg-neutral-0 px-3 py-2 text-sm text-neutral-800 placeholder:text-neutral-400"
      />

      {matches.length > 0 && (
        <ul className="flex flex-col gap-1 rounded-lg border border-neutral-200 bg-neutral-0 p-1">
          {matches.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                onClick={() => {
                  onChange([...selected, item.id])
                  setQuery('')
                }}
                className="w-full rounded-md px-2 py-1.5 text-left text-sm text-neutral-700 hover:bg-neutral-100"
              >
                {item.name}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
