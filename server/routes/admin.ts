/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Diagnostics, Health, Releases, Device Authorization, Fresh Install, Reset & Audit Log Routes
 */

import fs from "fs";
import type { Express, Request, Response } from "express";
import type {
  AuthorizedDevice,
  PrintCheckDocVerification,
  PrintCheckDocumentType,
  PrintCheckLogEntry,
  RegisteredAccount,
} from "../../shared/types.ts";
import logger from "../../src/lib/logger.ts";
import {
  mapAccountToApi,
  mapAuditLogsQueryFromApi,
  mapDeviceAuthorizeFromApi,
  mapDeviceHeartbeatFromApi,
  mapRequestMetaFromApi,
} from "../api/mapper.ts";
import {
  compareServerSemver,
  maxSemverVersion,
  normalizeGitHubRepo,
  resolveServerBundleVersion,
} from "../config.ts";
import type { ServerContext } from "../services/context.ts";
import { MAX_AUDIT_TRAIL_ENTRIES } from "../services/context.ts";
import { appendPrintCheckLog, recordAuditTrail } from "../services/auditService.ts";
import {
  extractDeviceIdFromHttp,
  isAuthorizedSuperAdmin,
  isDeviceRevoked,
  rejectIfDeviceBoundToOtherHttp,
  rejectIfDeviceRevokedHttp,
  resolveRequestAuthContext,
} from "../services/authService.ts";
import { commitDatabase } from "../services/backupService.ts";
import {
  bindAuthorizedDeviceRecord,
  reassignDeviceToOperator,
  unbindDeviceFromOperator,
} from "../services/deviceLimitService.ts";
import {
  broadcast,
  closeDeviceSockets,
  getActiveOperatorsCount,
  sanitizeUserForClient,
} from "../services/realtimeService.ts";
import { getLatestGitHubReleaseVersion } from "../services/releaseService.ts";
import {
  getReconcileReportPath,
  rebuildMovementsMigration,
  reconcileStockBalances,
} from "../services/stockLedgerService.ts";

