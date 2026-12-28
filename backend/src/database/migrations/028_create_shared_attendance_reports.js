exports.up = async function up(knex) {
  const exists = await knex.schema.hasTable('attendance_shared_reports');
  if (!exists) {
    await knex.schema.createTable('attendance_shared_reports', (t) => {
      t.string('id', 64).primary();
      t.string('school_id', 64).notNullable().index();
      t.string('class_id', 64).nullable().index();
      t.string('session_id', 64).nullable().index();
      t.string('teacher_id', 64).notNullable().index();
      t.string('teacher_name', 200).nullable();
      t.string('teacher_code', 100).nullable();
      t.string('subject', 200).nullable();
      t.string('class_name', 200).nullable();
      t.string('grade', 120).nullable();
      t.string('report_date', 60).nullable();
      t.string('report_time', 60).nullable();
      t.integer('present_count').notNullable().defaultTo(0);
      t.integer('absent_count').notNullable().defaultTo(0);
      t.integer('late_count').notNullable().defaultTo(0);
      t.integer('attendance_percentage').notNullable().defaultTo(0);
      t.text('present_students').notNullable().defaultTo('[]');
      t.text('absent_students').notNullable().defaultTo('[]');
      t.text('teacher_note').nullable();
      t.string('status', 40).notNullable().defaultTo('submitted');
      t.string('acknowledged_by', 64).nullable();
      t.timestamp('acknowledged_at').nullable();
      t.timestamp('created_at').defaultTo(knex.fn.now());
      t.timestamp('updated_at').defaultTo(knex.fn.now());
    });
  }
};

exports.down = async function down(knex) {
  const exists = await knex.schema.hasTable('attendance_shared_reports');
  if (exists) {
    await knex.schema.dropTable('attendance_shared_reports');
  }
};
