/**
 * Migration 029: Composite hot-path indexes for high concurrent school loads.
 * Fully idempotent across SQLite and PostgreSQL.
 */
const INDEX_SPECS = [
  { table: 'attendance_shared_reports', name: 'idx_asr_school_created', columns: ['school_id', 'created_at'] },
  { table: 'attendance_shared_reports', name: 'idx_asr_teacher_created', columns: ['teacher_id', 'created_at'] },
  { table: 'class_members', name: 'idx_cm_class_user', columns: ['class_id', 'user_id'] },
  { table: 'class_members', name: 'idx_cm_user', columns: ['user_id'] },
  { table: 'student_teacher_links', name: 'idx_stl_school_teacher', columns: ['school_id', 'teacher_user_id'] },
  { table: 'student_teacher_links', name: 'idx_stl_student', columns: ['student_user_id'] },
  { table: 'video_classes', name: 'idx_vc_video_class', columns: ['video_id', 'class_id'] },
  { table: 'video_classes', name: 'idx_vc_class', columns: ['class_id'] },
  { table: 'video_folder_items', name: 'idx_vfi_video_folder', columns: ['video_id', 'folder_id'] },
  { table: 'video_folder_items', name: 'idx_vfi_folder_name', columns: ['folder_name'] },
  { table: 'revoked_tokens', name: 'idx_revoked_tokens_jti', columns: ['jti'] },
  { table: 'users', name: 'idx_users_school_role', columns: ['school_id', 'role'] },
];

exports.up = async function up(knex) {
  for (const spec of INDEX_SPECS) {
    try {
      const hasTable = await knex.schema.hasTable(spec.table);
      if (!hasTable) continue;
      let allColsExist = true;
      for (const col of spec.columns) {
        if (!(await knex.schema.hasColumn(spec.table, col))) {
          allColsExist = false;
          break;
        }
      }
      if (!allColsExist) continue;
      await knex.raw(
        `CREATE INDEX IF NOT EXISTS "${spec.name}" ON "${spec.table}" (${spec.columns.map((c) => `"${c}"`).join(', ')})`
      );
    } catch (_e) {
      // Ignore if index already exists or dialect differs slightly
    }
  }
};

exports.down = async function down(knex) {
  for (const spec of INDEX_SPECS) {
    try {
      await knex.raw(`DROP INDEX IF EXISTS "${spec.name}"`);
    } catch (_e) {}
  }
};
