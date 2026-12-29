/**
 * Formats a grade string consistently in Persian without duplicating the "پایه" prefix.
 */
export function formatGradeLabel(grade) {
  const raw = String(grade || '').trim();
  if (!raw) return '';
  if (raw === 'همه' || raw === 'همه پایه ها' || raw === 'همه پایه‌ها') {
    return 'همه پایه‌ها (عمومی)';
  }
  if (raw.startsWith('پایه ') || raw.startsWith('پایه‌ی ')) {
    return raw;
  }
  return `پایه ${raw}`;
}
