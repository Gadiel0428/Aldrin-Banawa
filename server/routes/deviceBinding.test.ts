/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Integration tests for 1-to-1 Device-to-Operator Binding:
 *  Case 1: New operator on an unbound authorized device (login bind, SQLite/audit persistence, HTTP + WS writes, logout preserves binding)
 *  Case 2: Second operator on a bound device (login refusal without PIN/account leak, HTTP 403 + WS 403 enforcement)
 *  Plus: Existing unbound devices before next sign-in, Super Admin Reassign & Unbind with audit logging.
 */

import express from 'express';
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket, WebSocketServer } from 'ws';
import type { ServerConfig } from '../config.ts';
import { hashPinScrypt } from '../services/authService.ts';
import { applyDatabaseObject, commitDatabase } from '../services/backupService.ts';
import { createServerContext, type ServerContext } from '../services/context.ts';
import { setupWebSocketServer } from '../services/websocketService.ts';
import { checkpointAndClose, initSqliteStore, readDatabaseFromSqlite } from '../sqliteStore.ts';
import { registerAccountsRoutes } from './accounts.ts';
import { registerAdminRoutes } from './admin.ts';
import { registerMasterDataRoutes } from './master-data.ts';
import { registerReceivingRoutes } from './receiving.ts';
import { registerStockRoutes } from './stock.ts';
import { registerSyncRoutes } from './sync.ts';

interface HttpJsonResult {
  status: number;
  body: any;
}

const tempDirs: string[] = [];

function createTestServerEnv(): {
  ctx: ServerContext;
  app: express.Express;
  server: http.Server;
  superAdminToken: string;
} {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'juwei-device-binding-'));
  tempDirs.push(tempDir);

  const sqlitePath = path.join(tempDir, 'central-database.sqlite');
  const config: ServerConfig = {
    port: 0,
    dataDir: tempDir,
    backupsDir: path.join(tempDir, 'backups'),
    configuredDataDirRaw: tempDir,
    configuredDataDir: tempDir,
    isDataDirConfigured: true,
    isInsideProjectSource: false,
    dataFileSqlite: sqlitePath,
    dataFileJson: path.join(tempDir, 'central-database.json'),
    dataFile: sqlitePath,
    githubRepo: 'owner/repo',
    publicServerUrl: 'http://localhost:0',
    publicServerSource: 'test',
    nodeEnv: 'test',
    isProduction: false,
    version: '1.0.0',
    getStorageFilePath: (filename: string) => path.join(tempDir, filename),
  };

  initSqliteStore(sqlitePath);

  const app = express();
  app.use(express.json());
  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });

  const ctx = createServerContext({
    serverInstanceId: 'test-device-binding',
    serverBootTime: '2026-12-16T00:00:00.000Z',
    config,
    wss,
  });

  setupWebSocketServer(server, ctx);

  const superHashed = hashPinScrypt('7391');
  const op1Hashed = hashPinScrypt('4829');
  const op2Hashed = hashPinScrypt('5931');

  ctx.state.registeredUsers = [
    {
      id: 'USR-JPMP-002',
      employeeId: 'JPMP-002',
      username: 'ALDRIN BANAWA',
      role: 'SUPER ADMINISTRATOR',
      permission: 'FULL_ACCESS',
      status: 'ACTIVE',
      maxDevices: 2,
      pinHash: superHashed.pinHash,
      pinSalt: superHashed.pinSalt,
      mustChangePin: false,
    },
    {
      id: 'USR-JPMP-101',
      employeeId: 'JPMP-101',
      username: 'MARIA SANTOS',
      role: 'WAREHOUSE CLERK',
      permission: 'LIMITED_ACCESS',
      phoneNumber: '09171234567',
      status: 'ACTIVE',
      maxDevices: 2,
      pinHash: op1Hashed.pinHash,
      pinSalt: op1Hashed.pinSalt,
      mustChangePin: false,
    },
    {
      id: 'USR-JPMP-102',
      employeeId: 'JPMP-102',
      username: 'JUAN CRUZ',
      role: 'WAREHOUSE CLERK',
      permission: 'LIMITED_ACCESS',
      phoneNumber: '09189876543',
      status: 'ACTIVE',
      maxDevices: 2,
      pinHash: op2Hashed.pinHash,
      pinSalt: op2Hashed.pinSalt,
      mustChangePin: false,
    },
  ];

  ctx.primaryDeviceId = 'PRIMARY-PC';
  ctx.authorizedDevicesMap.set('PRIMARY-PC', {
    deviceId: 'PRIMARY-PC',
    deviceName: 'Super Admin PC',
    isPrimaryAdminDevice: true,
    status: 'AUTHORIZED',
    boundEmployeeId: 'JPMP-002',
    employeeId: 'JPMP-002',
    username: 'ALDRIN BANAWA',
    boundAt: '2026-12-16T00:00:00.000Z',
  });

  ctx.authorizedDevicesMap.set('DEV-PHONE-1', {
    deviceId: 'DEV-PHONE-1',
    deviceName: 'Warehouse Phone 1',
    isPrimaryAdminDevice: false,
    status: 'AUTHORIZED',
    authorizedBy: 'JPMP-002',
    authorizedAt: '2026-12-16T00:00:00.000Z',
  });

  ctx.authorizedDevicesMap.set('DEV-PC-2', {
    deviceId: 'DEV-PC-2',
    deviceName: 'Workstation 2',
    isPrimaryAdminDevice: false,
    status: 'AUTHORIZED',
    authorizedBy: 'JPMP-002',
    authorizedAt: '2026-12-16T00:00:00.000Z',
  });

  const superAdminToken = 'token-super-admin';
  ctx.sessionTokensMap.set(superAdminToken, {
    employeeId: 'JPMP-002',
    deviceId: 'PRIMARY-PC',
    createdAt: Date.now(),
  });

  registerAccountsRoutes(app, ctx);
  registerAdminRoutes(app, ctx);
  registerMasterDataRoutes(app, ctx);
  registerReceivingRoutes(app, ctx);
  registerStockRoutes(app, ctx);
  registerSyncRoutes(app, ctx);

  commitDatabase(ctx);

  return { ctx, app, server, superAdminToken };
}

