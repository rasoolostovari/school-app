'use client';
import { useEffect, useRef } from 'react';

/**
 * Subscribes a React component/page to centralized real-time sync events emitted by
 * `RealtimeSyncBridge` on `window` (`educonnect:sync`), with debouncing and fresh refs.
 *
 * @param {string|string[]} eventNames - Event name(s) or '*' for all events
 * @param {(detail: { event: string, payload: any }) => void} handler
 * @param {number} [debounceMs=250]
 */
export function useRealtimeSync(eventNames, handler, debounceMs = 250) {
  const handlerRef = useRef(handler);
  const eventsRef = useRef(eventNames);

  useEffect(() => {
    handlerRef.current = handler;
  }, [handler]);

  useEffect(() => {
    eventsRef.current = eventNames;
  }, [eventNames]);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    let timer = null;

    const onSync = (e) => {
      const detail = e?.detail;
      if (!detail || !detail.event) return;
      const subscribed = eventsRef.current;
      const list = Array.isArray(subscribed) ? subscribed : [subscribed];
      if (!list.includes('*') && !list.includes(detail.event)) return;

      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        try {
          handlerRef.current?.(detail);
        } catch {}
      }, debounceMs);
    };

    window.addEventListener('educonnect:sync', onSync);
    return () => {
      window.removeEventListener('educonnect:sync', onSync);
      if (timer) clearTimeout(timer);
    };
  }, [debounceMs]);
}

export default useRealtimeSync;
