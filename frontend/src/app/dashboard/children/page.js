'use client';
import { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import api from '../../../lib/api';
import { useRealtimeSync } from '../../../lib/useRealtimeSync';
import styles from './children.module.css';

export default function ChildrenPage() {
  const [children, setChildren] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const fetchChildren = useCallback(async () => {
    try {
      setError('');
      const res = await api.get('/classes/parent/children');
      const list = res.data?.data?.children;
      setChildren(Array.isArray(list) ? list : []);
    } catch (err) {
      setError(err.response?.data?.message || 'خطا در دریافت اطلاعات فرزندان از سرور');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchChildren();
  }, [fetchChildren]);

  useRealtimeSync(
    [
      'class:member_added',
      'class:member_removed',
      'class:roster_updated',
      'assignment:created',
      'assignment:submitted',
      'assignment:graded',
      'attendance:updated',
      'report_card:updated',
      'gradebook:updated',
      'socket:reconnected',
    ],
    () => {
      fetchChildren();
    }
  );

  return (
    <div className={styles.container} dir="rtl">
      <div className={styles.header}>
        <h1 className={styles.title}>فرزندان من</h1>
        <p className={styles.subtitle}>
          مشاهده وضعیت تحصیلی، حضور و غیاب، و تکالیف فرزندان متصل‌شده به حساب شما در سامانه مدرسه
        </p>
      </div>

      {loading ? (
        <div className={styles.childCard}>
          <p className={styles.subtitle}>در حال دریافت اطلاعات فرزندان از دیتابیس...</p>
        </div>
      ) : error ? (
        <div className={styles.childCard}>
          <p style={{ color: '#ef4444', fontWeight: 700 }}>{error}</p>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => {
              setLoading(true);
              fetchChildren();
            }}
            style={{ alignSelf: 'flex-start' }}
          >
            تلاش مجدد
          </button>
        </div>
      ) : children.length === 0 ? (
        <div className={styles.childCard}>
          <h3 className={styles.childName}>هنوز فرزندی به حساب شما متصل نشده است</h3>
          <p className={styles.subtitle}>
            برای مشاهده وضعیت تحصیلی، کارنامه و حضور و غیاب، با مدیریت مدرسه جهت اتصال کد دانش‌آموزی فرزندتان هماهنگ فرمایید.
          </p>
        </div>
      ) : (
        <div className={styles.grid}>
          {children.map((child) => {
            const name = child.display_name || 'دانش‌آموز';
            const metaParts = [
              child.department || 'پایه نامشخص',
              child.school_name || 'مدرسه ثبت‌شده',
              child.student_code ? `کد: ${child.student_code}` : '',
            ].filter(Boolean);

            const hasAttendance = typeof child.attendance_rate === 'number';
            const lastGradeText = child.last_grade
              ? `${Number(child.last_grade.score).toLocaleString('fa-IR')}${child.last_grade.class_name ? ` (${child.last_grade.class_name})` : child.last_grade.title ? ` (${child.last_grade.title})` : ''}`
              : 'هنوز نمره‌ای ثبت نشده';
            const pendingCount = Number(child.pending_assignments || 0);

            return (
              <div key={child.id} className={styles.childCard}>
                <div className={styles.childHeader}>
                  <div className={styles.childAvatar}>
                    {name.charAt(0)}
                  </div>
                  <div>
                    <h3 className={styles.childName}>{name}</h3>
                    <span className={styles.childMeta}>
                      {metaParts.join(' • ')}
                    </span>
                  </div>
                </div>

                <div className={styles.metricsGlassBox}>
                  <div className={styles.metricItem}>
                    <span className={styles.metricLabel}>درصد حضور کلاسی:</span>
                    <span className={styles.metricValSuccess}>
                      {hasAttendance ? `${child.attendance_rate.toLocaleString('fa-IR')}٪` : 'ثبت نشده'}
                    </span>
                  </div>
                  <div className={styles.metricItem}>
                    <span className={styles.metricLabel}>آخرین ارزیابی ثبت شده:</span>
                    <span className={styles.metricValPrimary}>{lastGradeText}</span>
                  </div>
                </div>

                <div className={styles.cardFooter}>
                  <span>تکالیف در انتظار انجام:</span>
                  <span className={`badge ${pendingCount > 0 ? 'badge-warning' : 'badge-success'}`}>
                    {pendingCount > 0 ? `${pendingCount.toLocaleString('fa-IR')} تکلیف فعال` : 'همه انجام شده'}
                  </span>
                </div>

                <div className={styles.cardFooter}>
                  <span>کلاس‌های فعال: {(child.class_count || 0).toLocaleString('fa-IR')}</span>
                  <Link href="/dashboard/report-card/" className="btn btn-secondary btn-sm">
                    مشاهده کارنامه
                  </Link>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
