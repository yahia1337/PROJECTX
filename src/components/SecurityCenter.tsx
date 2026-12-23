import { FormEvent, useCallback, useEffect, useState } from 'react';
import {
  Activity,
  ArrowRight,
  CheckCircle2,
  Cpu,
  Database,
  FileCheck2,
  Globe,
  KeyRound,
  Lock,
  RefreshCw,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import { multiFactor, TotpMultiFactorGenerator, TotpSecret } from 'firebase/auth';
import { authFetch } from '../lib/authFetch';
import { auth } from '../lib/firebase';

interface SecurityStageStatus {
  id: number;
  name: string;
  detail: string;
  active: boolean;
}

interface SecurityEventItem {
  id: string;
  timestamp: string;
  category: string;
  severity: 'low' | 'medium' | 'high';
  clientTag: string;
  route: string;
  summary: string;
}

interface ThreatsSummary24h {
  total: number;
  sqli: number;
  xss: number;
  csrf: number;
  ddos: number;
  bots: number;
  other: number;
}

interface CheckpointStats {
  jwtVerified: number;
  jwtRejected: number;
  validationPassed: number;
  validationRejected: number;
  controllerHandled: number;
}

interface DeceptionStats {
  trappedProbes: number;
  decoyMazesServed: number;
  tarpittedRequests: number;
  activeLabyrinthPeers: number;
  activeTarpits: number;
}

interface SecurityAlertItem {
  id: string;
  timestamp: string;
  severity: 'medium' | 'high' | 'critical';
  category: string;
  title: string;
  detail: string;
  clientTag: string;
  route: string;
  acknowledged: boolean;
}

interface MonitoringBreakdown {
  authFailures: number;
  privEscalationAttempts: number;
  rateLimitViolations: number;
  aiSecurityIncidents: number;
  sessionAnomalies: number;
  deceptionAlerts: number;
  wafBlocks: number;
}

interface SecurityStatusPayload {
  status: 'protected' | 'defending';
  uptimeSeconds: number;
  stages: SecurityStageStatus[];
  threats24h?: ThreatsSummary24h;
  deception?: DeceptionStats;
  checkpoints?: CheckpointStats;
  monitoringBreakdown?: MonitoringBreakdown;
  metrics: {
    totalRequests: number;
    wafBlocks: number;
    rateLimitHits: number;
    originBlocks: number;
    botBlocks?: number;
    authDenied: number;
    privEscalationAttempts?: number;
    aiSecurityBlocks?: number;
    sessionAnomalies?: number;
    wsRejected: number;
    aiRequests: number;
    aiErrors: number;
    activeCooldowns: number;
    activeLiveSessions: number;
    activeWebRtcRooms: number;
  };
  alerts?: SecurityAlertItem[];
  events: SecurityEventItem[];
}

function formatUptime(totalSec: number): string {
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

export function SecurityCenter() {
  const [data, setData] = useState<SecurityStatusPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // TOTP 2FA enrollment state
  const [enrolledCount, setEnrolledCount] = useState(0);
  const [totpSecret, setTotpSecret] = useState<TotpSecret | null>(null);
  const [totpCode, setTotpCode] = useState('');
  const [mfaNotice, setMfaNotice] = useState('');
  const [mfaError, setMfaError] = useState('');
  const [mfaBusy, setMfaBusy] = useState(false);

  const loadStatus = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await authFetch('/api/admin/security-status');
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(typeof payload.error === 'string' ? payload.error : 'Unable to load security status.');
      }
      setData(payload as SecurityStatusPayload);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load security status.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStatus();
    if (auth.currentUser) {
      try {
        setEnrolledCount(multiFactor(auth.currentUser).enrolledFactors.length);
      } catch {
        setEnrolledCount(0);
      }
    }
  }, [loadStatus]);

  const startTotpEnrollment = async () => {
    if (!auth.currentUser) return;
    setMfaError('');
    setMfaNotice('');
    setMfaBusy(true);
    try {
      const session = await multiFactor(auth.currentUser).getSession();
      const secret = await TotpMultiFactorGenerator.generateSecret(session);
      setTotpSecret(secret);
      setMfaNotice('Add this setup key to your authenticator app (Google Authenticator, 1Password, or Authy), then enter the 6-digit code below.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('operation-not-allowed') || msg.includes('totp')) {
        setMfaError('To enroll authenticator apps, enable Multi-factor authentication (TOTP) in Firebase Console → Authentication → Settings.');
      } else if (msg.includes('requires-recent-login')) {
        setMfaError('For your safety, please sign out and sign back in before adding 2FA.');
      } else {
        setMfaError('Unable to start 2FA setup right now. Make sure TOTP MFA is enabled in Firebase Console.');
      }
    } finally {
      setMfaBusy(false);
    }
  };

  const confirmTotpEnrollment = async (e: FormEvent) => {
    e.preventDefault();
    if (!auth.currentUser || !totpSecret) return;
    const clean = totpCode.replace(/\D/g, '');
    if (clean.length !== 6) {
      setMfaError('Enter the 6-digit code from your authenticator app.');
      return;
    }
    setMfaError('');
    setMfaBusy(true);
    try {
      const assertion = TotpMultiFactorGenerator.assertionForEnrollment(totpSecret, clean);
      await multiFactor(auth.currentUser).enroll(assertion, 'Fluentra Authenticator');
      setEnrolledCount(multiFactor(auth.currentUser).enrolledFactors.length);
      setTotpSecret(null);
      setTotpCode('');
      setMfaNotice('Two-factor authentication is now active on your admin account.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setMfaError(
        msg.includes('invalid-verification-code')
          ? 'Incorrect 6-digit code. Check your authenticator app clock and try again.'
          : 'Could not verify that code. Please try again.'
      );
    } finally {
      setMfaBusy(false);
    }
  };

  const [ackingAlertId, setAckingAlertId] = useState<string | null>(null);

  const acknowledgeAlert = async (alertId: string) => {
    setAckingAlertId(alertId);
    try {
      const res = await authFetch('/api/admin/security-alerts/ack', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ alertId }),
      });
      if (res.ok) {
        await loadStatus();
      }
    } finally {
      setAckingAlertId(null);
    }
  };

  const severityStyle = (severity: SecurityEventItem['severity'] | SecurityAlertItem['severity']) => {
    if (severity === 'critical') return 'text-rose-200 border-rose-400/50 bg-rose-500/20';
    if (severity === 'high') return 'text-rose-300 border-rose-500/30 bg-rose-500/10';
    if (severity === 'medium') return 'text-amber-300 border-amber-500/30 bg-amber-500/10';
    return 'text-sky-300 border-sky-500/30 bg-sky-500/10';
  };

  return (
    <div className="space-y-5 sm:space-y-6">
      {/* Header Status */}
      <section className="rounded-2xl border border-emerald-500/30 bg-gradient-to-br from-[#0b1530] via-[#0b1026] to-[#081326] p-4 sm:p-6 flex flex-wrap items-center justify-between gap-3.5 sm:gap-4">
        <div className="flex items-start gap-3 sm:gap-4">
          <div className="w-10 h-10 sm:w-12 sm:h-12 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center shrink-0">
            <ShieldCheck className="w-5 h-5 sm:w-6 sm:h-6 text-emerald-400" />
          </div>
          <div>
            <div className="flex items-center gap-2.5">
              <h3 className="font-display text-lg font-bold text-white">Fluentra Security Shield</h3>
              <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-emerald-300">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                {data?.status === 'defending' ? 'Active Mitigation' : 'All 8 Layers Active'}
              </span>
            </div>
            <p className="text-xs text-slate-400 mt-1">
              Live protection across access headers, identity, firewall rules, backend validation, encryption, monitoring, rate limiting, and Gemini AI endpoints.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void loadStatus()}
          disabled={loading}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-700 bg-[#080d20] hover:bg-slate-800 text-xs font-semibold text-white transition-colors disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </section>

      {error && (
        <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-4 py-3 text-xs text-rose-200 flex items-center gap-2">
          <ShieldAlert className="w-4 h-4 shrink-0" />
          {error}
        </div>
      )}

      {/* Live WAF + DDoS Radar & Metrics */}
      {data && (
        <>
          {(() => {
            const t24 = data.threats24h ?? {
              total: 0,
              sqli: 0,
              xss: 0,
              csrf: 0,
              ddos: 0,
              bots: 0,
              other: 0,
            };
            return (
              <section className="relative overflow-hidden rounded-2xl border border-violet-500/25 bg-gradient-to-b from-[#0b1029] via-[#090d22] to-[#0a0f26] p-4 sm:p-8">
                <div className="relative min-h-[210px] sm:min-h-[410px] flex items-center justify-center">
                  {/* Concentric Radar Rings & Dashed Threat Vectors */}
                  <svg
                    viewBox="0 0 800 400"
                    className="pointer-events-none absolute inset-0 w-full h-full"
                    aria-hidden="true"
                  >
                    <circle cx="400" cy="200" r="68" fill="none" stroke="rgba(139,92,246,0.22)" strokeWidth="1" />
                    <circle cx="400" cy="200" r="118" fill="none" stroke="rgba(148,163,184,0.16)" strokeWidth="1" />
                    <circle cx="400" cy="200" r="168" fill="none" stroke="rgba(148,163,184,0.12)" strokeWidth="1" />
                    <circle cx="400" cy="200" r="222" fill="none" stroke="rgba(148,163,184,0.08)" strokeWidth="1" />
                    {/* Dashed lines from center shield to threat status pills */}
                    <line x1="400" y1="200" x2="170" y2="80" stroke="rgba(244,63,94,0.45)" strokeWidth="1.2" strokeDasharray="5 6" />
                    <line x1="400" y1="200" x2="400" y2="48" stroke="rgba(244,63,94,0.45)" strokeWidth="1.2" strokeDasharray="5 6" />
                    <line x1="400" y1="200" x2="132" y2="298" stroke="rgba(244,63,94,0.45)" strokeWidth="1.2" strokeDasharray="5 6" />
                    <line x1="400" y1="200" x2="642" y2="298" stroke="rgba(244,63,94,0.45)" strokeWidth="1.2" strokeDasharray="5 6" />
                    <line x1="400" y1="200" x2="310" y2="355" stroke="rgba(244,63,94,0.35)" strokeWidth="1.2" strokeDasharray="5 6" />
                  </svg>

                  {/* Top-Right Live 24-Hour Threats Stopped Card */}
                  <div className="hidden sm:block absolute top-0 right-0 z-10 w-[196px] rounded-2xl border border-slate-700/70 bg-[#111735]/95 p-4 shadow-xl shadow-black/40">
                    <p className="text-[10px] font-bold tracking-[0.12em] text-slate-400 uppercase">
                      Threats Stopped
                    </p>
                    <p className="font-display text-3xl font-extrabold text-white tabular-nums mt-1">
                      {t24.total.toLocaleString()}
                    </p>
                    <p className="text-xs text-slate-400 mt-0.5">Last 24 hours</p>
                    <div className="mt-3 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-[10px] font-bold tracking-[0.06em] text-rose-300 uppercase text-center">
                      OWASP · DDoS · Bots
                    </div>
                  </div>

                  {/* Center Shield Node */}
                  <div className="relative z-10 w-36 h-36 sm:w-40 sm:h-40 rounded-full border border-violet-400/30 bg-[#0d1330]/95 shadow-[0_0_50px_rgba(124,58,237,0.28)] flex flex-col items-center justify-center text-center">
                    <div className="w-12 h-12 rounded-full bg-gradient-to-br from-violet-500 to-indigo-600 shadow-[0_0_24px_rgba(139,92,246,0.55)] flex items-center justify-center mb-2">
                      <Shield className="w-6 h-6 text-white" />
                    </div>
                    <p className="font-display text-sm font-bold text-white leading-tight">Fluentra</p>
                    <p className="text-[10px] font-semibold tracking-[0.1em] text-slate-400 uppercase mt-0.5">
                      WAF + DDoS
                    </p>
                  </div>

                  {/* Desktop Orbiting Status Pills */}
                  <div className="hidden sm:flex absolute top-8 left-6 lg:left-16 z-10 items-center gap-2 rounded-full border border-slate-700/70 bg-[#111735]/95 px-4 py-2 shadow-lg">
                    <span className="w-2.5 h-2.5 rounded-full bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.8)]" />
                    <span className="text-xs font-bold text-white">SQLi</span>
                    <span className="text-[11px] font-bold tracking-[0.06em] text-rose-400 uppercase">Blocked</span>
                    {t24.sqli > 0 && (
                      <span className="ml-1 text-[10px] font-mono text-slate-300 tabular-nums">{t24.sqli}</span>
                    )}
                  </div>

                  <div className="hidden sm:flex absolute top-2 left-1/2 -translate-x-1/2 z-10 items-center gap-2 rounded-full border border-slate-700/70 bg-[#111735]/95 px-4 py-2 shadow-lg">
                    <span className="w-2.5 h-2.5 rounded-full bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.8)]" />
                    <span className="text-xs font-bold text-white">XSS</span>
                    <span className="text-[11px] font-bold tracking-[0.06em] text-rose-400 uppercase">Blocked</span>
                    {t24.xss > 0 && (
                      <span className="ml-1 text-[10px] font-mono text-slate-300 tabular-nums">{t24.xss}</span>
                    )}
                  </div>

                  <div className="hidden sm:flex absolute bottom-20 left-2 lg:left-10 z-10 items-center gap-2 rounded-full border border-slate-700/70 bg-[#111735]/95 px-4 py-2 shadow-lg">
                    <span className="w-2.5 h-2.5 rounded-full bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.8)]" />
                    <span className="text-xs font-bold text-white">CSRF</span>
                    <span className="text-[11px] font-bold tracking-[0.06em] text-rose-400 uppercase">Blocked</span>
                    {t24.csrf > 0 && (
                      <span className="ml-1 text-[10px] font-mono text-slate-300 tabular-nums">{t24.csrf}</span>
                    )}
                  </div>

                  <div className="hidden sm:flex absolute bottom-20 right-4 lg:right-14 z-10 items-center gap-2 rounded-full border border-slate-700/70 bg-[#111735]/95 px-4 py-2 shadow-lg">
                    <span className="w-2.5 h-2.5 rounded-full bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.8)]" />
                    <span className="text-xs font-bold text-white">DDoS</span>
                    <span className="text-[11px] font-bold tracking-[0.06em] text-rose-400 uppercase">Blocked</span>
                    {t24.ddos > 0 && (
                      <span className="ml-1 text-[10px] font-mono text-slate-300 tabular-nums">{t24.ddos}</span>
                    )}
                  </div>

                  <div className="hidden sm:flex absolute bottom-3 left-[18%] lg:left-[26%] z-10 items-center gap-2 rounded-full border border-slate-700/70 bg-[#111735]/95 px-3.5 py-1.5 shadow-lg">
                    <span className="w-2 h-2 rounded-full bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.8)]" />
                    <span className="text-xs font-bold text-white">Bots</span>
                    <span className="text-[10px] font-bold tracking-[0.06em] text-rose-400 uppercase">Blocked</span>
                    {t24.bots > 0 && (
                      <span className="ml-1 text-[10px] font-mono text-slate-300 tabular-nums">{t24.bots}</span>
                    )}
                  </div>

                  {/* Bottom Center Verified Edge-Filter Status Pill */}
                  <div className="hidden sm:flex absolute bottom-2 left-1/2 -translate-x-1/2 z-10 items-center gap-2 rounded-full border border-emerald-500/30 bg-[#0d192b]/95 px-4 py-2 shadow-lg">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    <span className="text-xs font-semibold text-slate-200 whitespace-nowrap">
                      Filtered before route handlers
                    </span>
                  </div>
                </div>

                {/* Mobile Compact Breakdown */}
                <div className="sm:hidden mt-4 space-y-3">
                  <div className="rounded-xl border border-slate-700/70 bg-[#111735]/95 p-4 flex items-center justify-between">
                    <div>
                      <p className="text-[10px] font-bold tracking-[0.12em] text-slate-400 uppercase">Threats Stopped</p>
                      <p className="text-xs text-slate-400">Last 24 hours</p>
                    </div>
                    <p className="font-display text-2xl font-extrabold text-white tabular-nums">
                      {t24.total.toLocaleString()}
                    </p>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    {[
                      ['SQLi', t24.sqli],
                      ['XSS', t24.xss],
                      ['CSRF', t24.csrf],
                      ['DDoS', t24.ddos],
                      ['Bots', t24.bots],
                    ].map(([label, count]) => (
                      <div
                        key={String(label)}
                        className="flex items-center justify-between rounded-lg border border-slate-700/70 bg-[#111735]/95 px-3 py-2 text-xs"
                      >
                        <span className="flex items-center gap-1.5 font-semibold text-white">
                          <span className="w-2 h-2 rounded-full bg-rose-500" />
                          {label}
                        </span>
                        <span className="font-mono text-rose-300 tabular-nums">{count}</span>
                      </div>
                    ))}
                  </div>
                  <div className="flex items-center justify-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 py-2 text-xs font-semibold text-emerald-200">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                    Filtered before route handlers
                  </div>
                </div>
              </section>
            );
          })()}

          <section className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            {[
              ['Requests Inspected', data.metrics.totalRequests, 'text-white'],
              ['Firewall Blocks', data.metrics.wafBlocks, 'text-emerald-300'],
              ['Rate Limits Hit', data.metrics.rateLimitHits, 'text-amber-300'],
              ['Privilege Esc. Blocked', data.metrics.privEscalationAttempts ?? 0, 'text-rose-300'],
              ['AI Guard Blocks', data.metrics.aiSecurityBlocks ?? 0, 'text-fuchsia-300'],
              ['Uptime', formatUptime(data.uptimeSeconds), 'text-violet-300'],
            ].map(([label, val, color]) => (
              <div key={String(label)} className="rounded-xl border border-slate-800 bg-[#0b1026] p-3.5 sm:p-4">
                <p className="text-[11px] text-slate-400 mb-1">{label}</p>
                <p className={`font-display text-lg sm:text-xl font-bold tabular-nums ${color}`}>{val}</p>
              </div>
            ))}
          </section>

          {/* Zero-Trust Monitoring Breakdown & Automated Alerts */}
          <section className="rounded-2xl border border-slate-800 bg-[#0b1026] p-4 sm:p-6 space-y-4 sm:space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h4 className="font-display text-base font-bold text-white flex items-center gap-2">
                  <ShieldAlert className="w-4 h-4 text-amber-300" />
                  Zero-Trust Threat Telemetry &amp; Automated Alerts
                </h4>
                <p className="text-xs text-slate-400 mt-0.5">
                  Admin-restricted incident alerts across auth failures, role escalation, AI prompt defense, session anomalies, and deception probes.
                </p>
              </div>
              {data.alerts && data.alerts.some((a) => !a.acknowledged) && (
                <button
                  type="button"
                  onClick={() => void acknowledgeAlert('all')}
                  disabled={ackingAlertId === 'all'}
                  className="px-3 py-1.5 rounded-lg border border-slate-700 bg-[#080d20] hover:bg-slate-800 text-[11px] font-semibold text-slate-200 transition-colors disabled:opacity-50"
                >
                  {ackingAlertId === 'all' ? 'Clearing...' : 'Acknowledge All Alerts'}
                </button>
              )}
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
              {[
                ['Auth Denials', data.monitoringBreakdown?.authFailures ?? data.metrics.authDenied],
                ['Role Escalations', data.monitoringBreakdown?.privEscalationAttempts ?? 0],
                ['AI Security', data.monitoringBreakdown?.aiSecurityIncidents ?? 0],
                ['Session Anomalies', data.monitoringBreakdown?.sessionAnomalies ?? 0],
                ['Deception Traps', data.monitoringBreakdown?.deceptionAlerts ?? 0],
                ['CSRF / Origin', data.metrics.originBlocks],
              ].map(([label, val]) => (
                <div key={String(label)} className="rounded-xl border border-slate-800/80 bg-[#080d20] px-3.5 py-3">
                  <p className="text-[11px] text-slate-400">{label}</p>
                  <p className="font-display text-lg font-bold text-white tabular-nums mt-0.5">{val}</p>
                </div>
              ))}
            </div>

            {data.alerts && data.alerts.length > 0 ? (
              <div className="space-y-2">
                {data.alerts.slice(0, 8).map((alert) => (
                  <div
                    key={alert.id}
                    className={`rounded-xl border px-4 py-3 flex flex-wrap items-center justify-between gap-3 ${
                      alert.acknowledged
                        ? 'border-slate-800 bg-[#080d20]/60 opacity-65'
                        : 'border-rose-500/30 bg-rose-500/[0.06]'
                    }`}
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`inline-block px-2 py-0.5 rounded border font-semibold uppercase text-[10px] ${severityStyle(alert.severity)}`}
                        >
                          {alert.severity}
                        </span>
                        <span className="text-xs font-semibold text-white">{alert.title}</span>
                        <span className="text-[10px] font-mono text-slate-400">
                          {alert.route} · #{alert.clientTag}
                        </span>
                      </div>
                      <p className="text-xs text-slate-400 truncate">{alert.detail}</p>
                    </div>
                    <div className="flex items-center gap-3 shrink-0">
                      <span className="text-[11px] font-mono text-slate-500">
                        {new Date(alert.timestamp).toLocaleTimeString()}
                      </span>
                      {!alert.acknowledged ? (
                        <button
                          type="button"
                          onClick={() => void acknowledgeAlert(alert.id)}
                          disabled={ackingAlertId === alert.id}
                          className="px-2.5 py-1 rounded border border-slate-700 bg-[#0b1026] hover:bg-slate-800 text-[11px] font-medium text-slate-200 transition-colors disabled:opacity-50"
                        >
                          Acknowledge
                        </button>
                      ) : (
                        <span className="text-[11px] text-emerald-400 font-medium">Acknowledged</span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/[0.04] px-4 py-3 text-xs text-emerald-200 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                Zero unacknowledged security alerts. All authentication, RBAC, AI guardrails, and session boundaries are nominal.
              </div>
            )}
          </section>

          {/* Frontend Security Controls (XSS, CSRF Tokens, API Security, Strong Auth) */}
          <section className="rounded-2xl border border-slate-800 bg-[#0b1026] p-4 sm:p-6">
            <h4 className="font-display text-base font-bold text-white mb-4 flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-400" />
              Frontend Security Controls
            </h4>
            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
              {[
                {
                  title: 'XSS Input Sanitization',
                  detail: 'Inputs stripped of HTML/control chars, safe URL checks on media, and zero raw HTML injection.',
                },
                {
                  title: 'Signed CSRF Tokens',
                  detail: 'Server-issued HMAC tokens held in memory, origin checks, and strict anti-CSRF headers on POSTs.',
                },
                {
                  title: 'Secure API Layer',
                  detail: 'Same-origin token scoping, no-store cache headers, masked errors, and cache clearing on sign-out.',
                },
                {
                  title: 'Strong Authentication',
                  detail: 'TOTP 2FA support, weak-password blocking, failed-login cooldown, and non-enumerating resets.',
                },
              ].map((item) => (
                <div
                  key={item.title}
                  className="rounded-xl border border-emerald-500/25 bg-emerald-500/[0.04] p-3.5 sm:p-4"
                >
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <span className="text-xs font-semibold text-white">{item.title}</span>
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  </div>
                  <p className="text-xs text-slate-400 leading-relaxed">{item.detail}</p>
                </div>
              ))}
            </div>
          </section>

          {/* API Request Flow & Security Checkpoints (Client -> JWT -> Validation -> Controller -> Database) */}
          <section className="rounded-2xl border border-slate-800 bg-[#0b1026] p-4 sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-5">
              <div>
                <h4 className="font-display text-base font-bold text-white flex items-center gap-2">
                  <Lock className="w-4 h-4 text-amber-300" />
                  API Request Flow &amp; Security Checkpoints
                </h4>
                <p className="text-xs text-slate-400 mt-0.5">
                  Every protected API call passes verified JWT auth and payload validation before reaching controllers or Firestore.
                </p>
              </div>
              <span className="text-[11px] font-semibold text-amber-200 px-2.5 py-1 rounded-full border border-amber-400/35 bg-amber-500/10">
                Checkpoints: Auth &amp; Verification
              </span>
            </div>

            {(() => {
              const cp = data.checkpoints ?? {
                jwtVerified: 0,
                jwtRejected: 0,
                validationPassed: 0,
                validationRejected: 0,
                controllerHandled: 0,
              };
              const nodes = [
                {
                  title: 'Client',
                  sub: 'Browser + CSRF Token',
                  icon: Globe,
                  border: 'border-sky-500/40 bg-sky-500/10',
                  iconColor: 'text-sky-300',
                  checkpoint: false,
                  stat: `${data.metrics.totalRequests} req`,
                },
                {
                  title: 'JWT Middleware',
                  sub: 'Auth, exp, iss & aud',
                  icon: ShieldCheck,
                  border: 'border-violet-400/60 bg-violet-500/15 shadow-[0_0_24px_rgba(139,92,246,0.2)]',
                  iconColor: 'text-violet-300',
                  checkpoint: true,
                  stat: `${cp.jwtVerified} pass · ${cp.jwtRejected} denied`,
                },
                {
                  title: 'Validation',
                  sub: 'JSON, WAF & Schema',
                  icon: FileCheck2,
                  border: 'border-emerald-400/60 bg-emerald-500/15 shadow-[0_0_24px_rgba(16,185,129,0.18)]',
                  iconColor: 'text-emerald-300',
                  checkpoint: true,
                  stat: `${cp.validationPassed} pass · ${cp.validationRejected} blocked`,
                },
                {
                  title: 'Controller',
                  sub: 'Protected AI & APIs',
                  icon: Cpu,
                  border: 'border-amber-400/45 bg-amber-500/10',
                  iconColor: 'text-amber-300',
                  checkpoint: false,
                  stat: `${cp.controllerHandled} handled`,
                },
                {
                  title: 'Database',
                  sub: 'Strict Firestore Rules',
                  icon: Database,
                  border: 'border-rose-400/45 bg-rose-500/10',
                  iconColor: 'text-rose-300',
                  checkpoint: false,
                  stat: 'Schema-locked',
                },
              ];

              return (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 md:grid-cols-[1fr_auto_1fr_auto_1fr_auto_1fr_auto_1fr] gap-2.5 items-center">
                    {nodes.map((node, idx) => {
                      const Icon = node.icon;
                      return (
                        <div key={node.title} className="contents">
                          <div className={`relative rounded-xl border p-3.5 text-center ${node.border}`}>
                            {node.checkpoint && (
                              <span
                                title="Security checkpoint"
                                className="absolute -top-2.5 -right-2 w-6 h-6 rounded-full bg-amber-400 text-[#0b1026] flex items-center justify-center shadow-md"
                              >
                                <Lock className="w-3.5 h-3.5" />
                              </span>
                            )}
                            <Icon className={`w-5 h-5 mx-auto mb-1.5 ${node.iconColor}`} />
                            <p className="text-xs font-bold text-white leading-tight">{node.title}</p>
                            <p className="text-[11px] text-slate-400 mt-0.5">{node.sub}</p>
                            <p className="text-[10px] font-mono text-slate-300 mt-1.5 tabular-nums">{node.stat}</p>
                          </div>
                          {idx < nodes.length - 1 && (
                            <div className="hidden md:flex items-center justify-center text-slate-500">
                              <ArrowRight className="w-4 h-4" />
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-3 text-[11px] text-amber-200/90 border-t border-slate-800/80 pt-3">
                    <span className="inline-flex items-center gap-1.5">
                      <CheckCircle2 className="w-3.5 h-3.5 text-amber-300" />
                      Auth Checkpoint (JWT signature, expiry, issuer &amp; audience)
                    </span>
                    <span className="text-slate-700 hidden sm:inline">·</span>
                    <span className="inline-flex items-center gap-1.5">
                      <CheckCircle2 className="w-3.5 h-3.5 text-amber-300" />
                      Verification Checkpoint (JSON content-type, payload rules &amp; WAF)
                    </span>
                  </div>
                </div>
              );
            })()}
          </section>

          {/* Active Deception & Cyber-Labyrinth (Mindgame Shield) */}
          <section className="rounded-2xl border border-fuchsia-500/30 bg-gradient-to-br from-[#140d2d] via-[#0b1026] to-[#0b132b] p-4 sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
              <div>
                <h4 className="font-display text-base font-bold text-white flex items-center gap-2">
                  <ShieldAlert className="w-4 h-4 text-fuchsia-300" />
                  Cyber-Labyrinth Active Deception
                </h4>
                <p className="text-xs text-slate-400 mt-0.5">
                  Confuses automated scanners and database probes with rotating fake vault shards, contradictory headers, and slow tarpit traps while real learners stay unaffected.
                </p>
              </div>
              <span className="text-[11px] font-semibold text-fuchsia-200 px-2.5 py-1 rounded-full border border-fuchsia-400/35 bg-fuchsia-500/10">
                Mirage &amp; Tarpit Active
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-3">
              {[
                ['Trapped Probes', data.deception?.trappedProbes ?? 0, 'text-fuchsia-300'],
                ['Decoy Mazes Served', data.deception?.decoyMazesServed ?? 0, 'text-violet-300'],
                ['Tarpitted Scans', data.deception?.tarpittedRequests ?? 0, 'text-amber-300'],
                ['Tracked Intruder Tags', data.deception?.activeLabyrinthPeers ?? 0, 'text-rose-300'],
              ].map(([label, val, color]) => (
                <div key={String(label)} className="rounded-xl border border-slate-800/90 bg-[#080d20]/90 p-3 sm:p-3.5">
                  <p className="text-[11px] text-slate-400 mb-1">{label}</p>
                  <p className={`font-display text-lg sm:text-xl font-bold tabular-nums ${color}`}>{val}</p>
                </div>
              ))}
            </div>
          </section>

          {/* 8 Security Stages Grid */}
          <section className="rounded-2xl border border-slate-800 bg-[#0b1026] p-4 sm:p-6">
            <h4 className="font-display text-base font-bold text-white mb-4 flex items-center gap-2">
              <Lock className="w-4 h-4 text-violet-300" />
              8-Stage Security Architecture
            </h4>
            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-3.5">
              {data.stages.map((stage) => (
                <div
                  key={stage.id}
                  className={`rounded-xl border p-3.5 sm:p-4 transition-colors ${
                    stage.active
                      ? 'border-emerald-500/25 bg-emerald-500/[0.04]'
                      : 'border-amber-500/30 bg-amber-500/[0.04]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <span className="text-[11px] font-mono text-slate-400">Stage {stage.id}</span>
                    <CheckCircle2
                      className={`w-4 h-4 ${stage.active ? 'text-emerald-400' : 'text-amber-400'}`}
                    />
                  </div>
                  <p className="text-sm font-semibold text-white">{stage.name}</p>
                  <p className="text-xs text-slate-400 mt-1 leading-relaxed">{stage.detail}</p>
                </div>
              ))}
            </div>
          </section>
        </>
      )}

      {/* Stage 2: Admin 2FA / TOTP Authenticator Enrollment */}
      <section className="rounded-2xl border border-slate-800 bg-[#0b1026] p-4 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-lg bg-violet-500/15 border border-violet-500/30 flex items-center justify-center shrink-0">
              <Smartphone className="w-5 h-5 text-violet-300" />
            </div>
            <div>
              <h4 className="font-display text-base font-bold text-white">
                Two-Factor Authentication (Authenticator App)
              </h4>
              <p className="text-xs text-slate-400 mt-1">
                {enrolledCount > 0
                  ? `${enrolledCount} authenticator factor active on this account.`
                  : 'Add an extra verification step to protect administrator access with TOTP 2FA.'}
              </p>
            </div>
          </div>
          {!totpSecret && (
            <button
              type="button"
              onClick={() => void startTotpEnrollment()}
              disabled={mfaBusy}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-violet-600 hover:bg-violet-500 text-xs font-semibold text-white transition-colors disabled:opacity-50"
            >
              <KeyRound className="w-3.5 h-3.5" />
              {enrolledCount > 0 ? 'Add Another Authenticator' : 'Enable 2FA Setup'}
            </button>
          )}
        </div>

        {totpSecret && (
          <form onSubmit={confirmTotpEnrollment} className="mt-5 pt-5 border-t border-slate-800 space-y-4 max-w-md">
            <div>
              <p className="text-xs text-slate-400 mb-1.5">Manual setup key</p>
              <code className="block w-full px-3.5 py-2.5 rounded-lg bg-[#080d20] border border-slate-700 font-mono text-xs text-emerald-300 break-all select-all">
                {totpSecret.secretKey}
              </code>
            </div>
            <div>
              <label className="block text-xs text-slate-300 mb-1.5">Confirm 6-digit code</label>
              <input
                type="text"
                inputMode="numeric"
                value={totpCode}
                onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="123456"
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#080d20] border border-slate-700 font-mono text-sm tracking-[0.25em] text-white"
                maxLength={6}
                required
              />
            </div>
            <div className="flex items-center gap-2">
              <button
                type="submit"
                disabled={mfaBusy}
                className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white transition-colors disabled:opacity-50"
              >
                {mfaBusy ? 'Verifying...' : 'Confirm & Activate 2FA'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setTotpSecret(null);
                  setTotpCode('');
                }}
                className="px-4 py-2 rounded-lg border border-slate-700 text-xs font-medium text-slate-300 hover:text-white transition-colors"
              >
                Cancel
              </button>
            </div>
          </form>
        )}

        {mfaNotice && (
          <div className="mt-4 rounded-lg bg-emerald-500/10 border border-emerald-500/30 px-3.5 py-2.5 text-xs text-emerald-200">
            {mfaNotice}
          </div>
        )}
        {mfaError && (
          <div className="mt-4 rounded-lg bg-amber-500/10 border border-amber-500/30 px-3.5 py-2.5 text-xs text-amber-200">
            {mfaError}
          </div>
        )}
      </section>

      {/* Stage 6: Live Security Events Feed */}
      <section className="rounded-2xl border border-slate-800 bg-[#0b1026] p-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          <h4 className="font-display text-base font-bold text-white flex items-center gap-2">
            <Activity className="w-4 h-4 text-sky-300" />
            Recent Security Events
          </h4>
          <span className="text-[11px] text-slate-500 font-mono">Hashed client tags · No raw IPs stored</span>
        </div>

        {!data || data.events.length === 0 ? (
          <div className="py-6 sm:py-8 text-center text-sm text-slate-400">
            No blocked or unusual requests detected since server start.
          </div>
        ) : (
          <>
            {/* Mobile Compact Event Cards */}
            <div className="md:hidden space-y-2.5">
              {data.events.map((ev) => (
                <div
                  key={ev.id}
                  className="rounded-xl border border-slate-800 bg-[#080d20] p-3.5 space-y-1.5 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`inline-block px-2 py-0.5 rounded border font-semibold uppercase text-[10px] ${severityStyle(ev.severity)}`}
                    >
                      {ev.severity}
                    </span>
                    <span className="text-[11px] text-slate-400 font-mono">
                      {new Date(ev.timestamp).toLocaleTimeString()} · #{ev.clientTag}
                    </span>
                  </div>
                  <p className="text-slate-200 font-mono text-[11px] break-all">
                    {ev.category} · {ev.route}
                  </p>
                  <p className="text-slate-400 text-xs">{ev.summary}</p>
                </div>
              ))}
            </div>

            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-800 text-slate-400">
                    <th className="py-2 pr-4 font-medium">Time</th>
                    <th className="py-2 pr-4 font-medium">Severity</th>
                    <th className="py-2 pr-4 font-medium">Category</th>
                    <th className="py-2 pr-4 font-medium">Route</th>
                    <th className="py-2 pr-4 font-medium">Client Tag</th>
                    <th className="py-2 font-medium">Summary</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {data.events.map((ev) => (
                    <tr key={ev.id}>
                      <td className="py-2.5 pr-4 text-slate-400 font-mono whitespace-nowrap">
                        {new Date(ev.timestamp).toLocaleTimeString()}
                      </td>
                      <td className="py-2.5 pr-4">
                        <span
                          className={`inline-block px-2 py-0.5 rounded border font-semibold uppercase text-[10px] ${severityStyle(ev.severity)}`}
                        >
                          {ev.severity}
                        </span>
                      </td>
                      <td className="py-2.5 pr-4 text-slate-200 font-mono">{ev.category}</td>
                      <td className="py-2.5 pr-4 text-slate-300 font-mono">{ev.route}</td>
                      <td className="py-2.5 pr-4 text-slate-500 font-mono">#{ev.clientTag}</td>
                      <td className="py-2.5 text-slate-300">{ev.summary}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
