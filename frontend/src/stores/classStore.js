'use client';
import { create } from 'zustand';
import api from '../lib/api';

const STORAGE_KEY = 'educonnect_classes_cache';

const loadSavedClasses = () => {
  if (typeof window === 'undefined') return [];
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    return saved ? JSON.parse(saved) : [];
  } catch (e) {
    return [];
  }
};

const saveClassesToStorage = (classes) => {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(classes));
  } catch (e) {}
};

const generateJoinCode = () => {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return code;
};

const useClassStore = create((set, get) => ({
  classes: [],
  currentClass: null,
  isLoading: false,

  fetchClasses: async () => {
    set({ isLoading: true });
    try {
      const { data } = await api.get('/classes');
      const apiClasses = Array.isArray(data?.data?.classes) ? data.data.classes : [];
      // Backend API is the single source of truth — replace cache completely so
      // deleted classes and previous-account classes never resurrect as ghosts.
      saveClassesToStorage(apiClasses);
      set({ classes: apiClasses, isLoading: false });
      return apiClasses;
    } catch {
      const cached = loadSavedClasses();
      set({ classes: cached, isLoading: false });
      return cached;
    }
  },

  fetchClassById: async (id) => {
    if (!id) return null;
    try {
      const { data } = await api.get(`/classes/${id}`);
      if (data?.data?.class) {
        set({ currentClass: data.data.class });
        return data.data.class;
      }
    } catch (e) {
      if (e?.response?.status === 404 || e?.response?.status === 403) {
        set({ currentClass: null });
        return null;
      }
    }

    const currentList = get().classes.length > 0 ? get().classes : loadSavedClasses();
    const found = currentList.find((c) => String(c.id) === String(id));
    if (found) {
      set({ currentClass: found });
      return found;
    }
    return null;
  },

  createClass: async (classData) => {
    const { data } = await api.post('/classes', classData);
    const createdClass = data?.data?.class;
    if (!createdClass) {
      throw new Error(data?.message || 'ایجاد کلاس با خطا مواجه شد');
    }
    const current = get().classes;
    const updated = [createdClass, ...current.filter((c) => String(c.id) !== String(createdClass.id))];
    saveClassesToStorage(updated);
    set({ classes: updated, currentClass: createdClass });
    return createdClass;
  },

  joinClass: async (joinCode) => {
    const cleanCode = (joinCode || '').trim().toUpperCase();
    const { data } = await api.post('/classes/join', { join_code: cleanCode });
    const cls = data?.data?.class;
    await get().fetchClasses();
    return cls;
  },

  deleteClass: async (classId) => {
    await api.delete(`/classes/${classId}`);
    const updated = get().classes.filter((c) => String(c.id) !== String(classId));
    saveClassesToStorage(updated);
    set((state) => ({
      classes: updated,
      currentClass: String(state.currentClass?.id) === String(classId) ? null : state.currentClass,
    }));
  },
}));

export default useClassStore;
