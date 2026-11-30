import React, { useEffect, useRef, useState } from 'react';
import { Activity, ArrowDownToLine, BellRing, ChartNoAxesCombined, ChevronRight, CircleHelp, Database, FlaskConical, Gauge, Layers, LayoutDashboard, Menu, Moon, ShieldCheck, Sun, X, Zap, type LucideIcon } from 'lucide-react';
import { componentKey, copy } from './i18n';
import { portalBaseUrl, portalFetch, PortalLogout } from './portal-access';
import type { Component, HealthStatus, Language, Section } from './types';

export type DataSource = 'demo' | 'live';
export const portalBase = portalBaseUrl();
const icons: Record<Section, LucideIcon> = { overview: LayoutDashboard, alerts: BellRing, health: Gauge, apps: Layers, models: ChartNoAxesCombined, optimization: Zap, foundation: Database };
const dimensions = ['cost', 'reliability', 'model', 'governance'] as const;

export async function portalRequest<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await portalFetch(new URL(path, portalBase), options);
  const body = await response.json();
  if (!response.ok) throw Object.assign(new Error(body.error || `Request failed (${response.status})`), { status: response.status });
  return body;
}

function currentSection(): Section {
  const url = new URL(window.location.href);
  const anchor = url.hash.slice(1);
  if (anchor === 'sources' || anchor.startsWith('source-')) return 'foundation';
  const requested = url.searchParams.get('view');
  const section = (Object.keys(icons) as Section[]).find(key => key === requested);
  if (section) return section;
  return (Object.keys(icons) as Section[]).find(key => key === anchor) || 'overview';
}

export function useWorkspace() {
  const [language, setLanguage] = useState<Language>(() => localStorage.getItem('ai-portal-language') === 'zh' ? 'zh' : 'en');
  const [section, setSection] = useState<Section>(currentSection);
  const [theme, setTheme] = useState(document.documentElement.dataset.theme || 'light');
  const [menuOpen, setMenuOpen] = useState(false);
  useEffect(() => {
    localStorage.setItem('ai-portal-language', language);
    document.documentElement.lang = language === 'zh' ? 'zh-Hant' : 'en';
  }, [language]);
  useEffect(() => {
    const param = new URLSearchParams(window.location.search).get('scoutTheme');
    if (param === 'light' || param === 'dark') { document.documentElement.dataset.theme = param; setTheme(param); }
    const sync = () => setSection(currentSection());
    window.addEventListener('hashchange', sync);
    window.addEventListener('popstate', sync);
    return () => { window.removeEventListener('hashchange', sync); window.removeEventListener('popstate', sync); };
  }, []);
  useEffect(() => {
    if (!window.location.hash) return;
    const frame = requestAnimationFrame(() => document.getElementById(window.location.hash.slice(1))?.scrollIntoView());
    return () => cancelAnimationFrame(frame);
  }, [section]);
  const navigate = (next: Section) => {
    setSection(next); setMenuOpen(false);
    const url = new URL(window.location.href);
    if (next === 'overview') url.searchParams.delete('view');
    else url.searchParams.set('view', next);
    url.hash = '';
    window.history.replaceState(null, '', url);
    window.scrollTo(0, 0);
  };
  const toggleTheme = () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    setTheme(next); document.documentElement.dataset.theme = next; localStorage.setItem('ai-portal-theme', next);
  };
  return { language, setLanguage, section, navigate, theme, toggleTheme, menuOpen, setMenuOpen };
}