async function startServer(server: http.Server): Promise<number> {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  return typeof addr === 'object' && addr ? addr.port : 0;
}

async function stopServer(server: http.Server, wss?: WebSocketServer): Promise<void> {
  if (wss) {
    for (const client of wss.clients) {
      client.terminate();
    }
    await new Promise<void>((resolve) => wss.close(() => resolve()));
  }
  await new Promise<void>((resolve) => server.close(() => resolve()));
}

async function requestHttp(
  port: number,
  method: 'GET' | 'POST',
  urlPath: string,
  body?: unknown,
  headers: Record<string, string> = {}
): Promise<HttpJsonResult> {
  const res = await fetch(`http://127.0.0.1:${port}${urlPath}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...headers,
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const parsed = await res.json().catch(() => ({}));
  return { status: res.status, body: parsed };
}

function connectWs(url: string): Promise<{ ws: WebSocket; messages: any[] }> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const messages: any[] = [];
    ws.on('message', (data) => {
      try {
        messages.push(JSON.parse(data.toString()));
      } catch {
        // ignore non-json
      }
    });
    ws.on('open', () => resolve({ ws, messages }));
    ws.on('error', reject);
  });
}

async function waitForWsMessage(
  messages: any[],
  predicate: (m: any) => boolean,
  timeoutMs = 2000
): Promise<any> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const found = messages.find(predicate);
    if (found) return found;
    await new Promise((r) => setTimeout(r, 15));
  }
  throw new Error(`Timed out waiting for WebSocket message. Received: ${JSON.stringify(messages)}`);
}

afterEach(() => {
  checkpointAndClose();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('1-to-1 Device-to-Operator Binding', () => {
  it('Case 1: new operator on an unbound device binds deviceId -> employeeId, persists to DB & audit log, allows writes, and keeps binding across logout', async () => {
    const { ctx, server } = createTestServerEnv();
    const port = await startServer(server);

    try {
      // Unbound device starts with no boundEmployeeId
      expect(ctx.authorizedDevicesMap.get('DEV-PHONE-1')?.boundEmployeeId).toBeUndefined();

      // Operator 1 signs in on unbound device
      const loginRes = await requestHttp(port, 'POST', '/api/accounts/verify', {
        identifier: 'JPMP-101',
        pin: '4829',
        deviceId: 'DEV-PHONE-1',
      });

      expect(loginRes.status).toBe(200);
      expect(loginRes.body.success).toBe(true);
      const token1 = loginRes.body.sessionToken;
      expect(token1).toBeTruthy();

      // Bound in memory & SQLite
      expect(ctx.authorizedDevicesMap.get('DEV-PHONE-1')?.boundEmployeeId).toBe('JPMP-101');
      const persisted = readDatabaseFromSqlite();
      const persistedDev = persisted?.authorizedDevices?.find((d: any) => d.deviceId === 'DEV-PHONE-1');
      expect(persistedDev?.boundEmployeeId).toBe('JPMP-101');

      // Audit log records DEVICE_BOUND
      const boundAudit = ctx.auditTrailLogs.find(
        (a) => a.action === 'DEVICE_BOUND' && a.recordId === 'DEV-PHONE-1'
      );
      expect(boundAudit).toBeDefined();
      expect(boundAudit?.actorId).toBe('JPMP-101');

      // Signed-in operator can write over HTTP
      const upsertRes = await requestHttp(
        port,
        'POST',
        '/api/records/upsert',
        {
          collection: 'registries',
          record: { id: 'REG-1', code: 'PART-100', name: 'Test Part', type: 'PART_CODE', unit: 'PCS' },
        },
        { Authorization: `Bearer ${token1}`, 'x-device-id': 'DEV-PHONE-1' }
      );
      expect(upsertRes.status).toBe(200);
      expect(upsertRes.body.success).toBe(true);

      // Signed-in operator can authenticate and write over WebSocket
      const { ws, messages } = await connectWs(`ws://127.0.0.1:${port}/ws?deviceId=DEV-PHONE-1`);
      try {
        ws.send(
          JSON.stringify({
            type: 'authenticate',
            deviceId: 'DEV-PHONE-1',
            employeeId: 'JPMP-101',
            sessionToken: token1,
          })
        );
        await waitForWsMessage(messages, (m) => m.type === 'auth_confirmed');

        ws.send(
          JSON.stringify({
            type: 'record_upsert',
            clientMutationId: 'mut-op1-1',
            collection: 'registries',
            deviceId: 'DEV-PHONE-1',
            sessionToken: token1,
            record: { id: 'REG-2', code: 'PART-200', name: 'WS Part', type: 'PART_CODE', unit: 'PCS' },
          })
        );
        const wsConfirm = await waitForWsMessage(
          messages,
          (m) => m.type === 'UPSERT_CONFIRMED' && m.clientMutationId === 'mut-op1-1'
        );
        expect(wsConfirm.record.id).toBe('REG-2');
      } finally {
        ws.close();
      }

      // Logout invalidates session token WITHOUT unbinding the device
      const logoutRes = await requestHttp(
        port,
        'POST',
        '/api/accounts/logout',
        { deviceId: 'DEV-PHONE-1' },
        { Authorization: `Bearer ${token1}`, 'x-device-id': 'DEV-PHONE-1' }
      );
      expect(logoutRes.status).toBe(200);
      expect(ctx.sessionTokensMap.has(token1)).toBe(false);
      expect(ctx.authorizedDevicesMap.get('DEV-PHONE-1')?.boundEmployeeId).toBe('JPMP-101');

      // Same operator signing in again on same device continues cleanly
      const reloginRes = await requestHttp(port, 'POST', '/api/accounts/verify', {
        identifier: 'JPMP-101',
        pin: '4829',
        deviceId: 'DEV-PHONE-1',
      });
      expect(reloginRes.status).toBe(200);
      expect(reloginRes.body.success).toBe(true);
    } finally {
      await stopServer(server, ctx.wss);
    }
  });

  it('Case 2: second operator on a bound device is refused login without PIN/details leak and blocked on all HTTP/WebSocket writes with 403 DEVICE_BOUND_TO_OTHER_OPERATOR', async () => {
    const { ctx, server } = createTestServerEnv();
    const port = await startServer(server);

    try {
      // First operator binds DEV-PHONE-1
      const op1Login = await requestHttp(port, 'POST', '/api/accounts/verify', {
        identifier: 'JPMP-101',
        pin: '4829',
        deviceId: 'DEV-PHONE-1',
      });
      expect(op1Login.status).toBe(200);

      // Second operator (JPMP-102) signs in on their own unbound PC to obtain a valid session token
      const op2LoginOnOwnPc = await requestHttp(port, 'POST', '/api/accounts/verify', {
        identifier: 'JPMP-102',
        pin: '5931',
        deviceId: 'DEV-PC-2',
      });
      expect(op2LoginOnOwnPc.status).toBe(200);
      const op2Token = op2LoginOnOwnPc.body.sessionToken;

      // Second operator attempts to sign in on DEV-PHONE-1 -> refused with exact message, zero PIN/account details
      const blockedLogin = await requestHttp(port, 'POST', '/api/accounts/verify', {
        identifier: 'JPMP-102',
        pin: '5931',
        deviceId: 'DEV-PHONE-1',
      });
      expect(blockedLogin.status).toBe(403);
      expect(blockedLogin.body.success).toBe(false);
      expect(blockedLogin.body.error).toBe(
        'This device is assigned to MARIA SANTOS. Ask your Super Administrator to reassign it.'
      );
      const serialized = JSON.stringify(blockedLogin.body);
      expect(serialized).not.toContain('4829');
      expect(serialized).not.toContain('5931');
      expect(serialized).not.toContain('JPMP-101');
      expect(serialized).not.toContain('09171234567');
      expect(serialized).not.toContain('pinHash');

      // Even Super Admin cannot sign in directly onto another operator's bound device without reassigning
      const superBlockedLogin = await requestHttp(port, 'POST', '/api/accounts/verify', {
        identifier: 'JPMP-002',
        pin: '7391',
        deviceId: 'DEV-PHONE-1',
      });
      expect(superBlockedLogin.status).toBe(403);
      expect(superBlockedLogin.body.error).toBe(
        'This device is assigned to MARIA SANTOS. Ask your Super Administrator to reassign it.'
      );

      // HTTP write routes reject mismatched operator on bound device with 403 { error: "DEVICE_BOUND_TO_OTHER_OPERATOR" }
      const upsertBlocked = await requestHttp(
        port,
        'POST',
        '/api/records/upsert',
        { collection: 'registries', record: { id: 'REG-BAD', code: 'BAD', name: 'Bad' } },
        { Authorization: `Bearer ${op2Token}`, 'x-device-id': 'DEV-PHONE-1' }
      );
      expect(upsertBlocked.status).toBe(403);
      expect(upsertBlocked.body).toEqual({ error: 'DEVICE_BOUND_TO_OTHER_OPERATOR' });

      const syncBlocked = await requestHttp(
        port,
        'POST',
        '/api/sync',
        { collection: 'registries', data: [{ id: 'REG-BAD-2', code: 'B2', name: 'Bad 2' }] },
        { Authorization: `Bearer ${op2Token}`, 'x-device-id': 'DEV-PHONE-1' }
      );
      expect(syncBlocked.status).toBe(403);
      expect(syncBlocked.body).toEqual({ error: 'DEVICE_BOUND_TO_OTHER_OPERATOR' });

      const batchBlocked = await requestHttp(
        port,
        'POST',
        '/api/sync/batch',
        { mutations: [{ id: 'm1', type: 'upsert', collection: 'registries', record: { id: 'REG-BAD-3' } }] },
        { Authorization: `Bearer ${op2Token}`, 'x-device-id': 'DEV-PHONE-1' }
      );
      expect(batchBlocked.status).toBe(403);
      expect(batchBlocked.body).toEqual({ error: 'DEVICE_BOUND_TO_OTHER_OPERATOR' });

      const movBlocked = await requestHttp(
        port,
        'POST',
        '/api/stock-movements',
        { productId: 'NONE', delta: 5, type: 'ADJUSTMENT_IN' },
        { Authorization: `Bearer ${op2Token}`, 'x-device-id': 'DEV-PHONE-1' }
      );
      expect(movBlocked.status).toBe(403);
      expect(movBlocked.body).toEqual({ error: 'DEVICE_BOUND_TO_OTHER_OPERATOR' });

      const catBlocked = await requestHttp(
        port,
        'POST',
        '/api/categories',
        { action: 'add', category: 'ROGUE' },
        { Authorization: `Bearer ${op2Token}`, 'x-device-id': 'DEV-PHONE-1' }
      );
      expect(catBlocked.status).toBe(403);
      expect(catBlocked.body).toEqual({ error: 'DEVICE_BOUND_TO_OTHER_OPERATOR' });

      const rolesBlocked = await requestHttp(
        port,
        'POST',
        '/api/roles',
        { action: 'add', role: 'ROGUE' },
        { Authorization: `Bearer ${op2Token}`, 'x-device-id': 'DEV-PHONE-1' }
      );
      expect(rolesBlocked.status).toBe(403);
      expect(rolesBlocked.body).toEqual({ error: 'DEVICE_BOUND_TO_OTHER_OPERATOR' });

      // WebSocket writes from second operator on DEV-PHONE-1 are also rejected with 403 DEVICE_BOUND_TO_OTHER_OPERATOR
      const { ws, messages } = await connectWs(`ws://127.0.0.1:${port}/ws?deviceId=DEV-PHONE-1`);
      try {
        ws.send(
          JSON.stringify({
            type: 'authenticate',
            deviceId: 'DEV-PHONE-1',
            employeeId: 'JPMP-102',
            sessionToken: op2Token,
          })
        );
        const wsAuthErr = await waitForWsMessage(
          messages,
          (m) => m.type === 'ERROR' && m.status === 403
        );
        expect(wsAuthErr.error).toBe('DEVICE_BOUND_TO_OTHER_OPERATOR');

        ws.send(
          JSON.stringify({
            type: 'record_upsert',
            clientMutationId: 'mut-bad-1',
            collection: 'registries',
            deviceId: 'DEV-PHONE-1',
            employeeId: 'JPMP-102',
            sessionToken: op2Token,
            record: { id: 'REG-WS-BAD', code: 'WSBAD', name: 'Rogue' },
          })
        );
        const wsWriteErr = await waitForWsMessage(
          messages,
          (m) => m.type === 'ERROR' && m.clientMutationId === 'mut-bad-1'
        );
        expect(wsWriteErr.status).toBe(403);
        expect(wsWriteErr.error).toBe('DEVICE_BOUND_TO_OTHER_OPERATOR');
        expect(ctx.state.registries.some((r: any) => r.id === 'REG-WS-BAD')).toBe(false);
      } finally {
        ws.close();
      }
    } finally {
      await stopServer(server, ctx.wss);
    }
  });

  it('Existing devices without boundEmployeeId stay unbound until next sign-in and Super Admin can Reassign & Unbind with audit log', async () => {
    const { ctx, server, superAdminToken } = createTestServerEnv();
    const port = await startServer(server);

    try {
      // Simulate loading legacy DB device with employeeId but NO boundEmployeeId
      applyDatabaseObject(ctx, {
        authorizedDevices: [
          {
            deviceId: 'LEGACY-PC-1',
            deviceName: 'Legacy Floor PC',
            isPrimaryAdminDevice: false,
            status: 'AUTHORIZED',
            employeeId: 'JPMP-101',
          },
          ...Array.from(ctx.authorizedDevicesMap.values()),
        ],
      });
      const legacy = ctx.authorizedDevicesMap.get('LEGACY-PC-1');
      expect(legacy?.boundEmployeeId).toBeUndefined();

      // Existing device is not locked out prior to next sign-in
      const preSignInUpsert = await requestHttp(
        port,
        'POST',
        '/api/records/upsert',
        { collection: 'registries', record: { id: 'REG-LEG-1', code: 'L1', name: 'Legacy', type: 'PART_CODE', unit: 'PCS' } },
        { 'x-device-id': 'LEGACY-PC-1', 'x-employee-id': 'JPMP-101' }
      );
      expect(preSignInUpsert.status).toBe(200);

      // Next sign-in binds LEGACY-PC-1 to the signing-in operator
      const nextSignIn = await requestHttp(port, 'POST', '/api/accounts/verify', {
        identifier: 'JPMP-101',
        pin: '4829',
        deviceId: 'LEGACY-PC-1',
      });
      expect(nextSignIn.status).toBe(200);
      expect(ctx.authorizedDevicesMap.get('LEGACY-PC-1')?.boundEmployeeId).toBe('JPMP-101');
      const op1Token = nextSignIn.body.sessionToken;

      // Non-Super Admin cannot reassign or unbind
      const nonAdminReassign = await requestHttp(
        port,
        'POST',
        '/api/devices/reassign',
        { deviceId: 'LEGACY-PC-1', targetEmployeeId: 'JPMP-102' },
        { Authorization: `Bearer ${op1Token}`, 'x-device-id': 'LEGACY-PC-1' }
      );
      expect(nonAdminReassign.status).toBe(403);

      // Super Admin reassigns LEGACY-PC-1 from MARIA SANTOS (JPMP-101) to JUAN CRUZ (JPMP-102)
      const reassignRes = await requestHttp(
        port,
        'POST',
        '/api/devices/reassign',
        { deviceId: 'LEGACY-PC-1', targetEmployeeId: 'JPMP-102', author: 'ALDRIN BANAWA (JPMP-002)' },
        { Authorization: `Bearer ${superAdminToken}`, 'x-device-id': 'PRIMARY-PC' }
      );
      expect(reassignRes.status).toBe(200);
      expect(reassignRes.body.device.boundEmployeeId).toBe('JPMP-102');
      expect(ctx.sessionTokensMap.has(op1Token)).toBe(false);

      const reassignAudit = ctx.auditTrailLogs.find(
        (a) => a.action === 'DEVICE_REASSIGNED' && a.recordId === 'LEGACY-PC-1'
      );
      expect(reassignAudit).toBeDefined();
      expect(reassignAudit?.summary).toContain('Legacy Floor PC');
      expect(reassignAudit?.summary).toContain('MARIA SANTOS (JPMP-101)');
      expect(reassignAudit?.summary).toContain('JUAN CRUZ (JPMP-102)');

      // JUAN CRUZ can now sign in on LEGACY-PC-1
      const op2Login = await requestHttp(port, 'POST', '/api/accounts/verify', {
        identifier: 'JPMP-102',
        pin: '5931',
        deviceId: 'LEGACY-PC-1',
      });
      expect(op2Login.status).toBe(200);

      // Super Admin unbinds LEGACY-PC-1 and audit log names device + both operators
      const unbindRes = await requestHttp(
        port,
        'POST',
        '/api/devices/unbind',
        { targetDeviceId: 'LEGACY-PC-1' },
        { Authorization: `Bearer ${superAdminToken}`, 'x-device-id': 'PRIMARY-PC' }
      );
      expect(unbindRes.status).toBe(200);
      expect(ctx.authorizedDevicesMap.get('LEGACY-PC-1')?.boundEmployeeId).toBeUndefined();

      const unbindAudit = ctx.auditTrailLogs.find(
        (a) => a.action === 'DEVICE_UNBOUND' && a.recordId === 'LEGACY-PC-1'
      );
      expect(unbindAudit).toBeDefined();
      expect(unbindAudit?.summary).toContain('Legacy Floor PC');
      expect(unbindAudit?.summary).toContain('JUAN CRUZ (JPMP-102)');
      expect(unbindAudit?.summary).toContain('ALDRIN BANAWA (JPMP-002)');
    } finally {
      await stopServer(server, ctx.wss);
    }
  });
});
