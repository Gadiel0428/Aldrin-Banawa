/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Centralized display-only aliases for overlapping units and recycling outcomes.
 * Stored values in the database and sync state remain unchanged.
 *
 * Units:
 * - SETS -> "SET"
 * - Keeps KG, PCS, ROLLS, TUBES, and UNITS unchanged.
 *
 * Recycling outcomes:
 * - Re-used        -> "Recycled"
 * - Reusable       -> "Recycled"
 * - Scrap Disposal -> "Scrap"
 */

export const UNIT_DISPLAY_ALIASES: Record<string, string> = {
  SETS: 'SET',
};

export const RECYCLING_OUTCOME_DISPLAY_ALIASES: Record<string, string> = {
  're-used': 'Recycled',
  reusable: 'Recycled',
  'scrap disposal': 'Scrap',
};

/**
 * Normalizes overlapping unit labels for display only.
 * Shows SETS as SET while keeping KG, PCS, ROLLS, TUBES, UNITS, etc. intact.
 */
export function formatUnitDisplay(unit: string | null | undefined): string {
  if (!unit) return '';
  const trimmed = String(unit).trim();
  if (!trimmed) return '';
  const upper = trimmed.toUpperCase();
  return UNIT_DISPLAY_ALIASES[upper] || trimmed;
}

/**
 * Normalizes overlapping recycling condition and disposition labels for display only.
 * Maps Re-used and Reusable to "Recycled", and Scrap Disposal to "Scrap".
 */
export function formatRecyclingOutcome(outcome: string | null | undefined): string {
  if (!outcome) return '';
  const trimmed = String(outcome).trim();
  if (!trimmed) return '';
  const lower = trimmed.toLowerCase();
  return RECYCLING_OUTCOME_DISPLAY_ALIASES[lower] || trimmed;
}

/**
 * Returns true if the recycling outcome/condition displays as "Recycled".
 */
export function isRecycledOutcome(outcome: string | null | undefined): boolean {
  return formatRecyclingOutcome(outcome) === 'Recycled';
}

/**
 * Returns true if the recycling outcome/disposition displays as "Scrap".
 */
export function isScrapOutcome(outcome: string | null | undefined): boolean {
  return formatRecyclingOutcome(outcome) === 'Scrap';
}
