/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, it, expect } from 'vitest';
import {
  STARTER_LOCATION_REGISTRIES,
  ensureStarterLocationRegistries,
  getActiveLocationOptions,
} from './masterLocations';
import type { MasterRegistryItem } from './types';

describe('shared/masterLocations', () => {
  it('includes all required location and department entries with type LOCATION', () => {
    const names = STARTER_LOCATION_REGISTRIES.map((r) => r.name);
    expect(names).toEqual([
      'Zone A',
      'Zone B',
      'Zone C',
      'Zone D',
      'Zone E',
      'Production Control Line A',
      'Packaging Section B',
      'Printing & Assembly Dept',
      'Quarantine Area',
      'Partition',
      'Pallet',
    ]);
    expect(STARTER_LOCATION_REGISTRIES.every((r) => r.type === 'LOCATION' && r.status === 'ACTIVE')).toBe(true);
  });

  it('adds missing LOCATION entries without duplicating existing ones', () => {
    const existing: MasterRegistryItem[] = [
      {
        id: 'CUSTOM-LOC-1',
        type: 'LOCATION',
        code: 'Z-A',
        name: '  zone a ',
        status: 'ACTIVE',
        dateRegistered: '2026-10-01',
      },
      {
        id: 'REG-LOC-PALLET',
        type: 'LOCATION',
        code: 'CUSTOM-PALLET',
        name: 'Pallet',
        status: 'INACTIVE',
        dateRegistered: '2026-10-01',
      },
    ];

    const res = ensureStarterLocationRegistries(existing);
    expect(res.addedCount).toBe(9);
    expect(res.registries).toHaveLength(11);
    expect(res.registries.filter((r) => r.name.trim().toLowerCase() === 'zone a')).toHaveLength(1);
    expect(res.registries.filter((r) => r.name.trim().toLowerCase() === 'pallet')).toHaveLength(1);
  });

  it('respects deleted record tombstones when seeding', () => {
    const tombstones = new Set<string>(['REG-LOC-PARTITION', 'REG-LOC-ZONE-E']);
    const res = ensureStarterLocationRegistries([], tombstones);
    expect(res.addedCount).toBe(9);
    expect(res.registries.some((r) => r.id === 'REG-LOC-PARTITION')).toBe(false);
    expect(res.registries.some((r) => r.id === 'REG-LOC-ZONE-E')).toBe(false);
  });

  it('returns active LOCATION entries deduplicated by name in order', () => {
    const list: MasterRegistryItem[] = [
      ...STARTER_LOCATION_REGISTRIES,
      {
        id: 'DUP-ZONE-A',
        type: 'LOCATION',
        code: 'LOC-DUP',
        name: 'zone a',
        status: 'ACTIVE',
        dateRegistered: '2026-10-02',
      },
      {
        id: 'CAT-1',
        type: 'CATEGORY',
        code: 'CAT',
        name: 'RAW',
        status: 'ACTIVE',
        dateRegistered: '2026-10-02',
      },
    ];
    list[1] = { ...list[1], status: 'INACTIVE' }; // Zone B inactive

    const active = getActiveLocationOptions(list);
    expect(active.map((r) => r.name)).not.toContain('Zone B');
    expect(active.filter((r) => r.name.toLowerCase() === 'zone a')).toHaveLength(1);
    expect(active.some((r) => r.type === 'CATEGORY')).toBe(false);
  });
});
