import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { openSqliteDatabase, readDatabaseFromSqlite } from "../server/sqliteStore.ts";
import { getManilaTodayString } from "../src/lib/businessDate.ts";

export interface ArchiveValuesSummary {
  archivedAt: string;
  archiveDate: string;
  sourceDatabase: string;
  recordCount: number;
  counts: {
    status: number;
    unit: number;
    recyclingOutcome: number;
  };
  status: string[];
  unit: string[];
  recyclingOutcome: string[];
  byCollection: {
    status: Record<string, string[]>;
    unit: Record<string, string[]>;
    recyclingOutcome: string[];
    recyclingCondition: string[];
    iqcStatus: string[];
    iqcEvaluation: string[];
  };
}

export interface ArchiveRunResult {
  dataDir: string;
  archiveDir: string;
  sourceDatabase: string;
  archiveDate: string;
  files: Array<{
    name: string;
    path: string;
    recordCount: number;
  }>;
}

const VALUE_SCAN_COLLECTIONS = [
  "stocks",
  "receiving",
  "returns",
  "recycling",
  "issuances",
  "deliveries",
  "envLogs",
  "forkliftChecks",
  "registries",
  "registeredUsers",
  "stockMovements",
  "authorizedDevices",
  "chatMessages",
] as const;

export function resolveArchiveDataDir(argv: string[] = process.argv.slice(2)): string {
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--data-dir" && argv[i + 1]) {
      return path.resolve(argv[i + 1]);
    }
    if (arg.startsWith("--data-dir=")) {
      return path.resolve(arg.slice("--data-dir=".length));
    }
  }

  const envDir = process.env.JUWEI_DATA_DIR?.trim();
  if (envDir) {
    return path.resolve(envDir);
  }

  if (process.platform === "win32") {
    return "D:\\juwei-data";
  }

  const sandboxDir = "/tmp/juwei-data";
  if (
    fs.existsSync(path.join(sandboxDir, "central-database.sqlite")) ||
    fs.existsSync(path.join(sandboxDir, "central-database.json"))
  ) {
    return sandboxDir;
  }

  return process.cwd();
}

export function readDatabaseReadOnly(dataDir: string): {
  sourceDatabase: string;
  data: Record<string, any>;
} {
  const sqlitePath = path.join(dataDir, "central-database.sqlite");
  if (fs.existsSync(sqlitePath)) {
    const db = openSqliteDatabase(sqlitePath, { readonly: true });
    try {
      const data = readDatabaseFromSqlite(db);
      return { sourceDatabase: sqlitePath, data };
    } finally {
      try {
        db.close();
      } catch {
        // Ignore readonly close errors
      }
    }
  }

  const jsonPath = path.join(dataDir, "central-database.json");
  if (fs.existsSync(jsonPath)) {
    const raw = fs.readFileSync(jsonPath, "utf8");
    const parsed = raw.trim() ? JSON.parse(raw) : {};
    return { sourceDatabase: jsonPath, data: parsed };
  }

  throw new Error(
    `No database found in "${dataDir}" (checked central-database.sqlite and central-database.json). Stored data untouched.`
  );
}

function getCollectionArray(data: Record<string, any>, key: string): any[] {
  if (Array.isArray(data?.[key])) return data[key];
  if (Array.isArray(data?.state?.[key])) return data.state[key];
  return [];
}

function addNonEmptyString(target: Set<string>, val: unknown): void {
  if (val === undefined || val === null) return;
  const s = String(val).trim();
  if (s.length > 0) target.add(s);
}

