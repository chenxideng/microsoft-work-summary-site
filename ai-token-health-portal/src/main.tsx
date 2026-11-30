import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowRight, ArrowUpRight, Bot, ChartNoAxesCombined, Check, ChevronRight, Database, Gauge, Layers, LoaderCircle, Search, SlidersHorizontal, Sparkles, TrendingUp, Zap } from 'lucide-react';
import type { Answer, Application, Config, Dashboard, Filters, Language, Recommendation } from './types';
import { categoryKey, componentKey, copy } from './i18n';
import './styles.css';
import { DemoAlertCenter, FabricContentStatus } from './demo-alerts';
import { Badge, ConsumptionTrend, Dialog, HealthBars, OverviewLayout, portalBase, portalRequest as request, useWorkspace, WorkspaceShell, type DataSource } from './workspace';
import { DemoMinuteTrend, LiveApp } from './live';

const format = (value: number, digits = 1) => new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: digits }).format(value);
const money = (value: number) => `HK$${Math.round(value).toLocaleString('en-US')}`;
const percent = (value: number | null) => value === null ? '—' : `${(value * 100).toFixed(1)}%`;
const categories = ['model', 'prompt', 'cache', 'unused'] as const;
const components = ['cost', 'reliability', 'model', 'governance'] as const;


function Recommendations({ items, language, inspect }: { items: Recommendation[]; language: Language; inspect: (id: string) => void }) {
  const t = copy(language);
  return items.length ? <div className="recommendation-list">{items.map(item => <article className="recommendation" key={item.id}>
    <span className={`opportunity-icon ${item.category}`}><Zap size={20} /></span>
    <div><div className="recommendation-label"><span>{t[categoryKey[item.category as keyof typeof categoryKey]]}</span><span className="small-label">{t.scenario}</span></div><button className="text-button" onClick={() => inspect(item.appId)}>{item.appName}<ArrowUpRight size={14} /></button><p>{item.assumption}</p></div>
    <div className="saving"><strong>{money(item.savingsHKD)}</strong><small>{t.estimatedSaving}</small></div>
  </article>)}</div> : <p className="empty-inline">{t.noRecommendations}</p>;
}

function AppDetails({ app, language, close }: { app: Application; language: Language; close: () => void }) {
  const t = copy(language);
  const reasonKey: Record<string, keyof typeof t> = { latency: 'latencyFinding', owner: 'ownerFinding', environment: 'environmentFinding', budget: 'budgetFinding' };
  const observation = (value: unknown) => typeof value === 'number' ? Number.isInteger(value) ? format(value) : value.toFixed(4) : typeof value === 'boolean' ? String(value) : typeof value === 'string' ? value : t.missing;
  return <Dialog title={app.name} close={close} wide>
    <div className="detail-meta"><span className="model-pill">{app.model}</span><span>{app.department} · {app.environment}</span><Badge status={app.health.status} score={app.health.score} language={language} /></div>
    <div className="detail-stats">{[
      [t.tokens, format(app.tokens)], [t.cost, money(app.costHKD)], [t.tokenRequest, app.tokensPerRequest === null ? '—' : format(app.tokensPerRequest)],
      [t.success, app.errorRate === null ? '—' : percent(1 - app.errorRate)], [t.cached, percent(app.cacheRatio)], [t.latency, app.meanDailyP95Ms === null ? '—' : `${Math.round(app.meanDailyP95Ms)} ms`]
    ].map(([label, value]) => <div key={label}><small>{label}</small><strong>{value}</strong></div>)}</div>
    <div className="detail-owner"><span>{t.owner}: <strong>{app.owner || t.missingOwner}</strong></span><span>{t.budget}: <strong>{app.budgetHKD == null ? t.missing : money(app.budgetHKD)}</strong></span><span>{t.coverage}: {app.health.coverage}%</span></div>
    <HealthBars values={app.health.components} language={language} />
    <h3>{t.reasons}</h3>
    <div className="findings">{app.health.reasons.length ? app.health.reasons.map((reason, i) => <div key={`${reason.code}-${i}`} className={`finding ${reason.severity}`}><span className="status-dot" /><div><p>{t[reasonKey[reason.code] || reason.code as keyof typeof t] || reason.code}</p><small>{t.observations}: {observation(reason.observed)} / {observation(reason.target)}</small></div></div>) : <p>{t.noFindings}</p>}</div>
    <h3>{t.recommendedActions}</h3>
    {app.opportunities.length ? app.opportunities.map(item => <div className="action-item" key={item.id}><Check size={16} /><div><strong>{t[categoryKey[item.category as keyof typeof categoryKey]]}</strong><p>{item.assumption}</p></div></div>) : <p>{t.noActions}</p>}
    <p className="fine-print">{t.caveat}</p>
  </Dialog>;
}

