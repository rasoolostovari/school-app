/**
 * Migration 031: Add reply quote metadata to messages & message_group_messages,
 * and last_seen_at to users for online presence.
 * Idempotent across SQLite and PostgreSQL.
 */
exports.up = async function up(knex) {
  for (const tbl of ['messages', 'message_group_messages']) {
    const hasTable = await knex.schema.hasTable(tbl);
    if (!hasTable) continue;
    const hasReplyId = await knex.schema.hasColumn(tbl, 'reply_to_id');
    const hasReplySender = await knex.schema.hasColumn(tbl, 'reply_to_sender');
    const hasReplyPreview = await knex.schema.hasColumn(tbl, 'reply_to_preview');
    await knex.schema.alterTable(tbl, (table) => {
      if (!hasReplyId) table.string('reply_to_id', 64).nullable();
      if (!hasReplySender) table.string('reply_to_sender', 120).nullable();
      if (!hasReplyPreview) table.string('reply_to_preview', 240).nullable();
    });
  }

  const hasUsers = await knex.schema.hasTable('users');
  if (hasUsers) {
    const hasLastSeen = await knex.schema.hasColumn('users', 'last_seen_at');
    if (!hasLastSeen) {
      await knex.schema.alterTable('users', (table) => {
        table.string('last_seen_at', 40).nullable();
      });
    }
  }
};

exports.down = async function down(knex) {
  for (const tbl of ['messages', 'message_group_messages']) {
    const hasTable = await knex.schema.hasTable(tbl);
    if (!hasTable) continue;
    const hasReplyId = await knex.schema.hasColumn(tbl, 'reply_to_id');
    const hasReplySender = await knex.schema.hasColumn(tbl, 'reply_to_sender');
    const hasReplyPreview = await knex.schema.hasColumn(tbl, 'reply_to_preview');
    await knex.schema.alterTable(tbl, (table) => {
      if (hasReplyId) table.dropColumn('reply_to_id');
      if (hasReplySender) table.dropColumn('reply_to_sender');
      if (hasReplyPreview) table.dropColumn('reply_to_preview');
    });
  }

  const hasUsers = await knex.schema.hasTable('users');
  if (hasUsers) {
    const hasLastSeen = await knex.schema.hasColumn('users', 'last_seen_at');
    if (hasLastSeen) {
      await knex.schema.alterTable('users', (table) => {
        table.dropColumn('last_seen_at');
      });
    }
  }
};
