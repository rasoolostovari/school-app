'use client';
import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import useAuthStore from '../stores/authStore';
import BrandLogo from '../components/ui/BrandLogo';

export default function Home() {
  const router = useRouter();
  const { isAuthenticated, isLoading, initialize } = useAuthStore();

  useEffect(() => {
    initialize();
  }, [initialize]);

  useEffect(() => {
    if (!isLoading) {
      if (!isAuthenticated) {
        router.replace('/login/');
        return;
      }

      if (typeof window !== 'undefined') {
        const currentPath = window.location.pathname || '';
        const search = window.location.search || '';
        const cleanPath = currentPath.replace(/\/+$/, '');

        if (cleanPath.startsWith('/dashboard/') && cleanPath !== '/dashboard') {
          const liveMatch = cleanPath.match(/^\/dashboard\/classes\/([^/]+)\/live$/);
          if (liveMatch && liveMatch[1] !== '1') {
            const sep = search ? '&' : '?';
            router.replace(`/dashboard/classes/1/live/${search}${sep}classId=${encodeURIComponent(liveMatch[1])}`);
            return;
          }

          const classMatch = cleanPath.match(/^\/dashboard\/classes\/([^/]+)$/);
          if (classMatch && !['1', 'cls-math-101', 'cls-phys-102'].includes(classMatch[1])) {
            const sep = search ? '&' : '?';
            router.replace(`/dashboard/classes/1/${search}${sep}classId=${encodeURIComponent(classMatch[1])}`);
            return;
          }

          router.replace(`${cleanPath}/${search}`);
          return;
        }
      }

      router.replace('/dashboard/');
    }
  }, [isLoading, isAuthenticated, router]);

  return (
    <div style={{
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      minHeight: '100dvh',
      background: 'var(--color-bg-primary)',
    }}>
      <div style={{ textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '16px' }}>
        <div style={{ filter: 'drop-shadow(0 12px 24px rgba(19, 17, 56, 0.28))' }}>
          <BrandLogo size={68} />
        </div>
        <div style={{ fontWeight: 900, fontSize: '1.35rem', letterSpacing: '-0.03em', color: 'var(--text-primary)' }}>EduConnect</div>
        <div className="spinner" style={{ width: 26, height: 26 }}></div>
      </div>
    </div>
  );
}
