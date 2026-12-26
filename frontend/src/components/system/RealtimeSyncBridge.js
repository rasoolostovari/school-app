'use client';
import { useEffect, useRef } from 'react';
import useAuthStore from '../../stores/authStore';
import useClassStore from '../../stores/classStore';
import { getSocket, dispatchSyncEvent } from '../../lib/socket';

const REALTIME_EVENTS = [
  'notification:new',
  'notification:read',
  'notification:read_all',
  'assignment:created',
  'assignment:submitted',
  'assignment:graded',
  'quiz:created',
  'quiz:published',
  'quiz:shared',
  'quiz:submitted',
  'attendance:session_started',
  'attendance:updated',
  'attendance:session_closed',
  'announcement:new',
  'announcement:deleted',
  'announcement:acknowledged',
  'gradebook:updated',
  'report_card:updated',
  'video:created',
  'video:updated',
  'video:deleted',
  'class:updated',
  'class:deleted',
  'class:member_added',
  'class:member_removed',
  'class:roster_updated',
  'discipline:updated',
  'schedule:updated',
  'finance:updated',
  'ticket:updated',
  'study_planner:updated',
  'school:member_updated',
  'school:directive_updated',
  'message:new',
  'message:edited',
  'message:deleted',
  'group:message:new',
  'school_webinar_started',
  'school_webinar_ended',
  'school_notice_updated',
  'school_meeting_item_updated',
];

const CLASS_REFRESH_EVENTS = new Set([
  'class:updated',
  'class:deleted',
  'class:member_added',
  'class:member_removed',
  'class:roster_updated',
]);

export default function RealtimeSyncBridge() {
  const { isAuthenticated, user } = useAuthStore();
  const hasConnectedOnceRef = useRef(false);

  useEffect(() => {
    if (!isAuthenticated || !user?.id) {
      hasConnectedOnceRef.current = false;
      return undefined;
    }

    const socket = getSocket();
    const listeners = [];

    const onConnect = () => {
      if (hasConnectedOnceRef.current) {
        // After a reconnect, tell all mounted pages to refresh any events missed while offline
        dispatchSyncEvent('socket:reconnected', {});
        useClassStore.getState().fetchClasses();
      }
      hasConnectedOnceRef.current = true;
      try {
        socket.emit('refresh_subscriptions');
      } catch {}
    };

    socket.on('connect', onConnect);

    for (const eventName of REALTIME_EVENTS) {
      const fn = (payload) => {
        if (CLASS_REFRESH_EVENTS.has(eventName)) {
          useClassStore.getState().fetchClasses();
        }
        dispatchSyncEvent(eventName, payload || {});
      };
      socket.on(eventName, fn);
      listeners.push([eventName, fn]);
    }

    return () => {
      socket.off('connect', onConnect);
      for (const [eventName, fn] of listeners) {
        socket.off(eventName, fn);
      }
    };
  }, [isAuthenticated, user?.id]);

  return null;
}
