/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Server Device Binding, Max Devices Enforcement, Unbind & Audit Service
 */

import {
  buildDeviceLimitReachedMessage,
  countBoundAuthorizedDevicesForEmployee,
  isSuperAdminAccount,
  resolveEffectiveMaxDevices,
} from "../../shared/deviceLimit.ts";
import type { AuthorizedDevice, RegisteredAccount } from "../../shared/types.ts";
import { recordAuditTrail } from "./auditService.ts";
import { commitDatabase } from "./backupService.ts";
import type { ServerContext } from "./context.ts";
import { broadcast } from "./realtimeService.ts";

export interface DeviceSignInResult {
  allowed: boolean;
  status?: number;
  errorCode?: "DEVICE_LIMIT_REACHED" | "DEVICE_BOUND_TO_OTHER" | "DEVICE_BOUND_TO_OTHER_OPERATOR";
  error?: string;
  newlyBound?: boolean;
}

export interface UnbindDeviceResult {
  success: boolean;
  status: number;
  error?: string;
  device?: AuthorizedDevice;
  previousEmployeeId?: string;
  previousUsername?: string;
}

export interface ReassignDeviceResult {
  success: boolean;
  status: number;
  error?: string;
  device?: AuthorizedDevice;
  previousEmployeeId?: string;
  previousUsername?: string;
  targetEmployeeId?: string;
  targetUsername?: string;
}

export function bindAuthorizedDeviceRecord(
  devRec: AuthorizedDevice,
  account: RegisteredAccount,
  boundAtIso: string = new Date().toISOString()
): AuthorizedDevice {
  devRec.boundEmployeeId = account.employeeId;
  devRec.employeeId = account.employeeId;
  devRec.username = account.username;
  devRec.role = account.role;
  devRec.permission = account.permission;
  devRec.boundAt = boundAtIso;
  return devRec;
}

export function invalidateDeviceSessions(
  ctx: ServerContext,
  deviceId: string,
  exceptEmployeeId?: string
): void {
  const cleanDeviceId = String(deviceId || "").trim();
  if (!cleanDeviceId) return;
  const keepEmpUpper = exceptEmployeeId ? String(exceptEmployeeId).trim().toUpperCase() : "";

  for (const [token, sess] of ctx.sessionTokensMap.entries()) {
    const sessDev = String(sess.deviceId || "").trim();
    const sessEmp = String(sess.employeeId || "").trim().toUpperCase();
    if (sessDev === cleanDeviceId && (!keepEmpUpper || sessEmp !== keepEmpUpper)) {
      ctx.sessionTokensMap.delete(token);
    }
  }

  for (const conn of ctx.connectionRegistry.values()) {
    const connDev = String(conn.deviceId || conn.device_id || "").trim();
    const connEmp = String(conn.employeeId || "").trim().toUpperCase();
    if (connDev === cleanDeviceId && (!keepEmpUpper || connEmp !== keepEmpUpper)) {
      conn.employeeId = "";
      conn.sessionToken = undefined;
      conn.permission = "LIMITED_ACCESS";
    }
  }
}

