/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Centralized mapping for status display labels.
 * Stored values in database and sync state remain unchanged, but display labels
 * are normalized so overlapping statuses show consistently across all screens:
 *
 * Stored values with aliases:
 * - QUARANTINED     -> "QUARANTINE"
 * - QUARANTINE_HOLD -> "QUARANTINE"
 * - HOLD            -> "QUARANTINE"
 * - REJECT          -> "REJECTED"
 * - REJECTED_IQC    -> "REJECTED"
 *
 * New records use only "QUARANTINE" and "REJECTED".
 */

export const STORED_STATUS_ALIASES: Record<string, string> = {
  QUARANTINED: 'QUARANTINE',
  QUARANTINE_HOLD: 'QUARANTINE',
  HOLD: 'QUARANTINE',
  REJECT: 'REJECTED',
  REJECTED_IQC: 'REJECTED',
};

/**
 * Returns the normalized display label for any stored status value.
 * Maps QUARANTINED, QUARANTINE_HOLD, and HOLD to "QUARANTINE".
 * Maps REJECT and REJECTED_IQC to "REJECTED".
 * Returns other status strings as-is, or empty string if null/undefined.
 */
export function formatStatusLabel(status: string | null | undefined): string {
  if (!status) return '';
  const trimmed = String(status).trim();
  const upper = trimmed.toUpperCase();
  return STORED_STATUS_ALIASES[upper] || trimmed;
}

/**
 * Returns true if the status (either canonical or alias) represents quarantine.
 */
export function isQuarantineStatus(status: string | null | undefined): boolean {
  if (!status) return false;
  return formatStatusLabel(status) === 'QUARANTINE';
}

/**
 * Returns true if the status (either canonical or alias) represents rejected.
 */
export function isRejectedStatus(status: string | null | undefined): boolean {
  if (!status) return false;
  return formatStatusLabel(status) === 'REJECTED';
}

/**
 * Standard status options for new or edited stock records.
 * Non-approved status options are strictly QUARANTINE and REJECTED.
 */
export const NEW_RECORD_STOCK_STATUSES = ['APPROVED', 'QUARANTINE', 'REJECTED'] as const;

/**
 * Permitted IQC status choices for new actions and edits.
 */
export const NEW_RECORD_IQC_STATUSES = ['PENDING_IQC', 'APPROVED_IQC', 'REJECTED', 'NA'] as const;

/**
 * Permitted return record status choices for new actions and edits.
 */
export const NEW_RECORD_RETURN_STATUSES = ['PENDING', 'APPROVED', 'QUARANTINE', 'REJECTED'] as const;
