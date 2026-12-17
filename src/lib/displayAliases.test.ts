import { describe, it, expect } from 'vitest';
import {
  formatUnitDisplay,
  formatRecyclingOutcome,
  isRecycledOutcome,
  isScrapOutcome,
  UNIT_DISPLAY_ALIASES,
  RECYCLING_OUTCOME_DISPLAY_ALIASES,
} from './displayAliases';

describe('displayAliases', () => {
  describe('formatUnitDisplay', () => {
    it('maps SETS to SET for display', () => {
      expect(formatUnitDisplay('SETS')).toBe('SET');
      expect(formatUnitDisplay('sets')).toBe('SET');
      expect(formatUnitDisplay('SET')).toBe('SET');
    });

    it('keeps KG, PCS, ROLLS, TUBES, and UNITS unchanged', () => {
      expect(formatUnitDisplay('KG')).toBe('KG');
      expect(formatUnitDisplay('PCS')).toBe('PCS');
      expect(formatUnitDisplay('ROLLS')).toBe('ROLLS');
      expect(formatUnitDisplay('TUBES')).toBe('TUBES');
      expect(formatUnitDisplay('UNITS')).toBe('UNITS');
      expect(formatUnitDisplay('BOX')).toBe('BOX');
    });

    it('handles null, undefined, and empty strings safely', () => {
      expect(formatUnitDisplay('')).toBe('');
      expect(formatUnitDisplay(null)).toBe('');
      expect(formatUnitDisplay(undefined)).toBe('');
    });
  });

  describe('formatRecyclingOutcome', () => {
    it('maps Re-used and Reusable to Recycled', () => {
      expect(formatRecyclingOutcome('Re-used')).toBe('Recycled');
      expect(formatRecyclingOutcome('re-used')).toBe('Recycled');
      expect(formatRecyclingOutcome('Reusable')).toBe('Recycled');
      expect(formatRecyclingOutcome('reusable')).toBe('Recycled');
      expect(isRecycledOutcome('Re-used')).toBe(true);
      expect(isRecycledOutcome('Reusable')).toBe(true);
    });

    it('maps Scrap Disposal to Scrap', () => {
      expect(formatRecyclingOutcome('Scrap Disposal')).toBe('Scrap');
      expect(formatRecyclingOutcome('scrap disposal')).toBe('Scrap');
      expect(isScrapOutcome('Scrap Disposal')).toBe(true);
    });

    it('leaves other recycling values unchanged', () => {
      expect(formatRecyclingOutcome('For Re-sorting')).toBe('For Re-sorting');
      expect(formatRecyclingOutcome('Non-Reusable')).toBe('Non-Reusable');
      expect(formatRecyclingOutcome('Contaminated')).toBe('Contaminated');
      expect(formatRecyclingOutcome('Damaged')).toBe('Damaged');
      expect(formatRecyclingOutcome('')).toBe('');
      expect(formatRecyclingOutcome(null)).toBe('');
    });
  });

  it('registers expected alias keys', () => {
    expect(Object.keys(UNIT_DISPLAY_ALIASES)).toEqual(['SETS']);
    expect(Object.keys(RECYCLING_OUTCOME_DISPLAY_ALIASES).sort()).toEqual([
      're-used',
      'reusable',
      'scrap disposal',
    ]);
  });
});