export function evaluateSignInDeviceBinding(
  ctx: ServerContext,
  matchedUser: RegisteredAccount,
  reqDevId?: string
): DeviceSignInResult {
  const cleanDevId = String(reqDevId || "").trim();
  if (!cleanDevId) {
    return { allowed: true, newlyBound: false };
  }

  const devRec = ctx.authorizedDevicesMap.get(cleanDevId);
  if (!devRec || devRec.status !== "AUTHORIZED") {
    return { allowed: true, newlyBound: false };
  }

  const isSuperAdmin = isSuperAdminAccount(matchedUser);
  const empIdUpper = String(matchedUser.employeeId || "").trim().toUpperCase();
  const boundEmpUpper = String(devRec.boundEmployeeId || "").trim().toUpperCase();
  const nowIso = new Date().toISOString();

  // Strictly enforce 1-to-1 binding for ALL accounts (including Super Administrator).
  if (boundEmpUpper && boundEmpUpper !== empIdUpper) {
    const boundAccount = ctx.state.registeredUsers.find(
      (u: RegisteredAccount) => String(u.employeeId || "").trim().toUpperCase() === boundEmpUpper
    );
    const boundName = String(boundAccount?.username || devRec.username || "another operator").trim();
    return {
      allowed: false,
      status: 403,
      errorCode: "DEVICE_BOUND_TO_OTHER_OPERATOR",
      error: `This device is assigned to ${boundName}. Ask your Super Administrator to reassign it.`,
    };
  }

  // Device already bound to this operator: continue without re-counting.
  if (boundEmpUpper === empIdUpper) {
    bindAuthorizedDeviceRecord(devRec, matchedUser, devRec.boundAt || nowIso);
    return { allowed: true, newlyBound: false };
  }

  // Unbound authorized device: Super Admin is exempt from maxDevices; others must stay within limit.
  const limit = resolveEffectiveMaxDevices(matchedUser);
  const currentBoundCount = countBoundAuthorizedDevicesForEmployee(
    ctx.authorizedDevicesMap.values(),
    empIdUpper
  );

  if (!isSuperAdmin && currentBoundCount >= limit) {
    return {
      allowed: false,
      status: 403,
      errorCode: "DEVICE_LIMIT_REACHED",
      error: buildDeviceLimitReachedMessage(limit),
    };
  }

  bindAuthorizedDeviceRecord(devRec, matchedUser, nowIso);
  recordAuditTrail(ctx, {
    actor: matchedUser.username,
    actorId: matchedUser.employeeId,
    action: "DEVICE_BOUND",
    recordType: "authorizedDevices",
    recordId: cleanDevId,
    summary: `Bound device ${devRec.deviceName} (${cleanDevId}) to ${matchedUser.username} (${matchedUser.employeeId})`,
    details: isSuperAdmin
      ? `Operator: ${matchedUser.username} (${matchedUser.employeeId}) | Device: ${devRec.deviceName} (${cleanDevId})`
      : `Operator: ${matchedUser.username} (${matchedUser.employeeId}) | Device: ${devRec.deviceName} (${cleanDevId}) | Slot ${currentBoundCount + 1} of ${limit}`,
    deviceId: cleanDevId,
    timestamp: nowIso,
  });
  broadcast(ctx, {
    type: "DEVICE_AUTHORIZATION_UPDATED",
    device: devRec,
    systemResetVersion: ctx.systemResetVersion,
  });

  return { allowed: true, newlyBound: true };
}

