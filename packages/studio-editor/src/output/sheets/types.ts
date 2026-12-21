// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  isSheetPlan,
  type SheetDefinition,
  type SheetFillOrder,
  type SheetGridDefinition,
  type SheetOptions,
  type SheetPlan,
  type SheetPlanInput,
  type SheetSlot,
} from '../../engine/sdk-types.js';

/* The sheet contract with the printer SDK lives in engine; this module keeps exporting it. */
export {
  isSheetPlan,
  type SheetDefinition,
  type SheetDiagnostic,
  type SheetExplicitDefinition,
  type SheetExporter,
  type SheetFillOrder,
  type SheetGridDefinition,
  type SheetOptions,
  type SheetPlan,
  type SheetPlanInput,
  type SheetSlot,
} from '../../engine/sdk-types.js';

export type SheetPaper = 'a4' | 'letter' | 'custom';
export type SheetOrientation = 'portrait' | 'landscape';

export interface SheetLayoutPreset {
  id: string;
  name: string;
  paper: SheetPaper;
  orientation: SheetOrientation;
  grid?: {
    rows: number;
    columns: number;
    labelWidthMm: number;
    labelHeightMm: number;
    marginLeftMm: number;
    marginTopMm: number;
    gapXMm: number;
    gapYMm: number;
    fillOrder: SheetFillOrder;
  };
  slots?: Array<{ xMm: number; yMm: number; widthMm: number; heightMm: number }>;
}

export interface SheetPreferencesV1 {
  version: 1;
  layoutId: string;
  fillOrder: SheetFillOrder;
  lastCustomGrid?: NonNullable<SheetLayoutPreset['grid']>;
}

export function isSheetLayoutPreset(value: unknown): value is SheetLayoutPreset {
  if (!value || typeof value !== 'object') return false;
  const preset = value as Partial<SheetLayoutPreset>;
  if (
    typeof preset.id !== 'string' ||
    !preset.id.trim() ||
    typeof preset.name !== 'string' ||
    !preset.name.trim() ||
    !['a4', 'letter', 'custom'].includes(String(preset.paper)) ||
    !['portrait', 'landscape'].includes(String(preset.orientation))
  )
    return false;
  if (Number(!!preset.grid) + Number(!!preset.slots) !== 1) return false;
  if (preset.grid) {
    const grid = preset.grid;
    return (
      Number.isSafeInteger(grid.rows) &&
      grid.rows > 0 &&
      Number.isSafeInteger(grid.columns) &&
      grid.columns > 0 &&
      [grid.labelWidthMm, grid.labelHeightMm].every(isPositiveFinite) &&
      [grid.marginLeftMm, grid.marginTopMm, grid.gapXMm, grid.gapYMm].every(isNonNegativeFinite) &&
      ['row-major', 'column-major'].includes(grid.fillOrder)
    );
  }
  return (
    Array.isArray(preset.slots) &&
    preset.slots.length > 0 &&
    preset.slots.every(
      (slot) =>
        !!slot &&
        typeof slot === 'object' &&
        [slot.xMm, slot.yMm].every(isNonNegativeFinite) &&
        [slot.widthMm, slot.heightMm].every(isPositiveFinite),
    )
  );
}

export function isSheetPlanForRequest(
  value: unknown,
  input: SheetPlanInput,
  definition: SheetDefinition,
  options: SheetOptions,
): value is SheetPlan {
  if (!isSheetPlan(value) || !Number.isSafeInteger(options.firstSlot) || options.firstSlot < 0) return false;
  const expectedSlots = definition.kind === 'explicit' ? definition.slots : expandGridSlots(definition);
  if (
    options.firstSlot >= expectedSlots.length ||
    value.placements.length !== input.itemCount ||
    value.layout.id !== definition.id ||
    value.layout.paperWidthUm !== definition.paperWidthUm ||
    value.layout.paperHeightUm !== definition.paperHeightUm ||
    value.layout.slots.length !== expectedSlots.length ||
    value.layout.slots.some((slot, index) => !sameSlot(slot, expectedSlots[index]))
  )
    return false;
  const expectedPages = Math.ceil((options.firstSlot + input.itemCount) / expectedSlots.length);
  if (value.pageCount !== expectedPages) return false;
  return value.placements.every((placement, item) => {
    const absolute = options.firstSlot + item;
    return (
      placement.item === item &&
      placement.page === Math.floor(absolute / expectedSlots.length) &&
      placement.slot === absolute % expectedSlots.length
    );
  });
}

const isPositiveFinite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;
const isNonNegativeFinite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

function expandGridSlots(grid: SheetGridDefinition): SheetSlot[] {
  const slots: SheetSlot[] = [];
  const append = (row: number, column: number) =>
    slots.push({
      xUm: grid.marginLeftUm + column * (grid.labelWidthUm + grid.gapXUm),
      yUm: grid.marginTopUm + row * (grid.labelHeightUm + grid.gapYUm),
      widthUm: grid.labelWidthUm,
      heightUm: grid.labelHeightUm,
    });
  if (grid.fillOrder === 'row-major') {
    for (let row = 0; row < grid.rows; row++) for (let column = 0; column < grid.columns; column++) append(row, column);
  } else {
    for (let column = 0; column < grid.columns; column++) for (let row = 0; row < grid.rows; row++) append(row, column);
  }
  return slots;
}

const sameSlot = (left: SheetSlot, right: SheetSlot) =>
  left.xUm === right.xUm &&
  left.yUm === right.yUm &&
  left.widthUm === right.widthUm &&
  left.heightUm === right.heightUm;
