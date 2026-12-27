import React, { useEffect, useMemo, useState } from 'react';
import {
  Bell,
  Briefcase,
  CheckCircle2,
  FolderKanban,
  LogOut,
  Plus,
  RefreshCw,
  Settings,
  Trash2,
  Wrench
} from 'lucide-react';

declare global {
  interface Window {
    b24: {
      getSession: () => Promise<any>;
      login: (domain: string) => Promise<any>;
      logout: () => Promise<any>;
      rest: (method: string, params?: Record<string, any>, httpMethod?: string) => Promise<any>;
      openExternal: (url: string) => Promise<void>;
    };
  }
}

type Section = 'tasks' | 'projects' | 'production' | 'crm' | 'notifications' | 'settings';
type CrmTab = 'deals' | 'leads' | 'contacts' | 'companies' | 'activities';
type ThemeId = 'liquid_glass' | 'obsidian_dark' | 'warm_bento' | 'mint_aurora' | 'cyber_slate' | 'minimal_paper';
type LayoutId = 'side_rail' | 'top_hub' | 'classic_dock';

const THEMES: { id: ThemeId; name: string; desc: string }[] = [
  { id: 'liquid_glass', name: 'Liquid Glass', desc: 'OriginOS 7 × Telegram iOS' },
  { id: 'obsidian_dark', name: 'Obsidian Dark', desc: 'AMOLED графит и неон' },
  { id: 'warm_bento', name: 'Warm Bento', desc: 'Тёплый крем и терракота' },
  { id: 'mint_aurora', name: 'Mint Aurora', desc: 'Свежее изумрудное стекло' },
  { id: 'cyber_slate', name: 'Cyber Slate', desc: 'Строгая геометрия и лайм' },
  { id: 'minimal_paper', name: 'Minimal Paper', desc: 'Плоская графика без теней' }
];

const LAYOUTS: { id: LayoutId; name: string; desc: string }[] = [
  { id: 'side_rail', name: 'Боковой навигатор', desc: 'Максимум места для ПК (Linear / Discord)' },
  { id: 'top_hub', name: 'Верхняя панель', desc: 'Навигация сверху (Arc / Notion)' },
  { id: 'classic_dock', name: 'Парящий док', desc: 'Капсула снизу (OriginOS / iOS)' }
];

const STATUS_LABELS: Record<string, string> = {
  '2': 'Ждёт выполнения',
  '3': 'Выполняется',
  '4': 'Ждёт контроля',
  '5': 'Завершена',
  '6': 'Отложена'
};

function fmtDate(raw?: string | null): string {
  if (!raw) return '—';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return String(raw).slice(0, 10);
  return d.toLocaleDateString('ru-RU');
}

function cleanText(raw?: string | null): string {
  return String(raw || '')
    .replace(/\[\/?[A-Za-z]+(?:=[^\]]*)?\]/g, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .trim();
}

