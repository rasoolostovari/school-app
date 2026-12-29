/**
 * Migration 030: Message reactions table for 1-on-1 and group messages.
 * Idempotent across SQLite and PostgreSQL.
 */
exports.up = async function up(knex) {
  const hasTable = await knex.schema.hasTable('message_reactions');
  if (!hasTable) {
    await knex.schema.createTable('message_reactions', (table) => {
      table.string('id', 64).primary();
      table.string('message_id', 64).notNullable();
      table.string('message_type', 16).notNullable().defaultTo('direct'); // 'direct' | 'group'
      table.string('user_id', 64).notNullable();
      table.string('emoji', 32).notNullable();
      table.string('created_at', 40).notNullable();
    });
  }

  try {
    await knex.raw(
      'CREATE UNIQUE INDEX IF NOT EXISTS "idx_msg_reactions_unique" ON "message_reactions" ("message_id", "message_type", "user_id", "emoji")'
    );
    await knex.raw(
      'CREATE INDEX IF NOT EXISTS "idx_msg_reactions_lookup" ON "message_reactions" ("message_id", "message_type")'
    );
  } catch (_e) {}
};

exports.down = async function down(knex) {
  try {
    await knex.raw('DROP INDEX IF EXISTS "idx_msg_reactions_unique"');
    await knex.raw('DROP INDEX IF EXISTS "idx_msg_reactions_lookup"');
  } catch (_e) {}
  const hasTable = await knex.schema.hasTable('message_reactions');
  if (hasTable) {
    await knex.schema.dropTable('message_reactions');
  }
};
