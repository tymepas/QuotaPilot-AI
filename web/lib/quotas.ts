// Human-readable names for quota cells, resolved from the project's own quota definitions.
// Presentation only: nothing is hardcoded per project, and a cell that cannot be resolved keeps
// its identifier rather than being guessed at.

export type QuotaCellName = { label: string; groupName: string | null };
export type QuotaCellNames = Record<string, QuotaCellName>;

type GroupLike = { name?: string | null; groupName?: string | null; cells: Array<{ cellId: string; label?: string | null }> };
type CellLike = { cellId: string; label?: string | null; groupName?: string | null };

/** Cell ID to label and group name, from quota group definitions (or flat cell lists). */
export function quotaCellNames(groups: GroupLike[] = [], cells: CellLike[] = []): QuotaCellNames {
  const names: QuotaCellNames = {};
  for (const group of groups) {
    for (const cell of group.cells) {
      if (cell.label) names[cell.cellId] = { label: cell.label, groupName: group.name ?? group.groupName ?? null };
    }
  }
  for (const cell of cells) {
    if (cell.label && !names[cell.cellId]) names[cell.cellId] = { label: cell.label, groupName: cell.groupName ?? null };
  }
  return names;
}

/** "Age band 55+" style text for prose; the bare identifier when the cell is not defined. */
export function quotaCellText(cellId: string | null | undefined, names: QuotaCellNames): string {
  if (!cellId) return "";
  const name = names[cellId];
  if (!name) return `quota cell ${cellId}`;
  return name.groupName ? `${name.groupName} ${name.label}` : name.label;
}
