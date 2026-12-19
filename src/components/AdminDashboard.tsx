import { FormEvent, useEffect, useState } from 'react';
import { CheckCircle2, Save, Trash2 } from 'lucide-react';
import {
  Bar,
  BarChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { useAuth } from './AuthContext';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  AiUsageLogRecord,
  LessonItem,
  PlatformConfig,
  SubscriptionPlan,
  UserProfile,
  UserRole,
} from '../types/fluentra';

type AdminTab = 'users' | 'ai' | 'content' | 'settings';

export function AdminDashboard() {
  const { user, platformConfig, refreshPlatformConfig } = useAuth();
  const [tab, setTab] = useState<AdminTab>('users');
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [logs, setLogs] = useState<AiUsageLogRecord[]>([]);
  const [lessons, setLessons] = useState<LessonItem[]>([]);
  const [cfg, setCfg] = useState<PlatformConfig>(platformConfig);
  const [notice, setNotice] = useState('');
  const [savingCfg, setSavingCfg] = useState(false);

  const loadAll = async () => {
    try {
      const [uSnap, logSnap, lSnap] = await Promise.all([
        getDocs(query(collection(db, 'users'), limit(100))).catch((err) =>
          handleFirestoreError(err, OperationType.LIST, 'users')
        ),
        getDocs(query(collection(db, 'aiUsageLogs'), limit(150))).catch((err) =>
          handleFirestoreError(err, OperationType.LIST, 'aiUsageLogs')
        ),
        getDocs(query(collection(db, 'lessons'), limit(80))).catch((err) =>
          handleFirestoreError(err, OperationType.LIST, 'lessons')
        ),
      ]);
      setUsers(uSnap.docs.map((d) => d.data() as UserProfile));
      setLogs(
        logSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AiUsageLogRecord, 'id'>) }))
      );
      setLessons(lSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<LessonItem, 'id'>) })));
    } catch (err) {
      console.error('Admin load error:', err);
    }
  };

  useEffect(() => {
    setCfg(platformConfig);
  }, [platformConfig]);

  useEffect(() => {
    void loadAll();
  }, []);

  const flash = (msg: string) => {
    setNotice(msg);
    setTimeout(() => setNotice(''), 4000);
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
      flash(`Updated ${target.displayName} to ${nextRole}.`);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${target.uid}`);
    }
  };

  const handlePlanChange = async (target: UserProfile, plan: SubscriptionPlan) => {
    try {
      await updateDoc(doc(db, 'users', target.uid), {
        subscriptionPlan: plan,
        updatedAt: serverTimestamp(),
      });
      setUsers((prev) =>
        prev.map((u) => (u.uid === target.uid ? { ...u, subscriptionPlan: plan } : u))
      );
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

  const totalTokens = logs.reduce((s, l) => s + (l.estimatedTokens || 0), 0);
  const usageByFeature = Object.entries(
    logs.reduce<Record<string, number>>((acc, l) => {
      acc[l.feature] = (acc[l.feature] || 0) + 1;
      return acc;
    }, {})
  ).map(([feature, calls]) => ({ feature, calls }));

  return (
    <div className="space-y-6">
      {/* Platform Metrics */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl border border-slate-800 bg-[#0b1026] p-5">
          <p className="text-xs text-slate-400 mb-1">Registered Users</p>
          <p className="font-display text-2xl font-bold text-white tabular-nums">{users.length}</p>
        </div>
        <div className="rounded-xl border border-slate-800 bg-[#0b1026] p-5">
          <p className="text-xs text-slate-400 mb-1">Teachers &amp; Admins</p>
          <p className="font-display text-2xl font-bold text-white tabular-nums">
            {users.filter((u) => u.role === 'teacher' || u.role === 'admin').length}
          </p>
        </div>
        <div className="rounded-xl border border-slate-800 bg-[#0b1026] p-5">
          <p className="text-xs text-slate-400 mb-1">Published Lessons</p>
          <p className="font-display text-2xl font-bold text-white tabular-nums">{lessons.length}</p>
        </div>
        <div className="rounded-xl border border-slate-800 bg-[#0b1026] p-5">
          <p className="text-xs text-slate-400 mb-1">AI Requests Logged</p>
          <p className="font-display text-2xl font-bold text-sky-300 tabular-nums">{logs.length}</p>
        </div>
      </section>

      <div className="flex flex-wrap items-center gap-1 p-1 rounded-xl bg-[#0b1026] border border-slate-800 w-fit">
        {(
          [
            ['users', 'Users & Roles'],
            ['ai', 'AI Monitoring'],
            ['content', 'Content'],
            ['settings', 'Configuration'],
          ] as Array<[AdminTab, string]>
        ).map(([id, label]) => (
          <button
            key={id}
            onClick={() => setTab(id)}
            className={`px-4 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
              tab === id ? 'bg-violet-600 text-white' : 'text-slate-400 hover:text-white'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {notice && (
        <div className="rounded-lg bg-emerald-500/10 border border-emerald-500/30 px-4 py-2.5 text-xs text-emerald-200 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          {notice}
        </div>
      )}

      {tab === 'users' && (
        <section className="rounded-2xl border border-slate-800 bg-[#0b1026] p-6">
          <h3 className="font-display text-lg font-bold text-white mb-4">User &amp; Subscription Management</h3>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-800 text-xs text-slate-400">
                  <th className="py-2.5 pr-4 font-medium">User</th>
                  <th className="py-2.5 pr-4 font-medium">CEFR</th>
                  <th className="py-2.5 pr-4 font-medium">Role</th>
                  <th className="py-2.5 pr-4 font-medium">Plan</th>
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
                    <td className="py-3 text-sky-300 tabular-nums">{u.xp}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {tab === 'ai' && (
        <section className="space-y-6">
          <div className="rounded-2xl border border-slate-800 bg-[#0b1026] p-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-display text-lg font-bold text-white">AI Calls by Feature</h3>
              <span className="text-xs text-slate-400 font-mono tabular-nums">
                ~{totalTokens.toLocaleString()} est. tokens
              </span>
            </div>
            {usageByFeature.length === 0 ? (
              <p className="text-sm text-slate-400 py-8 text-center">No AI usage records logged yet.</p>
            ) : (
              <div className="h-60">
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

      {tab === 'content' && (
        <section className="rounded-2xl border border-slate-800 bg-[#0b1026] p-6">
          <h3 className="font-display text-lg font-bold text-white mb-4">Course Catalog</h3>
          {lessons.length === 0 ? (
            <p className="text-sm text-slate-400">No lessons stored in Firestore yet.</p>
          ) : (
            <div className="divide-y divide-slate-800">
              {lessons.map((l) => (
                <div key={l.id} className="py-3 flex items-center justify-between gap-4">
                  <div>
                    <p className="text-sm font-semibold text-white">{l.title}</p>
                    <p className="text-xs text-slate-400">
                      {l.cefrLevel} · {l.category} · {l.status}
                    </p>
                  </div>
                  <button
                    onClick={async () => {
                      await deleteDoc(doc(db, 'lessons', l.id));
                      setLessons((p) => p.filter((x) => x.id !== l.id));
                      flash('Lesson removed.');
                    }}
                    className="p-2 rounded-lg text-slate-400 hover:text-rose-300"
                    aria-label="Delete lesson"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {tab === 'settings' && (
        <form
          onSubmit={handleSaveSettings}
          className="rounded-2xl border border-slate-800 bg-[#0b1026] p-6 max-w-2xl space-y-5"
        >
          <h3 className="font-display text-lg font-bold text-white">Platform Configuration</h3>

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
