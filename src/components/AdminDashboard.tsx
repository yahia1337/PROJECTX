import { ChangeEvent, FormEvent, useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  HardDrive,
  RefreshCw,
  Save,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  deleteDoc,
  doc,
  DocumentData,
  QueryDocumentSnapshot,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { useAuth } from './AuthContext';
import { SecurityCenter } from './SecurityCenter';
import { AdminTrialConsole } from './AdminTrialConsole';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  clearAllFirestoreCache,
  fetchCollectionCount,
  fetchPaginatedDocs,
  getFirestoreCacheStats,
  invalidateCachePrefix,
} from '../lib/firestoreCache';
import {
  BACKUP_COLLECTIONS,
  createDatabaseBackupSnapshot,
  parseAndVerifyBackupBundle,
  restoreDatabaseBackupBundle,
  RestoreExecutionSummary,
  VerifiedBackupPreview,
} from '../lib/backupRecovery';
import {
  AiUsageLogRecord,
  CourseRecord,
  LessonItem,
  PlatformConfig,
  SubscriptionPlan,
  UserProfile,
  UserRole,
} from '../types/fluentra';

type AdminTab = 'users' | 'trials' | 'ai' | 'security' | 'content' | 'backup' | 'settings';

export function AdminDashboard() {
  const { user, platformConfig, refreshPlatformConfig } = useAuth();
  const [tab, setTab] = useState<AdminTab>('users');

  const [users, setUsers] = useState<UserProfile[]>([]);
  const [usersCursor, setUsersCursor] = useState<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [hasMoreUsers, setHasMoreUsers] = useState(false);

  const [logs, setLogs] = useState<AiUsageLogRecord[]>([]);
  const [logsCursor, setLogsCursor] = useState<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [hasMoreLogs, setHasMoreLogs] = useState(false);

  const [lessons, setLessons] = useState<LessonItem[]>([]);
  const [lessonsCursor, setLessonsCursor] = useState<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [hasMoreLessons, setHasMoreLessons] = useState(false);
  const [courses, setCourses] = useState<CourseRecord[]>([]);

  const [counts, setCounts] = useState({ users: 0, courses: 0, lessons: 0, aiLogs: 0 });
  const [cacheStats, setCacheStats] = useState(() => getFirestoreCacheStats());

  const [cfg, setCfg] = useState<PlatformConfig>(platformConfig);
  const [notice, setNotice] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [savingCfg, setSavingCfg] = useState(false);

  // Backup & Recovery state
  const [exportCols, setExportCols] = useState<string[]>([...BACKUP_COLLECTIONS]);
  const [exporting, setExporting] = useState(false);
  const [backupPreview, setBackupPreview] = useState<VerifiedBackupPreview | null>(null);
  const [restoreCols, setRestoreCols] = useState<string[]>([]);
  const [restoring, setRestoring] = useState(false);
  const [restoreProgress, setRestoreProgress] = useState('');
  const [restoreSummary, setRestoreSummary] = useState<RestoreExecutionSummary | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const [
        uPage,
        logPage,
        lPage,
        cPage,
        uTotal,
        cTotal,
        lTotal,
        logTotal,
      ] = await Promise.all([
        fetchPaginatedDocs<UserProfile>({
          collectionPath: 'users',
          orderByField: 'xp',
          orderDirection: 'desc',
          pageSize: 30,
          cacheKey: 'admin:users:p1',
          ttlMs: 30_000,
          mapDoc: (d) => d.data() as UserProfile,
        }),
        fetchPaginatedDocs<AiUsageLogRecord>({
          collectionPath: 'aiUsageLogs',
          orderByField: 'createdAt',
          orderDirection: 'desc',
          pageSize: 50,
          cacheKey: 'admin:aiLogs:p1',
          ttlMs: 30_000,
          mapDoc: (d) => ({ id: d.id, ...(d.data() as Omit<AiUsageLogRecord, 'id'>) }),
        }),
        fetchPaginatedDocs<LessonItem>({
          collectionPath: 'lessons',
          orderByField: 'difficultyOrder',
          orderDirection: 'asc',
          pageSize: 30,
          cacheKey: 'admin:lessons:p1',
          ttlMs: 45_000,
          mapDoc: (d) => ({ id: d.id, ...(d.data() as Omit<LessonItem, 'id'>) }),
        }),
        fetchPaginatedDocs<CourseRecord>({
          collectionPath: 'courses',
          orderByField: 'createdAt',
          orderDirection: 'desc',
          pageSize: 30,
          cacheKey: 'admin:courses:p1',
          ttlMs: 45_000,
          mapDoc: (d) => ({ id: d.id, ...(d.data() as Omit<CourseRecord, 'id'>) }),
        }).catch(() => ({ items: [] as CourseRecord[], hasMore: false, nextCursor: null, fromCache: false })),
        fetchCollectionCount('admin:count:users', 'users'),
        fetchCollectionCount('admin:count:courses', 'courses'),
        fetchCollectionCount('admin:count:lessons', 'lessons', [where('status', '==', 'published')]),
        fetchCollectionCount('admin:count:aiUsageLogs', 'aiUsageLogs'),
      ]);

      setUsers(uPage.items);
      setUsersCursor(uPage.nextCursor);
      setHasMoreUsers(uPage.hasMore);

      setLogs(logPage.items);
      setLogsCursor(logPage.nextCursor);
      setHasMoreLogs(logPage.hasMore);

      setLessons(lPage.items);
      setLessonsCursor(lPage.nextCursor);
      setHasMoreLessons(lPage.hasMore);
      setCourses(cPage.items);

      setCounts({
        users: Math.max(uTotal, uPage.items.length),
        courses: Math.max(cTotal, cPage.items.length),
        lessons: Math.max(lTotal, lPage.items.length),
        aiLogs: Math.max(logTotal, logPage.items.length),
      });
      setCacheStats(getFirestoreCacheStats());
    } catch (err) {
      console.error('Admin load error:', err);
    }
  }, []);

  useEffect(() => {
    setCfg(platformConfig);
  }, [platformConfig]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const flash = (msg: string) => {
    setErrorMsg('');
    setNotice(msg);
    setTimeout(() => setNotice(''), 4500);
  };

  const handleLoadMoreUsers = async () => {
    if (!usersCursor) return;
    const next = await fetchPaginatedDocs<UserProfile>({
      collectionPath: 'users',
      orderByField: 'xp',
      orderDirection: 'desc',
      pageSize: 30,
      cursor: usersCursor,
      mapDoc: (d) => d.data() as UserProfile,
    });
    setUsers((p) => [...p, ...next.items]);
    setUsersCursor(next.nextCursor);
    setHasMoreUsers(next.hasMore);
  };

  const handleLoadMoreLogs = async () => {
    if (!logsCursor) return;
    const next = await fetchPaginatedDocs<AiUsageLogRecord>({
      collectionPath: 'aiUsageLogs',
      orderByField: 'createdAt',
      orderDirection: 'desc',
      pageSize: 50,
      cursor: logsCursor,
      mapDoc: (d) => ({ id: d.id, ...(d.data() as Omit<AiUsageLogRecord, 'id'>) }),
    });
    setLogs((p) => [...p, ...next.items]);
    setLogsCursor(next.nextCursor);
    setHasMoreLogs(next.hasMore);
  };

  const handleLoadMoreLessons = async () => {
    if (!lessonsCursor) return;
    const next = await fetchPaginatedDocs<LessonItem>({
      collectionPath: 'lessons',
      orderByField: 'difficultyOrder',
      orderDirection: 'asc',
      pageSize: 30,
      cursor: lessonsCursor,
      mapDoc: (d) => ({ id: d.id, ...(d.data() as Omit<LessonItem, 'id'>) }),
    });
    setLessons((p) => [...p, ...next.items]);
    setLessonsCursor(next.nextCursor);
    setHasMoreLessons(next.hasMore);
  };

  const handleRoleChange = async (target: UserProfile, nextRole: UserRole) => {
    try {
      await updateDoc(doc(db, 'users', target.uid), {
        role: nextRole,
        updatedAt: serverTimestamp(),
      });

      if (nextRole === 'teacher') {
        await setDoc(doc(db, 'teachers', target.uid), {
          email: target.email,
          displayName: target.displayName,
          specialization: 'General English',
          assignedAt: serverTimestamp(),
        });
      } else {
        await deleteDoc(doc(db, 'teachers', target.uid)).catch(() => null);
      }

      if (nextRole === 'admin') {
        await setDoc(doc(db, 'admins', target.uid), {
          email: target.email,
          displayName: target.displayName,
          createdAt: serverTimestamp(),
        });
      }

      setUsers((prev) =>
        prev.map((u) => (u.uid === target.uid ? { ...u, role: nextRole } : u))
      );
      invalidateCachePrefix('admin:users:');
      flash(`Updated ${target.displayName} to ${nextRole}.`);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${target.uid}`);
    }
  };

  const handlePlanChange = async (target: UserProfile, plan: SubscriptionPlan) => {
    const nextSubStatus: UserProfile['subscriptionStatus'] =
      plan === 'pro' || plan === 'cohort'
        ? 'active'
        : target.trialStatus === 'expired'
          ? 'expired'
          : 'trial';
    try {
      await updateDoc(doc(db, 'users', target.uid), {
        subscriptionPlan: plan,
        subscriptionStatus: nextSubStatus,
        updatedAt: serverTimestamp(),
      });
      setUsers((prev) =>
        prev.map((u) =>
          u.uid === target.uid
            ? { ...u, subscriptionPlan: plan, subscriptionStatus: nextSubStatus }
            : u
        )
      );
      invalidateCachePrefix('admin:users:');
      flash(`Updated subscription for ${target.displayName} to ${plan}.`);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${target.uid}`);
    }
  };

  const handleSaveSettings = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setSavingCfg(true);
    try {
      await setDoc(doc(db, 'platformConfig', 'settings'), {
        dailySpeakingLimitMinutes: Math.max(5, Math.min(300, Math.round(cfg.dailySpeakingLimitMinutes))),
        dailySpeakingLimitSessions: Math.max(1, Math.min(100, Math.round(cfg.dailySpeakingLimitSessions))),
        allowNewSignups: Boolean(cfg.allowNewSignups),
        starterPriceMonthly: Math.max(0, Math.min(1000, Number(cfg.starterPriceMonthly))),
        proPriceMonthly: Math.max(0, Math.min(1000, Number(cfg.proPriceMonthly))),
        cohortPriceMonthly: Math.max(0, Math.min(5000, Number(cfg.cohortPriceMonthly))),
        announcementBanner: String(cfg.announcementBanner || '').slice(0, 240),
        updatedBy: user.uid,
        updatedAt: serverTimestamp(),
      });
      await refreshPlatformConfig();
      flash('Platform configuration saved and applied live.');
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'platformConfig/settings');
    } finally {
      setSavingCfg(false);
    }
  };

  const handleExportBackup = async () => {
    if (!user || exportCols.length === 0) return;
    setExporting(true);
    setErrorMsg('');
    try {
      const bundle = await createDatabaseBackupSnapshot(
        user.email || user.uid,
        exportCols
      );
      const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `fluentra-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
      flash(
        `Exported verified snapshot (${bundle.totalDocuments} docs, SHA-256 ${bundle.sha256.slice(0, 12)}...).`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to create database snapshot.');
    } finally {
      setExporting(false);
    }
  };

  const handleSelectBackupFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg('');
    setRestoreSummary(null);
    try {
      const text = await file.text();
      const preview = await parseAndVerifyBackupBundle(text);
      setBackupPreview(preview);
      setRestoreCols(
        preview.availableCollections.filter((c) => c.count > 0).map((c) => c.name)
      );
    } catch (err) {
      setBackupPreview(null);
      setErrorMsg(err instanceof Error ? err.message : 'Invalid backup file.');
    } finally {
      e.target.value = '';
    }
  };

  const handleExecuteRestore = async () => {
    if (!backupPreview || !backupPreview.checksumValid || restoreCols.length === 0) return;
    setRestoring(true);
    setErrorMsg('');
    setRestoreProgress('Preparing verified batch restore...');
    try {
      const summary = await restoreDatabaseBackupBundle(
        backupPreview.bundle,
        restoreCols,
        (msg) => setRestoreProgress(msg)
      );
      setRestoreSummary(summary);
      setRestoreProgress('');
      flash(`Recovery complete: ${summary.restoredCount} documents merged safely.`);
      await loadAll();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Restore failed.');
      setRestoreProgress('');
    } finally {
      setRestoring(false);
    }
  };

  const totalTokens = logs.reduce((s, l) => s + (l.estimatedTokens || 0), 0);
  const usageByFeature = Object.entries(
    logs.reduce<Record<string, number>>((acc, l) => {
      acc[l.feature] = (acc[l.feature] || 0) + 1;
      return acc;
    }, {})
  ).map(([feature, calls]) => ({ feature, calls }));

  return (
    <div className="space-y-6">
      {/* Platform Metrics (Aggregated via getCountFromServer) */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="rounded-xl border border-slate-800 bg-[#0b1026] p-3.5 sm:p-5">
          <p className="text-[11px] sm:text-xs text-slate-400 mb-1">Registered Users</p>
          <p className="font-display text-xl sm:text-2xl font-bold text-white tabular-nums">{counts.users}</p>
        </div>
        <div className="rounded-xl border border-slate-800 bg-[#0b1026] p-3.5 sm:p-5">
          <p className="text-[11px] sm:text-xs text-slate-400 mb-1">Guided Courses</p>
          <p className="font-display text-xl sm:text-2xl font-bold text-white tabular-nums">{counts.courses}</p>
        </div>
        <div className="rounded-xl border border-slate-800 bg-[#0b1026] p-3.5 sm:p-5">
          <p className="text-[11px] sm:text-xs text-slate-400 mb-1">Published Lessons</p>
          <p className="font-display text-xl sm:text-2xl font-bold text-white tabular-nums">{counts.lessons}</p>
        </div>
        <div className="rounded-xl border border-slate-800 bg-[#0b1026] p-3.5 sm:p-5">
          <p className="text-[11px] sm:text-xs text-slate-400 mb-1">AI Requests Logged</p>
          <p className="font-display text-xl sm:text-2xl font-bold text-sky-300 tabular-nums">{counts.aiLogs}</p>
        </div>
      </section>

      <div className="flex flex-wrap items-center justify-between gap-2.5 sm:gap-3">
        <div className="flex items-center gap-1 p-1 rounded-xl bg-[#0b1026] border border-slate-800 overflow-x-auto no-scrollbar max-w-full flex-nowrap">
          {(
            [
              ['users', 'Users & Roles'],
              ['trials', 'Trials & Billing'],
              ['ai', 'AI Monitoring'],
              ['security', 'Security Center'],
              ['content', 'Catalog'],
              ['backup', 'Backup & Recovery'],
              ['settings', 'Configuration'],
            ] as Array<[AdminTab, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              onClick={() => setTab(id)}
              className={`px-3 sm:px-4 py-1.5 sm:py-2 min-h-[38px] rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                tab === id ? 'bg-violet-600 text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <button
          onClick={() => {
            clearAllFirestoreCache();
            void loadAll();
            flash('Cleared client query cache and refreshed live Firestore counts.');
          }}
          className="inline-flex items-center gap-2 px-3 py-2 min-h-[38px] rounded-lg border border-slate-800 hover:border-slate-600 text-xs text-slate-300 hover:text-white transition-colors"
        >
          <RefreshCw className="w-3.5 h-3.5 text-sky-300" />
          Cache ({cacheStats.entries}/{cacheStats.maxEntries})
        </button>
      </div>

      {notice && (
        <div className="rounded-lg bg-emerald-500/10 border border-emerald-500/30 px-4 py-2.5 text-xs text-emerald-200 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          {notice}
        </div>
      )}
      {errorMsg && (
        <div className="rounded-lg bg-rose-500/10 border border-rose-500/30 px-4 py-2.5 text-xs text-rose-200 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          {errorMsg}
        </div>
      )}

      {tab === 'users' && (
        <section className="rounded-2xl border border-slate-800 bg-[#0b1026] p-4 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <h3 className="font-display text-base sm:text-lg font-bold text-white">
              User &amp; Subscription Management ({users.length} / {counts.users})
            </h3>
            {hasMoreUsers && (
              <button
                onClick={() => void handleLoadMoreUsers()}
                className="px-3.5 py-1.5 min-h-[36px] rounded-lg border border-slate-700 hover:border-violet-500/60 text-xs font-medium text-slate-300 hover:text-white transition-colors"
              >
                Load More Users
              </button>
            )}
          </div>

          {/* Mobile Stacked User Cards */}
          <div className="md:hidden space-y-2.5">
            {users.map((u) => (
              <div
                key={u.uid}
                className="rounded-xl border border-slate-800 bg-[#080d20] p-3.5 space-y-2.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-white truncate">{u.displayName}</p>
                    <p className="text-[11px] text-slate-500 truncate">{u.email}</p>
                  </div>
                  <div className="text-right shrink-0">
                    <span className="text-[11px] font-mono font-semibold text-violet-300">
                      CEFR {u.cefrLevel}
                    </span>
                    <p className="text-[11px] font-mono text-sky-300 tabular-nums">{u.xp} XP</p>
                  </div>
                </div>
                <div className="flex items-center justify-between text-[11px] text-slate-400">
                  <span>Status</span>
                  {u.subscriptionPlan === 'pro' || u.subscriptionPlan === 'cohort' || u.subscriptionStatus === 'active' ? (
                    <span className="text-emerald-300 font-medium">Active Paid</span>
                  ) : u.trialStatus === 'expired' || u.subscriptionStatus === 'expired' ? (
                    <span className="text-rose-300 font-medium">Trial Expired</span>
                  ) : u.trialStatus === 'active' ? (
                    <span className="text-sky-300 font-medium">Trial Active</span>
                  ) : (
                    <span className="text-slate-400">Not Started</span>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-800/80">
                  <div>
                    <label className="block text-[10px] text-slate-500 mb-1">Role</label>
                    <select
                      value={u.role}
                      onChange={(e) => void handleRoleChange(u, e.target.value as UserRole)}
                      className="w-full min-h-[40px] px-2.5 py-1.5 rounded-md bg-[#0b1026] border border-slate-700 text-xs text-white"
                    >
                      <option value="student">student</option>
                      <option value="teacher">teacher</option>
                      <option value="admin">admin</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[10px] text-slate-500 mb-1">Plan</label>
                    <select
                      value={u.subscriptionPlan}
                      onChange={(e) =>
                        void handlePlanChange(u, e.target.value as SubscriptionPlan)
                      }
                      className="w-full min-h-[40px] px-2.5 py-1.5 rounded-md bg-[#0b1026] border border-slate-700 text-xs text-white"
                    >
                      <option value="free">free</option>
                      <option value="pro">pro</option>
                      <option value="cohort">cohort</option>
                    </select>
                  </div>
                </div>
              </div>
            ))}
          </div>

          {/* Desktop Table */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-800 text-xs text-slate-400">
                  <th className="py-2.5 pr-4 font-medium">User</th>
                  <th className="py-2.5 pr-4 font-medium">CEFR</th>
                  <th className="py-2.5 pr-4 font-medium">Role</th>
                  <th className="py-2.5 pr-4 font-medium">Plan</th>
                  <th className="py-2.5 pr-4 font-medium">Trial / Status</th>
                  <th className="py-2.5 font-medium">XP</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {users.map((u) => (
                  <tr key={u.uid}>
                    <td className="py-3 pr-4">
                      <p className="text-white font-medium">{u.displayName}</p>
                      <p className="text-xs text-slate-500">{u.email}</p>
                    </td>
                    <td className="py-3 pr-4 text-slate-300">{u.cefrLevel}</td>
                    <td className="py-3 pr-4">
                      <select
                        value={u.role}
                        onChange={(e) => void handleRoleChange(u, e.target.value as UserRole)}
                        className="px-2.5 py-1.5 rounded-md bg-[#080d20] border border-slate-700 text-xs text-white"
                      >
                        <option value="student">student</option>
                        <option value="teacher">teacher</option>
                        <option value="admin">admin</option>
                      </select>
                    </td>
                    <td className="py-3 pr-4">
                      <select
                        value={u.subscriptionPlan}
                        onChange={(e) =>
                          void handlePlanChange(u, e.target.value as SubscriptionPlan)
                        }
                        className="px-2.5 py-1.5 rounded-md bg-[#080d20] border border-slate-700 text-xs text-white"
                      >
                        <option value="free">free</option>
                        <option value="pro">pro</option>
                        <option value="cohort">cohort</option>
                      </select>
                    </td>
                    <td className="py-3 pr-4 text-xs capitalize">
                      {u.subscriptionPlan === 'pro' || u.subscriptionPlan === 'cohort' || u.subscriptionStatus === 'active' ? (
                        <span className="text-emerald-300 font-medium">Active Paid</span>
                      ) : u.trialStatus === 'expired' || u.subscriptionStatus === 'expired' ? (
                        <span className="text-rose-300 font-medium">Trial Expired</span>
                      ) : u.trialStatus === 'active' ? (
                        <span className="text-sky-300 font-medium">Trial Active</span>
                      ) : (
                        <span className="text-slate-400">Not Started</span>
                      )}
                    </td>
                    <td className="py-3 text-sky-300 tabular-nums">{u.xp}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {tab === 'trials' && (
        <AdminTrialConsole
          users={users}
          onRefreshUsers={async () => {
            invalidateCachePrefix('admin:users:');
            await loadAll();
          }}
          onFlash={flash}
          onError={(msg) => setErrorMsg(msg)}
        />
      )}

      {tab === 'ai' && (
        <section className="space-y-5 sm:space-y-6">
          <div className="rounded-2xl border border-slate-800 bg-[#0b1026] p-4 sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
              <h3 className="font-display text-base sm:text-lg font-bold text-white">
                AI Calls by Feature ({logs.length} / {counts.aiLogs})
              </h3>
              <div className="flex items-center gap-3">
                <span className="text-xs text-slate-400 font-mono tabular-nums">
                  ~{totalTokens.toLocaleString()} est. tokens
                </span>
                {hasMoreLogs && (
                  <button
                    onClick={() => void handleLoadMoreLogs()}
                    className="px-3 py-1.5 rounded-lg border border-slate-700 text-xs text-slate-300 hover:text-white"
                  >
                    Load More Logs
                  </button>
                )}
              </div>
            </div>
            {usageByFeature.length === 0 ? (
              <p className="text-sm text-slate-400 py-8 text-center">No AI usage records logged yet.</p>
            ) : (
              <div className="h-52 sm:h-60">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={usageByFeature}>
                    <XAxis dataKey="feature" stroke="#64748b" fontSize={12} />
                    <YAxis allowDecimals={false} stroke="#64748b" fontSize={12} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#0c1229',
                        border: '1px solid rgba(148,163,184,0.2)',
                        borderRadius: '8px',
                        fontSize: '12px',
                      }}
                    />
                    <Bar dataKey="calls" fill="#60a5fa" radius={[6, 6, 0, 0]} maxBarSize={56} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>
        </section>
      )}

      {tab === 'security' && <SecurityCenter />}

      {tab === 'content' && (
        <div className="space-y-5 sm:space-y-6">
          <section className="rounded-2xl border border-slate-800 bg-[#0b1026] p-4 sm:p-6">
            <h3 className="font-display text-lg font-bold text-white mb-4">
              Courses ({courses.length})
            </h3>
            {courses.length === 0 ? (
              <p className="text-sm text-slate-400">No teacher courses created yet.</p>
            ) : (
              <div className="divide-y divide-slate-800">
                {courses.map((c) => (
                  <div key={c.id} className="py-3 flex items-center justify-between gap-4">
                    <div>
                      <p className="text-sm font-semibold text-white">{c.title}</p>
                      <p className="text-xs text-slate-400">
                        {c.cefrLevel} · {c.category} · Teacher: {c.teacherName} · {c.status}
                      </p>
                    </div>
                    <button
                      onClick={async () => {
                        await deleteDoc(doc(db, 'courses', c.id));
                        setCourses((p) => p.filter((x) => x.id !== c.id));
                        invalidateCachePrefix('courses:');
                        invalidateCachePrefix('admin:courses:');
                        flash('Course removed.');
                      }}
                      className="p-2 rounded-lg text-slate-400 hover:text-rose-300"
                      aria-label="Delete course"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="rounded-2xl border border-slate-800 bg-[#0b1026] p-4 sm:p-6">
            <div className="flex items-center justify-between gap-4 mb-4">
              <h3 className="font-display text-base sm:text-lg font-bold text-white">
                Lesson Catalog ({lessons.length})
              </h3>
              {hasMoreLessons && (
                <button
                  onClick={() => void handleLoadMoreLessons()}
                  className="px-3 py-1 rounded-lg border border-slate-700 text-xs text-slate-300 hover:text-white"
                >
                  Load More Lessons
                </button>
              )}
            </div>
            {lessons.length === 0 ? (
              <p className="text-sm text-slate-400">No lessons stored in Firestore yet.</p>
            ) : (
              <div className="divide-y divide-slate-800">
                {lessons.map((l) => (
                  <div key={l.id} className="py-3 flex items-center justify-between gap-4">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-white truncate">{l.title}</p>
                      <p className="text-xs text-slate-400">
                        {l.cefrLevel} · {l.category} · {l.status}
                      </p>
                    </div>
                    <button
                      onClick={async () => {
                        await deleteDoc(doc(db, 'lessons', l.id));
                        setLessons((p) => p.filter((x) => x.id !== l.id));
                        invalidateCachePrefix('lessons:');
                        invalidateCachePrefix('admin:lessons:');
                        flash('Lesson removed.');
                      }}
                      className="p-2 rounded-lg text-slate-400 hover:text-rose-300 shrink-0"
                      aria-label="Delete lesson"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {tab === 'backup' && (
        <div className="grid lg:grid-cols-12 gap-5 sm:gap-6">
          {/* Export Verified Snapshot */}
          <section className="lg:col-span-6 rounded-2xl border border-slate-800 bg-[#0b1026] p-4 sm:p-6 space-y-4 sm:space-y-5">
            <div className="flex items-start gap-3">
              <HardDrive className="w-5 h-5 text-sky-300 mt-0.5 shrink-0" />
              <div>
                <h3 className="font-display text-base sm:text-lg font-bold text-white">Export Database Snapshot</h3>
                <p className="text-xs text-slate-400 mt-1">
                  Generates a lossless JSON backup with Firestore Timestamps and a SHA-256 integrity hash for disaster recovery.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {BACKUP_COLLECTIONS.map((colName) => {
                const checked = exportCols.includes(colName);
                return (
                  <label
                    key={colName}
                    className="flex items-center gap-2.5 px-3 py-2 min-h-[40px] rounded-lg bg-[#080d20] border border-slate-800 text-xs text-slate-200 cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) => {
                        setExportCols((prev) =>
                          e.target.checked ? [...prev, colName] : prev.filter((c) => c !== colName)
                        );
                      }}
                      className="accent-violet-500"
                    />
                    <span className="truncate font-mono">{colName}</span>
                  </label>
                );
              })}
            </div>

            <button
              onClick={() => void handleExportBackup()}
              disabled={exporting || exportCols.length === 0}
              className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 py-2.5 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-sm font-semibold transition-colors disabled:opacity-50"
            >
              <Download className="w-4 h-4" />
              {exporting ? 'Creating Verified Snapshot...' : `Export JSON Snapshot (${exportCols.length} collections)`}
            </button>
          </section>

          {/* Verified Recovery & Safe Merge Restore */}
          <section className="lg:col-span-6 rounded-2xl border border-slate-800 bg-[#0b1026] p-4 sm:p-6 space-y-4 sm:space-y-5">
            <div className="flex items-start gap-3">
              <Upload className="w-5 h-5 text-violet-300 mt-0.5 shrink-0" />
              <div>
                <h3 className="font-display text-base sm:text-lg font-bold text-white">Verify &amp; Restore Snapshot</h3>
                <p className="text-xs text-slate-400 mt-1">
                  Validates the SHA-256 checksum before previewing records, then restores selected collections via chunked Firestore batches.
                </p>
              </div>
            </div>

            <label className="block rounded-xl border border-dashed border-slate-700 hover:border-violet-500/60 bg-[#080d20] p-4 sm:p-5 text-center cursor-pointer transition-colors">
              <span className="text-xs font-semibold text-slate-200 block">
                Select Fluentra Backup Snapshot (.json)
              </span>
              <span className="text-[11px] text-slate-500 block mt-1">
                Verified locally via Web Crypto SHA-256 before any database write
              </span>
              <input
                type="file"
                accept="application/json,.json"
                onChange={(e) => void handleSelectBackupFile(e)}
                className="sr-only"
              />
            </label>

            {backupPreview && (
              <div className="rounded-xl border border-slate-800 bg-[#080d20] p-3.5 sm:p-4 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="text-slate-400">
                    Exported {new Date(backupPreview.bundle.exportedAt).toLocaleString()}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded font-semibold ${
                      backupPreview.checksumValid
                        ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                        : 'bg-rose-500/15 text-rose-300 border border-rose-500/30'
                    }`}
                  >
                    {backupPreview.checksumValid ? 'SHA-256 Integrity Verified' : 'Checksum Mismatch — Blocked'}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-44 overflow-y-auto pr-1">
                  {backupPreview.availableCollections.map((col) => {
                    const checked = restoreCols.includes(col.name);
                    return (
                      <label
                        key={col.name}
                        className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded bg-[#0b1026] border border-slate-800 text-xs text-slate-300 cursor-pointer"
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          <input
                            type="checkbox"
                            disabled={!backupPreview.checksumValid || col.count === 0}
                            checked={checked}
                            onChange={(e) => {
                              setRestoreCols((prev) =>
                                e.target.checked
                                  ? [...prev, col.name]
                                  : prev.filter((c) => c !== col.name)
                              );
                            }}
                            className="accent-violet-500"
                          />
                          <span className="truncate font-mono">{col.name}</span>
                        </span>
                        <span className="text-sky-300 tabular-nums">{col.count}</span>
                      </label>
                    );
                  })}
                </div>

                {restoreProgress && (
                  <p className="text-xs text-sky-300 font-mono">{restoreProgress}</p>
                )}

                <button
                  onClick={() => void handleExecuteRestore()}
                  disabled={!backupPreview.checksumValid || restoring || restoreCols.length === 0}
                  className="w-full py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold transition-colors disabled:opacity-50"
                >
                  {restoring
                    ? 'Restoring Collections...'
                    : `Execute Safe Merge Restore (${restoreCols.length} collections)`}
                </button>
              </div>
            )}

            {restoreSummary && (
              <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-xs text-emerald-100 space-y-1">
                <p className="font-semibold">
                  Restored {restoreSummary.restoredCount} documents ({restoreSummary.skippedCount} skipped)
                </p>
                {restoreSummary.errors.length > 0 && (
                  <p className="text-rose-200">
                    Errors: {restoreSummary.errors.join(' | ')}
                  </p>
                )}
              </div>
            )}
          </section>
        </div>
      )}

      {tab === 'settings' && (
        <form
          onSubmit={handleSaveSettings}
          className="rounded-2xl border border-slate-800 bg-[#0b1026] p-4 sm:p-6 max-w-2xl space-y-4 sm:space-y-5"
        >
          <h3 className="font-display text-base sm:text-lg font-bold text-white">Platform Configuration</h3>

          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs text-slate-400 mb-1.5">
                Daily Speaking Limit (minutes)
              </label>
              <input
                type="number"
                min={5}
                max={300}
                value={cfg.dailySpeakingLimitMinutes}
                onChange={(e) =>
                  setCfg((p) => ({ ...p, dailySpeakingLimitMinutes: Number(e.target.value) }))
                }
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#080d20] border border-slate-700 text-sm text-white tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1.5">
                Daily Speaking Limit (sessions)
              </label>
              <input
                type="number"
                min={1}
                max={100}
                value={cfg.dailySpeakingLimitSessions}
                onChange={(e) =>
                  setCfg((p) => ({ ...p, dailySpeakingLimitSessions: Number(e.target.value) }))
                }
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#080d20] border border-slate-700 text-sm text-white tabular-nums"
              />
            </div>
          </div>

          <div className="grid sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs text-slate-400 mb-1.5">Starter ($/mo)</label>
              <input
                type="number"
                min={0}
                max={1000}
                value={cfg.starterPriceMonthly}
                onChange={(e) =>
                  setCfg((p) => ({ ...p, starterPriceMonthly: Number(e.target.value) }))
                }
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#080d20] border border-slate-700 text-sm text-white tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1.5">Pro ($/mo)</label>
              <input
                type="number"
                min={0}
                max={1000}
                value={cfg.proPriceMonthly}
                onChange={(e) =>
                  setCfg((p) => ({ ...p, proPriceMonthly: Number(e.target.value) }))
                }
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#080d20] border border-slate-700 text-sm text-white tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1.5">Cohort ($/mo)</label>
              <input
                type="number"
                min={0}
                max={5000}
                value={cfg.cohortPriceMonthly}
                onChange={(e) =>
                  setCfg((p) => ({ ...p, cohortPriceMonthly: Number(e.target.value) }))
                }
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#080d20] border border-slate-700 text-sm text-white tabular-nums"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs text-slate-400 mb-1.5">
              Homepage Announcement Banner (optional)
            </label>
            <input
              type="text"
              maxLength={240}
              value={cfg.announcementBanner}
              onChange={(e) => setCfg((p) => ({ ...p, announcementBanner: e.target.value }))}
              placeholder="e.g., Spring B2 Speaking Cohort opens Monday."
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#080d20] border border-slate-700 text-sm text-white"
            />
          </div>

          <label className="flex items-center gap-2.5 text-sm text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={cfg.allowNewSignups}
              onChange={(e) => setCfg((p) => ({ ...p, allowNewSignups: e.target.checked }))}
              className="accent-violet-500"
            />
            Allow new student registrations
          </label>

          <button
            type="submit"
            disabled={savingCfg}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-sm font-semibold transition-colors disabled:opacity-50"
          >
            <Save className="w-4 h-4" />
            {savingCfg ? 'Saving...' : 'Save Configuration'}
          </button>
        </form>
      )}
    </div>
  );
}
