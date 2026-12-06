import React, { useState, useEffect, useRef } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';
import {
  CheckCircle2,
  Loader2,
  ExternalLink,
  Shield,
  X,
  Sparkles,
  Mail,
  KeyRound,
  ArrowRight,
  LogOut,
  AlertCircle,
  Sun,
  Moon
} from 'lucide-react';

interface AppItem {
  id: string;
  name: string;
  filename: string;
  desc: string;
  url: string;
  logo: string;
  size: string;
  sizeMb: number;
  status:
    | 'idle'
    | 'already_installed'
    | 'installing'
    | 'retrying'
    | 'completed'
    | 'error'
    | 'permission_denied';
  errorMsg?: string;
}

interface SuiteLifecycleReport {
  permission_ok: boolean;
  permission_error: string | null;
  installed_ids: string[];
}

interface SessionState {
  authenticated: boolean;
  email: string;
  user_name: string;
  login_timestamp: number;
}

export default function App() {
  // Theme state: light or dark (defaults to Light Mode)
  const [isDark, setIsDark] = useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem('gps_theme');
      if (saved) return saved === 'dark';
    }
    return false; // Default to Light Mode on launch
  });

  useEffect(() => {
    if (isDark) {
      document.documentElement.classList.add('dark');
      localStorage.setItem('gps_theme', 'dark');
    } else {
      document.documentElement.classList.remove('dark');
      localStorage.setItem('gps_theme', 'light');
    }
  }, [isDark]);

  const toggleTheme = () => setIsDark((prev) => !prev);

  // Auth state (hydrate hint from sessionStorage so hard refresh never flashes OTP page)
  const [session, setSession] = useState<SessionState | null>(() => {
    if (typeof window !== 'undefined') {
      try {
        const cached = sessionStorage.getItem('gps_session_hint');
        if (cached) {
          const parsed = JSON.parse(cached) as SessionState;
          if (parsed?.authenticated) return parsed;
        }
      } catch {
        // ignore storage parse errors
      }
    }
    return null;
  });
  const [authStep, setAuthStep] = useState<'email' | 'otp'>('email');
  const [emailInput, setEmailInput] = useState(''); // Empty initial state as requested
  const [otpDigits, setOtpDigits] = useState(['', '', '', '', '', '']);
  const [isAuthLoading, setIsAuthLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [countdown, setCountdown] = useState(300);
  const [showOtpHelp, setShowOtpHelp] = useState(false);

  const emailInputRef = useRef<HTMLInputElement | null>(null);
  const otpInputRefs = useRef<(HTMLInputElement | null)[]>([]);

  // Suite apps (ordered to match Windows system tray order: BLE, Downex, GPN Notes, ScheduleMe, Send2Me, CP Engine)
  const [apps, setApps] = useState<AppItem[]>([
    {
      id: 'ble',
      name: 'BLE',
      filename: 'BleSetup.exe',
      desc: 'Battery lock & health system-tray utility',
      url: 'https://ble.apps.gauravpatil.site',
      logo: '/brand/ble-logo.png',
      size: '7.57 MB',
      sizeMb: 7.57,
      status: 'idle',
    },
    {
      id: 'downex',
      name: 'Downex',
      filename: 'DownexSetup.exe',
      desc: 'High-speed 32-thread download manager',
      url: 'https://downex.apps.gauravpatil.site',
      logo: '/brand/downex-logo.png',
      size: '13.85 MB',
      sizeMb: 13.85,
      status: 'idle',
    },
    {
      id: 'gpn',
      name: 'GPN Notes',
      filename: 'GpnSetup.exe',
      desc: 'Encrypted local-first notes & live sync',
      url: 'https://gpn.apps.gauravpatil.site',
      logo: '/brand/gpn-logo.svg',
      size: '10.51 MB',
      sizeMb: 10.51,
      status: 'idle',
    },
    {
      id: 'scheduleme',
      name: 'ScheduleMe',
      filename: 'SmSetup.exe',
      desc: 'Windows power & task scheduler',
      url: 'https://sm.apps.gauravpatil.site',
      logo: '/brand/scheduleme-icon.svg',
      size: '6.02 MB',
      sizeMb: 6.02,
      status: 'idle',
    },
    {
      id: 'send2me',
      name: 'Send2Me',
      filename: 'Send2MeSetup.exe',
      desc: 'Direct P2P file transfer & live folder sync',
      url: 'https://s2m.apps.gauravpatil.site',
      logo: '/brand/send2me-logo.png',
      size: '33.16 MB',
      sizeMb: 33.16,
      status: 'idle',
    },
    {
      id: 'cp',
      name: 'CP Engine',
      filename: 'cpsetup.exe',
      desc: 'Win32 Explorer file copy accelerator',
      url: 'https://cp.apps.gauravpatil.site',
      logo: '/brand/cp-icon.png',
      size: '11.95 MB',
      sizeMb: 11.95,
      status: 'idle',
    },
  ]);

  const [licenseAcceptedPermanently, setLicenseAcceptedPermanently] = useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      return localStorage.getItem('gps_license_accepted_v1') === 'true';
    }
    return false;
  });
  const [agreedToLicense, setAgreedToLicense] = useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      return localStorage.getItem('gps_license_accepted_v1') === 'true';
    }
    return false;
  });
  const [showLicenseModal, setShowLicenseModal] = useState(false);
  const [installConfirmMode, setInstallConfirmMode] = useState<'missing' | 'reinstall_all' | null>(null);

  const acceptLicensePermanently = () => {
    if (typeof window !== 'undefined') {
      localStorage.setItem('gps_license_accepted_v1', 'true');
    }
    setLicenseAcceptedPermanently(true);
    setAgreedToLicense(true);
    setShowLicenseModal(false);
  };
  const [permissionOk, setPermissionOk] = useState<boolean>(true);
  const [permissionError, setPermissionError] = useState<string | null>(null);
  const [isInstalling, setIsInstalling] = useState(false);
  const [installMessage, setInstallMessage] = useState<string>('');
  const [overallProgress, setOverallProgress] = useState(0);
  const [installComplete, setInstallComplete] = useState(false);

  const refreshLifecycle = async () => {
    try {
      const report = await invoke<SuiteLifecycleReport>('check_suite_lifecycle');
      setPermissionOk(report.permission_ok);
      setPermissionError(report.permission_error);
      const installedSet = new Set(report.installed_ids || []);
      setApps((prev) =>
        prev.map((a) => {
          if (installedSet.has(a.id) && (a.status === 'idle' || a.status === 'already_installed')) {
            return { ...a, status: 'already_installed', errorMsg: undefined };
          }
          if (!installedSet.has(a.id) && a.status === 'already_installed') {
            return { ...a, status: 'idle', errorMsg: undefined };
          }
          return a;
        })
      );
    } catch {
      // ignore in browser preview
    }
  };

  useEffect(() => {
    // 1. Check existing session
    invoke<SessionState>('check_auth_session')
      .then((sess) => {
        setSession(sess);
        try {
          if (sess.authenticated) {
            sessionStorage.setItem('gps_session_hint', JSON.stringify(sess));
          } else {
            sessionStorage.removeItem('gps_session_hint');
          }
        } catch {
          // ignore storage errors
        }
      })
      .catch(() => {
        try {
          sessionStorage.removeItem('gps_session_hint');
        } catch {
          // ignore
        }
        setSession({
          authenticated: false,
          email: '',
          user_name: '',
          login_timestamp: 0,
        });
      });

    // 2. Inspect installed apps & OS permissions
    refreshLifecycle();
  }, []);

  // Lock refresh, hard refresh, and DevTools in production; keep enabled in dev mode
  useEffect(() => {
    if (import.meta.env.DEV) return;

    const blockProdShortcuts = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      const isRefresh = e.key === 'F5' || ((e.ctrlKey || e.metaKey) && key === 'r');
      const isDevTools =
        e.key === 'F12' ||
        ((e.ctrlKey || e.metaKey) && e.shiftKey && (key === 'i' || key === 'j' || key === 'c')) ||
        ((e.ctrlKey || e.metaKey) && key === 'u');

      if (isRefresh || isDevTools) {
        e.preventDefault();
        e.stopPropagation();
      }
    };

    const blockContextMenu = (e: MouseEvent) => {
      e.preventDefault();
    };

    window.addEventListener('keydown', blockProdShortcuts, { capture: true });
    window.addEventListener('contextmenu', blockContextMenu, { capture: true });
    return () => {
      window.removeEventListener('keydown', blockProdShortcuts, { capture: true });
      window.removeEventListener('contextmenu', blockContextMenu, { capture: true });
    };
  }, []);

  // Focus email input automatically when entering the Auth page
  useEffect(() => {
    if (session && !session.authenticated && authStep === 'email') {
      const id = window.setTimeout(() => {
        emailInputRef.current?.focus();
      }, 60);
      return () => window.clearTimeout(id);
    }
  }, [session, authStep]);

  // OTP Countdown timer
  useEffect(() => {
    if (authStep !== 'otp' || countdown <= 0) return;
    const interval = setInterval(() => {
      setCountdown((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(interval);
  }, [authStep, countdown]);

  const validateStrictEmail = (raw: string): string | null => {
    const clean = raw.trim().toLowerCase();
    if (!clean) {
      return 'Please enter your email address.';
    }
    if (/\s/.test(clean)) {
      return 'Email address cannot contain spaces.';
    }
    if (clean.length > 254 || clean.includes('..')) {
      return 'Please enter a valid email address.';
    }
    const [localPart, domain] = clean.split('@');
    if (!localPart || !domain || clean.split('@').length !== 2 || localPart.length > 64) {
      return 'Please enter a valid email address (e.g. name@domain.com).';
    }
    const emailRegex =
      /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
    if (!emailRegex.test(clean)) {
      return 'Invalid email format. Enter a real address like name@gmail.com.';
    }
    const tld = domain.split('.').pop() || '';
    if (!/^[a-z]{2,}$/.test(tld)) {
      return 'Email domain must end with a valid extension (e.g. .com, .site).';
    }
    const blockedDomains = new Set([
      'example.com',
      'test.com',
      'mailinator.com',
      'tempmail.com',
      '10minutemail.com',
      'yopmail.com',
    ]);
    if (blockedDomains.has(domain)) {
      return 'Disposable or placeholder email addresses are not allowed.';
    }
    return null;
  };

  const handleSendOtp = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const validationError = validateStrictEmail(emailInput);
    if (validationError) {
      setAuthError(validationError);
      emailInputRef.current?.focus();
      return;
    }

    const cleanEmail = emailInput.trim().toLowerCase();
    setEmailInput(cleanEmail);
    setIsAuthLoading(true);
    setAuthError(null);

    try {
      await invoke('request_otp', { email: cleanEmail });
      setAuthStep('otp');
      setCountdown(300);
      setOtpDigits(['', '', '', '', '', '']);
      setTimeout(() => {
        otpInputRefs.current[0]?.focus();
      }, 100);
    } catch (err: unknown) {
      setAuthError(typeof err === 'string' ? err : 'Failed to deliver access code.');
    } finally {
      setIsAuthLoading(false);
    }
  };

  const handleOtpChange = (index: number, val: string) => {
    setAuthError(null);
    const cleaned = val.replace(/\D/g, '');

    if (!cleaned) {
      const next = [...otpDigits];
      next[index] = '';
      setOtpDigits(next);
      return;
    }

    if (cleaned.length === 1) {
      const next = [...otpDigits];
      next[index] = cleaned;
      setOtpDigits(next);

      if (index < 5) {
        otpInputRefs.current[index + 1]?.focus();
      }

      if (index === 5 || next.every((d) => d !== '')) {
        const fullCode = next.join('');
        if (fullCode.length === 6) {
          submitOtpVerification(fullCode);
        }
      }
    } else if (cleaned.length === 6) {
      const next = cleaned.split('').slice(0, 6);
      setOtpDigits(next);
      otpInputRefs.current[5]?.focus();
      submitOtpVerification(cleaned);
    }
  };

  const handleOtpKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace' && !otpDigits[index] && index > 0) {
      otpInputRefs.current[index - 1]?.focus();
    }
  };

  const handleOtpPaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const pasted = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, 6);
    if (pasted.length === 6) {
      e.preventDefault();
      setAuthError(null);
      setOtpDigits(pasted.split(''));
      otpInputRefs.current[5]?.focus();
      submitOtpVerification(pasted);
    }
  };

  const submitOtpVerification = async (codeOverride?: string) => {
    const code = codeOverride || otpDigits.join('');
    if (code.length !== 6) {
      setAuthError('Please enter all 6 digits.');
      return;
    }

    setIsAuthLoading(true);
    setAuthError(null);

    try {
      const res = await invoke<SessionState>('verify_access_code', {
        email: emailInput.trim(),
        code,
      });
      try {
        sessionStorage.setItem('gps_session_hint', JSON.stringify(res));
      } catch {
        // ignore
      }
      setSession(res);
    } catch (err: unknown) {
      setAuthError(typeof err === 'string' ? err : 'Invalid verification code.');
    } finally {
      setIsAuthLoading(false);
    }
  };

  const handleLogout = async () => {
    try {
      sessionStorage.removeItem('gps_session_hint');
    } catch {
      // ignore
    }
    try {
      await invoke('logout_user');
      setSession({
        authenticated: false,
        email: '',
        user_name: '',
        login_timestamp: 0,
      });
      setAuthStep('email');
      setEmailInput('');
      setOtpDigits(['', '', '', '', '', '']);
    } catch (e) {
      console.warn(e);
    }
  };

  const totalBundleMb = apps.reduce((sum, a) => sum + a.sizeMb, 0).toFixed(2);

  const advanceProgress = (target: number) => {
    setOverallProgress((prev) => Math.max(prev, Math.min(100, Math.round(target))));
  };

  const allAlreadyInstalled = apps.every(
    (a) => a.status === 'already_installed' || a.status === 'completed'
  );
  const hasFailures = apps.some((a) => a.status === 'error' || a.status === 'permission_denied');

  const handleInstallAll = async (mode: 'missing' | 'retry_failed' | 'reinstall_all' = 'missing') => {
    if (!agreedToLicense || isInstalling || !permissionOk) return;

    const targetApps =
      mode === 'retry_failed'
        ? apps.filter((a) => a.status === 'error' || a.status === 'permission_denied')
        : mode === 'reinstall_all'
          ? apps
          : apps.filter((a) => a.status !== 'already_installed' && a.status !== 'completed');

    if (targetApps.length === 0) {
      setInstallComplete(true);
      setOverallProgress(100);
      return;
    }

    setIsInstalling(true);
    setInstallComplete(false);
    if (mode === 'reinstall_all') {
      setOverallProgress(4);
      setApps((prev) => prev.map((a) => ({ ...a, status: 'idle', errorMsg: undefined })));
    } else if (mode === 'missing') {
      setOverallProgress(4);
    }
    setInstallMessage('Preparing silent background installers...');

    try {
      const baseProgress = mode === 'retry_failed' ? overallProgress : 4;
      const stepWeight = (96 - baseProgress) / targetApps.length;

      for (let i = 0; i < targetApps.length; i++) {
        const app = targetApps[i];
        const stepStart = baseProgress + i * stepWeight;
        const stepEnd = baseProgress + (i + 1) * stepWeight;

        setInstallMessage(`Installing ${app.name} (${i + 1}/${targetApps.length}) silently in the background...`);
        setApps((prev) =>
          prev.map((a) => (a.id === app.id ? { ...a, status: 'installing', errorMsg: undefined } : a))
        );

        // Smoothly advance forward during active installer execution without exceeding stepEnd
        const creepTimer = window.setInterval(() => {
          setOverallProgress((prev) => {
            const cap = Math.floor(stepEnd - 2);
            if (prev < cap) return prev + 1;
            return prev;
          });
        }, 220);

        let installed = false;
        let isPermDenied = false;
        let lastErr = '';

        try {
          for (let attempt = 1; attempt <= 2; attempt++) {
            try {
              if (attempt === 2) {
                setInstallMessage(`${app.name} hit a temporary issue — retrying once (2/2)...`);
                setApps((prev) =>
                  prev.map((a) => (a.id === app.id ? { ...a, status: 'retrying' } : a))
                );
                await new Promise((r) => setTimeout(r, 600));
              }
              await invoke('install_single_app', { appId: app.id });
              installed = true;
              break;
            } catch (err) {
              lastErr = typeof err === 'string' ? err : err instanceof Error ? err.message : 'Installation failed';
              console.error(`Attempt ${attempt} failed for ${app.name}:`, err);
              if (lastErr.startsWith('PERMISSION_REQUIRED:')) {
                isPermDenied = true;
                lastErr = lastErr.replace(/^PERMISSION_REQUIRED:\s*/, '');
                setPermissionError(lastErr);
                break;
              }
            }
          }
        } finally {
          window.clearInterval(creepTimer);
        }

        if (installed) {
          setApps((prev) =>
            prev.map((a) => (a.id === app.id ? { ...a, status: 'completed', errorMsg: undefined } : a))
          );
        } else if (isPermDenied) {
          setApps((prev) =>
            prev.map((a) => (a.id === app.id ? { ...a, status: 'permission_denied', errorMsg: lastErr } : a))
          );
        } else {
          setApps((prev) =>
            prev.map((a) => (a.id === app.id ? { ...a, status: 'error', errorMsg: lastErr } : a))
          );
        }

        advanceProgress(Math.max(stepStart + 1, stepEnd));
      }

      advanceProgress(100);
      setInstallComplete(true);
    } finally {
      setIsInstalling(false);
      setInstallMessage('');
    }
  };

  const openLink = async (url: string) => {
    try {
      await invoke('open_external_url', { url });
    } catch {
      window.open(url, '_blank');
    }
  };

  const handleClose = async () => {
    try {
      const win = getCurrentWebviewWindow();
      await win.close();
    } catch (e) {
      console.warn(e);
    }
  };

  const isAuthenticated = session?.authenticated;

  if (session === null) {
    return (
      <div className="w-[780px] h-[540px] flex items-center justify-center border border-neutral-300 dark:border-neutral-800 bg-white dark:bg-[#09090b] text-neutral-500 shadow-2xl select-none">
        <Loader2 size={20} className="animate-spin text-amber-500" />
      </div>
    );
  }

  if (!isAuthenticated) {
    return (
      <div className="w-[780px] h-[540px] flex flex-col justify-between overflow-hidden border border-neutral-300 dark:border-neutral-800 bg-white dark:bg-[#09090b] text-neutral-900 dark:text-neutral-100 shadow-2xl select-none">
        {/* Top Window Bar (Fixed Center) */}
        <div className="h-11 px-4 flex items-center justify-between border-b border-neutral-200/70 dark:border-neutral-800/80 shrink-0">
          <div className="flex items-center gap-2.5">
            <img src="/logo.png" alt="GP" className="w-6 h-6 rounded-md shadow-xs shrink-0" />
            <span className="font-semibold text-xs tracking-tight text-neutral-900 dark:text-white">
              Gaurav&apos;s PC Suite
            </span>
          </div>

          <div className="flex items-center gap-1">
            <button
              onClick={toggleTheme}
              className="w-7 h-7 rounded flex items-center justify-center text-neutral-500 hover:text-neutral-900 dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors cursor-pointer"
              title={isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
            >
              {isDark ? <Sun size={13} className="text-amber-400" /> : <Moon size={13} />}
            </button>
            <button
              onClick={handleClose}
              className="w-7 h-7 rounded flex items-center justify-center text-neutral-500 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors cursor-pointer"
              title="Close"
            >
              <X size={13} />
            </button>
          </div>
        </div>

        {/* Centered Single-Page Auth Content */}
        <div className="relative flex-1 flex flex-col justify-center items-center px-6 text-center overflow-hidden bg-neutral-50/50 dark:bg-[#09090b]">
          {/* Subtle Dot Grid & Warm Ambient Glow */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-[radial-gradient(#d4d4d8_1px,transparent_1px)] dark:bg-[radial-gradient(#27272a_1px,transparent_1px)] [background-size:20px_20px] opacity-60"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute w-[360px] h-[220px] rounded-full bg-amber-500/10 dark:bg-amber-500/15 blur-3xl"
          />

          <div className="relative z-10 w-full max-w-[360px] flex flex-col items-center">
            <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-amber-500/15 to-orange-500/10 border border-amber-500/30 flex items-center justify-center text-amber-600 dark:text-amber-400 mb-3 shadow-xs">
              {authStep === 'email' ? <Mail size={20} /> : <KeyRound size={20} />}
            </div>

            <h2 className="text-[17px] font-bold text-neutral-900 dark:text-white tracking-tight mb-1">
              {authStep === 'email' ? 'Personal Suite Access' : 'Enter 6-Digit Access Code'}
            </h2>

            <p className="text-xs text-neutral-500 dark:text-neutral-400 max-w-[330px] mb-4 leading-relaxed">
              {authStep === 'email' ? (
                'Enter your email to receive a single-use verification code and unlock the installer.'
              ) : (
                <>
                  Code sent to <span className="font-medium text-neutral-800 dark:text-neutral-200">{emailInput}</span>
                  <span className="block text-[11px] text-neutral-400 dark:text-neutral-500 mt-1">
                    From <span className="font-medium text-neutral-600 dark:text-neutral-300">hello@gauravpatil.site</span> · Check Spam if missing
                  </span>
                </>
              )}
            </p>

            {authError && (
              <div className="w-full mb-3 px-3 py-2 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 flex items-center gap-2 text-xs text-red-600 dark:text-red-400 text-left">
                <AlertCircle size={13} className="shrink-0" />
                <span>{authError}</span>
              </div>
            )}

            {authStep === 'email' ? (
              <form onSubmit={handleSendOtp} noValidate className="w-full flex flex-col gap-2.5">
                <div className="relative">
                  <Mail
                    size={14}
                    className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-neutral-400"
                  />
                  <input
                    ref={emailInputRef}
                    type="email"
                    autoComplete="email"
                    spellCheck={false}
                    value={emailInput}
                    onChange={(e) => {
                      setEmailInput(e.target.value);
                      if (authError) setAuthError(null);
                    }}
                    placeholder="you@example.com"
                    className={`w-full pl-9 pr-3.5 py-2.5 rounded-lg border bg-white dark:bg-neutral-950 text-neutral-900 dark:text-white text-[13.5px] font-medium tracking-[-0.01em] text-left caret-amber-500 placeholder:font-normal placeholder:text-neutral-400 shadow-[0_1px_2px_rgba(0,0,0,0.03)] focus:outline-none focus:ring-4 transition-all duration-150 ${
                      authError
                        ? 'border-red-400 dark:border-red-500/80 focus:border-red-500 focus:ring-red-500/15'
                        : 'border-neutral-300/90 dark:border-neutral-700 focus:border-amber-500 focus:ring-amber-500/12'
                    }`}
                    autoFocus
                  />
                </div>

                <button
                  type="submit"
                  disabled={isAuthLoading}
                  className="w-full py-2.5 rounded-lg bg-neutral-950 dark:bg-amber-500 text-white dark:text-black font-semibold text-[13px] tracking-[-0.01em] hover:bg-neutral-800 dark:hover:bg-amber-400 active:scale-[0.99] transition-all flex items-center justify-center gap-1.5 shadow-sm cursor-pointer"
                >
                  {isAuthLoading ? (
                    <>
                      <Loader2 size={13} className="animate-spin" />
                      <span>Sending Code...</span>
                    </>
                  ) : (
                    <>
                      <span>Send Access Code</span>
                      <ArrowRight size={13} />
                    </>
                  )}
                </button>
              </form>
            ) : (
            <div className="w-full max-w-[340px] flex flex-col gap-3.5">
              <div className="flex justify-center gap-2">
                {otpDigits.map((digit, idx) => (
                  <input
                    key={idx}
                    ref={(el) => {
                      otpInputRefs.current[idx] = el;
                    }}
                    type="text"
                    inputMode="numeric"
                    maxLength={1}
                    value={digit}
                    onChange={(e) => handleOtpChange(idx, e.target.value)}
                    onKeyDown={(e) => handleOtpKeyDown(idx, e)}
                    onPaste={handleOtpPaste}
                    className={`w-11 h-12 rounded-lg border bg-white dark:bg-neutral-900 text-center text-lg font-mono font-bold transition-all focus:outline-none focus:ring-2 focus:ring-amber-500/20 ${
                      digit
                        ? 'border-amber-500/80 text-amber-600 dark:text-amber-400'
                        : 'border-neutral-300 dark:border-neutral-700 text-neutral-900 dark:text-white focus:border-amber-500'
                    }`}
                  />
                ))}
              </div>

              <button
                onClick={() => submitOtpVerification()}
                disabled={isAuthLoading || otpDigits.some((d) => d === '')}
                className={`w-full py-2.5 rounded-lg font-semibold text-xs transition-all flex items-center justify-center gap-1.5 shadow-sm cursor-pointer ${
                  isAuthLoading || otpDigits.some((d) => d === '')
                    ? 'bg-neutral-200 dark:bg-neutral-800 text-neutral-400 dark:text-neutral-500 cursor-not-allowed'
                    : 'bg-black dark:bg-amber-500 text-white dark:text-black hover:bg-neutral-800 dark:hover:bg-amber-400 active:scale-[0.99]'
                }`}
              >
                {isAuthLoading ? (
                  <>
                    <Loader2 size={13} className="animate-spin" />
                    <span>Verifying...</span>
                  </>
                ) : (
                  <>
                    <Sparkles size={13} />
                    <span>Verify &amp; Unlock Suite</span>
                  </>
                )}
              </button>

              <div className="flex items-center justify-between text-[11px] text-neutral-500 dark:text-neutral-400 pt-0.5">
                <button
                  type="button"
                  onClick={() => {
                    setAuthStep('email');
                    setAuthError(null);
                    setShowOtpHelp(false);
                    setOtpDigits(['', '', '', '', '', '']);
                    setTimeout(() => emailInputRef.current?.focus(), 50);
                  }}
                  className="hover:text-neutral-900 dark:hover:text-white hover:underline cursor-pointer transition-colors"
                >
                  Change Email
                </button>
                <a
                  href="#otp-help"
                  onClick={(e) => {
                    e.preventDefault();
                    setShowOtpHelp((prev) => !prev);
                  }}
                  className="text-neutral-500 dark:text-neutral-400 hover:text-amber-600 dark:hover:text-amber-400 hover:underline cursor-pointer transition-colors"
                >
                  Didn&apos;t receive it?
                </a>
                <button
                  type="button"
                  disabled={countdown > 0 || isAuthLoading}
                  onClick={() => handleSendOtp()}
                  className={
                    countdown > 0
                      ? 'text-neutral-400 dark:text-neutral-500 cursor-default'
                      : 'text-amber-600 dark:text-amber-400 hover:underline cursor-pointer font-medium'
                  }
                >
                  {countdown > 0
                    ? `Resend in ${Math.floor(countdown / 60)}:${String(countdown % 60).padStart(2, '0')}`
                    : 'Resend Code'}
                </button>
              </div>

              {showOtpHelp && (
                <div className="rounded-lg border border-amber-200/80 dark:border-amber-900/50 bg-amber-50/70 dark:bg-amber-950/20 px-3.5 py-2.5 text-left text-[11px] text-neutral-600 dark:text-neutral-300 space-y-1.5">
                  <p className="leading-relaxed">
                    Check your <span className="font-semibold">Spam / Junk</span> folder for an email from{' '}
                    <span className="font-semibold text-neutral-800 dark:text-neutral-100">hello@gauravpatil.site</span>, or use{' '}
                    <span className="font-semibold">Change Email</span> if you entered a typo.
                  </p>
                  <p className="leading-relaxed">
                    Still not getting it? Reach out via the{' '}
                    <a
                      href="https://contact.services.gauravpatil.site"
                      onClick={(e) => {
                        e.preventDefault();
                        openLink('https://contact.services.gauravpatil.site');
                      }}
                      className="font-semibold text-amber-700 dark:text-amber-400 hover:underline"
                    >
                      Contact Page
                    </a>
                    {' '}or email{' '}
                    <span className="font-semibold text-neutral-800 dark:text-neutral-100">
                      hello@gauravpatil.site
                    </span>{' '}
                    for an immediate response.
                  </p>
                </div>
              )}
            </div>
          )}

            <div className="w-full mt-4 pt-3 border-t border-neutral-200/70 dark:border-neutral-800/80 flex items-center justify-center gap-3 text-[10.5px] text-neutral-400 dark:text-neutral-500">
              <span>Encrypted OTP</span>
              <span>·</span>
              <span>Silent Setup</span>
              <span>·</span>
              <span>Auto-Updated</span>
            </div>
          </div>
        </div>

        {/* Full-Width Ecosystem Footer */}
        <footer className="h-11 px-5 border-t border-neutral-200/80 dark:border-neutral-800/80 bg-neutral-50/70 dark:bg-neutral-900/50 backdrop-blur-sm flex items-center justify-between text-[11.5px] shrink-0">
          <div className="flex items-center gap-2 shrink-0">
            <span className="font-semibold text-neutral-700 dark:text-neutral-200 tracking-tight">
              Gaurav Patil
            </span>
            <span className="text-neutral-300 dark:text-neutral-700">·</span>
            <span className="text-[11px] font-medium text-neutral-400 dark:text-neutral-500">
              v0.0.1
            </span>
          </div>
          <nav aria-label="Ecosystem links" className="flex items-center gap-1">
            {[
              { label: 'Portfolio', url: 'https://gauravpatil.site' },
              { label: 'Apps', url: 'https://apps.gauravpatil.site' },
              { label: 'Services', url: 'https://services.gauravpatil.site' },
              { label: 'Resume', url: 'https://resume.services.gauravpatil.site' },
              { label: 'Privacy', url: 'https://gauravpatil.site/privacy' },
              { label: 'Contact', url: 'https://contact.services.gauravpatil.site' },
              { label: 'GitHub', url: 'https://github.com/AspiringWebGaurav' },
            ].map((item) => (
              <a
                key={item.label}
                href={item.url}
                onClick={(e) => {
                  e.preventDefault();
                  openLink(item.url);
                }}
                className="group inline-flex items-center gap-1 px-2 py-1 rounded-md font-medium text-neutral-500 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-neutral-100 hover:bg-neutral-200/60 dark:hover:bg-neutral-800/70 transition-all duration-150 whitespace-nowrap"
              >
                <span>{item.label}</span>
                <ExternalLink
                  size={10}
                  className="opacity-0 -ml-0.5 group-hover:opacity-70 group-hover:ml-0 transition-all duration-150"
                />
              </a>
            ))}
          </nav>
        </footer>
      </div>
    );
  }

  return (
    <div className="relative w-[780px] h-[540px] flex flex-col justify-between overflow-hidden border border-neutral-300 dark:border-neutral-800 bg-white dark:bg-[#09090b] text-neutral-900 dark:text-neutral-100 shadow-2xl select-none">
      {/* Top Window Bar (Fixed Center) */}
      <div className="h-11 px-4 flex items-center justify-between border-b border-neutral-200/70 dark:border-neutral-800/80 shrink-0">
        <div className="flex items-center gap-2.5">
          <img src="/logo.png" alt="GP" className="w-6 h-6 rounded-md shadow-xs shrink-0" />
          <span className="font-semibold text-xs tracking-tight text-neutral-900 dark:text-white">
            Gaurav&apos;s PC Suite
          </span>
          <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-emerald-500/10 border border-emerald-500/20 text-[10px] font-mono font-medium text-emerald-600 dark:text-emerald-400">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
            SUITE UNLOCKED
          </span>
        </div>

        <div className="flex items-center gap-1">
          <button
            onClick={handleLogout}
            disabled={isInstalling}
            className={`h-7 px-2.5 rounded flex items-center gap-1.5 text-[11px] font-medium transition-colors ${
              isInstalling
                ? 'text-neutral-300 dark:text-neutral-600 cursor-not-allowed'
                : 'text-neutral-500 hover:text-red-600 dark:hover:text-red-400 hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer'
            }`}
            title={isInstalling ? 'Cannot sign out while installing' : 'Sign out'}
          >
            <LogOut size={12} />
            <span>Sign out</span>
          </button>
          <button
            onClick={toggleTheme}
            className="w-7 h-7 rounded flex items-center justify-center text-neutral-500 hover:text-neutral-900 dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors cursor-pointer"
            title={isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
          >
            {isDark ? <Sun size={13} className="text-amber-400" /> : <Moon size={13} />}
          </button>
          <button
            onClick={handleClose}
            className="w-7 h-7 rounded flex items-center justify-center text-neutral-500 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors cursor-pointer"
            title="Close"
          >
            <X size={13} />
          </button>
        </div>
      </div>

      {/* Centered Single-Page Suite Installer Content */}
      <div className="flex-1 w-full max-w-[660px] mx-auto px-6 py-3 overflow-y-auto flex flex-col justify-center gap-3.5">
        <div className="flex flex-col gap-2">
          {/* Header subtitle */}
          <div className="flex items-center justify-between text-xs pb-1.5 border-b border-neutral-200/80 dark:border-neutral-800/80">
            <div className="flex items-center gap-2.5">
              <span className="font-semibold text-neutral-900 dark:text-white tracking-tight">
                Base Applications Deployment
              </span>
              <span className="text-[11px] font-mono text-neutral-400 dark:text-neutral-500">
                {apps.length} Apps · {totalBundleMb} MB
              </span>
              {licenseAcceptedPermanently && (
                <button
                  type="button"
                  onClick={() => setShowLicenseModal(true)}
                  className="text-[10.5px] text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200 hover:underline cursor-pointer transition-colors"
                >
                  Terms
                </button>
              )}
            </div>
          </div>

          {/* Permission Warning Banner */}
          {permissionError && (
            <div className="px-3 py-2 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 flex items-center justify-between gap-2 text-[11px] text-amber-800 dark:text-amber-300">
              <div className="flex items-center gap-2 min-w-0">
                <AlertCircle size={13} className="shrink-0 text-amber-600 dark:text-amber-400" />
                <span className="truncate" title={permissionError}>
                  {permissionError}
                </span>
              </div>
              <button
                type="button"
                onClick={refreshLifecycle}
                disabled={isInstalling}
                className="shrink-0 px-2 py-0.5 rounded bg-amber-600/15 hover:bg-amber-600/25 font-semibold text-amber-800 dark:text-amber-200 transition-colors cursor-pointer"
              >
                Re-check
              </button>
            </div>
          )}

          {/* 6 App Cards */}
          <div className="flex flex-col gap-1.5">
            {apps.map((app) => {
              const isAlreadyInstalled = app.status === 'already_installed';
              const isInstalled = app.status === 'completed';
              const isWorking = app.status === 'installing' || app.status === 'retrying';
              const isRetrying = app.status === 'retrying';
              const isPermDenied = app.status === 'permission_denied';
              const isError = app.status === 'error' || isPermDenied;

              return (
                <div
                  key={app.id}
                  className="flex items-center justify-between px-3 py-2 rounded-lg border border-neutral-200/90 dark:border-neutral-800 bg-neutral-50/60 dark:bg-white/[0.025] transition-colors"
                >
                  <div className="flex items-center gap-3">
                    <div className="w-7 h-7 rounded-md bg-neutral-100 dark:bg-neutral-800/90 border border-neutral-200/70 dark:border-neutral-700/60 flex items-center justify-center shrink-0">
                      <img
                        src={app.logo}
                        alt={app.name}
                        className="w-5 h-5 object-contain rounded"
                      />
                    </div>

                    <div className="flex flex-col text-left">
                      <span className="text-xs font-semibold text-neutral-900 dark:text-white leading-tight">
                        {app.name}
                      </span>
                      <span
                        className={`text-[11px] leading-tight ${
                          isError && app.errorMsg
                            ? 'text-red-500 dark:text-red-400 truncate max-w-[330px]'
                            : 'text-neutral-500 dark:text-neutral-400'
                        }`}
                        title={isError && app.errorMsg ? app.errorMsg : app.desc}
                      >
                        {isError && app.errorMsg ? app.errorMsg : app.desc}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2.5">
                    <a
                      href={app.url}
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        openLink(app.url);
                      }}
                      title={`Open ${app.name} download page`}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10.5px] font-medium text-neutral-500 dark:text-neutral-400 hover:text-amber-600 dark:hover:text-amber-400 hover:bg-neutral-200/60 dark:hover:bg-neutral-800/70 transition-colors"
                    >
                      <span>Download Page</span>
                      <ExternalLink size={10} />
                    </a>
                    <span className="text-[10.5px] font-mono text-neutral-400 w-[56px] text-right">
                      {app.size}
                    </span>
                    {isWorking && (
                      <span className="inline-flex items-center gap-1 text-[10px] font-medium text-amber-600 dark:text-amber-400">
                        <Loader2 size={12} className="animate-spin" />
                        {isRetrying && <span>Retrying</span>}
                      </span>
                    )}
                    {isAlreadyInstalled && (
                      <span className="text-[10px] text-sky-600 dark:text-sky-400 font-medium px-1.5 py-0.5 rounded bg-sky-50 dark:bg-sky-500/10 border border-sky-200 dark:border-sky-500/20">
                        Already Installed
                      </span>
                    )}
                    {isInstalled && (
                      <span className="text-[10px] text-emerald-600 dark:text-emerald-400 font-medium px-1.5 py-0.5 rounded bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/20">
                        Installed
                      </span>
                    )}
                    {isPermDenied && (
                      <span
                        title={app.errorMsg || 'Permission denied'}
                        className="text-[10px] text-amber-700 dark:text-amber-300 font-medium px-1.5 py-0.5 rounded bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/20"
                      >
                        Permission Needed
                      </span>
                    )}
                    {app.status === 'error' && (
                      <span
                        title={app.errorMsg || 'Installation failed after retry'}
                        className="text-[10px] text-red-600 dark:text-red-400 font-medium px-1.5 py-0.5 rounded bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/20"
                      >
                        Failed
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Bottom Actions Area */}
        <div className="flex flex-col gap-2 pt-2.5 border-t border-neutral-200/80 dark:border-neutral-800/80">
          {/* Progress Bar & Friendly Status */}
          {(isInstalling || installComplete) && (
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-medium text-neutral-700 dark:text-neutral-200">
                  {installComplete
                    ? hasFailures
                      ? `Installed ${apps.filter((a) => a.status === 'completed' || a.status === 'already_installed').length}/${apps.length} apps — ${apps.filter((a) => a.status === 'error' || a.status === 'permission_denied').length} need attention.`
                      : `All ${apps.length} apps installed! Check your Windows system tray or Start menu.`
                    : installMessage || 'Installing suite silently in the background...'}
                </span>
                <span
                  className={`font-mono font-semibold ${
                    installComplete && !hasFailures
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-amber-600 dark:text-amber-400'
                  }`}
                >
                  {overallProgress}%
                </span>
              </div>
              <div className="relative w-full h-2 bg-neutral-200/90 dark:bg-neutral-800 rounded-full overflow-hidden">
                <div
                  className={`relative h-full rounded-full transition-all duration-300 ease-out overflow-hidden ${
                    installComplete && !hasFailures
                      ? 'bg-emerald-500'
                      : 'bg-gradient-to-r from-amber-500 via-amber-400 to-emerald-500'
                  }`}
                  style={{ width: `${overallProgress}%` }}
                >
                  {isInstalling && (
                    <div className="absolute inset-0 w-1/2 bg-gradient-to-r from-transparent via-white/40 to-transparent animate-progress-shimmer" />
                  )}
                </div>
              </div>
            </div>
          )}

          {/* License Checkbox (shown only until accepted once) */}
          {!licenseAcceptedPermanently && (
            <div className="flex items-center justify-between text-xs">
              <label className="flex items-center gap-2 cursor-pointer text-neutral-700 dark:text-neutral-300">
                <input
                  type="checkbox"
                  checked={agreedToLicense}
                  disabled={isInstalling || installComplete}
                  onChange={(e) => {
                    if (e.target.checked) {
                      acceptLicensePermanently();
                    } else {
                      setAgreedToLicense(false);
                    }
                  }}
                  className="accent-neutral-900 dark:accent-amber-500 rounded cursor-pointer"
                />
                <span className="text-[11px]">I accept the License Agreement</span>
              </label>
              <button
                type="button"
                onClick={() => setShowLicenseModal(true)}
                className="text-[11px] text-neutral-500 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white hover:underline cursor-pointer"
              >
                Read License
              </button>
            </div>
          )}

          {/* Action Button */}
          <div>
            {installComplete ? (
              hasFailures ? (
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => handleInstallAll('retry_failed')}
                    className="flex-1 py-2.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-black font-semibold text-[13px] transition-colors flex items-center justify-center gap-1.5 shadow-sm cursor-pointer"
                  >
                    <Sparkles size={14} />
                    <span>
                      Retry Failed ({apps.filter((a) => a.status === 'error' || a.status === 'permission_denied').length})
                    </span>
                  </button>
                  <button
                    onClick={handleClose}
                    className="px-5 py-2.5 rounded-lg border border-neutral-300 dark:border-neutral-700 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800 font-medium text-[13px] transition-colors cursor-pointer"
                  >
                    Close
                  </button>
                </div>
              ) : (
                <button
                  onClick={handleClose}
                  className="w-full py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-medium text-[13px] transition-colors flex items-center justify-center gap-1.5 shadow-sm cursor-pointer"
                >
                  <CheckCircle2 size={14} />
                  <span>Done • Close Suite</span>
                </button>
              )
            ) : allAlreadyInstalled && !isInstalling ? (
              <div className="flex items-center gap-2">
                <button
                  onClick={handleClose}
                  className="flex-1 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-medium text-[13px] transition-colors flex items-center justify-center gap-1.5 shadow-sm cursor-pointer"
                >
                  <CheckCircle2 size={14} />
                  <span>All 6 Apps Installed • Close</span>
                </button>
                <button
                  onClick={() => setInstallConfirmMode('reinstall_all')}
                  disabled={!agreedToLicense || !permissionOk}
                  className="px-4 py-2.5 rounded-lg border border-neutral-300 dark:border-neutral-700 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800 font-medium text-[13px] transition-colors cursor-pointer"
                >
                  Reinstall All
                </button>
              </div>
            ) : (
              <button
                onClick={() => setInstallConfirmMode('missing')}
                disabled={!agreedToLicense || isInstalling || !permissionOk}
                className={`w-full py-2.5 rounded-lg font-semibold text-[13px] tracking-[-0.01em] transition-all flex items-center justify-center gap-1.5 shadow-sm cursor-pointer ${
                  !agreedToLicense || isInstalling || !permissionOk
                    ? 'bg-neutral-200 dark:bg-neutral-800 text-neutral-400 dark:text-neutral-500 cursor-not-allowed'
                    : 'bg-black dark:bg-amber-500 text-white dark:text-black hover:bg-neutral-800 dark:hover:bg-amber-400 active:scale-[0.99]'
                }`}
              >
                {isInstalling ? (
                  <>
                    <Loader2 size={13} className="animate-spin" />
                    <span>Installing...</span>
                  </>
                ) : (
                  <>
                    <Sparkles size={13} />
                    <span>Install</span>
                  </>
                )}
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Full-Width Ecosystem Footer */}
      <footer className="h-11 px-5 border-t border-neutral-200/80 dark:border-neutral-800/80 bg-neutral-50/70 dark:bg-neutral-900/50 backdrop-blur-sm flex items-center justify-between text-[11.5px] shrink-0">
        <div className="flex items-center gap-2 shrink-0">
          <span className="font-semibold text-neutral-700 dark:text-neutral-200 tracking-tight">
            Gaurav Patil
          </span>
          <span className="text-neutral-300 dark:text-neutral-700">·</span>
          <span className="text-[11px] font-medium text-neutral-400 dark:text-neutral-500">
            v0.0.1
          </span>
        </div>
        <nav aria-label="Ecosystem links" className="flex items-center gap-1">
          {[
            { label: 'Portfolio', url: 'https://gauravpatil.site' },
            { label: 'Apps', url: 'https://apps.gauravpatil.site' },
            { label: 'Services', url: 'https://services.gauravpatil.site' },
            { label: 'Resume', url: 'https://resume.services.gauravpatil.site' },
            { label: 'Privacy', url: 'https://gauravpatil.site/privacy' },
            { label: 'Contact', url: 'https://contact.services.gauravpatil.site' },
            { label: 'GitHub', url: 'https://github.com/AspiringWebGaurav' },
          ].map((item) => (
            <a
              key={item.label}
              href={item.url}
              onClick={(e) => {
                e.preventDefault();
                openLink(item.url);
              }}
              className="group inline-flex items-center gap-1 px-2 py-1 rounded-md font-medium text-neutral-500 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-neutral-100 hover:bg-neutral-200/60 dark:hover:bg-neutral-800/70 transition-all duration-150 whitespace-nowrap"
            >
              <span>{item.label}</span>
              <ExternalLink
                size={10}
                className="opacity-0 -ml-0.5 group-hover:opacity-70 group-hover:ml-0 transition-all duration-150"
              />
            </a>
          ))}
        </nav>
      </footer>

      {/* License Modal (Formal 2-3 Page EULA & Security Policy) */}
      {showLicenseModal && (
        <div className="absolute inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-5">
          <div className="w-[620px] max-h-[460px] bg-white dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 rounded-xl p-5 flex flex-col gap-3 shadow-2xl text-left">
            <div className="flex items-center justify-between border-b border-neutral-200 dark:border-neutral-800 pb-3 shrink-0">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-amber-500/10 border border-amber-500/25 flex items-center justify-center text-amber-600 dark:text-amber-400">
                  <Shield size={15} />
                </div>
                <div className="flex flex-col">
                  <span className="text-neutral-900 dark:text-white font-semibold text-xs tracking-tight">
                    End-User License Agreement &amp; Legal Terms
                  </span>
                  <span className="text-[10.5px] text-neutral-500 dark:text-neutral-400">
                    Gaurav&apos;s PC Suite (v0.0.1) · Gaurav Patil Software Ecosystem
                  </span>
                </div>
              </div>
              <button
                onClick={() => setShowLicenseModal(false)}
                className="w-7 h-7 rounded-md flex items-center justify-center text-neutral-400 hover:text-neutral-900 dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors cursor-pointer"
              >
                <X size={14} />
              </button>
            </div>

            <div className="text-[11.5px] text-neutral-600 dark:text-neutral-300 space-y-3.5 overflow-y-auto pr-2 max-h-[300px] leading-relaxed select-text">
              <p className="text-[11px] text-neutral-500 dark:text-neutral-400 italic">
                Please read this End-User License Agreement (&ldquo;Agreement&rdquo;) carefully before installing,
                unlocking, or using Gaurav&apos;s PC Suite or any bundled desktop application. By authenticating or
                clicking &ldquo;I accept the License Agreement,&rdquo; you agree to be bound by the terms below.
              </p>

              <section className="space-y-1">
                <h4 className="font-semibold text-neutral-900 dark:text-white text-[11.5px]">
                  1. Grant of Personal License &amp; Scope
                </h4>
                <p>
                  Subject to your compliance with this Agreement, Gaurav Patil (&ldquo;Licensor&rdquo;) grants you a
                  limited, non-exclusive, non-transferable, non-sublicensable, and revocable license to download,
                  install, and execute Gaurav&apos;s PC Suite and its bundled applications—specifically{' '}
                  <strong>ScheduleMe</strong>, <strong>Downex</strong>, <strong>Send2Me</strong>, <strong>GPN</strong>,
                  and <strong>CP</strong> (collectively, the &ldquo;Software&rdquo;)—solely on Windows personal computers
                  owned or directly controlled by you for personal, non-commercial use. You may not sell, rent, lease,
                  bundle, mirror, or commercially redistribute any installer or binary without prior written consent.
                </p>
              </section>

              <section className="space-y-1">
                <h4 className="font-semibold text-neutral-900 dark:text-white text-[11.5px]">
                  2. Intellectual Property &amp; Ownership
                </h4>
                <p>
                  The Software is licensed, not sold. All right, title, and interest in and to the Software—including all
                  source code, compiled executables, auxiliary services, user interfaces, custom icons, cryptographic
                  containers, documentation, and the &ldquo;Gaurav Patil&rdquo; brand marks—remain the exclusive
                  property of the Licensor. No rights are granted by implication or estoppel beyond those expressly
                  stated herein.
                </p>
              </section>

              <section className="space-y-1">
                <h4 className="font-semibold text-neutral-900 dark:text-white text-[11.5px]">
                  3. Restrictions &amp; Prohibited Conduct
                </h4>
                <p>
                  You expressly agree that you shall not, and shall not permit any third party to: (a) reverse engineer,
                  decompile, disassemble, or attempt to derive source code, cryptographic keys, or embedded service
                  credentials from any binary; (b) modify, patch, unpack, or create derivative works of the Software;
                  (c) attach debuggers, memory scanners, API hooks, or DLL injection tools to any Software process; or
                  (d) bypass, spoof, or automate around the email One-Time Password (OTP) access gate.
                </p>
              </section>

              <section className="space-y-1">
                <h4 className="font-semibold text-neutral-900 dark:text-white text-[11.5px]">
                  4. Anti-Tampering Protection &amp; Self-Destruct Enforcement
                </h4>
                <p>
                  To protect application integrity and embedded infrastructure, the Software incorporates runtime
                  integrity verification and anti-tampering safeguards. Any detected binary tampering, digest mismatch,
                  unauthorized debugger attachment, or memory-hooking attempt will automatically trigger protective
                  self-termination, permanent erasure and corruption of local application session data, and a permanent
                  device lockout across the ecosystem.
                </p>
              </section>

              <section className="space-y-1">
                <h4 className="font-semibold text-neutral-900 dark:text-white text-[11.5px]">
                  5. Local-First Privacy &amp; Zero-Telemetry Guarantee
                </h4>
                <p>
                  All bundled desktop utilities are engineered to operate locally on your Windows workstation. The
                  Software does not collect, sell, rent, or transmit your personal files, clipboard contents, keystrokes,
                  browsing history, or behavioral telemetry. During authentication, only the email address you voluntarily
                  provide is used to dispatch a short-lived single-use verification code from{' '}
                  <strong>hello@gauravpatil.site</strong> and verify your session.
                </p>
              </section>

              <section className="space-y-1">
                <h4 className="font-semibold text-neutral-900 dark:text-white text-[11.5px]">
                  6. Automated Updates &amp; Recovery Rollback
                </h4>
                <p>
                  Installed applications may periodically verify and apply signed binary updates silently in the
                  background using atomic file swaps and automated health-check rollbacks to keep your installation
                  secure and stable without interrupting active work.
                </p>
              </section>

              <section className="space-y-1">
                <h4 className="font-semibold text-neutral-900 dark:text-white text-[11.5px]">
                  7. Disclaimer of Warranties (&ldquo;AS IS&rdquo;)
                </h4>
                <p className="uppercase text-[10.5px] tracking-wide text-neutral-500 dark:text-neutral-400">
                  THE SOFTWARE IS PROVIDED &ldquo;AS IS&rdquo; AND &ldquo;AS AVAILABLE,&rdquo; WITH ALL FAULTS AND
                  WITHOUT WARRANTY OF ANY KIND. TO THE MAXIMUM EXTENT PERMITTED BY APPLICABLE LAW, LICENSOR DISCLAIMS
                  ALL WARRANTIES, WHETHER EXPRESS, IMPLIED, OR STATUTORY, INCLUDING IMPLIED WARRANTIES OF
                  MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE, TITLE, AND NON-INFRINGEMENT.
                </p>
              </section>

              <section className="space-y-1">
                <h4 className="font-semibold text-neutral-900 dark:text-white text-[11.5px]">
                  8. Limitation of Liability
                </h4>
                <p className="uppercase text-[10.5px] tracking-wide text-neutral-500 dark:text-neutral-400">
                  IN NO EVENT SHALL LICENSOR BE LIABLE FOR ANY INDIRECT, INCIDENTAL, SPECIAL, CONSEQUENTIAL, OR PUNITIVE
                  DAMAGES, OR ANY LOSS OF DATA, PROFITS, OR SYSTEM AVAILABILITY ARISING OUT OF OR RELATED TO YOUR USE OR
                  INABILITY TO USE THE SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGES.
                </p>
              </section>

              <section className="space-y-1">
                <h4 className="font-semibold text-neutral-900 dark:text-white text-[11.5px]">
                  9. Termination &amp; Official Contact
                </h4>
                <p>
                  This Agreement remains effective until terminated. Your rights terminate automatically without notice if
                  you breach any provision herein, upon which you must cease all use and uninstall the Software. For
                  licensing inquiries or support, contact Gaurav Patil via{' '}
                  <strong>https://gauravpatil.site</strong> or <strong>hello@gauravpatil.site</strong>.
                </p>
              </section>
            </div>

            <div className="pt-3 border-t border-neutral-200 dark:border-neutral-800 flex items-center justify-between shrink-0">
              <span className="text-[10.5px] text-neutral-400 dark:text-neutral-500">
                {licenseAcceptedPermanently ? 'License accepted on this device' : 'Scroll to review all 9 articles'}
              </span>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setShowLicenseModal(false)}
                  className="px-3.5 py-1.5 rounded-md border border-neutral-300 dark:border-neutral-700 text-neutral-700 dark:text-neutral-300 text-xs font-medium hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors cursor-pointer"
                >
                  Close
                </button>
                {!licenseAcceptedPermanently && (
                  <button
                    onClick={acceptLicensePermanently}
                    className="px-4 py-1.5 rounded-md bg-black dark:bg-amber-500 text-white dark:text-black text-xs font-semibold hover:opacity-90 transition-opacity cursor-pointer"
                  >
                    Accept &amp; Agree
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Pre-Install / Reinstall Confirmation Modal */}
      {installConfirmMode && (
        <div className="absolute inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-5">
          <div className="w-[480px] bg-white dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 rounded-xl p-5 flex flex-col gap-3.5 shadow-2xl text-left">
            <div className="flex items-center justify-between border-b border-neutral-200 dark:border-neutral-800 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-amber-500/10 border border-amber-500/25 flex items-center justify-center text-amber-600 dark:text-amber-400">
                  <Sparkles size={15} />
                </div>
                <div className="flex flex-col">
                  <span className="text-neutral-900 dark:text-white font-semibold text-xs tracking-tight">
                    {installConfirmMode === 'reinstall_all'
                      ? "Reinstall All Gaurav's PC Suite Apps"
                      : "Ready to Install Gaurav's PC Suite"}
                  </span>
                  <span className="text-[10.5px] text-neutral-500 dark:text-neutral-400">
                    {apps.length} Applications · {totalBundleMb} MB total
                  </span>
                </div>
              </div>
              <button
                onClick={() => setInstallConfirmMode(null)}
                className="w-7 h-7 rounded-md flex items-center justify-center text-neutral-400 hover:text-neutral-900 dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors cursor-pointer"
              >
                <X size={14} />
              </button>
            </div>

            <div className="text-[11.5px] text-neutral-600 dark:text-neutral-300 space-y-2.5 leading-relaxed">
              <div className="rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50/80 dark:bg-neutral-950/40 p-3 space-y-2">
                {installConfirmMode === 'reinstall_all' ? (
                  <>
                    <p>
                      <strong className="text-neutral-900 dark:text-white">1. Clean In-Place Reinstall:</strong> All{' '}
                      {apps.length} apps (Downex, CP Engine, BLE, ScheduleMe, GPN Notes, and Send2Me) will be
                      reinstalled silently in the background to repair or refresh their binaries while keeping your
                      existing app data safe.
                    </p>
                    <p>
                      <strong className="text-neutral-900 dark:text-white">2. Find Apps in System Tray:</strong> Once
                      reinstallation finishes, check your <strong>Windows system tray</strong> (near the clock) or
                      Start menu to access them anytime.
                    </p>
                    <p>
                      <strong className="text-neutral-900 dark:text-white">3. Automatic Updates Included:</strong> Every
                      app continues updating itself silently in the background—so you never need to worry about manual
                      updates.
                    </p>
                  </>
                ) : (
                  <>
                    <p>
                      <strong className="text-neutral-900 dark:text-white">1. Silent All-in-One Setup:</strong> Missing
                      suite apps will install quietly in the background with zero setup popups (already-installed apps
                      are skipped automatically).
                    </p>
                    <p>
                      <strong className="text-neutral-900 dark:text-white">2. Find Apps in System Tray:</strong> Once
                      installation completes, check your <strong>Windows system tray</strong> (near the clock) or Start
                      menu to access them anytime.
                    </p>
                    <p>
                      <strong className="text-neutral-900 dark:text-white">3. Automatic Updates Included:</strong> All
                      apps automatically update themselves silently in the background—so you don&apos;t need to worry
                      about manual updates later.
                    </p>
                  </>
                )}
              </div>
            </div>

            <div className="pt-2 border-t border-neutral-200 dark:border-neutral-800 flex items-center justify-end gap-2">
              <button
                onClick={() => setInstallConfirmMode(null)}
                className="px-3.5 py-1.5 rounded-md border border-neutral-300 dark:border-neutral-700 text-neutral-700 dark:text-neutral-300 text-xs font-medium hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                onClick={() => {
                  const mode = installConfirmMode;
                  setInstallConfirmMode(null);
                  handleInstallAll(mode);
                }}
                className="px-4 py-1.5 rounded-md bg-black dark:bg-amber-500 text-white dark:text-black text-xs font-semibold hover:opacity-90 transition-opacity inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Sparkles size={12} />
                <span>
                  {installConfirmMode === 'reinstall_all' ? 'Confirm & Reinstall All' : 'Confirm & Install'}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