export default function App() {
  const [session, setSession] = useState<any>(null);
  const [domainInput, setDomainInput] = useState(localStorage.getItem('b24_domain') || '');
  const [authError, setAuthError] = useState('');
  const [loading, setLoading] = useState(false);

  const [section, setSection] = useState<Section>('tasks');
  const [theme, setTheme] = useState<ThemeId>((localStorage.getItem('b24_theme') as ThemeId) || 'liquid_glass');
  const [layout, setLayout] = useState<LayoutId>((localStorage.getItem('b24_layout') as LayoutId) || 'side_rail');

  const [tasks, setTasks] = useState<any[]>([]);
  const [hideCompleted, setHideCompleted] = useState(true);
  const [taskSearch, setTaskSearch] = useState('');
  const [selectedTask, setSelectedTask] = useState<any>(null);
  const [taskChecklist, setTaskChecklist] = useState<any[]>([]);
  const [taskComments, setTaskComments] = useState<any[]>([]);
  const [commentDraft, setCommentDraft] = useState('');
  const [serialDraft, setSerialDraft] = useState('');

  const [projects, setProjects] = useState<any[]>([]);
  const [selectedProject, setSelectedProject] = useState<any>(null);
  const [projectTasks, setProjectTasks] = useState<any[]>([]);
  const [projectStages, setProjectStages] = useState<any[]>([]);
  const [prodMode, setProdMode] = useState<'assembler' | 'coordinator' | 'all'>('assembler');

  const [crmTab, setCrmTab] = useState<CrmTab>('deals');
  const [deals, setDeals] = useState<any[]>([]);
  const [dealCategories, setDealCategories] = useState<any[]>([]);
  const [selectedCategoryId, setSelectedCategoryId] = useState('0');
  const [dealStages, setDealStages] = useState<any[]>([]);
  const [leads, setLeads] = useState<any[]>([]);
  const [contacts, setContacts] = useState<any[]>([]);
  const [companies, setCompanies] = useState<any[]>([]);
  const [activities, setActivities] = useState<any[]>([]);
  const [crmSearch, setCrmSearch] = useState('');
  const [hideCompletedAct, setHideCompletedAct] = useState(true);

  const [notifications, setNotifications] = useState<any[]>([]);
  const [toast, setToast] = useState('');

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(''), 3000);
  };

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('b24_theme', theme);
  }, [theme]);

  useEffect(() => {
    localStorage.setItem('b24_layout', layout);
  }, [layout]);

  useEffect(() => {
    window.b24.getSession().then(s => {
      if (s) {
        setSession(s);
        setDomainInput(s.portalDomain);
      }
    });
  }, []);

  useEffect(() => {
    if (!session) return;
    loadTasks();
    loadProjects();
  }, [session]);

  const checkSessionError = (res: any) => {
    if (res?.error === 'SESSION_EXPIRED') {
      setAuthError(res.message || 'Сессия истекла');
      setSession(null);
      return true;
    }
    return false;
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');
    setLoading(true);
    localStorage.setItem('b24_domain', domainInput);
    const res = await window.b24.login(domainInput);
    setLoading(false);
    if (res?.session) setSession(res.session);
    else setAuthError(res?.error || 'Не удалось войти');
  };

  const loadTasks = async () => {
    setLoading(true);
    const res = await window.b24.rest('tasks.task.list', {
      'order[ID]': 'desc',
      'select[]': ['ID', 'TITLE', 'DESCRIPTION', 'STATUS', 'DEADLINE', 'RESPONSIBLE_ID', 'GROUP_ID', 'STAGE_ID', 'PARENT_ID', 'UF_CRM_TASK']
    }, 'GET');
    setLoading(false);
    if (checkSessionError(res)) return;
    setTasks(res?.result?.tasks || []);
  };

  const openTask = async (task: any) => {
    setSelectedTask(task);
    const [clRes, cmRes] = await Promise.all([
      window.b24.rest('task.checklistitem.getlist', { TASKID: task.id }),
      window.b24.rest('task.commentitem.getlist', { TASKID: task.id, 'ORDER[ID]': 'asc' })
    ]);
    setTaskChecklist(Array.isArray(clRes?.result) ? clRes.result : []);
    setTaskComments(Array.isArray(cmRes?.result) ? cmRes.result : []);
  };

  const addSerials = async () => {
    if (!selectedTask || !serialDraft.trim()) return;
    const entries = serialDraft.split(/[,;\n]+/).map(s => s.trim()).filter(Boolean);
    if (!entries.length) return;

    let header = taskChecklist.find(i => i.IS_COMPLETE === undefined || String(i.PARENT_ID) === '0' && String(i.TITLE).trim().toLowerCase() === 'серийные номера');
    let headerId = header?.ID || null;
    let remaining = entries;

    if (!headerId) {
      let bxHeader = taskChecklist.find(i => String(i.TITLE || '').startsWith('BX_CHECKLIST_'));
      if (!bxHeader) {
        await window.b24.rest('task.checklistitem.add', { TASKID: selectedTask.id, 'FIELDS[TITLE]': entries[0] });
        const ref = await window.b24.rest('task.checklistitem.getlist', { TASKID: selectedTask.id });
        const list = Array.isArray(ref?.result) ? ref.result : [];
        bxHeader = list.find((i: any) => String(i.TITLE || '').startsWith('BX_CHECKLIST_'));
        remaining = entries.slice(1);
      }
      if (bxHeader) {
        headerId = bxHeader.ID;
        await window.b24.rest('task.checklistitem.update', {
          TASKID: selectedTask.id,
          ITEMID: bxHeader.ID,
          'FIELDS[TITLE]': 'Серийные номера'
        });
      }
    }

    for (const sn of remaining) {
      const params: any = { TASKID: selectedTask.id, 'FIELDS[TITLE]': sn };
      if (headerId) params['FIELDS[PARENT_ID]'] = headerId;
      await window.b24.rest('task.checklistitem.add', params);
    }
    setSerialDraft('');
    showToast(`Добавлено серийных номеров: ${entries.length}`);
    openTask(selectedTask);
  };

  const sendComment = async () => {
    if (!selectedTask || !commentDraft.trim()) return;
    await window.b24.rest('task.commentitem.add', {
      TASKID: selectedTask.id,
      'FIELDS[POST_MESSAGE]': commentDraft.trim()
    });
    setCommentDraft('');
    openTask(selectedTask);
  };

  const loadProjects = async () => {
    const res = await window.b24.rest('sonet_group.get', { 'ORDER[ID]': 'DESC' }, 'GET');
    if (checkSessionError(res)) return;
    const list = Array.isArray(res?.result) ? res.result : [];
    setProjects(list);
    const prod = list.find((p: any) => String(p.NAME || '').toLowerCase().includes('производств')) || list[0];
    if (prod && !selectedProject) {
      openProject(prod);
    }
  };

  const openProject = async (project: any) => {
    setSelectedProject(project);
    const [tRes, sRes] = await Promise.all([
      window.b24.rest('tasks.task.list', {
        'filter[GROUP_ID]': project.ID,
        'order[ID]': 'desc',
        'select[]': ['ID', 'TITLE', 'DESCRIPTION', 'STATUS', 'DEADLINE', 'STAGE_ID', 'PARENT_ID', 'GROUP_ID']
      }, 'GET'),
      window.b24.rest('task.stages.get', { entityId: project.ID })
    ]);
    setProjectTasks(tRes?.result?.tasks || []);
    const stagesObj = sRes?.result || {};
    setProjectStages(Object.values(stagesObj).sort((a: any, b: any) => Number(a.SORT || 0) - Number(b.SORT || 0)));
  };

  const moveStage = async (taskId: string, stageId: string, title: string) => {
    await window.b24.rest('task.stages.movetask', { id: taskId, stageId });
    showToast(`Переведено в «${title}»`);
    if (selectedProject) openProject(selectedProject);
  };

  const completeAsCoordinator = async (task: any) => {
    const doneStage = projectStages.find((s: any) => String(s.TITLE || '').toLowerCase().includes('сделан'));
    if (doneStage) {
      await window.b24.rest('task.stages.movetask', { id: task.id, stageId: doneStage.ID });
    }
    await window.b24.rest('tasks.task.complete', { taskId: task.id });
    if (task.parentId && String(task.parentId) !== '0') {
      const sibRes = await window.b24.rest('tasks.task.list', {
        'filter[PARENT_ID]': task.parentId,
        'select[]': ['ID', 'STATUS']
      }, 'GET');
      const siblings = sibRes?.result?.tasks || [];
      if (siblings.length > 0 && siblings.every((s: any) => String(s.status) === '5')) {
        await window.b24.rest('tasks.task.complete', { taskId: task.parentId });
        showToast(`Все подзадачи готовы — задача #${task.parentId} завершена!`);
      } else {
        showToast('Переведено в «Сделаны» и завершено');
      }
    }
    if (selectedProject) openProject(selectedProject);
  };

  const loadCrm = async (tab: CrmTab = crmTab, catId: string = selectedCategoryId) => {
    setLoading(true);
    if (tab === 'deals') {
      const [cRes, stRes, dRes] = await Promise.all([
        window.b24.rest('crm.dealcategory.list', { 'order[SORT]': 'ASC' }, 'GET'),
        window.b24.rest('crm.status.list', { 'filter[ENTITY_ID]': catId === '0' ? 'DEAL_STAGE' : `DEAL_STAGE_${catId}` }, 'GET'),
        window.b24.rest('crm.deal.list', {
          'order[ID]': 'DESC',
          'filter[CATEGORY_ID]': catId,
          'select[]': ['ID', 'TITLE', 'STAGE_ID', 'OPPORTUNITY', 'CURRENCY_ID', 'CLOSEDATE']
        }, 'GET')
      ]);
      const cats = Array.isArray(cRes?.result) ? cRes.result : [];
      setDealCategories(cats.some((c: any) => String(c.ID) === '0') ? cats : [{ ID: '0', NAME: 'Общая воронка' }, ...cats]);
      setDealStages(Array.isArray(stRes?.result) ? stRes.result : []);
      setDeals(Array.isArray(dRes?.result) ? dRes.result : []);
    } else if (tab === 'leads') {
      const res = await window.b24.rest('crm.lead.list', { 'order[ID]': 'DESC' }, 'GET');
      setLeads(Array.isArray(res?.result) ? res.result : []);
    } else if (tab === 'contacts') {
      const res = await window.b24.rest('crm.contact.list', { 'order[ID]': 'DESC' }, 'GET');
      setContacts(Array.isArray(res?.result) ? res.result : []);
    } else if (tab === 'companies') {
      const res = await window.b24.rest('crm.company.list', { 'order[ID]': 'DESC' }, 'GET');
      setCompanies(Array.isArray(res?.result) ? res.result : []);
    } else if (tab === 'activities') {
      const res = await window.b24.rest('crm.activity.list', { 'order[DEADLINE]': 'DESC' }, 'GET');
      setActivities(Array.isArray(res?.result) ? res.result : []);
    }
    setLoading(false);
  };

  const loadNotifications = async () => {
    const res = await window.b24.rest('im.notify.get', { LIMIT: 50 });
    setNotifications(res?.result?.notifications || []);
  };

  const visibleTasks = useMemo(() => {
    return tasks.filter(t => {
      if (hideCompleted && String(t.status) === '5') return false;
      if (!taskSearch.trim()) return true;
      const q = taskSearch.toLowerCase();
      return String(t.title || '').toLowerCase().includes(q) || String(t.id).includes(q);
    });
  }, [tasks, hideCompleted, taskSearch]);

  const assemblerStage = projectStages.find((s: any) => String(s.TITLE || '').toLowerCase().includes('горбатов'));
  const stage1c = projectStages.find((s: any) => {
    const t = String(s.TITLE || '').toLowerCase();
    return t.includes('отчет') || t.includes('отчёт') || t.includes('1с') || t.includes('1c');
  });

  const prodSubtasks = useMemo(() => {
    return projectTasks.filter(t => {
      if (!t.parentId || String(t.parentId) === '0') return false;
      if (prodMode === 'all') return true;
      if (String(t.status) === '5') return false;
      if (prodMode === 'coordinator') return !stage1c || String(t.stageId) === String(stage1c.ID);
      return !assemblerStage || String(t.stageId) === String(assemblerStage.ID);
    });
  }, [projectTasks, prodMode, assemblerStage, stage1c]);

  if (!session) {
    return (
      <div className="app-shell" style={{ alignItems: 'center', justifyContent: 'center' }}>
        <form onSubmit={handleLogin} className="card col" style={{ width: 420, maxWidth: '92vw', padding: 28 }}>
          <span className="pill">Битрикс24 Desktop</span>
          <h1 style={{ fontSize: 26, marginTop: 4 }}>Рабочее пространство</h1>
          <p className="muted">Вход без прав администратора через браузерную сессию</p>
          {authError && <div className="pill red" style={{ borderRadius: 10, padding: 8 }}>{authError}</div>}
          <input
            className="input"
            placeholder="company.bitrix24.ru"
            value={domainInput}
            onChange={e => setDomainInput(e.target.value)}
            required
          />
          <button type="submit" className="btn primary" style={{ justifyContent: 'center', padding: 11 }} disabled={loading}>
            {loading ? 'Открытие окна входа…' : 'Продолжить'}
          </button>
        </form>
      </div>
    );
  }

  const navItems: { id: Section; label: string; icon: React.ReactNode }[] = [
    { id: 'tasks', label: 'Задачи', icon: <CheckCircle2 size={18} /> },
    { id: 'projects', label: 'Проекты', icon: <FolderKanban size={18} /> },
    { id: 'production', label: 'Сборщик', icon: <Wrench size={18} /> },
    { id: 'crm', label: 'CRM', icon: <Briefcase size={18} /> },
    { id: 'notifications', label: 'Уведомления', icon: <Bell size={18} /> },
    { id: 'settings', label: 'Настройки', icon: <Settings size={18} /> }
  ];

  const onNavClick = (id: Section) => {
    setSection(id);
    if (id === 'crm') loadCrm(crmTab);
    if (id === 'notifications') loadNotifications();
  };

  return (
    <div className={`app-shell ${layout === 'top_hub' ? 'layout-top' : ''}`}>
      {layout === 'side_rail' && (
        <aside className="sidebar">
          <div className="brand">
            <span className="pill">B24</span>
            <span>{session.portalDomain.split('.')[0]}</span>
          </div>
          {navItems.map(n => (
            <button
              key={n.id}
              className={`nav-btn ${section === n.id ? 'active' : ''}`}
              onClick={() => onNavClick(n.id)}
            >
              {n.icon}
              {n.label}
            </button>
          ))}
        </aside>
      )}

      {layout === 'top_hub' && (
        <header className="topbar">
          <span className="pill">B24</span>
          {navItems.map(n => (
            <button
              key={n.id}
              className={`chip ${section === n.id ? 'active' : ''}`}
              onClick={() => onNavClick(n.id)}
            >
              {n.label}
            </button>
          ))}
        </header>
      )}

      <main className={`main-area ${layout === 'classic_dock' ? 'with-dock' : ''}`}>
        {toast && (
          <div className="card" style={{ position: 'fixed', top: 18, right: 20, zIndex: 200, borderColor: 'var(--primary)' }}>
            {toast}
          </div>
        )}

        {section === 'tasks' && (
          <div className="col" style={{ gap: 14 }}>
            <div className="row between">
              <h2>Задачи ({visibleTasks.length})</h2>
              <div className="row">
                <button className={`chip ${hideCompleted ? 'active' : ''}`} onClick={() => setHideCompleted(!hideCompleted)}>
                  {hideCompleted ? 'Без завершённых' : 'С завершёнными'}
                </button>
                <button className="btn" onClick={loadTasks}><RefreshCw size={15} /> Обновить</button>
              </div>
            </div>
            <input className="input" placeholder="Поиск задач по названию или #ID…" value={taskSearch} onChange={e => setTaskSearch(e.target.value)} />
            <div className={selectedTask ? 'split' : 'grid-cards'}>
              <div className="col">
                {visibleTasks.map(t => (
                  <div key={t.id} className="card clickable col" onClick={() => openTask(t)}>
                    <div className="row between">
                      <span className={`pill ${String(t.status) === '5' ? 'green' : ''}`}>{STATUS_LABELS[String(t.status)] || 'В работе'}</span>
                      <span className="muted">#{t.id}</span>
                    </div>
                    <strong>{t.title}</strong>
                    <span className="muted">Срок: {fmtDate(t.deadline)}</span>
                  </div>
                ))}
              </div>
              {selectedTask && (
                <div className="card col" style={{ position: 'sticky', top: 0 }}>
                  <div className="row between">
                    <span className="pill">Задача #{selectedTask.id}</span>
                    <button className="btn danger" onClick={async () => {
                      await window.b24.rest('tasks.task.delete', { taskId: selectedTask.id });
                      setSelectedTask(null);
                      loadTasks();
                    }}><Trash2 size={14} /></button>
                  </div>
                  <h3>{selectedTask.title}</h3>
                  {selectedTask.description && <p className="muted">{cleanText(selectedTask.description)}</p>}
                  <div className="row wrap">
                    <button className="btn primary" onClick={async () => {
                      await window.b24.rest('tasks.task.complete', { taskId: selectedTask.id });
                      showToast('Задача завершена');
                      loadTasks();
                    }}>Завершить</button>
                  </div>
                  <hr style={{ border: 0, borderTop: '1px solid var(--border)' }} />
                  <strong>Серийные номера / Чек-лист ({taskChecklist.length})</strong>
                  <div className="row">
                    <textarea className="textarea" rows={2} placeholder="Вставьте или сканируйте серийные номера…" value={serialDraft} onChange={e => setSerialDraft(e.target.value)} />
                    <button className="btn primary" onClick={addSerials}><Plus size={15} /></button>
                  </div>
                  {taskChecklist.map((item: any) => (
                    <div key={item.ID} className="row between">
                      <span style={{ fontSize: 13, fontWeight: String(item.PARENT_ID) === '0' ? 700 : 400 }}>{item.TITLE}</span>
                      <button className="btn danger" style={{ padding: '4px 8px' }} onClick={async () => {
                        await window.b24.rest('task.checklistitem.delete', { TASKID: selectedTask.id, ITEMID: item.ID });
                        openTask(selectedTask);
                      }}>×</button>
                    </div>
                  ))}
                  <hr style={{ border: 0, borderTop: '1px solid var(--border)' }} />
                  <strong>Комментарии ({taskComments.length})</strong>
                  <div className="col" style={{ maxHeight: 200, overflowY: 'auto' }}>
                    {taskComments.map((c: any) => (
                      <div key={c.ID} className="card" style={{ padding: 10 }}>
                        <div className="row between">
                          <span className="pill">{c.AUTHOR_NAME || `#${c.AUTHOR_ID}`}</span>
                          <span className="muted">{fmtDate(c.POST_DATE)}</span>
                        </div>
                        <p style={{ fontSize: 13, marginTop: 4 }}>{cleanText(c.POST_MESSAGE)}</p>
                      </div>
                    ))}
                  </div>
                  <div className="row">
                    <input className="input" placeholder="Написать комментарий…" value={commentDraft} onChange={e => setCommentDraft(e.target.value)} />
                    <button className="btn primary" onClick={sendComment}>Отправить</button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {section === 'projects' && (
          <div className="col" style={{ gap: 14 }}>
            <div className="row between">
              <h2>Проекты ({projects.length})</h2>
              <button className="btn" onClick={loadProjects}><RefreshCw size={15} /> Обновить</button>
            </div>
            <div className="grid-cards">
              {projects.map(p => (
                <div key={p.ID} className="card clickable col" onClick={() => { openProject(p); setSection('production'); }}>
                  <div className="row between">
                    <span className="pill">{p.PROJECT === 'Y' ? 'Проект' : 'Группа'}</span>
                    <span className="muted">#{p.ID}</span>
                  </div>
                  <strong>{p.NAME}</strong>
                  <span className="muted">Участников: {p.NUMBER_OF_MEMBERS || 0}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        {section === 'production' && (
          <div className="col" style={{ gap: 14 }}>
            <div className="row between wrap">
              <h2>{selectedProject?.NAME || 'Производство'}</h2>
              <div className="row">
                <button className={`chip ${prodMode === 'assembler' ? 'active' : ''}`} onClick={() => setProdMode('assembler')}>Сборщик</button>
                <button className={`chip ${prodMode === 'coordinator' ? 'active' : ''}`} onClick={() => setProdMode('coordinator')}>Координатор (1С)</button>
                <button className={`chip ${prodMode === 'all' ? 'active' : ''}`} onClick={() => setProdMode('all')}>Все</button>
                <button className="btn" onClick={() => selectedProject && openProject(selectedProject)}><RefreshCw size={15} /></button>
              </div>
            </div>
            <div className="grid-cards">
              {prodSubtasks.map(t => (
                <div key={t.id} className="card col">
                  <div className="row between">
                    <span className="pill">{projectStages.find((s: any) => String(s.ID) === String(t.stageId))?.TITLE || STATUS_LABELS[String(t.status)]}</span>
                    <span className="muted">#{t.id}</span>
                  </div>
                  <strong>{t.title}</strong>
                  <span className="muted">Срок: {fmtDate(t.deadline)}</span>
                  <div className="row wrap">
                    <button className="btn" onClick={() => { openTask(t); setSection('tasks'); }}>Серийники / Комм.</button>
                    {prodMode === 'coordinator' ? (
                      <button className="btn primary" onClick={() => completeAsCoordinator(t)}>→ Сделаны</button>
                    ) : stage1c ? (
                      <button className="btn primary" onClick={() => moveStage(t.id, stage1c.ID, stage1c.TITLE)}>В 1С →</button>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {section === 'crm' && (
          <div className="col" style={{ gap: 14 }}>
            <div className="row between wrap">
              <div className="row wrap">
                {(['deals', 'leads', 'contacts', 'companies', 'activities'] as CrmTab[]).map(t => (
                  <button key={t} className={`chip ${crmTab === t ? 'active' : ''}`} onClick={() => { setCrmTab(t); loadCrm(t); }}>
                    {t === 'deals' ? 'Сделки' : t === 'leads' ? 'Лиды' : t === 'contacts' ? 'Контакты' : t === 'companies' ? 'Компании' : 'Дела'}
                  </button>
                ))}
              </div>
              <button className="btn" onClick={() => loadCrm(crmTab)}><RefreshCw size={15} /> Обновить</button>
            </div>
            {crmTab === 'deals' && dealCategories.length > 1 && (
              <div className="row wrap">
                {dealCategories.map(c => (
                  <button key={c.ID} className={`chip ${selectedCategoryId === String(c.ID) ? 'active' : ''}`} onClick={() => {
                    const id = String(c.ID);
                    setSelectedCategoryId(id);
                    loadCrm('deals', id);
                  }}>{c.NAME}</button>
                ))}
              </div>
            )}
            {crmTab === 'activities' && (
              <div className="row">
                <button className={`chip ${hideCompletedAct ? 'active' : ''}`} onClick={() => setHideCompletedAct(true)}>Активные</button>
                <button className={`chip ${!hideCompletedAct ? 'active' : ''}`} onClick={() => setHideCompletedAct(false)}>Все</button>
              </div>
            )}
            <input className="input" placeholder="Поиск в CRM…" value={crmSearch} onChange={e => setCrmSearch(e.target.value)} />
            <div className="grid-cards">
              {crmTab === 'deals' && deals.filter(d => !crmSearch || String(d.TITLE).toLowerCase().includes(crmSearch.toLowerCase())).map(d => (
                <div key={d.ID} className="card col">
                  <div className="row between">
                    <span className="pill">{dealStages.find((s: any) => s.STATUS_ID === d.STAGE_ID)?.NAME || d.STAGE_ID}</span>
                    <span className="muted">#{d.ID}</span>
                  </div>
                  <strong>{d.TITLE}</strong>
                  <span style={{ color: 'var(--primary)', fontWeight: 700 }}>{d.OPPORTUNITY} {d.CURRENCY_ID}</span>
                </div>
              ))}
              {crmTab === 'leads' && leads.map(l => (
                <div key={l.ID} className="card col">
                  <span className="pill amber">{l.STATUS_ID}</span>
                  <strong>{l.TITLE}</strong>
                </div>
              ))}
              {crmTab === 'contacts' && contacts.map(c => (
                <div key={c.ID} className="card col">
                  <strong>{[c.NAME, c.LAST_NAME].filter(Boolean).join(' ') || `Контакт #${c.ID}`}</strong>
                  <span className="muted">{c.PHONE?.[0]?.VALUE || ''}</span>
                </div>
              ))}
              {crmTab === 'companies' && companies.map(c => (
                <div key={c.ID} className="card col">
                  <strong>{c.TITLE}</strong>
                  <span className="muted">{c.PHONE?.[0]?.VALUE || ''}</span>
                </div>
              ))}
              {crmTab === 'activities' && activities.filter(a => (!hideCompletedAct || a.COMPLETED !== 'Y') && (!crmSearch || String(a.SUBJECT || '').toLowerCase().includes(crmSearch.toLowerCase()))).map(a => (
                <div key={a.ID} className="card col">
                  <div className="row between">
                    <span className={`pill ${a.COMPLETED === 'Y' ? 'green' : 'amber'}`}>{a.COMPLETED === 'Y' ? 'Выполнено' : 'Активно'}</span>
                    <button className="btn danger" style={{ padding: '3px 8px' }} onClick={async () => {
                      await window.b24.rest('crm.activity.delete', { id: a.ID });
                      loadCrm('activities');
                    }}><Trash2 size={13} /></button>
                  </div>
                  <strong>{a.SUBJECT}</strong>
                  <span className="muted">Срок: {fmtDate(a.DEADLINE)}</span>
                  <button className="btn" onClick={async () => {
                    await window.b24.rest('crm.activity.update', { id: a.ID, 'fields[COMPLETED]': a.COMPLETED === 'Y' ? 'N' : 'Y' });
                    loadCrm('activities');
                  }}>{a.COMPLETED === 'Y' ? 'Вернуть в работу' : 'Отметить выполненным'}</button>
                </div>
              ))}
            </div>
          </div>
        )}

        {section === 'notifications' && (
          <div className="col" style={{ gap: 12 }}>
            <div className="row between">
              <h2>Уведомления</h2>
              <div className="row">
                <button className="btn" onClick={async () => { await window.b24.rest('im.notify.read.all'); loadNotifications(); }}>Прочитать все</button>
                <button className="btn" onClick={loadNotifications}><RefreshCw size={15} /></button>
              </div>
            </div>
            {notifications.map((n: any) => (
              <div key={n.id} className="card col">
                <div className="row between">
                  <span className="pill">{n.notify_module || 'Битрикс24'}</span>
                  <span className="muted">{fmtDate(n.date)}</span>
                </div>
                <strong>{cleanText(n.title)}</strong>
                <span className="muted">{cleanText(n.text)}</span>
              </div>
            ))}
          </div>
        )}

        {section === 'settings' && (
          <div className="col" style={{ maxWidth: 760, gap: 16 }}>
            <h2>Настройки</h2>
            <div className="card col">
              <strong>Компоновка и навигация</strong>
              <div className="grid-cards">
                {LAYOUTS.map(l => (
                  <div key={l.id} className="card clickable col" style={{ borderColor: layout === l.id ? 'var(--primary)' : undefined }} onClick={() => setLayout(l.id)}>
                    <strong>{l.name}</strong>
                    <span className="muted">{l.desc}</span>
                  </div>
                ))}
              </div>
            </div>
            <div className="card col">
              <strong>Оформление</strong>
              <div className="grid-cards">
                {THEMES.map(t => (
                  <div key={t.id} className="card clickable col" style={{ borderColor: theme === t.id ? 'var(--primary)' : undefined }} onClick={() => setTheme(t.id)}>
                    <strong>{t.name}</strong>
                    <span className="muted">{t.desc}</span>
                  </div>
                ))}
              </div>
            </div>
            <div className="card row between">
              <div>
                <strong>{session.portalDomain}</strong>
                <div className="muted">User ID: {session.userId}</div>
              </div>
              <button className="btn danger" onClick={async () => { await window.b24.logout(); setSession(null); }}>
                <LogOut size={15} /> Выйти
              </button>
            </div>
          </div>
        )}
      </main>

      {layout === 'classic_dock' && (
        <nav className="dock-bottom">
          {navItems.map(n => (
            <button key={n.id} className={`nav-btn ${section === n.id ? 'active' : ''}`} style={{ width: 'auto' }} onClick={() => onNavClick(n.id)}>
              {n.icon}
              <span>{n.label}</span>
            </button>
          ))}
        </nav>
      )}
    </div>
  );
}
