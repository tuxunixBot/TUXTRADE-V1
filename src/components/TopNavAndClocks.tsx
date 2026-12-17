import { useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  Activity,
  CandlestickChart,
  ListChecks,
  LogOut,
  ShieldCheck,
} from 'lucide-react';
import type { AppPage } from '../types/trading';
import { GoogleSignInButton } from './GoogleSignInButton';

interface ClockInfo {
  asiaTime: string;
  asiaShort: string;
  asiaOpen: boolean;
  londonTime: string;
  londonShort: string;
  londonOpen: boolean;
  nyTime: string;
  nyShort: string;
  nyOpen: boolean;
}

function getLiveClocks(): ClockInfo {
  const now = new Date();
  const fmt = (tz: string, withSec: boolean) =>
    new Intl.DateTimeFormat('en-GB', {
      timeZone: tz,
      hour: '2-digit',
      minute: '2-digit',
      ...(withSec ? { second: '2-digit' } : {}),
      hour12: false,
    }).format(now);
  const hr = (tz: string) =>
    parseInt(
      new Intl.DateTimeFormat('en-GB', {
        timeZone: tz,
        hour: '2-digit',
        hour12: false,
      }).format(now),
      10
    );
  const weekday = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    weekday: 'short',
  }).format(now);
  const weekend = weekday === 'Sat' || weekday === 'Sun';

  const asiaH = hr('Asia/Tokyo');
  const lonH = hr('Europe/London');
  const nyH = hr('America/New_York');

  return {
    asiaTime: fmt('Asia/Tokyo', true),
    asiaShort: fmt('Asia/Tokyo', false),
    asiaOpen: !weekend && asiaH >= 9 && asiaH < 18,
    londonTime: fmt('Europe/London', true),
    londonShort: fmt('Europe/London', false),
    londonOpen: !weekend && lonH >= 8 && lonH < 17,
    nyTime: fmt('America/New_York', true),
    nyShort: fmt('America/New_York', false),
    nyOpen: !weekend && nyH >= 8 && nyH < 17,
  };
}

interface TopNavAndClocksProps {
  currentPage: AppPage;
  onSelectPage: (p: AppPage) => void;
  showSessions: boolean;
  onToggleSessions: () => void;
  statusText: string;
  user: User | null;
  isSigningIn: boolean;
  onSignIn: () => void;
  onSignOut: () => void;
  onOpenTasks: () => void;
}

const NAV_ITEMS: Array<{
  id: AppPage;
  label: string;
  mobileLabel: string;
  icon: typeof CandlestickChart;
}> = [
  { id: 'terminal', label: 'Terminal', mobileLabel: 'Terminal', icon: CandlestickChart },
  { id: 'vp_zones', label: 'Ai Trade', mobileLabel: 'Ai Trade', icon: Activity },
  { id: 'challenges', label: 'Challenges', mobileLabel: 'Props', icon: ShieldCheck },
];