export function extractDistinctValues(
  data: Record<string, any>,
  meta: { archivedAt: string; archiveDate: string; sourceDatabase: string }
): ArchiveValuesSummary {
  const allStatuses = new Set<string>();
  const allUnits = new Set<string>();
  const recyclingOutcomes = new Set<string>();
  const recyclingConditions = new Set<string>();
  const iqcStatuses = new Set<string>();
  const iqcEvaluations = new Set<string>();

  const statusByCollection: Record<string, string[]> = {};
  const unitByCollection: Record<string, string[]> = {};

  for (const col of VALUE_SCAN_COLLECTIONS) {
    const rows = getCollectionArray(data, col);
    const colStatuses = new Set<string>();
    const colUnits = new Set<string>();

    for (const row of rows) {
      if (!row || typeof row !== "object") continue;

      if ("status" in row) {
        addNonEmptyString(allStatuses, row.status);
        addNonEmptyString(colStatuses, row.status);
      }
      if ("unit" in row) {
        addNonEmptyString(allUnits, row.unit);
        addNonEmptyString(colUnits, row.unit);
      }
      if (Array.isArray(row.bom)) {
        for (const bomItem of row.bom) {
          if (bomItem && typeof bomItem === "object" && "unit" in bomItem) {
            addNonEmptyString(allUnits, bomItem.unit);
            addNonEmptyString(colUnits, bomItem.unit);
          }
        }
      }
      if ("iqcStatus" in row) {
        addNonEmptyString(iqcStatuses, row.iqcStatus);
      }
      if ("iqcEvaluation" in row) {
        addNonEmptyString(iqcEvaluations, row.iqcEvaluation);
      }
      if (col === "recycling") {
        addNonEmptyString(recyclingOutcomes, row.disposition);
        addNonEmptyString(recyclingConditions, row.condition);
      }
    }

    if (colStatuses.size > 0) {
      statusByCollection[col] = Array.from(colStatuses).sort((a, b) => a.localeCompare(b));
    }
    if (colUnits.size > 0) {
      unitByCollection[col] = Array.from(colUnits).sort((a, b) => a.localeCompare(b));
    }
  }

  const status = Array.from(allStatuses).sort((a, b) => a.localeCompare(b));
  const unit = Array.from(allUnits).sort((a, b) => a.localeCompare(b));
  const recyclingOutcome = Array.from(recyclingOutcomes).sort((a, b) => a.localeCompare(b));

  return {
    archivedAt: meta.archivedAt,
    archiveDate: meta.archiveDate,
    sourceDatabase: meta.sourceDatabase,
    recordCount: status.length + unit.length + recyclingOutcome.length,
    counts: {
      status: status.length,
      unit: unit.length,
      recyclingOutcome: recyclingOutcome.length,
    },
    status,
    unit,
    recyclingOutcome,
    byCollection: {
      status: statusByCollection,
      unit: unitByCollection,
      recyclingOutcome,
      recyclingCondition: Array.from(recyclingConditions).sort((a, b) => a.localeCompare(b)),
      iqcStatus: Array.from(iqcStatuses).sort((a, b) => a.localeCompare(b)),
      iqcEvaluation: Array.from(iqcEvaluations).sort((a, b) => a.localeCompare(b)),
    },
  };
}

/**
 * Atomically writes a new JSON archive file using O_CREAT | O_EXCL ('wx').
 * Existing archive files are never deleted or overwritten.
 */
export function writeArchiveFileExclusive(
  archiveDir: string,
  baseName: string,
  payload: unknown
): { fileName: string; filePath: string } {
  const serialized = JSON.stringify(payload, null, 2) + "\n";
  for (let suffix = 0; suffix < 10000; suffix++) {
    const fileName = suffix === 0 ? `${baseName}.json` : `${baseName}-${suffix}.json`;
    const filePath = path.join(archiveDir, fileName);
    if (fs.existsSync(filePath)) continue;
    try {
      fs.writeFileSync(filePath, serialized, { encoding: "utf8", flag: "wx" });
      return { fileName, filePath };
    } catch (err: any) {
      if (err?.code === "EEXIST") continue;
      throw err;
    }
  }
  throw new Error(`Could not allocate non-existing archive filename for ${baseName}.json`);
}

export function runArchive(dataDir: string = resolveArchiveDataDir()): ArchiveRunResult {
  const archiveDir = path.join(dataDir, "archive");
  if (!fs.existsSync(archiveDir)) {
    fs.mkdirSync(archiveDir, { recursive: true });
  }

  const { sourceDatabase, data } = readDatabaseReadOnly(dataDir);
  const archivedAt = new Date().toISOString();
  const archiveDate = getManilaTodayString();

  const chatMessages = getCollectionArray(data, "chatMessages");
  const envLogs = getCollectionArray(data, "envLogs");
  const valuesSummary = extractDistinctValues(data, {
    archivedAt,
    archiveDate,
    sourceDatabase,
  });

  const chatFile = writeArchiveFileExclusive(archiveDir, `chat-${archiveDate}`, {
    archivedAt,
    archiveDate,
    sourceDatabase,
    recordCount: chatMessages.length,
    chatMessages,
  });

  const spaceFile = writeArchiveFileExclusive(
    archiveDir,
    `space-utilization-${archiveDate}`,
    {
      archivedAt,
      archiveDate,
      sourceDatabase,
      recordCount: envLogs.length,
      envLogs,
    }
  );

  const valuesFile = writeArchiveFileExclusive(
    archiveDir,
    `values-${archiveDate}`,
    valuesSummary
  );

  return {
    dataDir,
    archiveDir,
    sourceDatabase,
    archiveDate,
    files: [
      { name: chatFile.fileName, path: chatFile.filePath, recordCount: chatMessages.length },
      { name: spaceFile.fileName, path: spaceFile.filePath, recordCount: envLogs.length },
      {
        name: valuesFile.fileName,
        path: valuesFile.filePath,
        recordCount: valuesSummary.recordCount,
      },
    ],
  };
}

const isDirectExecution =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectExecution) {
  const result = runArchive();
  console.log(`Archive directory : ${result.archiveDir}`);
  console.log(`Source database   : ${result.sourceDatabase}`);
  console.log(`Archive date      : ${result.archiveDate}`);
  for (const f of result.files) {
    console.log(`- ${f.path} (${f.recordCount} records)`);
  }
}