export function registerAdminRoutes(app: Express, ctx: ServerContext): void {
  // REST API: Diagnostics & Connectivity Verification
  app.get("/api/diagnostics", (_req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
    res.json({
      status: "ok",
      serverInstanceId: ctx.serverInstanceId,
      serverBootTime: ctx.serverBootTime,
      serverTimestamp: new Date().toISOString(),
      uptimeSeconds: process.uptime(),
      systemResetVersion: ctx.systemResetVersion,
      systemResetId: ctx.systemResetId,
      systemResetTimestamp: ctx.systemResetTimestamp,
      totalRecords: Object.values(ctx.state).reduce(
        (acc: number, curr: unknown) => acc + (Array.isArray(curr) ? curr.length : 0),
        0
      ),
      usersCount: ctx.state.registeredUsers.length,
      connectedTerminals: ctx.connectionRegistry.size,
      connectedOperators: getActiveOperatorsCount(ctx),
      corsActive: true,
      databaseReady: true,
      websocketReady: true,
      authoritativeSource: "CENTRAL_CLOUD_DATABASE",
    });
  });


  // REST API: Build Info for Live Application Updates
  app.get(["/api/build-info", "/build-info.json"], async (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
    res.setHeader("Pragma", "no-cache");
    res.setHeader("Expires", "0");

    const forceRefresh = req.query.refresh === "1" || req.query.refresh === "true";
    const { fileContent, bundleVersion } = resolveServerBundleVersion();

    const latestGitHubVersion = await getLatestGitHubReleaseVersion(
      ctx,
      bundleVersion,
      forceRefresh
    );
    const activeVersion = maxSemverVersion(latestGitHubVersion, bundleVersion);

    if (fileContent) {
      return res.json({
        ...fileContent,
        version: activeVersion,
        bundleVersion,
        latestGitHubVersion,
        versionSource:
          ctx.cachedGitHubVersion && compareServerSemver(ctx.cachedGitHubVersion, bundleVersion) >= 0
            ? "github-releases-latest"
            : fileContent.versionSource || "package.json",
      });
    }

    return res.json({
      buildId: 0,
      version: activeVersion,
      bundleVersion,
      latestGitHubVersion,
      versionSource: ctx.cachedGitHubVersion ? "github-releases-latest" : "fallback",
      isDevelopmentFallback: true,
    });
  });


  // REST API: Health Check
  app.get("/api/health", (_req: Request, res: Response) => {
    res.json({
      status: "ok",
      serverInstanceId: ctx.serverInstanceId,
      serverBootTime: ctx.serverBootTime,
      uptime: process.uptime(),
      systemResetVersion: ctx.systemResetVersion,
      systemResetId: ctx.systemResetId,
      systemResetTimestamp: ctx.systemResetTimestamp,
      totalRecords: Object.values(ctx.state).reduce(
        (acc: number, curr: unknown) => acc + (Array.isArray(curr) ? curr.length : 0),
        0
      ),
      usersCount: ctx.state.registeredUsers.length,
      connectedClients: ctx.connectionRegistry.size,
      connectedTerminals: ctx.connectionRegistry.size,
      connectedOperators: getActiveOperatorsCount(ctx),
      liveActiveTerminals: ctx.connectionRegistry.size,
    });
  });

  // REST API: Devices & Heartbeats
  app.get("/api/devices", (_req: Request, res: Response) => {
    const now = Date.now();
    const threshold = 5 * 60 * 1000;
    const devices = Array.from(ctx.activeDevices.values()).map((dev) => ({
      ...dev,
      isOnline: now - dev.lastSeen < threshold,
    }));
    res.json({ success: true, count: devices.length, devices });
  });

  app.post("/api/devices/heartbeat", (req: Request, res: Response) => {
    try {
      const {
        deviceId,
        deviceName,
        employeeId,
        username,
        role,
        currentView,
        appVersion,
        platform,
      } = mapDeviceHeartbeatFromApi(req.body);
      if (!deviceId) return res.status(400).json({ error: "deviceId required" });

      const now = Date.now();
      const ip =
        (req.headers["x-forwarded-for"] as string) || req.socket.remoteAddress || "127.0.0.1";
      const existing = ctx.activeDevices.get(deviceId);

      ctx.activeDevices.set(deviceId, {
        deviceId,
        deviceName: deviceName || existing?.deviceName || "Terminal Device",
        employeeId: employeeId || existing?.employeeId || "",
        username: username || existing?.username || "Operator",
        role: role || existing?.role || "OPERATOR",
        ip,
        userAgent: req.headers["user-agent"],
        appVersion: appVersion || ctx.cachedGitHubVersion || "Live",
        platform: platform || "Web",
        connectedAt: existing?.connectedAt || new Date().toISOString(),
        lastSeen: now,
        currentView: currentView || existing?.currentView || "dashboard",
      });

      return res.json({
        success: true,
        serverTime: now,
        systemResetVersion: ctx.systemResetVersion,
      });
    } catch (err: any) {
      return res.status(500).json({ error: err.message });
    }
  });

  // REST API: Authorized Devices Management
  app.get("/api/devices/authorized", (_req: Request, res: Response) => {
    res.json({
      success: true,
      installationId: ctx.installationId,
      primaryDeviceId: ctx.primaryDeviceId,
      devices: Array.from(ctx.authorizedDevicesMap.values()),
    });
  });

  app.post("/api/devices/authorize", (req: Request, res: Response) => {
    const requesterDeviceId = String(req.headers["x-device-id"] || "").trim();
    if (rejectIfDeviceRevokedHttp(ctx, req, res, requesterDeviceId)) return;
    if (rejectIfDeviceBoundToOtherHttp(ctx, req, res, requesterDeviceId)) return;
    const devAuth = mapDeviceAuthorizeFromApi(req.body);
    if (!devAuth.deviceId) return res.status(400).json({ error: "deviceId required" });

    if (!isAuthorizedSuperAdmin(ctx, req, commitDatabase)) {
      return res
        .status(403)
        .json({ error: "PERMISSION_DENIED: Only Super Administrator can authorize devices." });
    }

    const cleanDeviceId = devAuth.deviceId;
    const cleanDeviceName = String(devAuth.deviceName || `Workstation (${cleanDeviceId})`).trim();
    const nowIso = new Date().toISOString();

    const existing = ctx.authorizedDevicesMap.get(cleanDeviceId);
    const prevBoundEmpId = String(existing?.boundEmployeeId || "").trim().toUpperCase();
    const reqEmpId = String(devAuth.employeeId || existing?.boundEmployeeId || "")
      .trim()
      .toUpperCase();
    const boundAccount = reqEmpId
      ? ctx.state.registeredUsers.find(
          (u: RegisteredAccount) => (u.employeeId || "").toUpperCase().trim() === reqEmpId
        )
      : undefined;
    const finalStatus: "AUTHORIZED" | "PENDING" =
      devAuth.status === "PENDING" ? "PENDING" : "AUTHORIZED";
    const deviceRecord: AuthorizedDevice = {
      ...(existing || {}),
      deviceId: cleanDeviceId,
      deviceName: cleanDeviceName,
      isPrimaryAdminDevice: cleanDeviceId === ctx.primaryDeviceId,
      status: finalStatus,
      authorizedBy: devAuth.authorId || "ALDRIN BANAWA (JPMP-002)",
      authorizedAt: nowIso,
    };
    if (boundAccount) {
      bindAuthorizedDeviceRecord(deviceRecord, boundAccount, existing?.boundAt || nowIso);
    }

    ctx.authorizedDevicesMap.set(cleanDeviceId, deviceRecord);
    commitDatabase(ctx);

    recordAuditTrail(ctx, {
      actor: devAuth.authorId || "SUPER ADMINISTRATOR",
      actorId: "JPMP-002",
      action: finalStatus === "PENDING" ? "DEVICE_PENDING" : "DEVICE_AUTHORIZED",
      recordType: "authorizedDevices",
      recordId: cleanDeviceId,
      summary: `${finalStatus === "PENDING" ? "Marked device pending" : "Authorized device"} ${cleanDeviceName} (${cleanDeviceId})`,
      deviceId: cleanDeviceId,
    });

    if (
      boundAccount &&
      prevBoundEmpId !== String(boundAccount.employeeId || "").trim().toUpperCase()
    ) {
      recordAuditTrail(ctx, {
        timestamp: nowIso,
        actor: devAuth.authorId || "SUPER ADMINISTRATOR",
        actorId: "JPMP-002",
        action: "DEVICE_BOUND",
        recordType: "authorizedDevices",
        recordId: cleanDeviceId,
        summary: `Bound device ${cleanDeviceName} (${cleanDeviceId}) to ${boundAccount.username} (${boundAccount.employeeId})`,
        details: `Operator: ${boundAccount.username} (${boundAccount.employeeId}) | Device: ${cleanDeviceName} (${cleanDeviceId})`,
        deviceId: cleanDeviceId,
      });
    }

    broadcast(ctx, {
      type: "DEVICE_AUTHORIZATION_UPDATED",
      device: deviceRecord,
      systemResetVersion: ctx.systemResetVersion,
    });

    return res.json({ success: true, device: deviceRecord });
  });

  app.post("/api/devices/unbind", (req: Request, res: Response) => {
    const requesterDeviceId = String(req.headers["x-device-id"] || "").trim();
    if (rejectIfDeviceRevokedHttp(ctx, req, res, requesterDeviceId)) return;
    if (rejectIfDeviceBoundToOtherHttp(ctx, req, res, requesterDeviceId)) return;
    if (!isAuthorizedSuperAdmin(ctx, req, commitDatabase)) {
      return res
        .status(403)
        .json({ error: "PERMISSION_DENIED: Only Super Administrator can unbind devices." });
    }

    const targetDeviceId = String(
      req.body?.targetDeviceId ??
        req.body?.target_device_id ??
        req.body?.deviceId ??
        req.body?.device_id ??
        ""
    ).trim();
    if (!targetDeviceId) {
      return res.status(400).json({ error: "deviceId required" });
    }

    const auth = resolveRequestAuthContext(ctx, req, requesterDeviceId);
    const result = unbindDeviceFromOperator(ctx, {
      deviceId: targetDeviceId,
      actorName: auth.account?.username || req.body?.author || "SUPER ADMINISTRATOR",
      actorEmployeeId: auth.employeeId || "JPMP-002",
    });

    if (!result.success) {
      return res.status(result.status).json({ success: false, error: result.error });
    }

    return res.json({
      success: true,
      device: result.device,
      previousEmployeeId: result.previousEmployeeId,
      previousUsername: result.previousUsername,
    });
  });

  app.post("/api/devices/reassign", (req: Request, res: Response) => {
    const requesterDeviceId = String(req.headers["x-device-id"] || "").trim();
    if (rejectIfDeviceRevokedHttp(ctx, req, res, requesterDeviceId)) return;
    if (rejectIfDeviceBoundToOtherHttp(ctx, req, res, requesterDeviceId)) return;
    if (!isAuthorizedSuperAdmin(ctx, req, commitDatabase)) {
      return res
        .status(403)
        .json({ error: "PERMISSION_DENIED: Only Super Administrator can reassign devices." });
    }

    const targetDeviceId = String(
      req.body?.targetDeviceId ??
        req.body?.target_device_id ??
        req.body?.deviceId ??
        req.body?.device_id ??
        ""
    ).trim();
    const targetEmployeeId = String(
      req.body?.targetEmployeeId ??
        req.body?.target_employee_id ??
        req.body?.newEmployeeId ??
        req.body?.employeeId ??
        req.body?.employee_id ??
        ""
    )
      .trim()
      .toUpperCase();

    if (!targetDeviceId) {
      return res.status(400).json({ error: "deviceId required" });
    }
    if (!targetEmployeeId) {
      return res.status(400).json({ error: "targetEmployeeId required" });
    }

    const auth = resolveRequestAuthContext(ctx, req, requesterDeviceId);
    const result = reassignDeviceToOperator(ctx, {
      deviceId: targetDeviceId,
      targetEmployeeId,
      actorName: auth.account?.username || req.body?.author || "SUPER ADMINISTRATOR",
      actorEmployeeId: auth.employeeId || "JPMP-002",
    });

    if (!result.success) {
      return res.status(result.status).json({ success: false, error: result.error });
    }

    return res.json({
      success: true,
      device: result.device,
      previousEmployeeId: result.previousEmployeeId,
      previousUsername: result.previousUsername,
      targetEmployeeId: result.targetEmployeeId,
      targetUsername: result.targetUsername,
    });
  });

  app.post("/api/devices/revoke", (req: Request, res: Response) => {
    const requesterDeviceId = String(req.headers["x-device-id"] || "").trim();
    if (rejectIfDeviceRevokedHttp(ctx, req, res, requesterDeviceId)) return;
    if (rejectIfDeviceBoundToOtherHttp(ctx, req, res, requesterDeviceId)) return;
    const targetDeviceId = String(
      req.body?.targetDeviceId ??
        req.body?.target_device_id ??
        req.body?.deviceId ??
        req.body?.device_id ??
        requesterDeviceId
    ).trim();
    const deviceId = targetDeviceId;
    if (!deviceId) return res.status(400).json({ error: "deviceId required" });

    if (!isAuthorizedSuperAdmin(ctx, req, commitDatabase)) {
      return res
        .status(403)
        .json({ error: "PERMISSION_DENIED: Only Super Administrator can revoke devices." });
    }

    const cleanDeviceId = String(deviceId).trim();
    if (cleanDeviceId === ctx.primaryDeviceId) {
      return res.status(400).json({
        error: "CANNOT_REVOKE_PRIMARY: The primary administrator device cannot be revoked.",
      });
    }

    const existing = ctx.authorizedDevicesMap.get(cleanDeviceId);
    const revokedRecord: AuthorizedDevice = existing
      ? { ...existing, status: "REVOKED" }
      : {
          deviceId: cleanDeviceId,
          deviceName: `Revoked Device (${cleanDeviceId})`,
          isPrimaryAdminDevice: false,
          status: "REVOKED",
          authorizedBy: "REVOKED_BY_SUPER_ADMIN",
          authorizedAt: new Date().toISOString(),
        };
    ctx.authorizedDevicesMap.set(cleanDeviceId, revokedRecord);
    commitDatabase(ctx);

    recordAuditTrail(ctx, {
      actor: req.body?.author || "SUPER ADMINISTRATOR",
      actorId: "JPMP-002",
      action: "DEVICE_REVOKED",
      recordType: "authorizedDevices",
      recordId: cleanDeviceId,
      summary: `Revoked device ${revokedRecord.deviceName} (${cleanDeviceId})`,
      deviceId: cleanDeviceId,
    });

    broadcast(ctx, {
      type: "DEVICE_REVOKED",
      deviceId: cleanDeviceId,
      systemResetVersion: ctx.systemResetVersion,
    });
    closeDeviceSockets(ctx, cleanDeviceId, "DEVICE_REVOKED");

    return res.json({ success: true, message: `Device ${cleanDeviceId} revoked` });
  });

  // REST API: Terminal Fresh Install & Primary Administrator Device Binding
  app.post("/api/terminal/fresh-install", (req: Request, res: Response) => {
    try {
      const { deviceId, deviceName } = mapDeviceHeartbeatFromApi(req.body);
      const targetDeviceId = deviceId || ctx.primaryDeviceId || "";

      if (isDeviceRevoked(ctx, targetDeviceId)) {
        closeDeviceSockets(ctx, targetDeviceId, "DEVICE_REVOKED");
        return res.status(403).json({ error: "DEVICE_REVOKED" });
      }
      if (rejectIfDeviceBoundToOtherHttp(ctx, req, res, targetDeviceId)) return;

      if (!ctx.authorizedDevicesMap.has(targetDeviceId)) {
        ctx.authorizedDevicesMap.set(targetDeviceId, {
          deviceId: targetDeviceId,
          deviceName: deviceName || "Primary Administrator PC",
          isPrimaryAdminDevice: true,
          status: "AUTHORIZED",
          authorizedBy: "SYSTEM_FRESH_INSTALL",
          authorizedAt: new Date().toISOString(),
        });
      }

      ctx.primaryDeviceId = targetDeviceId;

      const superAdminIndex = ctx.state.registeredUsers.findIndex(
        (u: RegisteredAccount) => (u.employeeId || "").toUpperCase().trim() === "JPMP-002"
      );
      if (superAdminIndex >= 0) {
        ctx.state.registeredUsers[superAdminIndex] = {
          ...ctx.state.registeredUsers[superAdminIndex],
          deviceId: targetDeviceId,
          isPrimaryAdminDevice: true,
          authorizedDevices: [targetDeviceId],
        };
      }

      commitDatabase(ctx);

      const sa = ctx.state.registeredUsers.find(
        (u: RegisteredAccount) => u.employeeId === "JPMP-002"
      );
      return res.json({
        success: true,
        installationId: ctx.installationId,
        primaryDeviceId: ctx.primaryDeviceId,
        systemResetVersion: ctx.systemResetVersion,
        systemResetId: ctx.systemResetId,
        superAdmin: sa ? mapAccountToApi(sa) : null,
      });
    } catch (err: any) {
      return res.status(500).json({ error: err.message });
    }
  });


  // Super Admin Audit Trail Query
  app.get("/api/admin/audit-logs", (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
    if (rejectIfDeviceRevokedHttp(ctx, req, res)) return;
    if (!isAuthorizedSuperAdmin(ctx, req, commitDatabase)) {
      return res.status(403).json({
        error: "PERMISSION_DENIED: Only Super Administrator is authorized to view the system audit trail.",
      });
    }

    const {
      dateFrom,
      dateTo,
      user: userFilter,
      recordType: recordTypeFilter,
      action: actionFilter,
      searchQuery,
      limitParam,
    } = mapAuditLogsQueryFromApi(req.query as Record<string, any>);
    const limit =
      Number.isFinite(limitParam) && limitParam > 0
        ? Math.min(limitParam, MAX_AUDIT_TRAIL_ENTRIES)
        : 1000;

    const availableUsersSet = new Set<string>();
    const availableTypesSet = new Set<string>();
    const availableActionsSet = new Set<string>();

    for (const entry of ctx.auditTrailLogs) {
      if (entry.actor) availableUsersSet.add(entry.actor);
      if (entry.recordType) availableTypesSet.add(entry.recordType);
      if (entry.action) availableActionsSet.add(entry.action);
    }

    const filtered = ctx.auditTrailLogs.filter((entry) => {
      const entryDate = String(entry.timestamp || "").slice(0, 10);
      if (dateFrom && entryDate && entryDate < dateFrom) return false;
      if (dateTo && entryDate && entryDate > dateTo) return false;
      if (userFilter && userFilter !== "all") {
        const actorMatch = String(entry.actor || "").toLowerCase().includes(userFilter);
        const actorIdMatch = String(entry.actorId || "").toLowerCase().includes(userFilter);
        if (!actorMatch && !actorIdMatch) return false;
      }
      if (recordTypeFilter && recordTypeFilter !== "ALL") {
        if (entry.recordType !== recordTypeFilter) return false;
      }
      if (actionFilter && actionFilter !== "ALL") {
        if (entry.action !== actionFilter) return false;
      }
      if (searchQuery) {
        const haystack = [
          entry.actor,
          entry.actorId,
          entry.action,
          entry.recordType,
          entry.recordId,
          entry.summary,
          entry.details || "",
          entry.deviceId || "",
        ]
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(searchQuery)) return false;
      }
      return true;
    });

    return res.json({
      success: true,
      total: ctx.auditTrailLogs.length,
      filteredCount: filtered.length,
      logs: filtered.slice(0, limit),
      availableUsers: Array.from(availableUsersSet).sort((a, b) => a.localeCompare(b)),
      availableRecordTypes: Array.from(availableTypesSet).sort((a, b) => a.localeCompare(b)),
      availableActions: Array.from(availableActionsSet).sort((a, b) => a.localeCompare(b)),
    });
  });

  // Super Admin Stock Ledger Reconciliation Report
  app.get("/api/admin/reconcile-report", (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
    if (rejectIfDeviceRevokedHttp(ctx, req, res)) return;
    if (!isAuthorizedSuperAdmin(ctx, req, commitDatabase)) {
      return res.status(403).json({
        error: "PERMISSION_DENIED: Only Super Administrator is authorized to view reconciliation reports.",
      });
    }

    try {
      const reportPath = getReconcileReportPath();
      if (!fs.existsSync(reportPath)) {
        const report = reconcileStockBalances(ctx);
        return res.json({ success: true, report });
      }
      const raw = fs.readFileSync(reportPath, "utf-8");
      const report = JSON.parse(raw);
      return res.json({ success: true, report });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || "Failed to read reconcile report" });
    }
  });

  // Super Admin Trigger On-Demand Stock Ledger Reconciliation
  app.post("/api/admin/reconcile", (req: Request, res: Response) => {
    if (rejectIfDeviceRevokedHttp(ctx, req, res)) return;
    if (rejectIfDeviceBoundToOtherHttp(ctx, req, res)) return;
    if (!isAuthorizedSuperAdmin(ctx, req, commitDatabase)) {
      return res.status(403).json({
        error: "PERMISSION_DENIED: Only Super Administrator is authorized to run stock reconciliation.",
      });
    }

    try {
      const report = reconcileStockBalances(ctx);
      return res.json({ success: true, report });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || "Failed to execute stock reconciliation" });
    }
  });

  // Super Admin Rebuild Stock Movements Migration (Idempotent)
  app.post("/api/admin/migrate-movements", (req: Request, res: Response) => {
    if (rejectIfDeviceRevokedHttp(ctx, req, res)) return;
    if (rejectIfDeviceBoundToOtherHttp(ctx, req, res)) return;
    if (!isAuthorizedSuperAdmin(ctx, req, commitDatabase)) {
      return res.status(403).json({
        error: "PERMISSION_DENIED: Only Super Administrator is authorized to run movement migration.",
      });
    }

    try {
      const result = rebuildMovementsMigration(ctx);
      if (result.createdMovements > 0 || result.repairedBalances > 0) {
        broadcast(ctx, {
          type: "collection_updated",
          collection: "stocks",
          data: ctx.state.stocks,
          systemResetVersion: ctx.systemResetVersion,
        });
        broadcast(ctx, {
          type: "collection_updated",
          collection: "stockMovements",
          data: ctx.state.stockMovements,
          systemResetVersion: ctx.systemResetVersion,
        });
      }
      return res.json(result);
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || "Failed to rebuild stock movements" });
    }
  });

  // Print Check Calibration & Verification Logs
  app.get("/api/print-check-logs", (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
    if (rejectIfDeviceRevokedHttp(ctx, req, res)) return;
    return res.json({
      success: true,
      total: ctx.printCheckLogs.length,
      logs: ctx.printCheckLogs,
    });
  });

  app.post("/api/print-check-logs", (req: Request, res: Response) => {
    if (rejectIfDeviceRevokedHttp(ctx, req, res)) return;
    if (rejectIfDeviceBoundToOtherHttp(ctx, req, res)) return;
    const auth = resolveRequestAuthContext(ctx, req);
    if (auth.permission === "VIEW_ONLY") {
      return res.status(403).json({
        error: "PERMISSION_DENIED: Accounts with VIEW_ONLY privileges cannot log print checks.",
      });
    }

    const body = req.body && typeof req.body === "object" ? req.body : {};
    const printer = String(body.printer || "").trim().slice(0, 120);
    if (!printer) {
      return res.status(400).json({ error: "Printer name is required." });
    }

    const validDocTypes = new Set<PrintCheckDocumentType>([
      "REQUISITION",
      "PICKING_LIST",
      "GATE_PASS",
      "QR_BADGE",
    ]);

    const rawDocs: unknown[] = Array.isArray(body.documents) ? body.documents : [];
    if (rawDocs.length === 0 || rawDocs.length > 4) {
      return res.status(400).json({ error: "Document verification records are required." });
    }

    const sanitizedDocs: PrintCheckDocVerification[] = [];
    const seenDocTypes = new Set<PrintCheckDocumentType>();

    for (const item of rawDocs) {
      if (!item || typeof item !== "object") {
        return res.status(400).json({ error: "Invalid document verification entry." });
      }
      const d = item as Record<string, unknown>;
      const docType = String(d.docType || "").trim().toUpperCase() as PrintCheckDocumentType;
      if (!validDocTypes.has(docType) || seenDocTypes.has(docType)) {
        return res.status(400).json({ error: `Invalid or duplicate document type: ${docType}` });
      }
      seenDocTypes.add(docType);

      const expectedCode = String(d.expectedCode || "").trim().slice(0, 120);
      const scannedCode = String(d.scannedCode || "").trim().slice(0, 120);
      if (!expectedCode) {
        return res.status(400).json({ error: `Missing expected sample code for ${docType}.` });
      }
      const exactMatch =
        scannedCode.length > 0 &&
        scannedCode.toUpperCase() === expectedCode.toUpperCase();
      const confirmedMatch = Boolean(d.confirmedMatch) && exactMatch;

      sanitizedDocs.push({
        docType,
        expectedCode,
        scannedCode,
        confirmedMatch,
        ...(d.scannedAt ? { scannedAt: String(d.scannedAt).slice(0, 64) } : {}),
      });
    }

    const matchedCount = sanitizedDocs.filter((d) => d.confirmedMatch).length;
    const totalCount = sanitizedDocs.length;
    const overallStatus: "PASS" | "FAIL" =
      totalCount === 4 && matchedCount === 4 ? "PASS" : "FAIL";

    const checkedAt = new Date().toISOString();
    const rawDate = String(body.checkedDate || "").trim();
    const checkedDate = /^\d{4}-\d{2}-\d{2}$/.test(rawDate)
      ? rawDate
      : new Intl.DateTimeFormat("en-CA", {
          timeZone: "Asia/Manila",
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
        }).format(new Date());

    const meta = mapRequestMetaFromApi(req);
    const operatorName = String(
      auth.account?.username || body.operatorName || meta.author || "OPERATOR"
    )
      .trim()
      .slice(0, 80);
    const operatorEmployeeId = String(
      auth.employeeId || body.operatorEmployeeId || meta.employeeId || ""
    )
      .trim()
      .toUpperCase()
      .slice(0, 32);
    const stationId = body.stationId ? String(body.stationId).trim().slice(0, 64) : undefined;
    const notes = body.notes ? String(body.notes).trim().slice(0, 280) : undefined;

    const entry: PrintCheckLogEntry = {
      id: `PCHK-${Date.now()}-${Math.random().toString(36).substring(2, 6).toUpperCase()}`,
      checkedDate,
      checkedAt,
      printer,
      operatorName,
      operatorEmployeeId,
      ...(stationId ? { stationId } : {}),
      ...(meta.deviceId ? { deviceId: meta.deviceId } : {}),
      overallStatus,
      matchedCount,
      totalCount,
      documents: sanitizedDocs,
      ...(notes ? { notes } : {}),
    };

    appendPrintCheckLog(ctx, entry);

    recordAuditTrail(ctx, {
      timestamp: checkedAt,
      actor: operatorName,
      actorId: operatorEmployeeId || operatorName,
      action: "PRINT_CHECK",
      recordType: "printCheck",
      recordId: entry.id,
      summary: `Print check ${overallStatus} on "${printer}" (${matchedCount}/${totalCount} documents confirmed)`,
      details: sanitizedDocs
        .map(
          (d) =>
            `${d.docType}: expected=${d.expectedCode}, scanned=${d.scannedCode || "NONE"}, confirmed=${d.confirmedMatch}`
        )
        .join(" | "),
      deviceId: meta.deviceId || undefined,
    });

    broadcast(ctx, {
      type: "PRINT_CHECK_LOGGED",
      entry,
      systemResetVersion: ctx.systemResetVersion,
    });

    return res.json({
      success: true,
      entry,
      logs: ctx.printCheckLogs,
    });
  });
}