export function unbindDeviceFromOperator(
  ctx: ServerContext,
  params: {
    deviceId: string;
    actorName: string;
    actorEmployeeId: string;
  }
): UnbindDeviceResult {
  const cleanDeviceId = String(params.deviceId || "").trim();
  if (!cleanDeviceId) {
    return { success: false, status: 400, error: "deviceId required" };
  }

  const existing = ctx.authorizedDevicesMap.get(cleanDeviceId);
  if (!existing) {
    return { success: false, status: 404, error: `Device ${cleanDeviceId} not found` };
  }

  const prevEmployeeId = String(existing.boundEmployeeId || "").trim().toUpperCase();
  const prevAccount = prevEmployeeId
    ? ctx.state.registeredUsers.find(
        (u: RegisteredAccount) => String(u.employeeId || "").trim().toUpperCase() === prevEmployeeId
      )
    : undefined;
  const prevUsername = String(prevAccount?.username || existing.username || "").trim();
  const actorName = String(params.actorName || "SUPER ADMINISTRATOR").trim();
  const actorEmployeeId = String(params.actorEmployeeId || "JPMP-002").trim().toUpperCase();
  const nowIso = new Date().toISOString();

  const unboundRecord: AuthorizedDevice = {
    deviceId: existing.deviceId,
    deviceName: existing.deviceName,
    isPrimaryAdminDevice: existing.isPrimaryAdminDevice,
    status: existing.status,
    authorizedBy: existing.authorizedBy,
    authorizedAt: existing.authorizedAt,
  };

  ctx.authorizedDevicesMap.set(cleanDeviceId, unboundRecord);
  invalidateDeviceSessions(ctx, cleanDeviceId);
  ctx.stateRevision++;
  commitDatabase(ctx);

  const prevOperatorLabel = prevEmployeeId
    ? `${prevUsername || prevEmployeeId} (${prevEmployeeId})`
    : "Not assigned yet";

  recordAuditTrail(ctx, {
    timestamp: nowIso,
    actor: actorName,
    actorId: actorEmployeeId,
    action: "DEVICE_UNBOUND",
    recordType: "authorizedDevices",
    recordId: cleanDeviceId,
    summary: `Unbound device ${unboundRecord.deviceName} (${cleanDeviceId}) from ${prevOperatorLabel} by ${actorName} (${actorEmployeeId})`,
    details: `Device: ${unboundRecord.deviceName} (${cleanDeviceId}) | Previous Operator: ${prevOperatorLabel} | Unbound by: ${actorName} (${actorEmployeeId})`,
    deviceId: cleanDeviceId,
  });

  broadcast(ctx, {
    type: "DEVICE_AUTHORIZATION_UPDATED",
    device: unboundRecord,
    systemResetVersion: ctx.systemResetVersion,
  });

  broadcast(ctx, {
    type: "DEVICE_UNBOUND",
    deviceId: cleanDeviceId,
    device: unboundRecord,
    previousEmployeeId: prevEmployeeId,
    systemResetVersion: ctx.systemResetVersion,
  });

  return {
    success: true,
    status: 200,
    device: unboundRecord,
    previousEmployeeId: prevEmployeeId || undefined,
    previousUsername: prevUsername || undefined,
  };
}