function DemoApp({ changeSource }: { changeSource: (source: DataSource) => void }) {
  const workspace = useWorkspace();
  const { language, section, navigate } = workspace;
  const [config, setConfig] = useState<Config | null>(null);
  const [data, setData] = useState<Dashboard | null>(null);
  const [filters, setFilters] = useState<Filters>({});
  const [days, setDays] = useState(30);
  const mode = 'demo';
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(true);
  const [reload, setReload] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const [chatOpen, setChatOpen] = useState(false);
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [chatError, setChatError] = useState('');
  const [asking, setAsking] = useState(false);
  const chatGeneration = useRef(0);
  const t = copy(language);
  const query = new URLSearchParams({ ...filters, days: String(days) }).toString();

  useEffect(() => {
    request<Config>('api/config').then(setConfig).catch(e => setError(e.message));
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    setBusy(true); setError(''); setSelected(null);
    setAnswer(null); setChatError(''); setAsking(false); chatGeneration.current++;
    request<Dashboard>(`api/demo/dashboard?${query}`, { signal: controller.signal })
      .then(result => { setData(result); setBusy(false); })
      .catch(e => { if (e.name !== 'AbortError') { setError(e.message); setBusy(false); setData(null); } });
    return () => controller.abort();
  }, [query, mode, reload]);
  useEffect(() => { setAnswer(null); setChatError(''); setAsking(false); chatGeneration.current++; }, [language]);

  const inspect = (id: string) => setSelected(id);
  const signIn = () => changeSource('live');
  const ask = async (text = question) => {
    if (!text.trim() || asking) return;
    const generation = ++chatGeneration.current;
    setQuestion(text); setAsking(true); setChatError(''); setAnswer(null);
    try {
      const result = await request<Answer>(`api/demo/assistant?${query}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ question: text, language }) });
      if (generation === chatGeneration.current) setAnswer(result);
    } catch (e) { if (generation === chatGeneration.current) setChatError(e instanceof Error ? e.message : 'Analysis failed.'); }
    finally { if (generation === chatGeneration.current) setAsking(false); }
  };
  const exportData = () => {
    if (!data) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    const link = document.createElement('a'); link.href = url; link.download = `ai-usage-${mode}-${data.period.to}.json`; link.click(); URL.revokeObjectURL(url);
  };
  const portfolio = data?.overview;
  const app = data?.apps.find(item => item.id === selected);
  const descriptions = [t.costDescription, t.reliabilityDescription, t.modelDescription, t.governanceDescription];

  const table = (limit?: number) => <div className="table-scroll"><table><thead><tr><th>{t.application}</th><th>{t.model}</th><th>{t.tokens}</th><th>{t.cost}</th><th>{t.healthLabel}</th><th><span className="sr-only">{t.details}</span></th></tr></thead><tbody>{data?.apps.slice(0, limit).map((item, index) => <tr key={item.id} onClick={() => inspect(item.id)}>
    <td><button className="app-name" onClick={() => inspect(item.id)}><span className="rank">{String(index + 1).padStart(2, '0')}</span><span>{item.name}<small>{item.department} · {item.environment}</small></span></button></td><td><span className="model-pill">{item.model}</span></td><td className="numeric">{format(item.tokens)}</td><td className="numeric">{money(item.costHKD)}</td><td><Badge status={item.health.status} score={item.health.score} language={language} /></td><td><ChevronRight size={16} /></td>
  </tr>)}</tbody></table></div>;

  return <><WorkspaceShell workspace={workspace} source="demo" changeSource={changeSource} notice={t.demoNotice} onExport={exportData}
    exportDisabled={!data || busy} recommendationCount={data?.recommendations.length}
    headerAction={<button className="connect-button" aria-label={t.signIn} onClick={signIn}><Database size={15} /><span>{t.signIn}</span></button>}>
        {section !== 'alerts' && <section className="filters-panel" aria-label={t.filtered}><div className="filter-heading"><SlidersHorizontal size={16} /><span>{t.filtered}</span><button className="text-button" onClick={() => setFilters({})}>{t.reset}</button></div><div className="filters">{(['subscription', 'application', 'department', 'model', 'customer', 'environment'] as const).map(key => <label key={key}><span>{t[key]}</span><select aria-label={t[key]} value={filters[key] || ''} onChange={e => setFilters({ ...filters, [key]: e.target.value })}><option value="">{t.all} {t[key].toLowerCase()}</option>{data?.options[key].map(option => <option key={option} value={option}>{option}</option>)}</select></label>)}</div></section>}
        {section === 'alerts' && mode === 'demo' && <DemoAlertCenter language={language} />}
        {error && <div className="error-panel" role="alert"><h3>{t.errorTitle}</h3><p>{error}</p><button className="primary-button" onClick={() => setReload(reload + 1)}>{t.retry}</button></div>}
        {busy ? <div className="loading" role="status"><LoaderCircle className="spin" size={24} />{t.loading}</div> : data && <>
          {section !== 'foundation' && section !== 'alerts' && !data.apps.length ? <div className="empty-state"><Search size={32} /><h2>{t.noData}</h2><p>{t.noDataHint}</p><button className="primary-button" onClick={() => setFilters({})}>{t.reset}</button></div> : <>
            {section === 'overview' && <OverviewLayout before={<DemoAlertCenter language={language} compact open={() => navigate('alerts')} />}
              cards={[
                { label: t.monthTokens, value: format(portfolio!.monthTokens, 2), hint: t.monthToDate, icon: Layers, className: '' },
                { label: t.monthCost, value: money(portfolio!.monthCostHKD), hint: `${t.monthToDate} · ${t.estimated}`, icon: ChartNoAxesCombined, className: '' },
                { label: t.growth, value: portfolio!.dailyRateGrowthPercent === null ? '—' : `${portfolio!.dailyRateGrowthPercent >= 0 ? '+' : ''}${portfolio!.dailyRateGrowthPercent.toFixed(1)}%`, hint: t.growthHint, icon: TrendingUp, className: '' },
                { label: t.healthScore, value: portfolio!.healthScore ?? '—', hint: <><span className={`status-dot ${portfolio!.healthStatus}`} />{t.scoreHint}</>, icon: Gauge, className: 'health-kpi', suffix: <small>/ 100</small> }
              ]}
              trend={<section className="panel trend-panel"><div className="panel-heading"><div><h2>{t.consumption}</h2><p>{data.period.from} → {data.period.to}</p></div><select className="range-select" aria-label="Trend period" value={days} onChange={e => setDays(Number(e.target.value))}>{[7, 30, 60].map(d => <option key={d} value={d}>{t.lastDays} {d} {t.days}</option>)}</select></div><div className="trend-total"><strong>{format(data.apps.reduce((value, item) => value + item.tokens, 0), 2)}</strong><span>{t.tokens}</span><span className="chart-legend"><span />{t.consumption}</span></div><ConsumptionTrend points={data.trend.map(point => ({ ...point, costLabel: point.costHKD === null ? undefined : money(point.costHKD) }))} period={data.period} observedDays={data.quality.availableDays} expectedDays={data.quality.expectedDays} language={language} caption={t.estimated} /></section>}
              health={<section className="panel health-panel"><div className="panel-heading"><div><div className="small-label">{t.portfolio}</div><h2>{t.healthScore}</h2></div><Gauge size={22} /></div><div className={`score-ring ${portfolio!.healthStatus}`} style={{ '--score': `${(portfolio!.healthScore ?? 0) * 3.6}deg` } as React.CSSProperties}><div><strong>{portfolio!.healthScore ?? '—'}</strong><span>/ 100</span></div></div><Badge status={portfolio!.healthStatus} language={language} /><HealthBars values={data.healthComponents} language={language} /><button className="text-button" onClick={() => navigate('health')}>{t.health}<ArrowRight size={15} /></button></section>}
              consumers={<section className="panel consumers-panel"><div className="panel-heading"><div><h2>{t.consumers}</h2><p>{t.consumersHint}</p></div><button className="text-button" onClick={() => navigate('apps')}>{t.viewAll}<ArrowUpRight size={15} /></button></div>{table(5)}</section>}
              opportunity={<section className="panel opportunity-panel"><div className="opportunity-top"><span className="opportunity-icon"><Zap size={22} /></span><span className="small-label">{t.optimization}</span></div><h2>{t.opportunity}</h2><div className="opportunity-total">{money(portfolio!.potentialSavingsHKD)}</div><p>{t.opportunityHint}</p><div className="opportunity-breakdown">{categories.map(category => <div key={category}><span>{t[categoryKey[category]]}</span><strong>{money(data.recommendations.filter(item => item.category === category).reduce((value, item) => value + item.savingsHKD, 0))}</strong></div>)}</div><button className="primary-button" onClick={() => navigate('optimization')}>{t.viewRecommendations}<ArrowRight size={16} /></button></section>}
              after={<DemoMinuteTrend language={language} changeSource={changeSource} />}
            />}
            {section === 'health' && <><section className="health-summary panel"><div><div className="eyebrow">{t.healthScore}</div><div className="large-score">{portfolio!.healthScore ?? '—'}<small>/100</small></div><Badge status={portfolio!.healthStatus} language={language} /><p>{t.coverage}: {portfolio!.coverage}%</p></div><div><HealthBars values={data.healthComponents} language={language} /><p className="fine-print">{t.methodology}</p></div></section><div className="dimension-grid">{components.map((key, index) => <article className="panel dimension-card" key={key}><div className="panel-heading"><h3>{t[componentKey[key]]}</h3><span className="model-pill">{Math.round((data.healthComponents.find(c => c.key === key)?.weight ?? 0) * 100)}%</span></div><div className="dimension-score">{data.healthComponents.find(c => c.key === key)?.score ?? '—'}<small>/100</small></div><p>{descriptions[index]}</p></article>)}</div><section className="panel"><div className="panel-heading"><h2>{t.consumers}</h2></div>{table()}</section></>}
            {section === 'apps' && <section className="panel"><div className="panel-heading"><h2>{t.apps}</h2><span className="model-pill">{data.apps.length}</span></div>{table()}</section>}
            {section === 'models' && <div className="model-grid">{data.models.map(model => <article className="panel model-card" key={model.name}><div className="panel-heading"><h2>{model.name}</h2><Layers size={22} /></div><div className="model-volume">{format(model.tokens, 2)}<small>{t.tokens}</small></div><dl><div><dt>{t.cost}</dt><dd>{money(model.costHKD)}</dd></div><div><dt>{t.requests}</dt><dd>{format(model.requests)}</dd></div><div><dt>{t.cached}</dt><dd>{percent(model.cacheRatio)}</dd></div></dl><button className="text-button" onClick={() => { setFilters({ ...filters, model: model.name }); navigate('apps'); }}>{t.viewAll}<ArrowRight size={16} /></button></article>)}</div>}
            {section === 'optimization' && <><section className="optimization-hero panel"><div><span className="small-label">{t.opportunity}</span><h2>{money(portfolio!.potentialSavingsHKD)}</h2><p>{t.opportunityHint}</p></div><Zap size={52} /></section><div className="savings-grid">{categories.map(category => <article className="panel saving-card" key={category}><span>{t[categoryKey[category]]}</span><strong>{money(data.recommendations.filter(r => r.category === category).reduce((v, r) => v + r.savingsHKD, 0))}</strong></article>)}</div><p className="fine-print">{t.sequential}</p><Recommendations items={data.recommendations} language={language} inspect={inspect} /></>}
          </>}
          {section === 'foundation' && <>
            <FabricContentStatus storage={config?.demoContent} language={language} />
            <div className="connection-grid">{[
              [t.source, mode === 'demo' ? t.demoSource : data.quality.source, true],
              [t.fabric, config?.fabricConfigured ? t.configured : t.notConnected, config?.fabricConfigured],
              [t.identity, config?.liveConfigured || config?.authConfigured ? t.configured : t.notConnected, config?.liveConfigured || config?.authConfigured]
            ].map(([title, value, active]) => <article className="panel connection-card" key={String(title)}><Database size={22} /><h3>{title}</h3><span className={`connection-state ${active ? 'healthy' : 'watch'}`}><span className="status-dot" />{value}</span></article>)}</div>
            <section className="panel foundation-flow">{[[t.provider, t.providerDetail], [t.collect, t.collectDetail], [t.unify, t.unifyDetail], [t.analyze, t.analyzeDetail], [t.deliver, t.deliverDetail]].map(([title, text], i) => <div key={title}><span className="step-number">0{i + 1}</span><h3>{title}</h3><p>{text}</p></div>)}</section>
            <div className="story-grid"><article className="panel story-card"><Sparkles size={28} /><h2>{t.buildStory}</h2><p>{t.buildStoryDetail}</p></article><article className="panel story-card"><Database size={28} /><h2>{t.fabricStory}</h2><p>{t.fabricStoryDetail}</p></article></div>
            <section className="panel offer-panel"><div className="panel-heading"><div><span className="eyebrow">THE ACCELERATOR</span><h2>{t.offer}</h2><p>{t.offerHint}</p></div><span className="model-pill">4 WEEKS</span></div><div className="weeks">{[[t.discover, t.discoverDetail], [t.unifyWeek, t.unifyWeekDetail], [t.build, t.buildDetail], [t.optimize, t.optimizeDetail]].map(([title, detail], i) => <div key={title}><span className="small-label">WEEK {i + 1}</span><h3>{title}</h3><p>{detail}</p></div>)}</div></section><section className="panel future-panel"><h3>{t.reusable}</h3><p>{t.reusableDetail}</p></section>
          </>}
          <footer className="data-footer"><div><span className="status-dot healthy" />{data.quality.source} · {t.refreshed}: {data.updatedAt ? new Date(data.updatedAt).toLocaleString(language === 'zh' ? 'zh-HK' : 'en-HK') : t.noSync}</div><span>{t.currencyNote} {data.pricing.fx.toFixed(2)} · {data.pricing.costType}</span></footer>
          <details className="transparency"><summary>{t.samplePricing}</summary><p>{data.pricing.source}. {data.pricing.fxSource}. {t.methodology}</p></details>
        </>}
    </WorkspaceShell>
    <button className="assistant-launcher" onClick={() => setChatOpen(true)}><Bot size={20} /><span>{t.assistant}</span><Sparkles size={14} /></button>
    {app && <AppDetails app={app} language={language} close={() => setSelected(null)} />}
    {chatOpen && <Dialog title={t.assistant} close={() => setChatOpen(false)}><div className="chat-panel"><div className="chat-intro"><span className="brand-icon"><Bot size={25} /></span><div><h3>{t.assistantSub}</h3><p>{t.assistantDisclosure}</p></div></div><div className="suggestions">{[t.questionGrowth, t.questionEfficiency, t.questionModels, t.questionMarketing].map(text => <button key={text} onClick={() => void ask(text)} disabled={asking}>{text}<ArrowUpRight size={14} /></button>)}</div><form onSubmit={event => { event.preventDefault(); void ask(); }}><label className="sr-only" htmlFor="question">{t.askPlaceholder}</label><textarea id="question" value={question} maxLength={500} onChange={e => setQuestion(e.target.value)} placeholder={t.askPlaceholder} /><button className="primary-button" disabled={asking || !question.trim()}>{asking ? <LoaderCircle className="spin" size={16} /> : <ArrowRight size={16} />}{asking ? t.thinking : t.ask}</button></form>{chatError && <p className="chat-error" role="alert">{chatError}</p>}{answer && <article className="chat-answer" aria-live="polite"><p>{answer.answer}</p><div className="evidence">{answer.evidence.map(item => <div key={item.label}><small>{item.label}</small><span>{item.value}</span></div>)}</div></article>}</div></Dialog>}
  </>;
}

function initialSource(): DataSource {
  const requested = new URLSearchParams(window.location.search).get('source');
  if (requested === 'demo' || requested === 'live') return requested;
  return /\/live(?:\/index\.html)?\/?$/.test(window.location.pathname) ? 'live' : 'demo';
}
function App() {
  const [source, setSource] = useState<DataSource>(initialSource);
  useEffect(() => {
    document.title = source === 'live' ? 'Live Data | AI Consumption Control Tower' : 'AI Consumption Control Tower | Charles Deng';
    const sync = () => setSource(initialSource());
    window.addEventListener('popstate', sync);
    return () => window.removeEventListener('popstate', sync);
  }, [source]);
  const changeSource = (next: DataSource) => {
    const url = new URL(portalBase.href);
    url.search = window.location.search;
    if (next === 'live') url.searchParams.set('source', 'live');
    else { url.searchParams.delete('source'); url.searchParams.delete('loginError'); }
    window.history.replaceState(null, '', url);
    setSource(next);
  };
  return source === 'live' ? <LiveApp changeSource={changeSource} /> : <DemoApp changeSource={changeSource} />;
}
createRoot(document.getElementById('root')!).render(<React.StrictMode><App /></React.StrictMode>);
