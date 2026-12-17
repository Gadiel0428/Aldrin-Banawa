/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared Master Data LOCATION Definitions & Idempotent Seeding Helpers
 */

import type { MasterRegistryItem } from './types';

export const STARTER_LOCATION_REGISTRIES: MasterRegistryItem[] = [
  {
    id: 'REG-LOC-ZONE-A',
    type: 'LOCATION',
    code: 'LOC-ZONE-A',
    name: 'Zone A',
    description: 'Warehouse Storage Zone A',
    status: 'ACTIVE',
    dateRegistered: '2026-10-02',
  },
  {
    id: 'REG-LOC-ZONE-B',
    type: 'LOCATION',
    code: 'LOC-ZONE-B',
    name: 'Zone B',
    description: 'Warehouse Storage Zone B',
    status: 'ACTIVE',
    dateRegistered: '2026-10-02',
  },
  {
    id: 'REG-LOC-ZONE-C',
    type: 'LOCATION',
    code: 'LOC-ZONE-C',
    name: 'Zone C',
    description: 'Warehouse Storage Zone C',
    status: 'ACTIVE',
    dateRegistered: '2026-10-02',
  },
  {
    id: 'REG-LOC-ZONE-D',
    type: 'LOCATION',
    code: 'LOC-ZONE-D',
    name: 'Zone D',
    description: 'Warehouse Storage Zone D',
    status: 'ACTIVE',
    dateRegistered: '2026-10-02',
  },
  {
    id: 'REG-LOC-ZONE-E',
    type: 'LOCATION',
    code: 'LOC-ZONE-E',
    name: 'Zone E',
    description: 'Warehouse Storage Zone E',
    status: 'ACTIVE',
    dateRegistered: '2026-10-02',
  },
  {
    id: 'REG-LOC-PROD-LINE-A',
    type: 'LOCATION',
    code: 'LOC-PROD-LINE-A',
    name: 'Production Control Line A',
    description: 'Production Control Line A Department / Area',
    status: 'ACTIVE',
    dateRegistered: '2026-10-02',
  },
  {
    id: 'REG-LOC-PKG-SEC-B',
    type: 'LOCATION',
    code: 'LOC-PKG-SEC-B',
    name: 'Packaging Section B',
    description: 'Packaging Section B Department / Area',
    status: 'ACTIVE',
    dateRegistered: '2026-10-02',
  },
  {
    id: 'REG-LOC-PRINT-ASSY',
    type: 'LOCATION',
    code: 'LOC-PRINT-ASSY',
    name: 'Printing & Assembly Dept',
    description: 'Printing & Assembly Department',
    status: 'ACTIVE',
    dateRegistered: '2026-10-02',
  },
  {
    id: 'REG-LOC-QUARANTINE',
    type: 'LOCATION',
    code: 'LOC-QUARANTINE',
    name: 'Quarantine Area',
    description: 'Quarantine & Hold Isolation Area',
    status: 'ACTIVE',
    dateRegistered: '2026-10-02',
  },
  {
    id: 'REG-LOC-PARTITION',
    type: 'LOCATION',
    code: 'LOC-PARTITION',
    name: 'Partition',
    description: 'Partition Storage / Staging Area',
    status: 'ACTIVE',
    dateRegistered: '2026-10-02',
  },
  {
    id: 'REG-LOC-PALLET',
    type: 'LOCATION',
    code: 'LOC-PALLET',
    name: 'Pallet',
    description: 'Pallet Storage / Staging Area',
    status: 'ACTIVE',
    dateRegistered: '2026-10-02',
  },
];

function normalizeKey(value: unknown): string {
  return String(value ?? '').trim().toLowerCase();
}

export function ensureStarterLocationRegistries(
  registries: MasterRegistryItem[],
  deletedTombstones?: Set<string>
): { registries: MasterRegistryItem[]; addedCount: number } {
  const existing = Array.isArray(registries) ? [...registries] : [];
  let addedCount = 0;

  for (const starter of STARTER_LOCATION_REGISTRIES) {
    if (deletedTombstones && deletedTombstones.has(starter.id)) {
      continue;
    }

    const starterId = normalizeKey(starter.id);
    const starterName = normalizeKey(starter.name);
    const starterCode = normalizeKey(starter.code);

    const alreadyExists = existing.some((item) => {
      if (!item) return false;
      if (normalizeKey(item.id) === starterId) return true;
      if (item.type === 'LOCATION') {
        if (normalizeKey(item.name) === starterName) return true;
        if (starterCode && normalizeKey(item.code) === starterCode) return true;
      }
      return false;
    });

    if (!alreadyExists) {
      existing.push({ ...starter });
      addedCount++;
    }
  }

  return { registries: existing, addedCount };
}

export function getActiveLocationOptions(registries: MasterRegistryItem[] = []): MasterRegistryItem[] {
  const seen = new Set<string>();
  const result: MasterRegistryItem[] = [];

  for (const item of registries) {
    if (!item || item.type !== 'LOCATION' || item.status === 'INACTIVE') continue;
    const cleanName = String(item.name || '').trim();
    if (!cleanName) continue;
    const key = cleanName.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(item);
  }

  return result;
}