export function TopNavAndClocks({
  currentPage,
  onSelectPage,
  showSessions,
  onToggleSessions,
  statusText,
  user,
  isSigningIn,
  onSignIn,
  onSignOut,
  onOpenTasks,
}: TopNavAndClocksProps) {
  const [clocks, setClocks] = useState<ClockInfo>(getLiveClocks);

  useEffect(() => {
    const id = setInterval(() => setClocks(getLiveClocks()), 1000);
    return () => clearInterval(id);
  }, []);

  const isOverlap = clocks.londonOpen && clocks.nyOpen;

  return (
    <>
      <header className="md:sticky md:top-0 z-30 bg-[#0b0f18]/95 backdrop-blur-md border-b border-[#2a3547] px-3 sm:px-4 h-13 flex items-center justify-between gap-3 sm:gap-6">
        <button
          type="button"
          onClick={() => onSelectPage('terminal')}
          className="flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <div
            className="w-7 h-7 rounded-lg bg-[#070a11] border border-[#2a3547] grid place-items-center text-[#84ceff]"
            aria-hidden="true"
          >
            <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2">
              <circle cx="12" cy="12" r="8" strokeOpacity="0.45" />
              <path d="M7 14l3.5-4 3 2.5L17 8" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </div>
          <span className="font-display font-extrabold text-[17px] tracking-tight text-slate-100">
            TuxTrade
          </span>
        </button>

        {/* Desktop 3-destination nav */}
        <nav className="hidden md:flex items-center gap-1 bg-[#070a11] p-1 rounded-lg border border-[#1b2434]">
          {NAV_ITEMS.map((item) => {
            const active = currentPage === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectPage(item.id)}
                className={`px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'bg-[#5d94e8] text-[#05080e] font-bold'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onOpenTasks}
            aria-label="Open trading checklists"
            className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 min-h-[36px] rounded-md text-xs font-semibold bg-[#070a11] border border-[#2a3547] text-slate-200 hover:border-[#5d94e8]/70 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <ListChecks className="w-3.5 h-3.5 text-[#84ceff]" />
            <span className="hidden sm:inline">Checklists</span>
          </button>

          {user ? (
            <div className="inline-flex items-center gap-2 pl-2 pr-1.5 py-1 rounded-md bg-[#070a11] border border-[#2a3547]">
              {user.photoURL ? (
                <img
                  src={user.photoURL}
                  alt={user.displayName || 'Trader'}
                  className="w-5 h-5 rounded-full object-cover"
                  referrerPolicy="no-referrer"
                />
              ) : (
                <span className="w-5 h-5 rounded-full bg-[#5d94e8] text-[10px] font-bold text-[#05080e] grid place-items-center">
                  {(user.displayName || 'T').slice(0, 1).toUpperCase()}
                </span>
              )}
              <span className="hidden lg:inline text-xs font-medium text-slate-200 max-w-[100px] truncate">
                {user.displayName?.split(' ')[0] || 'Trader'}
              </span>
              <button
                type="button"
                onClick={onSignOut}
                title="Sign out"
                aria-label="Sign out"
                className="p-1.5 rounded text-slate-400 hover:text-[#e5404a] cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : (
            <GoogleSignInButton
              compact
              onClick={onSignIn}
              disabled={isSigningIn}
            />
          )}
        </div>
      </header>

      {/* Non-sticky Session Clocks Sub-bar */}
      <div className="relative z-10 bg-[#070a11]/95 border-b border-[#1b2434] px-3 sm:px-4 py-1.5 flex items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-3 sm:gap-3.5 text-slate-300 font-mono-num tabular-nums overflow-x-auto no-scrollbar">
          <div className="flex items-center gap-1.5 whitespace-nowrap shrink-0">
            <span className="font-sans font-semibold text-slate-400">Asia</span>
            <span className="text-slate-100 hidden sm:inline">{clocks.asiaTime}</span>
            <span className="text-slate-100 sm:hidden">{clocks.asiaShort}</span>
            <span className={clocks.asiaOpen ? 'text-[#4fdf8f] font-semibold text-[11px]' : 'text-slate-500 text-[11px]'}>
              {clocks.asiaOpen ? 'OPEN' : 'CLS'}
            </span>
          </div>

          <span className="text-slate-700" aria-hidden="true">·</span>

          <div className="flex items-center gap-1.5 whitespace-nowrap shrink-0">
            <span className="font-sans font-semibold text-slate-400">LON</span>
            <span className="text-slate-100 hidden sm:inline">{clocks.londonTime}</span>
            <span className="text-slate-100 sm:hidden">{clocks.londonShort}</span>
            <span className={clocks.londonOpen ? 'text-[#4fdf8f] font-semibold text-[11px]' : 'text-slate-500 text-[11px]'}>
              {clocks.londonOpen ? 'OPEN' : 'CLS'}
            </span>
          </div>

          <span className="text-slate-700" aria-hidden="true">·</span>

          <div className="flex items-center gap-1.5 whitespace-nowrap shrink-0">
            <span className="font-sans font-semibold text-slate-400">NY</span>
            <span className="text-slate-100 hidden sm:inline">{clocks.nyTime}</span>
            <span className="text-slate-100 sm:hidden">{clocks.nyShort}</span>
            <span className={clocks.nyOpen ? 'text-[#4fdf8f] font-semibold text-[11px]' : 'text-slate-500 text-[11px]'}>
              {clocks.nyOpen ? 'OPEN' : 'CLS'}
            </span>
          </div>

          {isOverlap && (
            <span className="text-[#dd9138] font-sans font-semibold whitespace-nowrap shrink-0 hidden sm:inline">
              · London/NY Overlap
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {currentPage === 'terminal' && (
            <button
              type="button"
              onClick={onToggleSessions}
              className="px-2 py-0.5 rounded text-[11px] font-semibold bg-[#0b0f18] border border-[#2a3547] text-slate-200 hover:border-[#5d94e8] whitespace-nowrap cursor-pointer"
            >
              Sess: {showSessions ? 'ON' : 'OFF'}
            </button>
          )}
          <span className="hidden lg:inline text-[#84ceff] font-medium whitespace-nowrap truncate max-w-[230px]">
            {statusText}
          </span>
        </div>
      </div>

      {/* Fixed Bottom Mobile Tab Bar (thumb-zone ergonomic 44px+ hitboxes) */}
      <nav
        aria-label="Mobile primary navigation"
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-[#0b0f18]/95 backdrop-blur-md border-t border-[#2a3547] grid grid-cols-3 items-center pb-safe"
      >
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = currentPage === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectPage(item.id)}
              className={`min-h-[52px] flex flex-col items-center justify-center gap-0.5 px-2 transition-colors cursor-pointer ${
                active ? 'text-[#84ceff]' : 'text-slate-400 active:text-slate-100'
              }`}
            >
              <Icon className="w-[19px] h-[19px]" strokeWidth={active ? 2.4 : 1.8} />
              <span className={`text-[11px] tracking-tight whitespace-nowrap ${active ? 'font-bold' : 'font-medium'}`}>
                {item.mobileLabel}
              </span>
            </button>
          );
        })}
      </nav>
    </>
  );
}
