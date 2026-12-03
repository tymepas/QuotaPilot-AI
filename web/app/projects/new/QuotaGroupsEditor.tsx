"use client";

// Editor for the quota groups of a registration. It only collects what the operator
// types; the backend validates every group, cell and target and decides what reconciles.

import { Plus, Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import { inputClass, secondaryButton } from "@/components/forms";

interface CellDraft {
  key: number;
  cellId: string;
  label: string;
  target: string;
  enforcement: string;
  attributes: Record<string, string>;
}

interface GroupDraft {
  key: number;
  groupId: string;
  name: string;
  kind: string;
  dimensionsText: string;
  mutuallyExclusive: boolean;
  exhaustive: boolean;
  cells: CellDraft[];
}

const dimensionsOf = (group: GroupDraft) => group.dimensionsText.split(",").map((name) => name.trim()).filter(Boolean);

const small = `${inputClass} mt-0 py-1.5`;

export function QuotaGroupsEditor({ kinds, enforcements, maxGroups }: { kinds: string[]; enforcements: string[]; maxGroups: number }) {
  const [groups, setGroups] = useState<GroupDraft[]>([]);
  const nextKey = useRef(1);
  const root = useRef<HTMLDivElement>(null);

  // Adding or removing a row is an edit of the form even though no field fired a change event.
  const announceEdit = () => root.current?.dispatchEvent(new CustomEvent("qp:edited", { bubbles: true }));

  const newCell = (): CellDraft => ({ key: nextKey.current++, cellId: "", label: "", target: "", enforcement: enforcements[0] ?? "HARD", attributes: {} });

  function update(groupKey: number, change: (group: GroupDraft) => GroupDraft) {
    setGroups((current) => current.map((group) => (group.key === groupKey ? change(group) : group)));
  }
  function updateCell(groupKey: number, cellKey: number, change: (cell: CellDraft) => CellDraft) {
    update(groupKey, (group) => ({ ...group, cells: group.cells.map((cell) => (cell.key === cellKey ? change(cell) : cell)) }));
  }
  function addGroup() {
    setGroups((current) => [...current, {
      key: nextKey.current++, groupId: "", name: "", kind: kinds[0] ?? "MARGINAL", dimensionsText: "", mutuallyExclusive: true, exhaustive: true, cells: [newCell(), newCell()],
    }]);
    announceEdit();
  }

  const payload = groups.map((group) => {
    const dimensions = dimensionsOf(group);
    return {
      groupId: group.groupId,
      name: group.name,
      kind: group.kind,
      dimensions,
      mutuallyExclusive: group.mutuallyExclusive,
      exhaustive: group.exhaustive,
      cells: group.cells.map((cell) => ({
        cellId: cell.cellId,
        label: cell.label,
        target: cell.target,
        enforcement: cell.enforcement,
        attributes: Object.fromEntries(dimensions.map((dimension) => [dimension, cell.attributes[dimension] ?? ""])),
      })),
    };
  });

  return (
    <div ref={root} data-testid="quota-editor" className="flex flex-col gap-4">
      <input type="hidden" name="quotaGroupsJson" value={JSON.stringify(payload)} readOnly />

      {groups.length === 0 ? (
        <p data-testid="quota-editor-empty" className="text-sm text-slate-600">
          No quota groups. The project will be monitored at project level only, and quota data will show as &quot;Not tracked&quot;.
        </p>
      ) : null}

      {groups.map((group, groupIndex) => {
        const dimensions = dimensionsOf(group);
        const prefix = `Quota group ${groupIndex + 1}`;
        return (
          <div key={group.key} data-testid={`quota-group-draft-${groupIndex}`} className="rounded-lg border border-slate-200 bg-slate-50 p-4">
            <div className="flex items-center justify-between gap-3">
              <h3 className="text-sm font-semibold text-slate-900">{prefix}</h3>
              <button
                type="button"
                onClick={() => { setGroups((current) => current.filter((item) => item.key !== group.key)); announceEdit(); }}
                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-semibold text-red-800 hover:bg-red-50"
              >
                <Trash2 aria-hidden className="size-3.5" />Remove group
              </button>
            </div>
            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <label className="block text-xs font-medium text-slate-700">
                Group ID
                <input data-testid={`group-${groupIndex}-id`} className={small} value={group.groupId} placeholder="age-band" maxLength={32}
                  onChange={(event) => update(group.key, (g) => ({ ...g, groupId: event.target.value }))} />
              </label>
              <label className="block text-xs font-medium text-slate-700">
                Name
                <input data-testid={`group-${groupIndex}-name`} className={small} value={group.name} placeholder="Age band" maxLength={200}
                  onChange={(event) => update(group.key, (g) => ({ ...g, name: event.target.value }))} />
              </label>
              <label className="block text-xs font-medium text-slate-700">
                Kind
                <select data-testid={`group-${groupIndex}-kind`} className={small} value={group.kind} onChange={(event) => update(group.key, (g) => ({ ...g, kind: event.target.value }))}>
                  {kinds.map((kind) => <option key={kind} value={kind}>{kind === "MARGINAL" ? "Marginal (one dimension)" : kind === "INTERLOCKED" ? "Interlocked (combined dimensions)" : kind}</option>)}
                </select>
              </label>
              <label className="block text-xs font-medium text-slate-700">
                {group.kind === "INTERLOCKED" ? "Dimensions, comma-separated" : "Dimension"}
                <input data-testid={`group-${groupIndex}-dimensions`} className={small} value={group.dimensionsText} placeholder={group.kind === "INTERLOCKED" ? "Gender, Age" : "Age band"}
                  onChange={(event) => update(group.key, (g) => ({ ...g, dimensionsText: event.target.value }))} />
              </label>
            </div>
            <div className="mt-3 flex flex-wrap gap-x-6 gap-y-2 text-xs text-slate-700">
              <label className="inline-flex items-center gap-2">
                <input type="checkbox" checked={group.mutuallyExclusive} onChange={(event) => update(group.key, (g) => ({ ...g, mutuallyExclusive: event.target.checked }))} />
                Cells do not overlap (mutually exclusive)
              </label>
              <label className="inline-flex items-center gap-2">
                <input type="checkbox" checked={group.exhaustive} onChange={(event) => update(group.key, (g) => ({ ...g, exhaustive: event.target.checked }))} />
                Cells cover the whole sample (exhaustive)
              </label>
            </div>
            <p className="mt-1 text-xs text-slate-500">
              Only a group that is both non-overlapping and exhaustive is reconciled with the project target. Cells of different groups overlap and are never added together.
            </p>

            <div className="mt-3 overflow-x-auto">
              <table className="w-full min-w-[640px] border-collapse text-left text-xs">
                <caption className="sr-only">{prefix} cells</caption>
                <thead>
                  <tr className="text-slate-600">
                    <th scope="col" className="py-1 pr-2 font-medium">Cell ID</th>
                    <th scope="col" className="px-2 py-1 font-medium">Label</th>
                    {dimensions.map((dimension) => <th key={dimension} scope="col" className="px-2 py-1 font-medium">{dimension}</th>)}
                    <th scope="col" className="px-2 py-1 font-medium">Target</th>
                    <th scope="col" className="px-2 py-1 font-medium">Enforcement</th>
                    <th scope="col" className="py-1 pl-2 font-medium"><span className="sr-only">Remove</span></th>
                  </tr>
                </thead>
                <tbody>
                  {group.cells.map((cell, cellIndex) => {
                    const cellName = `${prefix}, cell ${cellIndex + 1}`;
                    return (
                      <tr key={cell.key} className="align-top">
                        <td className="py-1 pr-2">
                          <input aria-label={`${cellName}: cell ID`} data-testid={`group-${groupIndex}-cell-${cellIndex}-id`} className={small} value={cell.cellId} placeholder="A18_34" maxLength={32}
                            onChange={(event) => updateCell(group.key, cell.key, (c) => ({ ...c, cellId: event.target.value }))} />
                        </td>
                        <td className="px-2 py-1">
                          <input aria-label={`${cellName}: label`} data-testid={`group-${groupIndex}-cell-${cellIndex}-label`} className={small} value={cell.label} placeholder="18 to 34" maxLength={200}
                            onChange={(event) => updateCell(group.key, cell.key, (c) => ({ ...c, label: event.target.value }))} />
                        </td>
                        {dimensions.map((dimension, dimensionIndex) => (
                          <td key={dimension} className="px-2 py-1">
                            <input aria-label={`${cellName}: ${dimension}`} data-testid={`group-${groupIndex}-cell-${cellIndex}-attribute-${dimensionIndex}`} className={small} value={cell.attributes[dimension] ?? ""}
                              onChange={(event) => updateCell(group.key, cell.key, (c) => ({ ...c, attributes: { ...c.attributes, [dimension]: event.target.value } }))} />
                          </td>
                        ))}
                        <td className="px-2 py-1">
                          <input aria-label={`${cellName}: target`} data-testid={`group-${groupIndex}-cell-${cellIndex}-target`} type="number" min="1" step="1" inputMode="numeric" className={small} value={cell.target}
                            onChange={(event) => updateCell(group.key, cell.key, (c) => ({ ...c, target: event.target.value }))} />
                        </td>
                        <td className="px-2 py-1">
                          <select aria-label={`${cellName}: enforcement`} className={small} value={cell.enforcement}
                            onChange={(event) => updateCell(group.key, cell.key, (c) => ({ ...c, enforcement: event.target.value }))}>
                            {enforcements.map((value) => <option key={value} value={value}>{value === "HARD" ? "Hard" : value === "SOFT" ? "Soft" : value}</option>)}
                          </select>
                        </td>
                        <td className="py-1 pl-2">
                          <button type="button" aria-label={`Remove ${cellName}`} disabled={group.cells.length <= 1}
                            onClick={() => { update(group.key, (g) => ({ ...g, cells: g.cells.filter((item) => item.key !== cell.key) })); announceEdit(); }}
                            className="grid size-8 place-items-center rounded-md text-slate-500 hover:bg-white hover:text-red-800 disabled:opacity-40">
                            <Trash2 aria-hidden className="size-4" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <button type="button" data-testid={`group-${groupIndex}-add-cell`} onClick={() => { update(group.key, (g) => ({ ...g, cells: [...g.cells, newCell()] })); announceEdit(); }} className={`${secondaryButton} mt-2 px-3 py-1.5 text-xs`}>
              <Plus aria-hidden className="size-3.5" />Add cell
            </button>
          </div>
        );
      })}

      <div>
        <button type="button" data-testid="add-quota-group" onClick={addGroup} disabled={groups.length >= maxGroups} className={`${secondaryButton} px-3 py-1.5 text-xs`}>
          <Plus aria-hidden className="size-3.5" />Add quota group
        </button>
      </div>
    </div>
  );
}
