import { describe, it, expect } from 'vitest';
import {
  formatStatusLabel,
  isQuarantineStatus,
  isRejectedStatus,
  STORED_STATUS_ALIASES,
  NEW_RECORD_STOCK_STATUSES,
  NEW_RECORD_IQC_STATUSES,
  NEW_RECORD_RETURN_STATUSES,
} from './statusLabels';

describe('statusLabels', () => {
  it('maps all stored quarantine aliases to QUARANTINE', () => {
    expect(formatStatusLabel('QUARANTINED')).toBe('QUARANTINE');
    expect(formatStatusLabel('QUARANTINE_HOLD')).toBe('QUARANTINE');
    expect(formatStatusLabel('HOLD')).toBe('QUARANTINE');
    expect(formatStatusLabel('quarantined')).toBe('QUARANTINE');
    expect(formatStatusLabel('hold')).toBe('QUARANTINE');
    expect(formatStatusLabel('QUARANTINE')).toBe('QUARANTINE');
  });

  it('maps all stored rejected aliases to REJECTED', () => {
    expect(formatStatusLabel('REJECT')).toBe('REJECTED');
    expect(formatStatusLabel('REJECTED_IQC')).toBe('REJECTED');
    expect(formatStatusLabel('reject')).toBe('REJECTED');
    expect(formatStatusLabel('rejected_iqc')).toBe('REJECTED');
    expect(formatStatusLabel('REJECTED')).toBe('REJECTED');
  });

  it('preserves other statuses unchanged', () => {
    expect(formatStatusLabel('APPROVED')).toBe('APPROVED');
    expect(formatStatusLabel('PENDING')).toBe('PENDING');
    expect(formatStatusLabel('ACTIVE')).toBe('ACTIVE');
    expect(formatStatusLabel('RELEASED')).toBe('RELEASED');
    expect(formatStatusLabel('')).toBe('');
    expect(formatStatusLabel(null)).toBe('');
    expect(formatStatusLabel(undefined)).toBe('');
  });

  it('correctly identifies quarantine and rejected statuses', () => {
    expect(isQuarantineStatus('HOLD')).toBe(true);
    expect(isQuarantineStatus('QUARANTINED')).toBe(true);
    expect(isQuarantineStatus('QUARANTINE_HOLD')).toBe(true);
    expect(isQuarantineStatus('QUARANTINE')).toBe(true);
    expect(isQuarantineStatus('APPROVED')).toBe(false);

    expect(isRejectedStatus('REJECT')).toBe(true);
    expect(isRejectedStatus('REJECTED_IQC')).toBe(true);
    expect(isRejectedStatus('REJECTED')).toBe(true);
    expect(isRejectedStatus('APPROVED')).toBe(false);
  });

  it('verifies new record status options contain only QUARANTINE and REJECTED for non-approved states', () => {
    expect(NEW_RECORD_STOCK_STATUSES).toEqual(['APPROVED', 'QUARANTINE', 'REJECTED']);
    expect(NEW_RECORD_IQC_STATUSES).not.toContain('REJECT');
    expect(NEW_RECORD_IQC_STATUSES).not.toContain('REJECTED_IQC');
    expect(NEW_RECORD_IQC_STATUSES).toContain('REJECTED');

    expect(NEW_RECORD_RETURN_STATUSES).not.toContain('QUARANTINED');
    expect(NEW_RECORD_RETURN_STATUSES).toContain('QUARANTINE');
  });

  it('verifies every stored value with an alias is registered', () => {
    expect(Object.keys(STORED_STATUS_ALIASES).sort()).toEqual([
      'HOLD',
      'QUARANTINED',
      'QUARANTINE_HOLD',
      'REJECT',
      'REJECTED_IQC',
    ].sort());
  });
});
