// W7-BackupRecovery: pure part of the embedded-snapshot migration (DATENVERTRAG §1.4, §1.5; R-41). The file-level
// transaction (store import, verification, project write, preserved source) belongs to the write paths, not here.
import { isExternalizedProjectSchema, validateProject, validateSnapshotRecord } from '../project.mjs';
import { migrateProject } from '../migrations.mjs';

/**
 * W7-BackupRecovery: splits the embedded snapshots out of a project. Returns the schema-3 project without `snapshots`
 * (validated with validateProject) and the validated records in their original order, ready for
 * SnapshotStore.importRecords. Schema-1 input is migrated first. Existing external snapshot formats pass through.
 */
export function externalizeSnapshots(project) {
  const migrated = migrateProject(project);
  if (isExternalizedProjectSchema(migrated.schemaVersion)) return { projectV3: validateProject(migrated), records: [] };
  const valid = validateProject(migrated);
  const embedded = Array.isArray(migrated.snapshots) ? migrated.snapshots : [];
  const records = embedded.map(snapshot => validateSnapshotRecord(structuredClone(snapshot)));
  const rest = { ...valid, schemaVersion: 3 };
  delete rest.snapshots;
  return { projectV3: validateProject(rest), records };
}