export function reassignDeviceToOperator(
  ctx: ServerContext,
  params: {
    deviceId: string;
    targetEmployeeId: string;
    actorName: string;
    actorEmployeeId: string;
  }
): ReassignDeviceResult {
  const cleanDeviceId = String(params.deviceId || "").trim();
  const cleanTargetEmpId = String(params.targetEmployeeId || "").trim().toUpperCase();
  if (!cleanDeviceId) {
    return { success: false, status: 400, error: "deviceId required" };
  }
  if (!cleanTargetEmpId) {
    return { success: false, status: 400, error: "targetEmployeeId required" };
  }

  const existing = ctx.authorizedDevicesMap.get(cleanDeviceId);
  if (!existing) {
    return { success: false, status: 404, error: `Device ${cleanDeviceId} not found` };
  }
  if (existing.status === "REVOKED") {
    return { success: false, status: 400, error: `Device ${cleanDeviceId} is revoked and cannot be reassigned.` };
  }

  const targetAccount = ctx.state.registeredUsers.find(
    (u: RegisteredAccount) => String(u.employeeId || "").trim().toUpperCase() === cleanTargetEmpId
  );
  if (!targetAccount) {
    return { success: false, status: 404, error: `Operator ${cleanTargetEmpId} not found` };
  }
  if (targetAccount.status === "INACTIVE") {
    return {
      success: false,
      status: 400,
      error: `Operator ${targetAccount.username} (${targetAccount.employeeId}) is inactive.`,
    };
  }

  const prevEmployeeId = String(existing.boundEmployeeId || "").trim().toUpperCase();
  const prevAccount = prevEmployeeId
    ? ctx.state.registeredUsers.find(
        (u: RegisteredAccount) => String(u.employeeId || "").trim().toUpperCase() === prevEmployeeId
      )
    : undefined;
  const prevUsername = String(prevAccount?.username || existing.username || "").trim();
  const actorName = String(params.actorName || "SUPER ADMINISTRATOR").trim();
  const actorEmployeeId = String(params.actorEmployeeId || "JPMP-002").trim().toUpperCase();
  const nowIso = new Date().toISOString();

  const reassignedRecord: AuthorizedDevice = {
    ...existing,
    deviceId: existing.deviceId,
    deviceName: existing.deviceName,
    isPrimaryAdminDevice: existing.isPrimaryAdminDevice,
    status: existing.status,
    authorizedBy: existing.authorizedBy,
    authorizedAt: existing.authorizedAt,
  };
  bindAuthorizedDeviceRecord(reassignedRecord, targetAccount, nowIso);

  ctx.authorizedDevicesMap.set(cleanDeviceId, reassignedRecord);
  invalidateDeviceSessions(ctx, cleanDeviceId, targetAccount.employeeId);
  ctx.stateRevision++;
  commitDatabase(ctx);

  const prevLabel = prevEmployeeId
    ? `${prevUsername || prevEmployeeId} (${prevEmployeeId})`
    : "Not assigned yet";
  const nextLabel = `${targetAccount.username} (${targetAccount.employeeId})`;

  recordAuditTrail(ctx, {
    timestamp: nowIso,
    actor: actorName,
    actorId: actorEmployeeId,
    action: "DEVICE_REASSIGNED",
    recordType: "authorizedDevices",
    recordId: cleanDeviceId,
    summary: `Reassigned device ${reassignedRecord.deviceName} (${cleanDeviceId}) from ${prevLabel} to ${nextLabel} by ${actorName} (${actorEmployeeId})`,
    details: `Device: ${reassignedRecord.deviceName} (${cleanDeviceId}) | From Operator: ${prevLabel} | To Operator: ${nextLabel} | Reassigned by: ${actorName} (${actorEmployeeId})`,
    deviceId: cleanDeviceId,
  });

  broadcast(ctx, {
    type: "DEVICE_AUTHORIZATION_UPDATED",
    device: reassignedRecord,
    systemResetVersion: ctx.systemResetVersion,
  });

  broadcast(ctx, {
    type: "DEVICE_REASSIGNED",
    deviceId: cleanDeviceId,
    device: reassignedRecord,
    previousEmployeeId: prevEmployeeId || undefined,
    targetEmployeeId: targetAccount.employeeId,
    systemResetVersion: ctx.systemResetVersion,
  });

  return {
    success: true,
    status: 200,
    device: reassignedRecord,
    previousEmployeeId: prevEmployeeId || undefined,
    previousUsername: prevUsername || undefined,
    targetEmployeeId: targetAccount.employeeId,
    targetUsername: targetAccount.username,
  };
}

export function recordMaxDevicesChangeAudit(
  ctx: ServerContext,
  params: {
    actorName: string;
    actorEmployeeId: string;
    targetAccount: RegisteredAccount;
    oldMaxDevices: number;
    newMaxDevices: number;
    deviceId?: string;
    timestamp?: string;
  }
): void {
  if (params.oldMaxDevices === params.newMaxDevices) return;
  const ts = params.timestamp || new Date().toISOString();
  const actorName = params.actorName || "SUPER ADMINISTRATOR";
  const actorEmployeeId = params.actorEmployeeId || "JPMP-002";

  recordAuditTrail(ctx, {
    timestamp: ts,
    actor: actorName,
    actorId: actorEmployeeId,
    action: "MAX_DEVICES_UPDATED",
    recordType: "registeredUsers",
    recordId: params.targetAccount.employeeId,
    summary: `Changed maxDevices for ${params.targetAccount.username} (${params.targetAccount.employeeId}) from ${params.oldMaxDevices} to ${params.newMaxDevices}`,
    details: `Account: ${params.targetAccount.username} (${params.targetAccount.employeeId}) | Old maxDevices: ${params.oldMaxDevices} | New maxDevices: ${params.newMaxDevices} | Changed by: ${actorName} (${actorEmployeeId}) | Time: ${ts}`,
    ...(params.deviceId ? { deviceId: params.deviceId } : {}),
  });
}
