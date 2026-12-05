/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import DashboardOverview from '../../components/DashboardOverview';
import {
  MaterialStockItem,
  ReceivingRecord,
  IssuanceRecord,
  DeliveryRecord,
  RecyclingRecord,
  EnvironmentalLog,
  ForkliftChecklist,
  RegisteredAccount,
  MasterRegistryItem
} from '../../types';

export interface DashboardFeatureProps {
  stocks: MaterialStockItem[];
  receiving: ReceivingRecord[];
  issuances: IssuanceRecord[];
  deliveries: DeliveryRecord[];
  recycling: RecyclingRecord[];
  envLogs: EnvironmentalLog[];
  forkliftChecks: ForkliftChecklist[];
  setView: (view: string) => void;
  activeUsers: string[];
  currentUser: string;
  registeredUsers: RegisteredAccount[];
  isSuperAdmin: boolean;
  canEdit: boolean;
  registries: MasterRegistryItem[];
  openAlertsSignal: number;
  canAccessAudit?: boolean;
}

export const DashboardFeature: React.FC<DashboardFeatureProps> = ({
  stocks,
  receiving,
  issuances,
  deliveries,
  recycling,
  envLogs,
  forkliftChecks,
  setView,
  activeUsers,
  currentUser,
  registeredUsers,
  isSuperAdmin,
  canEdit,
  registries,
  openAlertsSignal,
  canAccessAudit = false
}) => {
  return (
    <DashboardOverview
      stocks={stocks}
      receiving={receiving}
      issuances={issuances}
      deliveries={deliveries}
      recycling={recycling}
      envLogs={envLogs}
      forkliftChecks={forkliftChecks}
      setView={setView}
      activeUsers={activeUsers}
      currentUser={currentUser}
      registeredUsers={registeredUsers}
      isSuperAdmin={isSuperAdmin}
      canEdit={canEdit}
      registries={registries}
      openAlertsSignal={openAlertsSignal}
      canAccessAudit={canAccessAudit}
    />
  );
};
