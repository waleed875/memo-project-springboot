import React, { useState, useEffect } from 'react';
import { Header } from '../Header';
import { api } from '../../services/api';
import './olive-interface.css';

export type ActiveNavView =
  | 'dashboard'
  | 'memos'
  | 'review'
  | 'incomplete'
  | 'reports'
  | 'master'
  | 'analytics'
  | 'admin';

interface AppLayoutProps {
  currentView: ActiveNavView;
  onNavigate: (view: ActiveNavView) => void;
  children: React.ReactNode;
}

export const AppLayout: React.FC<AppLayoutProps> = ({ currentView, onNavigate, children }) => {
  const [systemMode, setSystemMode] = useState<string>('SERVER');
  const [connected, setConnected] = useState<boolean | null>(null);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    api.getSystemMode().then((r) => { if (active) setSystemMode(r.mode); }).catch(() => {});
    api.getHealth(controller.signal).then(r => { if (active) setConnected(r.status === 'ok' || r.status === 'UP'); }).catch(() => { if (active) setConnected(false); });
    return () => { active = false; controller.abort(); };
  }, []);

  return (
    <div className="olive-app-shell app-bg font-sans" dir="rtl">
      {/* Read-Only Banner if applicable */}
      {systemMode === 'LOCAL_READONLY' && (
        <div className="olive-readonly bg-amber-600 text-white text-xs font-semibold py-1.5 px-4 text-center">
          ⚠️ النظام يعمل حالياً في وضع القراءة فقط (Read-Only Mode) — التعديلات وإدخال المذكرات موقوف مؤقتاً.
        </div>
      )}

      {/* Unified Header */}
      <Header
        sidebar
        activeView={currentView}
        onNavigate={(v) => onNavigate(v as ActiveNavView)}
        isConnected={connected === true}
        connectionUnknown={connected === null}
        onRefresh={() => window.location.reload()}
      />

      {/* Main Content Area */}
      <main className="olive-main w-full print:max-w-none print:w-full print:m-0 print:p-0">
        {children}
      </main>

      {/* Footer */}
      <footer className="olive-footer border-t app-border py-3 px-4 text-center text-[11px] app-text-muted app-surface print:hidden">
        نظام المذكرات والتدقيق — الإصدار 2.0.2 ({import.meta.env.VITE_MEMO_BACKEND === 'spring' ? 'Spring Boot & React' : 'ASP.NET Core & React'})
      </footer>
    </div>
  );
};