export function WorkspaceShell({ workspace, source, changeSource, children, overlays, notice, headerAction, onPortalLogout, onExport, exportDisabled = false, recommendationCount, subtitle }: {
  workspace: ReturnType<typeof useWorkspace>; source: DataSource; changeSource: (source: DataSource) => void;
  children: React.ReactNode; overlays?: React.ReactNode; notice: string; headerAction?: React.ReactNode;
  onPortalLogout?: () => void; onExport: () => void; exportDisabled?: boolean; recommendationCount?: number; subtitle?: string;
}) {
  const { language, setLanguage, section, navigate, theme, toggleTheme, menuOpen, setMenuOpen } = workspace;
  const t = copy(language);
  const title = section === 'alerts' ? t.alertTitle : section === 'overview' ? t.tagline : section === 'health' ? t.healthTitle : section === 'apps' ? t.appTitle : section === 'models' ? t.modelTitle : section === 'optimization' ? t.recommendationTitle : t.foundationTitle;
  const hint = section === 'alerts' ? t.alertHint : section === 'overview' ? t.subheading : section === 'health' ? t.healthDescription : section === 'apps' ? t.appHint : section === 'models' ? t.modelHint : section === 'optimization' ? t.recommendationHint : t.foundationHint;
  return <div className={`shell ${source === 'live' ? 'live-shell' : ''}`} data-source={source}>
    <aside className={`sidebar ${menuOpen ? 'open' : ''}`}>
      <a href={portalBase.href} className="brand"><span className="brand-icon"><Activity size={24} /></span><div>AI Consumption<span className="brand-subtitle">Control Tower</span><small>by Charles Deng</small></div></a>
      <div className="workspace-chip"><span className="workspace-avatar">AI</span><div>{source === 'demo' ? t.demo : t.live}<small>{t.platform}</small></div></div>
      <p className="nav-caption">{t.workspace}</p>
      <nav aria-label={t.navigation}>{(Object.keys(icons) as Section[]).map(key => {
        const Icon = icons[key];
        return <button key={key} className={`nav-item ${section === key ? 'active' : ''}`} onClick={() => navigate(key)} aria-current={section === key ? 'page' : undefined}><Icon size={19} /><span>{t[key]}</span>{key === 'optimization' && recommendationCount != null && <span className="nav-count">{recommendationCount}</span>}</button>;
      })}</nav>
      <div className="sidebar-bottom"><span className="small-label">{t.footprint}</span><h4>{t.productionReady}</h4><p>{t.footprintHint}</p><div><ShieldCheck size={15} />{source === 'demo' ? t.demoSource : t.live}</div></div>
      <div className="sidebar-footer"><Activity size={15} /><span>AI Usage Intelligence Accelerator</span></div>
    </aside>
    <div className="main-shell">
      <header className="topbar"><div><button className="icon-button mobile-menu" onClick={() => setMenuOpen(!menuOpen)} aria-label={t.menu}><Menu size={20} /></button><span className="breadcrumb">Workspace <ChevronRight size={13} /><strong>{t[section]}</strong></span></div>
        <div className="top-actions">
          <label className="data-source-switch"><span className="sr-only">{t.dataSource}</span><select aria-label={t.dataSource} value={source} onChange={event => changeSource(event.target.value === 'live' ? 'live' : 'demo')}><option value="demo">Demo</option><option value="live">Live · Azure</option></select></label>
          <span className="demo-badge">{source === 'demo' ? <FlaskConical size={13} /> : <ShieldCheck size={13} />}{source === 'demo' ? 'DEMO' : 'LIVE'}</span>
          <button className="language-button" onClick={() => setLanguage(language === 'en' ? 'zh' : 'en')} aria-label={t.language}>{language === 'en' ? '繁中' : 'EN'}</button>
          <button className="icon-button" onClick={toggleTheme} aria-label={t.theme}>{theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}</button>
          {headerAction}<PortalLogout language={language} onLogout={onPortalLogout} />
        </div>
      </header>
      <main>
        <div className="notice"><FlaskConical size={16} /><span>{notice}</span><button onClick={() => navigate('foundation')}><CircleHelp size={16} /><span className="sr-only">{t.foundation}</span></button></div>
        <section className="page-heading"><div><div className="eyebrow"><span />{t.platform}</div><h1>{title}</h1><p>{subtitle || hint}</p></div>{section !== 'alerts' && <button className="export-button" onClick={onExport} disabled={exportDisabled} title={t.exportHint}><ArrowDownToLine size={16} />{t.export}</button>}</section>
        {children}
      </main>
    </div>
    {overlays}
  </div>;
}

export interface KpiCard {
  label: string; value: React.ReactNode; hint: React.ReactNode; icon: LucideIcon;
  className?: string; suffix?: React.ReactNode;
}
export function OverviewLayout({ cards, trend, health, consumers, opportunity, before, after }: {
  cards: KpiCard[]; trend: React.ReactNode; health: React.ReactNode; consumers: React.ReactNode;
  opportunity: React.ReactNode; before?: React.ReactNode; after?: React.ReactNode;
}) {
  return <>{before}<section className="kpi-grid">{cards.map(card => {
    const Icon = card.icon;
    return <article className={`kpi ${card.className || ''}`} key={card.label}><div><span>{card.label}</span><Icon size={18} /></div><h2>{card.value}{card.suffix}</h2><div className="kpi-hint">{card.hint}</div></article>;
  })}</section><div className="overview-grid">{trend}{health}{consumers}{opportunity}</div>{after}</>;
}

