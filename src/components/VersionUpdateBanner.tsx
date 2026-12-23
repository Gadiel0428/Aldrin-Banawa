/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { RefreshCw } from 'lucide-react';
import { useI18n } from '../i18n';

interface VersionUpdateBannerProps {
  updateAvailable: boolean;
  newVersionString: string;
  bannerDismissed: boolean;
  onReload?: () => void;
  onDismiss: () => void;
}

export const VersionUpdateBanner: React.FC<VersionUpdateBannerProps> = ({
  updateAvailable,
  newVersionString,
  bannerDismissed,
  onReload,
  onDismiss,
}) => {
  const { t } = useI18n();

  if (!updateAvailable || bannerDismissed) {
    return null;
  }

  const cleanVersion = (newVersionString || '').replace(/^v/i, '').trim();

  const handleReload = () => {
    if (onReload) {
      onReload();
    } else {
      window.location.reload();
    }
  };

  return (
    <div
      className="bg-indigo-600 text-white px-4 sm:px-6 lg:px-8 py-2.5 text-xs font-semibold flex flex-wrap items-center justify-between gap-3 border-b border-indigo-700 shrink-0 z-30 shadow-sm"
      id="version-update-banner"
      role="status"
      aria-live="polite"
    >
      <div className="flex items-center gap-2 min-w-0">
        <RefreshCw className="h-4 w-4 shrink-0 text-indigo-200" />
        <span className="truncate sm:whitespace-normal">
          {t('updateBanner.message', { version: cleanVersion })}
        </span>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={handleReload}
          id="btn-version-reload-now"
          className="bg-white text-indigo-700 hover:bg-indigo-50 px-3 py-1 rounded-lg text-[11px] font-bold transition-colors cursor-pointer shadow-xs"
        >
          {t('updateBanner.reloadNow')}
        </button>
        <button
          type="button"
          onClick={onDismiss}
          id="btn-version-later"
          className="bg-indigo-700/70 hover:bg-indigo-800 text-indigo-50 border border-indigo-400/40 px-3 py-1 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer"
        >
          {t('updateBanner.later')}
        </button>
      </div>
    </div>
  );
};

export default VersionUpdateBanner;