export function Badge({ status, score, language }: { status: HealthStatus; score?: number | null; language: Language }) {
  return <span className={`badge ${status}`}><span className="status-dot" />{score != null && <strong>{score}</strong>}{copy(language)[status]}</span>;
}
export function Dialog({ children, title, close, wide = false }: { children: React.ReactNode; title: string; close: () => void; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); return () => ref.current?.close(); }, []);
  return <dialog ref={ref} className={`dialog ${wide ? 'wide' : ''}`} onCancel={close} onClick={event => { if (event.target === ref.current) close(); }}>
    <header><h2>{title}</h2><button className="icon-button" onClick={close} aria-label="Close / 關閉"><X size={20} /></button></header>{children}
  </dialog>;
}
export function HealthBars({ values, language }: { values: Component[]; language: Language }) {
  const t = copy(language);
  return <div className="health-bars">{dimensions.map(key => {
    const item = values.find(component => component.key === key);
    return <div key={key} className="health-row"><div><span>{t[componentKey[key]]}</span><strong>{item?.score ?? '—'} <small>/ 100</small></strong></div><div className="meter"><span className={item?.score == null ? 'unknown' : item.score >= 80 ? 'healthy' : item.score >= 65 ? 'watch' : 'action'} style={{ width: `${item?.score ?? 0}%` }} /></div></div>;
  })}</div>;
}

export function ConsumptionTrend({ points, period, observedDays, expectedDays, language, caption }: {
  points: { date: string; tokens: number | null; costLabel?: string }[]; period: { from: string; to: string };
  observedDays: number; expectedDays: number; language: Language; caption: string;
}) {
  const t = copy(language);
  const format = (value: number) => new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(value);
  const max = Math.max(...points.map(point => point.tokens ?? 0), 1) * 1.15;
  const [hover, setHover] = useState<number | null>(null);
  const width = 800, height = 220, left = 54, bottom = 185;
  const x = (index: number) => left + index / Math.max(points.length - 1, 1) * (width - left - 20);
  const y = (value: number) => bottom - value / max * 155;
  let curve = '', connected = false;
  points.forEach((point, index) => {
    if (point.tokens === null) connected = false;
    else { curve += `${connected ? 'L' : 'M'}${x(index)},${y(point.tokens)} `; connected = true; }
  });
  const indices = [...new Set([0, Math.floor(points.length / 4), Math.floor(points.length / 2), Math.floor(points.length * 3 / 4), points.length - 1])].filter(index => index >= 0 && index < points.length);
  const selected = hover === null ? null : points[hover];
  return <div className="trend-wrap">
    <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`${t.consumption}: ${period.from} - ${period.to}`}>
      {[0, 1, 2, 3].map(index => <g key={index}><line x1={left} y1={bottom - index * 50} x2={width - 20} y2={bottom - index * 50} className="grid-line" /><text x={left - 10} y={bottom - index * 50 + 4} textAnchor="end" className="chart-text">{format(max * index * 50 / 155)}</text></g>)}
      <path d={curve} className="trend-line" />
      {points.map((point, index) => point.tokens === null ? null : <g key={point.date}><circle cx={x(index)} cy={y(point.tokens)} r={hover === index ? 5 : 2.5} className="trend-dot" /><rect x={x(index) - 8} y="20" width="16" height="170" className="chart-hit" tabIndex={0} role="button" aria-label={`${point.date}: ${format(point.tokens)} tokens`} onMouseEnter={() => setHover(index)} onMouseLeave={() => setHover(null)} onFocus={() => setHover(index)} onBlur={() => setHover(null)} /></g>)}
      {indices.map(index => <text key={index} x={x(index)} y={211} textAnchor={index === 0 ? 'start' : index === points.length - 1 ? 'end' : 'middle'} className="chart-text">{points[index].date.slice(5)}</text>)}
    </svg>
    <div className="chart-caption">{selected ? `${selected.date} · ${selected.tokens === null ? t.missing : `${format(selected.tokens)} ${t.tokens}`} · ${selected.costLabel || t.missing}` : `${t.dateGap}: ${observedDays}/${expectedDays} · ${caption}`}</div>
  </div>;
}
