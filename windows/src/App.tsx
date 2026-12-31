import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  Bell,
  Briefcase,
  Camera,
  CheckCircle2,
  CheckSquare,
  Download,
  Folder,
  FolderKanban,
  LayoutGrid,
  List,
  LogOut,
  Paperclip,
  Plus,
  RefreshCw,
  Send,
  Settings,
  Sparkles,
  Trash2,
  Truck,
  Wrench
} from 'lucide-react';
import {
  CrmTab,
  LAYOUTS,
  LayoutId,
  ReportPeriod,
  STATUS_LABELS,
  Section,
  THEMES,
  ThemeId,
  cleanText,
  deadlineCountdown,
  extractInvoice6,
  extractProductName,
  fmtDate,
  fmtMoney,
  generateSerials,
  isPowerOfAttorneyText,
  parseSerialExpectation,
  resolveTimelineFiles,
  stripAssemblyPrefix
} from './helpers';

interface AppUpdateInfo {
  currentVersion: string;
  hasUpdate: boolean;
  latestVersion?: string;
  tagName?: string;
  name?: string;
  body?: string;
  htmlUrl?: string;
  downloadUrl?: string | null;
  assetName?: string;
  assetSize?: number;
  error?: string;
}

declare global {
  interface Window {
    b24: {
      getSession: () => Promise<any>;
      login: (domain: string) => Promise<any>;
      logout: () => Promise<any>;
      rest: (method: string, params?: Record<string, any>, httpMethod?: string) => Promise<any>;
      uploadDiskFile: (payload: {
        uploadUrl: string;
        fieldName?: string;
        fileName: string;
        base64Data: string;
        mimeType?: string;
      }) => Promise<any>;
      openExternal: (url: string) => Promise<void>;
      notify: (title: string, body: string) => Promise<boolean>;
      getVersion: () => Promise<string>;
      checkUpdate: () => Promise<AppUpdateInfo>;
      downloadUpdate: (url: string, fileName: string) => Promise<{ ok?: boolean; path?: string; opened?: boolean; message?: string; error?: string }>;
      onUpdateProgress: (cb: (data: { received: number; total: number; percent: number }) => void) => () => void;
    };
  }
}

function getStageTone(color?: string) {
  if (!color) return {};
  const hex = color.replace('#', '').trim();
  if (hex.length !== 6) return {};
  return { background: `#${hex}28`, color: `#${hex}`, border: `1px solid #${hex}55` };
}

function isNotificationUnread(n: any): boolean {
  const raw = String(n?.notify_read ?? n?.read ?? 'Y').trim().toLowerCase();
  return raw === 'n' || raw === 'false' || raw === '0';
}

function sanitizeDiskName(raw: string, fallback: string): string {
  const c = String(raw || '').replace(/[\\/:*?"<>|\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '');
  return (c || fallback).slice(0, 100);
}

function stripShipPrefix(raw: string): string {
  return String(raw || '').replace(/\bотгрузить\b/gi, '').replace(/^\s*[-—:·|]+\s*/, '').trim();
}

function encodeDiskUrlPath(rawUrl: string): string {
  const trimmed = String(rawUrl || '').trim();
  const schemeIdx = trimmed.indexOf('://');
  if (schemeIdx < 0) return trimmed.replace(/ /g, '%20');
  const afterScheme = trimmed.slice(schemeIdx + 3);
  const pathStart = afterScheme.indexOf('/');
  if (pathStart < 0) return trimmed;
  const origin = trimmed.slice(0, schemeIdx + 3 + pathStart);
  const rest = afterScheme.slice(pathStart);
  const qIdx = rest.indexOf('?');
  const hIdx = rest.indexOf('#');
  const splitIdx = [qIdx, hIdx].filter(i => i >= 0).reduce((m, v) => Math.min(m, v), rest.length);
  const pathPart = rest.slice(0, splitIdx);
  const suffix = rest.slice(splitIdx);
  const encodedPath = pathPart.split('/').map(seg => {
    if (!seg) return '';
    let decoded = seg;
    try { decoded = decodeURIComponent(seg); } catch {}
    return encodeURIComponent(decoded).replace(/%28/g, '(').replace(/%29/g, ')');
  }).join('/');
  return origin + encodedPath + suffix;
}

async function fileToBase64(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

interface ShipPlaceDraft {
  id: string;
  name: string;
  general: File[];
  optional: File[];
}

interface UploadedShipInfo {
  folderId: string;
  folderName: string;
  folderUrl: string;
  externalUrl?: string;
  dealId: string;
  dealTitle: string;
  places: { name: string; generalCount: number; optionalCount: number }[];
  totalPhotos: number;
  uploadedAt: string;
}

interface TaskGroup {
  key: string;
  parentTask: any | null;
  parentId: string;
  parentTitle: string;
  subtasks: any[];
}

function groupTasksByParent(list: any[], knownById: Record<string, any>): TaskGroup[] {
  const groups = new Map<string, TaskGroup>();
  const order: string[] = [];

  const ensureGroup = (key: string, parentId: string, parentTask: any | null) => {
    let g = groups.get(key);
    if (!g) {
      const resolved = parentTask || knownById[parentId] || null;
      g = {
        key,
        parentTask: resolved && list.some(x => String(x.id) === String(resolved.id)) ? resolved : parentTask,
        parentId,
        parentTitle: resolved?.title || `Родительская задача #${parentId}`,
        subtasks: []
      };
      groups.set(key, g);
      order.push(key);
    } else if (parentTask && !g.parentTask) {
      g.parentTask = parentTask;
      g.parentTitle = parentTask.title || g.parentTitle;
    }
    return g;
  };

  for (const t of list) {
    const pid = t.parentId && String(t.parentId) !== '0' ? String(t.parentId) : '';
    if (pid) {
      const g = ensureGroup(pid, pid, null);
      g.subtasks.push(t);
    } else {
      ensureGroup(String(t.id), String(t.id), t);
    }
  }

  return order.map(k => groups.get(k)!);
}

export default function App() {
  const [session, setSession] = useState<any>(null);
  const [domainInput, setDomainInput] = useState(localStorage.getItem('b24_domain') || '');
  const [authError, setAuthError] = useState('');
  const [loading, setLoading] = useState(false);

  const [section, setSection] = useState<Section>('tasks');
  const [theme, setTheme] = useState<ThemeId>((localStorage.getItem('b24_theme') as ThemeId) || 'liquid_glass');
  const [layout, setLayout] = useState<LayoutId>((localStorage.getItem('b24_layout') as LayoutId) || 'side_rail');
  const [desktopNotify, setDesktopNotify] = useState(localStorage.getItem('b24_win_notify') !== '0');

  // Core data
  const [tasks, setTasks] = useState<any[]>([]);
  const [projects, setProjects] = useState<any[]>([]);
  const [stagesCache, setStagesCache] = useState<Record<string, any[]>>({});
  const [hideCompleted, setHideCompleted] = useState(true);
  const [groupByParent, setGroupByParent] = useState(true);
  const [collapsedParents, setCollapsedParents] = useState<Set<string>>(new Set());
  const [taskStatusFilter, setTaskStatusFilter] = useState<'all' | '3' | '2' | '5'>('all');
  const [taskSearch, setTaskSearch] = useState('');
  const [showCreateTask, setShowCreateTask] = useState(false);
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [newTaskDesc, setNewTaskDesc] = useState('');

  // Selected task details
  const [selectedTask, setSelectedTask] = useState<any>(null);
  const [taskChecklist, setTaskChecklist] = useState<any[]>([]);
  const [taskComments, setTaskComments] = useState<any[]>([]);
  const [parentComments, setParentComments] = useState<any[]>([]);
  const [showParentComments, setShowParentComments] = useState(false);
  const [taskCrmFiles, setTaskCrmFiles] = useState<{ id: string; name: string; url: string }[]>([]);
  const [taskCrmTimeline, setTaskCrmTimeline] = useState<any[]>([]);
  const [taskCrmLabel, setTaskCrmLabel] = useState('');
  const [taskCrmDealId, setTaskCrmDealId] = useState('');
  const [taskCrmDealTitle, setTaskCrmDealTitle] = useState('');
  const [commentDraft, setCommentDraft] = useState('');
  const [checklistDraft, setChecklistDraft] = useState('');
  const [serialDraft, setSerialDraft] = useState('');
  const [kitNomenclature, setKitNomenclature] = useState('');
  const [showProductsModal, setShowProductsModal] = useState(false);
  const [productCandidates, setProductCandidates] = useState<string[]>([]);
  const [selectedProductIdx, setSelectedProductIdx] = useState<Set<number>>(new Set());

  // Projects / Production
  const [selectedProject, setSelectedProject] = useState<any>(null);
  const [projectTasks, setProjectTasks] = useState<any[]>([]);
  const [projectStages, setProjectStages] = useState<any[]>([]);
  const [projectStageFilter, setProjectStageFilter] = useState<string | null>(null);
  const [projectHideCompleted, setProjectHideCompleted] = useState(true);
  const [prodMode, setProdMode] = useState<'assembler' | 'coordinator' | 'all' | 'summary'>('assembler');
  const [prodScope, setProdScope] = useState<'all' | 'orders' | 'stock'>('all');
  const [summaryFilter, setSummaryFilter] = useState<'active' | 'all' | 'overdue'>('active');
  const [summarySearch, setSummarySearch] = useState('');

  // Storekeeper
  const [storeMode, setStoreMode] = useState<'receive' | 'ship'>('receive');
  const [storeSearch, setStoreSearch] = useState('');
  const [storeShowAll, setStoreShowAll] = useState(false);
  const [showShipPhotoModal, setShowShipPhotoModal] = useState(false);
  const [shipFolderName, setShipFolderName] = useState('');
  const [shipPlaces, setShipPlaces] = useState<ShipPlaceDraft[]>([
    { id: 'place_1', name: 'Место 1', general: [], optional: [] }
  ]);
  const [shipUploading, setShipUploading] = useState(false);
  const [shipUploadStatus, setShipUploadStatus] = useState('');
  const [shipUploadsByTask, setShipUploadsByTask] = useState<Record<string, UploadedShipInfo>>(() => {
    try {
      return JSON.parse(localStorage.getItem('b24_ship_uploads') || '{}') || {};
    } catch {
      return {};
    }
  });

  // QC / Disk
  const [qcRootName, setQcRootName] = useState<'ОТК' | 'Отгрузки'>('ОТК');
  const [qcScope, setQcScope] = useState<'all' | 'orders' | 'stock'>('all');
  const [qcRoot, setQcRoot] = useState<any>(null);
  const [qcStack, setQcStack] = useState<any[]>([]);
  const [qcFolders, setQcFolders] = useState<any[]>([]);
  const [qcFiles, setQcFiles] = useState<any[]>([]);
  const [qcSearch, setQcSearch] = useState('');
  const [qcUploading, setQcUploading] = useState(false);
  const [qcUploadParent, setQcUploadParent] = useState('');
  const [qcUploadProduct, setQcUploadProduct] = useState('');
  const [qcUploadSerial, setQcUploadSerial] = useState('');
  const [qcPhotoGeneral, setQcPhotoGeneral] = useState<File[]>([]);
  const [qcPhotoKit, setQcPhotoKit] = useState<File[]>([]);
  const [qcPhotoLabel, setQcPhotoLabel] = useState<File[]>([]);
  const [qcPhotoPack, setQcPhotoPack] = useState<File[]>([]);
  const [qcAllowSingle, setQcAllowSingle] = useState(false);
  const [showQcUploadModal, setShowQcUploadModal] = useState(false);
  const [pendingCopyMatches, setPendingCopyMatches] = useState<{
    serialNumber: string;
    sourcePath: string;
    isFromStock: boolean;
    photos: any[];
  }[]>([]);
  const [copyingQcPhotos, setCopyingQcPhotos] = useState(false);

  // CRM
  const [crmTab, setCrmTab] = useState<CrmTab>('deals');
  const [deals, setDeals] = useState<any[]>([]);
  const [dealCategories, setDealCategories] = useState<any[]>([]);
  const [selectedCategoryId, setSelectedCategoryId] = useState('0');
  const [dealStages, setDealStages] = useState<any[]>([]);
  const [isKanban, setIsKanban] = useState(false);
  const [leads, setLeads] = useState<any[]>([]);
  const [contacts, setContacts] = useState<any[]>([]);
  const [companies, setCompanies] = useState<any[]>([]);
  const [activities, setActivities] = useState<any[]>([]);
  const [crmSearch, setCrmSearch] = useState('');
  const [selectedDeal, setSelectedDeal] = useState<any>(null);
  const [selectedDealProducts, setSelectedDealProducts] = useState<any[]>([]);
  const [selectedDealComments, setSelectedDealComments] = useState<any[]>([]);

  // Reports
  const [reportDeals, setReportDeals] = useState<any[]>([]);
  const [reportProducts, setReportProducts] = useState<Record<string, any[]>>({});
  const [reportTab, setReportTab] = useState<'products' | 'counterparties'>('products');
  const [reportOnlyWon, setReportOnlyWon] = useState(false);
  const [reportPeriod, setReportPeriod] = useState<ReportPeriod>('month');
  const [reportFrom, setReportFrom] = useState('');
  const [reportTo, setReportTo] = useState('');
  const [reportSort, setReportSort] = useState<'revenue' | 'qty' | 'freq'>('revenue');
  const [reportSearch, setReportSearch] = useState('');
  const [reportLoading, setReportLoading] = useState(false);

  // Notifications
  const [notifications, setNotifications] = useState<any[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const lastNotifyIdRef = useRef<number>(Number(localStorage.getItem('b24_last_notify_id') || '0'));

  // App updates
  const [appVersion, setAppVersion] = useState('2.1.2');
  const [updateInfo, setUpdateInfo] = useState<AppUpdateInfo | null>(null);
  const [updateChecking, setUpdateChecking] = useState(false);
  const [updateStatusText, setUpdateStatusText] = useState('');
  const [showUpdateModal, setShowUpdateModal] = useState(false);
  const [updateDownloading, setUpdateDownloading] = useState(false);
  const [updateProgress, setUpdateProgress] = useState(0);

  const [toast, setToast] = useState('');
  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(''), 3200);
  };

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('b24_theme', theme);
  }, [theme]);

  useEffect(() => {
    localStorage.setItem('b24_layout', layout);
  }, [layout]);

  useEffect(() => {
    localStorage.setItem('b24_win_notify', desktopNotify ? '1' : '0');
  }, [desktopNotify]);

  const checkForUpdates = async (manual = false) => {
    setUpdateChecking(true);
    if (manual) setUpdateStatusText('Проверка обновлений…');
    try {
      const info = await window.b24.checkUpdate();
      setUpdateInfo(info);
      if (info?.error) {
        if (manual) {
          setUpdateStatusText(`Не удалось проверить: ${info.error}`);
          showToast(`Ошибка проверки обновлений: ${info.error}`);
        }
      } else if (info?.hasUpdate) {
        setUpdateStatusText(`Доступна новая версия v${info.latestVersion}`);
        setShowUpdateModal(true);
      } else {
        setUpdateStatusText(`У вас актуальная версия (v${info?.currentVersion || appVersion})`);
        if (manual) showToast(`У вас актуальная версия (v${info?.currentVersion || appVersion})`);
      }
    } finally {
      setUpdateChecking(false);
    }
  };

  const handleDownloadUpdate = async () => {
    if (!updateInfo?.downloadUrl) {
      if (updateInfo?.htmlUrl) window.b24.openExternal(updateInfo.htmlUrl);
      return;
    }
    setUpdateDownloading(true);
    setUpdateProgress(0);
    const res = await window.b24.downloadUpdate(
      updateInfo.downloadUrl,
      updateInfo.assetName || `Bitrix24Tasks-${updateInfo.latestVersion}-x64.exe`
    );
    setUpdateDownloading(false);
    if (res?.error) {
      showToast(`Ошибка скачивания: ${res.error}`);
      return;
    }
    setUpdateProgress(100);
    showToast(res?.opened ? 'Обновление скачано и запущено' : (res?.message || 'Файл сохранён в Загрузки'));
  };

  useEffect(() => {
    window.b24.getVersion().then(v => { if (v) setAppVersion(v); }).catch(() => {});
    const off = window.b24.onUpdateProgress(p => setUpdateProgress(p.percent || 0));
    window.b24.getSession().then(s => {
      if (s) {
        setSession(s);
        setDomainInput(s.portalDomain);
      }
    });
    checkForUpdates(false);
    return () => { off(); };
  }, []);

  useEffect(() => {
    if (!session) return;
    loadTasks();
    loadProjects();
    loadNotifications(false);
    const timer = setInterval(() => loadNotifications(true), 60_000);
    return () => clearInterval(timer);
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

  // ---- DATA LOADERS ----

  const loadTasks = async () => {
    setLoading(true);
    const first = await window.b24.rest('tasks.task.list', {
      'order[ID]': 'desc',
      start: '0',
      'select[]': ['ID', 'TITLE', 'DESCRIPTION', 'STATUS', 'PRIORITY', 'DEADLINE', 'RESPONSIBLE_ID', 'GROUP_ID', 'STAGE_ID', 'PARENT_ID', 'COMMENTS_COUNT', 'UF_CRM_TASK']
    }, 'GET');
    if (checkSessionError(first)) { setLoading(false); return; }
    let all = first?.result?.tasks || [];
    const total = Number(first?.total || all.length);
    const step = Number(first?.next || 50);
    if (total > all.length) {
      const offsets: number[] = [];
      for (let off = step; off < Math.min(total, 500); off += step) offsets.push(off);
      const rest = await Promise.all(offsets.map(off =>
        window.b24.rest('tasks.task.list', {
          'order[ID]': 'desc',
          start: String(off),
          'select[]': ['ID', 'TITLE', 'DESCRIPTION', 'STATUS', 'PRIORITY', 'DEADLINE', 'RESPONSIBLE_ID', 'GROUP_ID', 'STAGE_ID', 'PARENT_ID', 'COMMENTS_COUNT', 'UF_CRM_TASK']
        }, 'GET')
      ));
      rest.forEach(r => { if (Array.isArray(r?.result?.tasks)) all = all.concat(r.result.tasks); });
    }
    const unique = Array.from(new Map(all.map((t: any) => [String(t.id), t])).values());
    setTasks(unique);
    setLoading(false);
    preloadStagesBatch(unique);
  };

  const preloadStagesBatch = async (taskList: any[]) => {
    const gids = Array.from(new Set(
      taskList.map(t => String(t.groupId || '0').trim()).filter(g => g && g !== '0')
    )).filter(g => !stagesCache[g]).slice(0, 50);
    if (!gids.length) return;
    const params: Record<string, any> = { halt: '0' };
    gids.forEach(g => { params[`cmd[g_${g}]`] = `task.stages.get?entityId=${g}`; });
    const res = await window.b24.rest('batch', params);
    const batchRes = res?.result?.result || {};
    const updates: Record<string, any[]> = {};
    gids.forEach(g => {
      const raw = batchRes[`g_${g}`];
      const vals = Array.isArray(raw) ? raw : (raw && typeof raw === 'object' ? Object.values(raw) : []);
      if (vals.length) {
        updates[g] = vals.sort((a: any, b: any) => Number(a.SORT || 0) - Number(b.SORT || 0));
      }
    });
    if (Object.keys(updates).length) setStagesCache(prev => ({ ...prev, ...updates }));
  };

  const loadProjects = async () => {
    const res = await window.b24.rest('sonet_group.get', { 'ORDER[ID]': 'DESC' }, 'GET');
    if (checkSessionError(res)) return;
    const list = Array.isArray(res?.result) ? res.result : [];
    setProjects(list);
    const prod = list.find((p: any) => String(p.NAME || '').toLowerCase().includes('производств')) || list[0];
    if (prod && !selectedProject) openProject(prod);
  };

  const openProject = async (project: any) => {
    setSelectedProject(project);
    setProjectStageFilter(null);
    const [tRes, sRes] = await Promise.all([
      window.b24.rest('tasks.task.list', {
        'filter[GROUP_ID]': project.ID,
        'order[ID]': 'desc',
        'select[]': ['ID', 'TITLE', 'DESCRIPTION', 'STATUS', 'DEADLINE', 'STAGE_ID', 'PARENT_ID', 'GROUP_ID', 'COMMENTS_COUNT', 'UF_CRM_TASK']
      }, 'GET'),
      window.b24.rest('task.stages.get', { entityId: project.ID })
    ]);
    const list = tRes?.result?.tasks || [];
    setProjectTasks(list);
    const sRaw = sRes?.result || {};
    const stages = (Array.isArray(sRaw) ? sRaw : Object.values(sRaw))
      .sort((a: any, b: any) => Number(a.SORT || 0) - Number(b.SORT || 0));
    setProjectStages(stages);
    setStagesCache(prev => ({ ...prev, [String(project.ID)]: stages }));
  };

  const openTask = async (task: any, modeHint?: 'receive' | 'ship') => {
    setSelectedTask(task);
    setShowParentComments(false);
    setTaskCrmFiles([]);
    setTaskCrmTimeline([]);
    setTaskCrmLabel('');
    setTaskCrmDealId('');
    setTaskCrmDealTitle('');
    setSerialDraft('');
    setKitNomenclature('');
    const parentTask = task.parentId && task.parentId !== '0'
      ? (projectTasks.find(t => String(t.id) === String(task.parentId)) || tasks.find(t => String(t.id) === String(task.parentId)))
      : null;

    const [clRes, cmRes, pCmRes] = await Promise.all([
      window.b24.rest('task.checklistitem.getlist', { TASKID: task.id }),
      window.b24.rest('task.commentitem.getlist', { TASKID: task.id, 'ORDER[ID]': 'asc' }),
      parentTask ? window.b24.rest('task.commentitem.getlist', { TASKID: parentTask.id, 'ORDER[ID]': 'asc' }) : Promise.resolve(null)
    ]);
    setTaskChecklist(Array.isArray(clRes?.result) ? clRes.result : []);
    setTaskComments(Array.isArray(cmRes?.result) ? cmRes.result : []);
    setParentComments(Array.isArray(pCmRes?.result) ? pCmRes.result : []);

    // Resolve CRM timeline & files (explicit binding OR deal title without Получение/Отгрузить)
    const rawBindings: string[] = Array.isArray(task.ufCrmTask) ? task.ufCrmTask : [];
    const dealBind = rawBindings.find(b => b.startsWith('D_'));
    let entityType = '';
    let entityId = '';
    if (dealBind) {
      entityType = 'deal';
      entityId = dealBind.slice(2);
      setTaskCrmDealId(entityId);
      setTaskCrmLabel(`Сделка #${entityId}`);
      try {
        const dGet = await window.b24.rest('crm.deal.get', { id: entityId }, 'GET');
        const dt = String(dGet?.result?.TITLE || '').trim();
        if (dt) {
          setTaskCrmDealTitle(dt);
          setTaskCrmLabel(`Сделка: ${dt}`);
        }
      } catch {}
    } else if (modeHint) {
      const stripRe = modeHint === 'receive' ? /\bполучение\b/gi : /\bотгрузить\b/gi;
      const query = String(task.title || '').replace(stripRe, '').replace(/^\s*[-—:·|]+\s*/, '').trim();
      if (query) {
        const dRes = await window.b24.rest('crm.deal.list', { 'filter[%TITLE]': query, 'order[ID]': 'DESC', 'select[]': ['ID', 'TITLE'] }, 'GET');
        const found = (dRes?.result || []).find((d: any) => String(d.TITLE).toLowerCase() === query.toLowerCase()) || dRes?.result?.[0];
        if (found) {
          entityType = 'deal';
          entityId = String(found.ID);
          setTaskCrmDealId(entityId);
          setTaskCrmDealTitle(String(found.TITLE || '').trim());
          setTaskCrmLabel(`Сделка: ${found.TITLE}`);
        }
      }
    }
    if (entityType && entityId) {
      const tRes = await window.b24.rest('crm.timeline.comment.list', {
        'filter[ENTITY_ID]': entityId,
        'filter[ENTITY_TYPE]': entityType,
        'order[ID]': 'DESC',
        'select[]': ['ID', 'CREATED', 'COMMENT', 'FILES']
      }, 'GET');
      const timeline = Array.isArray(tRes?.result) ? tRes.result : [];
      setTaskCrmTimeline(timeline);
      setTaskCrmFiles(timeline.flatMap(resolveTimelineFiles));
    }
  };

  const createTask = async () => {
    if (!newTaskTitle.trim()) return;
    await window.b24.rest('tasks.task.add', {
      'fields[TITLE]': newTaskTitle.trim(),
      'fields[DESCRIPTION]': newTaskDesc.trim(),
      'fields[RESPONSIBLE_ID]': session?.userId || undefined
    });
    setNewTaskTitle('');
    setNewTaskDesc('');
    setShowCreateTask(false);
    showToast('Задача создана');
    loadTasks();
  };

  const runTaskAction = async (taskId: string, action: 'start' | 'pause' | 'complete' | 'renew' | 'defer', label: string) => {
    const res = await window.b24.rest(`tasks.task.${action}`, { taskId });
    if (res?.error) { showToast(res.error_description || res.error); return; }
    showToast(label);
    loadTasks();
    if (selectedProject) openProject(selectedProject);
    if (selectedTask && String(selectedTask.id) === String(taskId) && action === 'complete') setSelectedTask(null);
  };

  const moveTaskStage = async (taskId: string, stageId: string, stageTitle?: string) => {
    const res = await window.b24.rest('task.stages.movetask', { id: taskId, stageId });
    if (res?.error) { showToast(res.error_description || res.error); return; }
    showToast(stageTitle ? `Переведено в «${stageTitle}»` : 'Стадия обновлена');
    if (selectedProject) openProject(selectedProject);
    loadTasks();
  };

  const addChecklistItem = async (taskId: string, title: string) => {
    if (!title.trim()) return;
    await window.b24.rest('task.checklistitem.add', { TASKID: taskId, 'FIELDS[TITLE]': title.trim() });
    setChecklistDraft('');
    if (selectedTask) openTask(selectedTask);
  };

  const toggleChecklist = async (item: any) => {
    if (!selectedTask) return;
    const isComplete = String(item.IS_COMPLETE).toUpperCase() === 'Y';
    await window.b24.rest(isComplete ? 'task.checklistitem.renew' : 'task.checklistitem.complete', {
      TASKID: selectedTask.id,
      ITEMID: item.ID
    });
    const clRes = await window.b24.rest('task.checklistitem.getlist', { TASKID: selectedTask.id });
    setTaskChecklist(Array.isArray(clRes?.result) ? clRes.result : []);
  };

  const addSerials = async () => {
    if (!selectedTask || !serialDraft.trim()) return;
    const exp = parseSerialExpectation(String(selectedTask.title || ''));
    const nom = kitNomenclature.trim();
    const entries = serialDraft
      .split(/[,;\n]+/)
      .map(s => s.trim())
      .filter(Boolean)
      .map(sn => (exp.isKit && nom && !sn.includes('(') ? `${sn} (${nom})` : sn));
    if (!entries.length) return;

    const header = taskChecklist.find(i => String(i.PARENT_ID) === '0' && String(i.TITLE || '').trim().toLowerCase() === 'серийные номера');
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
    showToast(`Добавлено серийников: ${entries.length}`);
    openTask(selectedTask);

    // Search for existing QC photos for newly added serial numbers (e.g. from stock build)
    const parentTask = selectedTask.parentId && selectedTask.parentId !== '0'
      ? (projectTasks.find(t => String(t.id) === String(selectedTask.parentId)) || tasks.find(t => String(t.id) === String(selectedTask.parentId)))
      : null;
    const excludeParent = sanitizeDiskName(stripAssemblyPrefix(parentTask?.title || selectedTask.title || ''), '').toLowerCase();
    try {
      const root = await ensureQcRoot();
      if (root) {
        const pRes = await window.b24.rest('disk.folder.getchildren', { id: root.ID });
        const parentFolders = (Array.isArray(pRes?.result) ? pRes.result : [])
          .filter((i: any) => i.TYPE === 'folder' && String(i.NAME).toLowerCase() !== excludeParent)
          .sort((a: any, b: any) => {
            const sa = String(a.NAME).toLowerCase().includes('склад') ? 1 : 0;
            const sb = String(b.NAME).toLowerCase().includes('склад') ? 1 : 0;
            return sb - sa;
          });
        const matches: { serialNumber: string; sourcePath: string; isFromStock: boolean; photos: any[] }[] = [];
        for (const entry of entries) {
          const cleanSn = entry.split('(')[0].trim();
          if (!cleanSn) continue;
          const targetSn = sanitizeDiskName(cleanSn, cleanSn).toLowerCase();
          let found = false;
          for (const pf of parentFolders) {
            if (found) break;
            const l2Res = await window.b24.rest('disk.folder.getchildren', { id: pf.ID });
            const l2Folders = (Array.isArray(l2Res?.result) ? l2Res.result : []).filter((i: any) => i.TYPE === 'folder');
            for (const item of l2Folders) {
              if (found) break;
              const nm = String(item.NAME).toLowerCase();
              if (nm === cleanSn.toLowerCase() || nm === targetSn) {
                const phRes = await window.b24.rest('disk.folder.getchildren', { id: item.ID });
                const imgs = (Array.isArray(phRes?.result) ? phRes.result : []).filter((f: any) => f.TYPE === 'file');
                if (imgs.length) {
                  matches.push({
                    serialNumber: cleanSn,
                    sourcePath: `ОТК / ${pf.NAME} / ${item.NAME}`,
                    isFromStock: String(pf.NAME).toLowerCase().includes('склад'),
                    photos: imgs
                  });
                  found = true;
                  break;
                }
              }
              const l3Res = await window.b24.rest('disk.folder.getchildren', { id: item.ID });
              const snFolder = (Array.isArray(l3Res?.result) ? l3Res.result : []).find(
                (i: any) => i.TYPE === 'folder' && (String(i.NAME).toLowerCase() === cleanSn.toLowerCase() || String(i.NAME).toLowerCase() === targetSn)
              );
              if (snFolder) {
                const phRes = await window.b24.rest('disk.folder.getchildren', { id: snFolder.ID });
                const imgs = (Array.isArray(phRes?.result) ? phRes.result : []).filter((f: any) => f.TYPE === 'file');
                if (imgs.length) {
                  matches.push({
                    serialNumber: cleanSn,
                    sourcePath: `ОТК / ${pf.NAME} / ${item.NAME} / ${snFolder.NAME}`,
                    isFromStock: String(pf.NAME).toLowerCase().includes('склад'),
                    photos: imgs
                  });
                  found = true;
                  break;
                }
              }
            }
          }
        }
        if (matches.length) setPendingCopyMatches(matches);
      }
    } catch {}
  };

  const confirmCopyQcPhotos = async () => {
    if (!selectedTask || !pendingCopyMatches.length) return;
    setCopyingQcPhotos(true);
    try {
      const root = await ensureQcRoot();
      if (!root) throw new Error('Не найден Диск');
      const parentTask = selectedTask.parentId && selectedTask.parentId !== '0'
        ? (projectTasks.find(t => String(t.id) === String(selectedTask.parentId)) || tasks.find(t => String(t.id) === String(selectedTask.parentId)))
        : null;
      const targetParent = stripAssemblyPrefix(parentTask?.title || selectedTask.title || '');
      const targetProduct = parentTask ? extractProductName(selectedTask.title || '') : '';
      const pFolder = await ensureSubfolder(root.ID, targetParent);
      const prodFolder = targetProduct ? await ensureSubfolder(pFolder.ID, targetProduct) : null;
      let totalCopied = 0;
      for (const m of pendingCopyMatches) {
        const destSnFolder = await ensureSubfolder((prodFolder || pFolder).ID, m.serialNumber);
        let cCount = 0;
        for (const f of m.photos) {
          const cp = await window.b24.rest('disk.file.copyto', { id: f.ID, targetFolderId: destSnFolder.ID });
          if (!cp?.error) cCount++;
        }
        totalCopied += cCount;
        await window.b24.rest('task.commentitem.add', {
          TASKID: selectedTask.id,
          'FIELDS[POST_MESSAGE]': `ОТК · Скопированы фото для S/N ${m.serialNumber}\nИсточник: ${m.sourcePath}\nФайлов: ${cCount}`
        });
      }
      setPendingCopyMatches([]);
      showToast(`Скопировано фото ОТК: ${totalCopied}`);
      openTask(selectedTask);
    } catch (err: any) {
      showToast(err?.message || 'Ошибка копирования фото');
    } finally {
      setCopyingQcPhotos(false);
    }
  };

  const handleGenerateSerials = async () => {
    if (!selectedTask) return;
    const parentTask = selectedTask.parentId && selectedTask.parentId !== '0'
      ? (projectTasks.find(t => String(t.id) === String(selectedTask.parentId)) || tasks.find(t => String(t.id) === String(selectedTask.parentId)))
      : null;
    const inv = extractInvoice6(parentTask?.title || selectedTask.title);
    if (!inv) {
      showToast('В названии родительской задачи не найдены 6 цифр номера счёта');
      return;
    }
    const siblingIds = selectedTask.parentId && selectedTask.parentId !== '0'
      ? projectTasks.filter(t => String(t.parentId) === String(selectedTask.parentId) && String(t.id) !== String(selectedTask.id)).map(t => String(t.id))
      : [];
    const existing: string[] = taskChecklist.filter(i => String(i.PARENT_ID) !== '0').map(i => String(i.TITLE || ''));
    if (siblingIds.length) {
      const params: Record<string, any> = { halt: '0' };
      siblingIds.slice(0, 50).forEach(id => { params[`cmd[t_${id}]`] = `task.checklistitem.getlist?TASKID=${id}`; });
      const bRes = await window.b24.rest('batch', params);
      const bMap = bRes?.result?.result || {};
      Object.values(bMap).forEach((arr: any) => {
        if (Array.isArray(arr)) arr.filter(i => String(i.PARENT_ID) !== '0').forEach(i => existing.push(String(i.TITLE || '')));
      });
    }
    const draftLines = serialDraft.split(/[,;\n]+/).map(s => s.trim()).filter(Boolean);
    const exp = parseSerialExpectation(String(selectedTask.title || ''));
    const needed = !exp.isKit && exp.expected ? Math.max(1, exp.expected - existing.filter(x => taskChecklist.some(c => c.TITLE === x)).length - draftLines.length) : 1;
    const gen = generateSerials(inv, needed, [...existing, ...draftLines]);
    setSerialDraft([...draftLines, ...gen].join('\n'));
    showToast(`Сгенерировано ${gen.length} шт. (счёт ${inv})`);
  };

  const sendComment = async () => {
    if (!selectedTask || !commentDraft.trim()) return;
    const parentTask = selectedTask.parentId && selectedTask.parentId !== '0'
      ? (projectTasks.find(t => String(t.id) === String(selectedTask.parentId)) || tasks.find(t => String(t.id) === String(selectedTask.parentId)))
      : null;
    const targetId = showParentComments && parentTask ? parentTask.id : selectedTask.id;
    await window.b24.rest('task.commentitem.add', {
      TASKID: targetId,
      'FIELDS[POST_MESSAGE]': commentDraft.trim()
    });
    setCommentDraft('');
    showToast('Комментарий отправлен');
    openTask(selectedTask);
  };

  const openProductsForSubtasks = async () => {
    if (!selectedTask) return;
    const binds: string[] = Array.isArray(selectedTask.ufCrmTask) ? selectedTask.ufCrmTask : [];
    const dealBind = binds.find(b => b.startsWith('D_'));
    if (!dealBind) { showToast('У задачи нет привязанной сделки CRM'); return; }
    const res = await window.b24.rest('crm.deal.productrows.get', { id: dealBind.slice(2) }, 'GET');
    const rows = Array.isArray(res?.result) ? res.result : [];
    const base = stripAssemblyPrefix(String(selectedTask.title || ''));
    const list = rows.map((r: any) => {
      const q = Number(r.QUANTITY || 1);
      const qStr = q % 1 === 0 ? String(q) : q.toFixed(2);
      const u = String(r.MEASURE_NAME || 'шт.').replace(/\.$/, '');
      return `${base ? `${base} | ` : ''}${r.PRODUCT_NAME || 'Товар'} - ${qStr}${u}`;
    });
    setProductCandidates(list);
    setSelectedProductIdx(new Set(list.map((_, i) => i)));
    setShowProductsModal(true);
  };

  const createSubtasksFromProducts = async (targetStageId: string | null) => {
    if (!selectedTask) return;
    const chosen = productCandidates.filter((_, i) => selectedProductIdx.has(i));
    if (!chosen.length) return;
    const gid = selectedTask.groupId && selectedTask.groupId !== '0' ? selectedTask.groupId : undefined;
    for (const title of chosen) {
      const params: Record<string, any> = {
        'fields[TITLE]': title,
        'fields[PARENT_ID]': selectedTask.id,
        'fields[RESPONSIBLE_ID]': session?.userId || undefined
      };
      if (gid) params['fields[GROUP_ID]'] = gid;
      if (selectedTask.deadline) params['fields[DEADLINE]'] = selectedTask.deadline;
      if (targetStageId) params['fields[STAGE_ID]'] = targetStageId;
      const addRes = await window.b24.rest('tasks.task.add', params);
      const newId = addRes?.result?.task?.id;
      if (targetStageId && newId) {
        await window.b24.rest('task.stages.movetask', { id: newId, stageId: targetStageId });
      }
    }
    // Auto-move parent "Сборка..." task to "Производство"
    if (gid && String(selectedTask.title || '').toLowerCase().includes('сборка')) {
      const stages = stagesCache[String(gid)] || [];
      const prodSt = stages.find(s => String(s.TITLE || '').trim().toLowerCase() === 'производство')
        || stages.find(s => {
          const t = String(s.TITLE || '').toLowerCase();
          return t.includes('производство') && !t.includes('отчет') && !t.includes('отчёт') && !t.includes('1с') && !t.includes('1c');
        });
      if (prodSt) {
        await window.b24.rest('task.stages.movetask', { id: selectedTask.id, stageId: prodSt.ID });
      }
    }
    setShowProductsModal(false);
    showToast(`Создано подзадач: ${chosen.length}`);
    loadTasks();
    if (selectedProject) openProject(selectedProject);
  };

  // ---- CRM & REPORTS ----

  const loadCrm = async (tab: CrmTab = crmTab, catId = selectedCategoryId) => {
    setLoading(true);
    if (tab === 'deals') {
      const [cRes, stRes, dRes] = await Promise.all([
        window.b24.rest('crm.dealcategory.list', {}, 'GET'),
        window.b24.rest('crm.status.list', { 'filter[ENTITY_ID]': catId === '0' ? 'DEAL_STAGE' : `DEAL_STAGE_${catId}` }, 'GET'),
        window.b24.rest('crm.deal.list', {
          'filter[CATEGORY_ID]': catId,
          'order[ID]': 'DESC',
          'select[]': ['ID', 'TITLE', 'STAGE_ID', 'OPPORTUNITY', 'CURRENCY_ID', 'COMPANY_ID', 'CONTACT_ID', 'DATE_CREATE', 'CLOSEDATE', 'CATEGORY_ID']
        }, 'GET')
      ]);
      setDealCategories([{ ID: '0', NAME: 'Основная воронка' }, ...(Array.isArray(cRes?.result) ? cRes.result : [])]);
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
      const res = await window.b24.rest('crm.activity.list', { 'order[ID]': 'DESC' }, 'GET');
      setActivities(Array.isArray(res?.result) ? res.result : []);
    }
    setLoading(false);
  };

  const openDealModal = async (deal: any) => {
    setSelectedDeal(deal);
    const [pRes, tRes] = await Promise.all([
      window.b24.rest('crm.deal.productrows.get', { id: deal.ID }, 'GET'),
      window.b24.rest('crm.timeline.comment.list', {
        'filter[ENTITY_ID]': deal.ID,
        'filter[ENTITY_TYPE]': 'deal',
        'order[ID]': 'DESC',
        'select[]': ['ID', 'CREATED', 'COMMENT', 'FILES']
      }, 'GET')
    ]);
    setSelectedDealProducts(Array.isArray(pRes?.result) ? pRes.result : []);
    setSelectedDealComments(Array.isArray(tRes?.result) ? tRes.result : []);
  };

  const loadReports = async () => {
    setReportLoading(true);
    const [dRes, compRes, contRes] = await Promise.all([
      window.b24.rest('crm.deal.list', {
        'filter[CATEGORY_ID]': '0',
        'order[ID]': 'DESC',
        'select[]': ['ID', 'TITLE', 'STAGE_ID', 'OPPORTUNITY', 'COMPANY_ID', 'CONTACT_ID', 'DATE_CREATE', 'CLOSEDATE', 'CATEGORY_ID']
      }, 'GET'),
      window.b24.rest('crm.company.list', { 'select[]': ['ID', 'TITLE'] }, 'GET'),
      window.b24.rest('crm.contact.list', { 'select[]': ['ID', 'NAME', 'LAST_NAME'] }, 'GET')
    ]);
    const list = Array.isArray(dRes?.result) ? dRes.result : [];
    setReportDeals(list);
    if (Array.isArray(compRes?.result)) setCompanies(compRes.result);
    if (Array.isArray(contRes?.result)) setContacts(contRes.result);

    const pMap: Record<string, any[]> = {};
    for (let i = 0; i < list.length; i += 50) {
      const chunk = list.slice(i, i + 50);
      const params: Record<string, any> = { halt: '0' };
      chunk.forEach((d: any) => { params[`cmd[p_${d.ID}]`] = `crm.deal.productrows.get?id=${d.ID}`; });
      const bRes = await window.b24.rest('batch', params);
      const br = bRes?.result?.result || {};
      chunk.forEach((d: any) => { pMap[String(d.ID)] = Array.isArray(br[`p_${d.ID}`]) ? br[`p_${d.ID}`] : []; });
    }
    setReportProducts(pMap);
    setReportLoading(false);
  };

  // ---- QC / DISK ----

  const ensureNamedRootFolder = async (folderName: string) => {
    const sRes = await window.b24.rest('disk.storage.getlist', {});
    const storages = Array.isArray(sRes?.result) ? sRes.result : [];
    const chosen = storages.find((s: any) => s.ENTITY_TYPE === 'common')
      || storages.find((s: any) => s.ENTITY_TYPE === 'user' && String(s.ENTITY_ID) === String(session?.userId))
      || storages[0];
    if (!chosen) return null;
    const cRes = await window.b24.rest('disk.storage.getchildren', { id: chosen.ID });
    const existing = (Array.isArray(cRes?.result) ? cRes.result : []).find(
      (f: any) => f.TYPE === 'folder' && String(f.NAME).toLowerCase() === folderName.toLowerCase()
    );
    if (existing) return existing;
    const addRes = await window.b24.rest('disk.storage.addfolder', { id: chosen.ID, 'data[NAME]': folderName });
    return addRes?.result || null;
  };

  const ensureQcRoot = async () => {
    if (qcRoot) return qcRoot;
    const root = await ensureNamedRootFolder('ОТК');
    if (root) setQcRoot(root);
    return root;
  };

  const openShipPhotoModal = () => {
    if (!selectedTask) return;
    const defaultName = taskCrmDealTitle || stripShipPrefix(String(selectedTask.title || '')) || `Сделка_${selectedTask.id}`;
    setShipFolderName(defaultName);
    setShipPlaces([{ id: `place_${Date.now()}`, name: 'Место 1', general: [], optional: [] }]);
    setShipUploadStatus('');
    setShowShipPhotoModal(true);
  };

  const addShipPlace = () => {
    setShipPlaces(prev => [
      ...prev,
      { id: `place_${Date.now()}_${prev.length + 1}`, name: `Место ${prev.length + 1}`, general: [], optional: [] }
    ]);
  };

  const uploadShipPhotos = async () => {
    if (!selectedTask) return;
    const validPlaces = shipPlaces.filter(p => p.name.trim());
    if (!validPlaces.length || validPlaces.some(p => p.general.length === 0)) {
      showToast('Для каждого места нужно добавить хотя бы 1 фото «Общий вид места»');
      return;
    }
    setShipUploading(true);
    try {
      setShipUploadStatus('Создание папок на Битрикс24 Диске…');
      const root = await ensureNamedRootFolder('Отгрузки');
      if (!root) throw new Error('Не найден Битрикс24 Диск');
      const dealFolderTitle = sanitizeDiskName(
        shipFolderName || taskCrmDealTitle || stripShipPrefix(String(selectedTask.title || '')),
        `Отгрузка_${selectedTask.id}`
      );
      const dealFolder = await ensureSubfolder(root.ID, dealFolderTitle);
      if (!dealFolder?.ID) throw new Error('Не удалось создать папку сделки на Диске');

      const totalFiles = validPlaces.reduce((acc, p) => acc + p.general.length + p.optional.length, 0);
      let uploaded = 0;
      const ts = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
      const placesSummary: { name: string; generalCount: number; optionalCount: number }[] = [];

      for (const place of validPlaces) {
        const placeName = sanitizeDiskName(place.name, 'Место');
        const placeFolder = await ensureSubfolder(dealFolder.ID, placeName);
        if (!placeFolder?.ID) throw new Error(`Не удалось создать папку «${placeName}»`);

        const files: { label: string; file: File }[] = [
          ...place.general.map(file => ({ label: 'Общий_вид', file })),
          ...place.optional.map(file => ({ label: 'Доп_фото', file }))
        ];
        for (let i = 0; i < files.length; i++) {
          uploaded += 1;
          setShipUploadStatus(`Загрузка ${uploaded} / ${totalFiles} (${placeName})…`);
          const entry = files[i];
          const fileName = `${entry.label}_${ts}_${i + 1}.jpg`;
          const init = await window.b24.rest('disk.folder.uploadfile', {
            id: placeFolder.ID,
            'data[NAME]': fileName,
            generateUniqueName: 'true'
          });
          const uploadUrl = init?.result?.uploadUrl;
          const fieldName = init?.result?.field || 'file';
          if (uploadUrl) {
            const b64 = await fileToBase64(entry.file);
            await window.b24.uploadDiskFile({
              uploadUrl,
              fieldName,
              fileName,
              base64Data: b64,
              mimeType: entry.file.type || 'image/jpeg'
            });
          }
        }
        placesSummary.push({ name: placeName, generalCount: place.general.length, optionalCount: place.optional.length });
      }

      // Resolve folder URL + optional public external link
      let folderUrl = String(dealFolder.DETAIL_URL || '');
      try {
        const fGet = await window.b24.rest('disk.folder.get', { id: dealFolder.ID });
        if (fGet?.result?.DETAIL_URL) folderUrl = String(fGet.result.DETAIL_URL);
      } catch {}
      if (folderUrl.startsWith('/') && session?.portalDomain) {
        folderUrl = `https://${session.portalDomain}${folderUrl}`;
      }
      if (folderUrl) {
        folderUrl = encodeDiskUrlPath(folderUrl);
      }
      let externalUrl = '';
      try {
        const ext = await window.b24.rest('disk.folder.getexternallink', { id: dealFolder.ID });
        if (typeof ext?.result === 'string' && ext.result.startsWith('http')) externalUrl = ext.result;
      } catch {}

      const info: UploadedShipInfo = {
        folderId: String(dealFolder.ID),
        folderName: dealFolderTitle,
        folderUrl,
        externalUrl: externalUrl || undefined,
        dealId: taskCrmDealId,
        dealTitle: taskCrmDealTitle || dealFolderTitle,
        places: placesSummary,
        totalPhotos: totalFiles,
        uploadedAt: new Date().toISOString()
      };
      setShipUploadsByTask(prev => {
        const next = { ...prev, [String(selectedTask.id)]: info };
        localStorage.setItem('b24_ship_uploads', JSON.stringify(next));
        return next;
      });
      setShowShipPhotoModal(false);
      showToast(`Загружено ${totalFiles} фото по ${validPlaces.length} местам`);
    } catch (err: any) {
      showToast(err?.message || 'Ошибка загрузки фото отгрузки');
    } finally {
      setShipUploading(false);
      setShipUploadStatus('');
    }
  };

  const completeShipment = async () => {
    if (!selectedTask) return;
    const shipInfo = shipUploadsByTask[String(selectedTask.id)];
    const targetDealId = shipInfo?.dealId || taskCrmDealId;
    let commentStatus = '';

    if (targetDealId && shipInfo) {
      const linkLine = shipInfo.externalUrl || shipInfo.folderUrl;
      const lines = [
        `📦 Отгружено — фотофиксация по местам (${shipInfo.places.length} мест, ${shipInfo.totalPhotos} фото)`,
        ...shipInfo.places.map(p => `• ${p.name}: общий вид — ${p.generalCount}${p.optionalCount ? `, доп. — ${p.optionalCount}` : ''}`)
      ];
      if (linkLine) lines.push(`Ссылка на фото (Битрикс24 Диск): ${linkLine}`);
      if (shipInfo.externalUrl && shipInfo.folderUrl && shipInfo.externalUrl !== shipInfo.folderUrl) {
        lines.push(`Папка на портале: ${shipInfo.folderUrl}`);
      }
      const cRes = await window.b24.rest('crm.timeline.comment.add', {
        'fields[ENTITY_ID]': targetDealId,
        'fields[ENTITY_TYPE]': 'deal',
        'fields[COMMENT]': lines.join('\n')
      });
      const commentId = cRes?.result;
      if (commentId) {
        try {
          const pinRes = await window.b24.rest('crm.timeline.item.pin', {
            id: commentId,
            ownerTypeId: 2,
            ownerId: targetDealId
          });
          commentStatus = pinRes?.error
            ? ' (комментарий добавлен в сделку)'
            : ' (комментарий добавлен и закреплён в сделке)';
        } catch {
          commentStatus = ' (комментарий добавлен в сделку)';
        }
      }
    }

    await runTaskAction(selectedTask.id, 'complete', `Отмечено «Отгружено»${commentStatus}`);
  };

  const loadQcFolder = async (stack: any[], rootNameOverride?: 'ОТК' | 'Отгрузки') => {
    setLoading(true);
    const activeName = rootNameOverride || qcRootName;
    if (rootNameOverride && rootNameOverride !== qcRootName) setQcRootName(rootNameOverride);
    const root = activeName === 'ОТК'
      ? await ensureQcRoot()
      : await ensureNamedRootFolder(activeName);
    if (!root) { setLoading(false); return; }
    const target = stack.length ? stack[stack.length - 1] : root;
    const res = await window.b24.rest('disk.folder.getchildren', { id: target.ID });
    const items = Array.isArray(res?.result) ? res.result : [];
    setQcStack(stack);
    setQcFolders(items.filter((i: any) => i.TYPE === 'folder'));
    setQcFiles(items.filter((i: any) => i.TYPE === 'file'));
    setLoading(false);
  };

  const ensureSubfolder = async (parentId: string, name: string) => {
    const safe = sanitizeDiskName(name, 'Без_названия');
    const cRes = await window.b24.rest('disk.folder.getchildren', { id: parentId });
    const ex = (Array.isArray(cRes?.result) ? cRes.result : []).find((i: any) => i.TYPE === 'folder' && String(i.NAME).toLowerCase() === safe.toLowerCase());
    if (ex) return ex;
    const addRes = await window.b24.rest('disk.folder.addsubfolder', { id: parentId, 'data[NAME]': safe });
    return addRes?.result;
  };

  const uploadQcFiles = async () => {
    const totalSelected = qcPhotoGeneral.length + qcPhotoKit.length + qcPhotoLabel.length + qcPhotoPack.length;
    if (!qcUploadParent.trim() || !qcUploadSerial.trim()) return;
    if (qcAllowSingle ? totalSelected === 0 : (!qcPhotoGeneral.length || !qcPhotoKit.length)) return;
    setQcUploading(true);
    try {
      const root = await ensureQcRoot();
      if (!root) throw new Error('Не найден диск Битрикс24');
      const pFolder = await ensureSubfolder(root.ID, stripAssemblyPrefix(qcUploadParent));
      const prodFolder = qcUploadProduct.trim() ? await ensureSubfolder(pFolder.ID, qcUploadProduct.trim()) : null;
      const snFolder = await ensureSubfolder((prodFolder || pFolder).ID, qcUploadSerial.trim());

      const all: { label: string; file: File }[] = [
        ...qcPhotoGeneral.map(file => ({ label: 'Общий_вид', file })),
        ...qcPhotoKit.map(file => ({ label: 'Комплектация', file })),
        ...qcPhotoLabel.map(file => ({ label: 'Шильдик', file })),
        ...qcPhotoPack.map(file => ({ label: 'Упаковка', file }))
      ];
      const ts = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
      for (let i = 0; i < all.length; i++) {
        const entry = all[i];
        const fileName = `${entry.label}_${ts}_${i + 1}.jpg`;
        const init = await window.b24.rest('disk.folder.uploadfile', { id: snFolder.ID, 'data[NAME]': fileName, generateUniqueName: 'true' });
        const uploadUrl = init?.result?.uploadUrl;
        const fieldName = init?.result?.field || 'file';
        if (uploadUrl) {
          const buf = await entry.file.arrayBuffer();
          const b64 = btoa(String.fromCharCode(...new Uint8Array(buf)));
          await window.b24.uploadDiskFile({ uploadUrl, fieldName, fileName, base64Data: b64, mimeType: entry.file.type || 'image/jpeg' });
        }
      }
      setShowQcUploadModal(false);
      setQcPhotoGeneral([]); setQcPhotoKit([]); setQcPhotoLabel([]); setQcPhotoPack([]);
      showToast(`Загружено ${all.length} фото ОТК`);
      loadQcFolder(qcStack);
    } catch (err: any) {
      showToast(err?.message || 'Ошибка загрузки');
    } finally {
      setQcUploading(false);
    }
  };

  // ---- NOTIFICATIONS ----

  const loadNotifications = async (withDesktopPush: boolean) => {
    const res = await window.b24.rest('im.notify.get', { LIMIT: 50 });
    if (checkSessionError(res)) return;
    const list: any[] = res?.result?.notifications || [];
    setNotifications(list);
    setUnreadCount(Number(res?.result?.total_unread_count || 0));

    const maxId = list.reduce((m, n) => Math.max(m, Number(n.id || 0)), 0);
    if (lastNotifyIdRef.current === 0) {
      lastNotifyIdRef.current = maxId;
      localStorage.setItem('b24_last_notify_id', String(maxId));
      return;
    }
    if (withDesktopPush && desktopNotify) {
      const fresh = list.filter(n => isNotificationUnread(n) && Number(n.id || 0) > lastNotifyIdRef.current);
      fresh.slice(-3).forEach(n => {
        window.b24.notify(cleanText(n.title) || 'Битрикс24', cleanText(n.text) || 'Новое уведомление');
      });
    }
    if (maxId > lastNotifyIdRef.current) {
      lastNotifyIdRef.current = maxId;
      localStorage.setItem('b24_last_notify_id', String(maxId));
    }
  };

  // ---- MEMOIZED VIEWS ----

  const projectNamesById = useMemo(() => Object.fromEntries(projects.map(p => [String(p.ID), String(p.NAME || '')])), [projects]);

  const knownTasksById = useMemo(() => {
    const map: Record<string, any> = {};
    for (const t of tasks) map[String(t.id)] = t;
    for (const t of projectTasks) map[String(t.id)] = t;
    return map;
  }, [tasks, projectTasks]);

  const visibleTasks = useMemo(() => {
    return tasks.filter(t => {
      if (hideCompleted && taskStatusFilter !== '5' && String(t.status) === '5') return false;
      if (taskStatusFilter !== 'all' && String(t.status) !== taskStatusFilter) return false;
      if (taskSearch.trim()) {
        const q = taskSearch.toLowerCase();
        const pName = (projectNamesById[String(t.groupId)] || '').toLowerCase();
        const sName = (stagesCache[String(t.groupId)]?.find(s => String(s.ID) === String(t.stageId))?.TITLE || '').toLowerCase();
        return String(t.title || '').toLowerCase().includes(q) || String(t.id).includes(q) || pName.includes(q) || sName.includes(q);
      }
      return true;
    });
  }, [tasks, hideCompleted, taskStatusFilter, taskSearch, projectNamesById, stagesCache]);

  const prodTasks = useMemo(() => {
    const t1c = projectStages.find(s => /отчет|отчёт|1с|1c/i.test(String(s.TITLE || '')));
    const tAsm = projectStages.find(s => /горбатов/i.test(String(s.TITLE || '')));
    return projectTasks
      .filter(t => t.parentId && String(t.parentId) !== '0')
      .filter(t => {
        if (prodMode === 'all') return true;
        if (prodMode === 'coordinator') return String(t.status) !== '5' && (!t1c || String(t.stageId) === String(t1c.ID));
        return String(t.status) !== '5' && (!tAsm || String(t.stageId) === String(tAsm.ID));
      })
      .sort((a, b) => String(a.deadline || '9999').localeCompare(String(b.deadline || '9999')));
  }, [projectTasks, projectStages, prodMode]);

  const storeTasks = useMemo(() => {
    const kw = storeMode === 'receive' ? 'получ' : 'отгруз';
    return tasks.filter(t => {
      if (!String(t.title || '').toLowerCase().includes(kw)) return false;
      if (!storeShowAll && String(t.status) === '5') return false;
      if (storeSearch.trim()) {
        const q = storeSearch.toLowerCase();
        return String(t.title || '').toLowerCase().includes(q) || String(t.id).includes(q);
      }
      return true;
    });
  }, [tasks, storeMode, storeShowAll, storeSearch]);

  const scopedReportDeals = useMemo(() => {
    const today = new Date(); today.setHours(0, 0, 0, 0);
    let from: Date | null = null;
    let to: Date | null = null;
    if (reportPeriod === 'today') { from = today; to = today; }
    else if (reportPeriod === '7d') { from = new Date(today.getTime() - 6 * 86400000); to = today; }
    else if (reportPeriod === '30d') { from = new Date(today.getTime() - 29 * 86400000); to = today; }
    else if (reportPeriod === 'month') { from = new Date(today.getFullYear(), today.getMonth(), 1); to = today; }
    else if (reportPeriod === 'prev_month') {
      from = new Date(today.getFullYear(), today.getMonth() - 1, 1);
      to = new Date(today.getFullYear(), today.getMonth(), 0);
    } else if (reportPeriod === 'year') { from = new Date(today.getFullYear(), 0, 1); to = today; }
    else if (reportPeriod === 'custom') {
      from = reportFrom ? new Date(`${reportFrom}T00:00:00`) : null;
      to = reportTo ? new Date(`${reportTo}T23:59:59`) : null;
    }
    return reportDeals.filter(d => {
      const cat = String(d.CATEGORY_ID ?? '0').trim();
      if (cat && cat !== '0') return false;
      if (reportOnlyWon) {
        const st = String(d.STAGE_ID || '').toUpperCase();
        if (st !== 'WON' && !st.endsWith(':WON')) return false;
      }
      if (!from && !to) return true;
      const raw = reportOnlyWon ? (d.CLOSEDATE || d.DATE_CREATE) : (d.DATE_CREATE || d.CLOSEDATE);
      if (!raw) return false;
      const dd = new Date(`${String(raw).split('T')[0]}T00:00:00`);
      if (from && dd < from) return false;
      if (to && dd > to) return false;
      return true;
    });
  }, [reportDeals, reportOnlyWon, reportPeriod, reportFrom, reportTo]);

  const reportProductRows = useMemo(() => {
    const map = new Map<string, { name: string; unit: string; qty: number; rev: number; deals: Set<string>; prices: number[] }>();
    scopedReportDeals.forEach(d => {
      (reportProducts[String(d.ID)] || []).forEach((r: any) => {
        const name = String(r.PRODUCT_NAME || 'Товар').trim();
        const k = name.toLowerCase();
        const qty = Number(r.QUANTITY || 0);
        const price = Number(r.PRICE || 0);
        const prev = map.get(k) || { name, unit: r.MEASURE_NAME || 'шт.', qty: 0, rev: 0, deals: new Set<string>(), prices: [] };
        prev.qty += qty; prev.rev += qty * price; prev.deals.add(String(d.ID));
        if (price > 0) prev.prices.push(price);
        map.set(k, prev);
      });
    });
    const arr = Array.from(map.values()).filter(x => !reportSearch || x.name.toLowerCase().includes(reportSearch.toLowerCase()));
    if (reportSort === 'qty') arr.sort((a, b) => b.qty - a.qty);
    else if (reportSort === 'freq') arr.sort((a, b) => b.deals.size - a.deals.size);
    else arr.sort((a, b) => b.rev - a.rev);
    return arr;
  }, [scopedReportDeals, reportProducts, reportSearch, reportSort]);

  const reportCpRows = useMemo(() => {
    const compMap = Object.fromEntries(companies.map(c => [String(c.ID), String(c.TITLE || '')]));
    const contMap = Object.fromEntries(contacts.map(c => [String(c.ID), `${c.NAME || ''} ${c.LAST_NAME || ''}`.trim()]));
    const map = new Map<string, { name: string; deals: number; rev: number; positions: number }>();
    scopedReportDeals.forEach(d => {
      const cid = String(d.COMPANY_ID || '0');
      const pid = String(d.CONTACT_ID || '0');
      const key = cid !== '0' ? `CO_${cid}` : pid !== '0' ? `C_${pid}` : 'NONE';
      const name = cid !== '0' ? (compMap[cid] || `Компания #${cid}`) : pid !== '0' ? (contMap[pid] || `Контакт #${pid}`) : 'Без контрагента';
      const prev = map.get(key) || { name, deals: 0, rev: 0, positions: 0 };
      prev.deals += 1;
      prev.rev += Number(d.OPPORTUNITY || 0);
      prev.positions += (reportProducts[String(d.ID)] || []).length;
      map.set(key, prev);
    });
    const arr = Array.from(map.values()).filter(x => !reportSearch || x.name.toLowerCase().includes(reportSearch.toLowerCase()));
    if (reportSort === 'qty') arr.sort((a, b) => b.deals - a.deals);
    else if (reportSort === 'freq') arr.sort((a, b) => b.positions - a.positions);
    else arr.sort((a, b) => b.rev - a.rev);
    return arr;
  }, [scopedReportDeals, reportProducts, companies, contacts, reportSearch, reportSort]);

  // ---- LOGIN SCREEN ----
  if (!session) {
    return (
      <div className="app-shell" style={{ alignItems: 'center', justifyContent: 'center' }}>
        <form className="card col" style={{ width: 400, gap: 14 }} onSubmit={handleLogin}>
          <div className="row" style={{ gap: 10 }}>
            <div className="brand-badge" style={{ width: 38, height: 38, fontSize: 16 }}>Б24</div>
            <div>
              <h2 style={{ fontSize: 20 }}>Битрикс24 Desktop</h2>
              <p className="muted">v2.0 · Задачи, Сборщик, Кладовщик, ОТК, CRM</p>
            </div>
          </div>
          <input
            className="input"
            placeholder="company.bitrix24.ru"
            value={domainInput}
            onChange={e => setDomainInput(e.target.value)}
            required
          />
          {authError && <div className="pill red" style={{ maxWidth: '100%' }}>{authError}</div>}
          <button className="btn primary" type="submit" disabled={loading} style={{ justifyContent: 'center', padding: 11 }}>
            {loading ? 'Открытие окна входа…' : 'Войти через браузер Битрикс24'}
          </button>
        </form>
      </div>
    );
  }

  const navItems: { id: Section; label: string; icon: React.ReactNode; badge?: number; alert?: boolean }[] = [
    { id: 'tasks', label: 'Задачи', icon: <CheckCircle2 size={17} />, badge: tasks.filter(t => String(t.status) !== '5').length },
    { id: 'projects', label: 'Проекты', icon: <FolderKanban size={17} />, badge: projects.length },
    { id: 'production', label: 'Сборщик', icon: <Wrench size={17} /> },
    { id: 'storekeeper', label: 'Кладовщик', icon: <Truck size={17} /> },
    { id: 'qc', label: 'Фото ОТК', icon: <Camera size={17} /> },
    { id: 'crm', label: 'CRM', icon: <Briefcase size={17} /> },
    { id: 'reports', label: 'Отчёты', icon: <BarChart3 size={17} /> },
    { id: 'notifications', label: 'Уведомления', icon: <Bell size={17} />, badge: unreadCount || undefined, alert: unreadCount > 0 },
    { id: 'settings', label: 'Настройки', icon: <Settings size={17} />, badge: updateInfo?.hasUpdate ? 1 : undefined, alert: Boolean(updateInfo?.hasUpdate) }
  ];

  const onNav = (id: Section) => {
    setSection(id);
    if (id === 'crm' && deals.length === 0) loadCrm('deals', selectedCategoryId);
    if (id === 'reports' && reportDeals.length === 0) loadReports();
    if (id === 'qc' && qcFolders.length === 0 && qcFiles.length === 0) loadQcFolder([]);
    if (id === 'notifications') loadNotifications(false);
  };

  const renderTaskDetailPanel = (modeHint?: 'receive' | 'ship') => {
    if (!selectedTask) return null;
    const exp = parseSerialExpectation(String(selectedTask.title || ''));
    const serialItems = taskChecklist.filter(i => String(i.PARENT_ID) !== '0');
    const doneChecklistCount = serialItems.filter(i => String(i.IS_COMPLETE).toUpperCase() === 'Y').length;
    const parentTask = selectedTask.parentId && selectedTask.parentId !== '0'
      ? (projectTasks.find(t => String(t.id) === String(selectedTask.parentId)) || tasks.find(t => String(t.id) === String(selectedTask.parentId)))
      : null;
    const hasParentTask = Boolean(selectedTask.parentId && String(selectedTask.parentId) !== '0');
    const isAssemblySubtask = hasParentTask && (
      parentTask
        ? String(parentTask.title || '').toLowerCase().includes('сборка')
        : (
            section === 'production' ||
            taskChecklist.some(i => String(i.PARENT_ID) === '0' && String(i.TITLE || '').trim().toLowerCase() === 'серийные номера')
          )
    );
    const poaHits = taskCrmTimeline.filter(c => isPowerOfAttorneyText(c.COMMENT));
    const poaFileHits = taskCrmFiles.filter(f => isPowerOfAttorneyText(f.name));
    const hasPoa = poaHits.length > 0 || poaFileHits.length > 0;
    const stList = stagesCache[String(selectedTask.groupId)] || projectStages;
    const curStage = stList.find(s => String(s.ID) === String(selectedTask.stageId));
    const curStageLow = String(curStage?.TITLE || '').trim().toLowerCase();
    const isMaterialsStage = curStageLow === 'заказ материалов' || (curStageLow.includes('заказ') && curStageLow.includes('материал'));
    const gorbatovStage = stList.find(s => /горбатов|гобатов/i.test(String(s.TITLE || '')));

    return (
      <div className="card col" style={{ maxHeight: '82vh', overflowY: 'auto' }}>
        <div className="row between wrap">
          <div className="row">
            <span className="pill">#{selectedTask.id}</span>
            {curStage && <span className="pill" style={getStageTone(curStage.COLOR)}>{curStage.TITLE}</span>}
          </div>
          <div className="row">
            {modeHint === 'receive' && (
              <button className="btn success sm" onClick={() => runTaskAction(selectedTask.id, 'complete', 'Отмечено «Получено»')}>Получено</button>
            )}
            {modeHint === 'ship' && (
              <button className="btn success sm" onClick={completeShipment}>Отгружено</button>
            )}
            {!modeHint && String(selectedTask.status) !== '5' && (
              <button className="btn success sm" onClick={() => runTaskAction(selectedTask.id, 'complete', 'Задача завершена')}>Завершить</button>
            )}
            <button className="btn sm" onClick={() => setSelectedTask(null)}>Закрыть</button>
          </div>
        </div>

        <h3 style={{ fontSize: 16 }}>{selectedTask.title}</h3>
        {selectedTask.description && <p className="muted" style={{ whiteSpace: 'pre-wrap' }}>{cleanText(selectedTask.description)}</p>}

        {/* Quick actions for tasks */}
        {!modeHint && (
          <div className="row wrap">
            {String(selectedTask.status) !== '3' && <button className="btn sm" onClick={() => runTaskAction(selectedTask.id, 'start', 'В работе')}>Начать</button>}
            {String(selectedTask.status) === '3' && <button className="btn sm" onClick={() => runTaskAction(selectedTask.id, 'pause', 'Пауза')}>Пауза</button>}
            {String(selectedTask.status) === '5' && <button className="btn sm" onClick={() => runTaskAction(selectedTask.id, 'renew', 'Возобновлена')}>Возобновить</button>}
            {Array.isArray(selectedTask.ufCrmTask) && selectedTask.ufCrmTask.some((b: string) => b.startsWith('D_')) && (
              <button className="btn sm primary" onClick={openProductsForSubtasks}>Подзадачи из товаров</button>
            )}
            {isMaterialsStage && gorbatovStage && String(gorbatovStage.ID) !== String(selectedTask.stageId) && (
              <button className="btn sm primary" onClick={() => moveTaskStage(selectedTask.id, gorbatovStage.ID, gorbatovStage.TITLE)}>
                → {gorbatovStage.TITLE}
              </button>
            )}
            <button className="btn sm" onClick={() => {
              const pTitle = parentTask?.title || selectedTask.title || '';
              setQcUploadParent(stripAssemblyPrefix(pTitle));
              setQcUploadProduct(parentTask ? extractProductName(selectedTask.title || '') : '');
              setQcUploadSerial(serialItems[0]?.TITLE?.split('(')[0]?.trim() || '');
              setQcAllowSingle(`${pTitle} ${selectedTask.title || ''}`.toLowerCase().includes('склад'));
              setShowQcUploadModal(true);
            }}>
              <Camera size={13} /> Фото ОТК
            </button>
          </div>
        )}

        {/* Storekeeper Power of Attorney & Shipment Photos */}
        {modeHint === 'ship' && (() => {
          const uploadedShip = shipUploadsByTask[String(selectedTask.id)];
          return (
            <>
              <div className={`poa-banner ${hasPoa ? 'ok' : 'warn'}`}>
                <strong>{hasPoa ? '✓ Доверенность / доверительное письмо найдены' : '⚠ Доверенность в CRM не найдена'}</strong>
                {poaHits.slice(0, 2).map((c, i) => <span key={i} style={{ fontSize: 12 }}>• {cleanText(c.COMMENT).slice(0, 140)}</span>)}
                {poaFileHits.slice(0, 2).map((f, i) => <span key={i} style={{ fontSize: 12 }}>Файл: {f.name}</span>)}
              </div>
              <div className="row between wrap" style={{ background: 'var(--surface-muted)', padding: '8px 10px', borderRadius: 10 }}>
                <div className="col" style={{ gap: 2 }}>
                  <strong style={{ fontSize: 12.5 }}>Фотофиксация отгрузки по местам</strong>
                  {uploadedShip ? (
                    <span className="muted" style={{ fontSize: 12 }}>
                      ✓ Загружено: {uploadedShip.places.length} мест · {uploadedShip.totalPhotos} фото ({uploadedShip.folderName})
                    </span>
                  ) : (
                    <span className="muted" style={{ fontSize: 12 }}>
                      Папка: Отгрузки / {taskCrmDealTitle || stripShipPrefix(String(selectedTask.title || '')) || '...'}
                    </span>
                  )}
                </div>
                <div className="row">
                  {uploadedShip?.folderUrl && (
                    <button className="btn sm" onClick={() => window.b24.openExternal(uploadedShip.externalUrl || uploadedShip.folderUrl)}>
                      Открыть папку
                    </button>
                  )}
                  <button className="btn primary sm" onClick={openShipPhotoModal}>
                    <Camera size={13} /> {uploadedShip ? 'Добавить фото' : 'Фото по местам'}
                  </button>
                </div>
              </div>
            </>
          );
        })()}

        {/* CRM Files */}
        {(modeHint || taskCrmFiles.length > 0) && (
          <>
            <div className="divider" />
            <div className="row"><Paperclip size={14} /><strong style={{ fontSize: 13 }}>Файлы из CRM ({taskCrmFiles.length})</strong> {taskCrmLabel && <span className="muted">· {taskCrmLabel}</span>}</div>
            {taskCrmFiles.length === 0 ? <span className="muted">Нет приложенных файлов</span> : (
              <div className="col" style={{ gap: 6 }}>
                {taskCrmFiles.map(f => (
                  <button key={f.id + f.name} className="btn sm" style={{ justifyContent: 'space-between' }} onClick={() => window.b24.openExternal(f.url)}>
                    <span>{f.name}</span><span className="muted">Открыть</span>
                  </button>
                ))}
              </div>
            )}
          </>
        )}

        {/* Checklist / Serial Numbers */}
        <div className="divider" />
        {isAssemblySubtask ? (
          <>
            <div className="row between">
              <strong style={{ fontSize: 13 }}>Серийные номера ({serialItems.length})</strong>
              {exp.isKit ? (
                <span className={`pill ${serialItems.length ? 'green' : 'amber'}`}>Комплект: {serialItems.length} S/N</span>
              ) : exp.expected ? (
                <span className={`pill ${serialItems.length === exp.expected ? 'green' : serialItems.length < exp.expected ? 'red' : 'amber'}`}>
                  {serialItems.length} / {exp.expected}
                </span>
              ) : null}
            </div>
            {exp.isKit && (
              <input className="input" placeholder="Номенклатура (например: ИБП, АКБ, Байпас)" value={kitNomenclature} onChange={e => setKitNomenclature(e.target.value)} />
            )}
            <textarea className="textarea" rows={2} placeholder="Введите серийные номера (по одному на строку)..." value={serialDraft} onChange={e => setSerialDraft(e.target.value)} />
            <div className="row wrap">
              <button className="btn primary sm" onClick={addSerials} disabled={!serialDraft.trim()}>Добавить серийники</button>
              <button className="btn sm" onClick={handleGenerateSerials}><Sparkles size={13} /> Сгенерировать S/N</button>
            </div>
          </>
        ) : (
          <div className="row between">
            <strong style={{ fontSize: 13 }}>Чек-лист ({doneChecklistCount}/{serialItems.length})</strong>
          </div>
        )}

        {/* Checklist items */}
        {serialItems.length === 0 && !isAssemblySubtask && (
          <span className="muted" style={{ fontSize: 12 }}>Пунктов чек-листа пока нет</span>
        )}
        {serialItems.map(item => {
          const done = String(item.IS_COMPLETE).toUpperCase() === 'Y';
          return (
            <label key={item.ID} className="row" style={{ cursor: 'pointer', fontSize: 13 }}>
              <input type="checkbox" checked={done} onChange={() => toggleChecklist(item)} />
              <span style={{ textDecoration: done ? 'line-through' : 'none', opacity: done ? 0.65 : 1 }}>{item.TITLE}</span>
            </label>
          );
        })}
        <div className="row">
          <input
            className="input"
            placeholder="Новый пункт чек-листа..."
            value={checklistDraft}
            onChange={e => setChecklistDraft(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && checklistDraft.trim() && addChecklistItem(selectedTask.id, checklistDraft)}
          />
          <button className="btn sm" onClick={() => addChecklistItem(selectedTask.id, checklistDraft)} disabled={!checklistDraft.trim()}>+</button>
        </div>

        {/* Comments */}
        <div className="divider" />
        <div className="row">
          <button className={`chip ${!showParentComments ? 'active' : ''}`} onClick={() => setShowParentComments(false)}>Комм. ({taskComments.length})</button>
          {parentTask && (
            <button className={`chip ${showParentComments ? 'active' : ''}`} onClick={() => setShowParentComments(true)}>Родитель ({parentComments.length})</button>
          )}
        </div>
        <div className="row">
          <input className="input" placeholder="Комментарий (проблемы, доп. материалы...)" value={commentDraft} onChange={e => setCommentDraft(e.target.value)} onKeyDown={e => e.key === 'Enter' && sendComment()} />
          <button className="btn primary sm" onClick={sendComment} disabled={!commentDraft.trim()}><Send size={13} /></button>
        </div>
        <div className="col" style={{ gap: 6 }}>
          {(showParentComments ? parentComments : taskComments).map((c: any) => (
            <div key={c.ID} style={{ background: 'var(--surface-muted)', padding: '8px 10px', borderRadius: 10 }}>
              <div className="row between"><strong style={{ fontSize: 11.5 }}>{c.AUTHOR_NAME || 'Пользователь'}</strong><span className="muted">{fmtDate(c.POST_DATE)}</span></div>
              <div style={{ fontSize: 12.5, whiteSpace: 'pre-wrap', marginTop: 3 }}>{cleanText(c.POST_MESSAGE)}</div>
            </div>
          ))}
        </div>
      </div>
    );
  };

  const toggleParentCollapse = (key: string) => {
    setCollapsedParents(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const renderTaskCard = (t: any, inProject = false, extra?: React.ReactNode) => {
    const pName = inProject ? '' : projectNamesById[String(t.groupId)];
    const stList = inProject ? projectStages : (stagesCache[String(t.groupId)] || []);
    const st = stList.find(s => String(s.ID) === String(t.stageId));
    const stLow = String(st?.TITLE || '').trim().toLowerCase();
    const isMatSt = stLow === 'заказ материалов' || (stLow.includes('заказ') && stLow.includes('материал'));
    const gorbSt = stList.find(s => /горбатов|гобатов/i.test(String(s.TITLE || '')));
    const dl = deadlineCountdown(t.deadline);
    return (
      <div
        key={t.id}
        className={`card clickable col ${selectedTask?.id === t.id ? 'selected' : ''}`}
        onClick={() => {
          if (inProject) setSection('tasks');
          openTask(t);
        }}
      >
        <div className="row between">
          <div className="row wrap">
            <span className={`pill ${String(t.status) === '5' ? 'green' : ''}`}>{STATUS_LABELS[String(t.status)] || 'Задача'}</span>
            {st && <span className="pill" style={getStageTone(st.COLOR)}>{st.TITLE}</span>}
            {extra}
          </div>
          <span className="muted">#{t.id}</span>
        </div>
        <strong style={{ fontSize: inProject ? 13.5 : 14 }}>{t.title}</strong>
        <div className="row between wrap">
          {pName ? <span className="muted"><Folder size={12} style={{ verticalAlign: -2 }} /> {pName}</span> : <span />}
          <div className="row">
            {isMatSt && gorbSt && String(gorbSt.ID) !== String(t.stageId) && (
              <button
                className="btn sm primary"
                onClick={e => { e.stopPropagation(); moveTaskStage(t.id, gorbSt.ID, gorbSt.TITLE); }}
              >
                → {gorbSt.TITLE}
              </button>
            )}
            {t.deadline && <span className="muted">{fmtDate(t.deadline)}</span>}
            {dl && String(t.status) !== '5' && <span className={`pill ${dl.tone}`}>{dl.text}</span>}
          </div>
        </div>
      </div>
    );
  };

  const renderGroupedTasks = (list: any[], inProject = false) => {
    if (!groupByParent) {
      return <div className={selectedTask && !inProject ? 'col' : 'grid-cards'}>{list.map(t => renderTaskCard(t, inProject))}</div>;
    }
    const groups = groupTasksByParent(list, knownTasksById);
    return (
      <div className="col" style={{ gap: 10 }}>
        {groups.map(g => {
          const isCollapsed = collapsedParents.has(g.key);
          const hasSubs = g.subtasks.length > 0;
          if (!hasSubs && g.parentTask) {
            return renderTaskCard(g.parentTask, inProject);
          }
          return (
            <div key={g.key} className="col" style={{ gap: 6 }}>
              {g.parentTask ? (
                renderTaskCard(
                  g.parentTask,
                  inProject,
                  <button
                    className="chip"
                    style={{ padding: '1px 8px', fontSize: 11 }}
                    onClick={e => { e.stopPropagation(); toggleParentCollapse(g.key); }}
                  >
                    {isCollapsed ? '▸' : '▾'} Подзадач: {g.subtasks.length}
                  </button>
                )
              ) : (
                <div
                  className="row between clickable"
                  style={{ padding: '6px 10px', borderRadius: 10, background: 'var(--surface-muted)', cursor: 'pointer' }}
                  onClick={() => toggleParentCollapse(g.key)}
                >
                  <div className="row">
                    <span style={{ fontSize: 12 }}>{isCollapsed ? '▸' : '▾'}</span>
                    <strong style={{ fontSize: 12.5 }}>{g.parentTitle}</strong>
                    <span className="pill">#{g.parentId}</span>
                  </div>
                  <span className="muted" style={{ fontSize: 12 }}>Подзадач: {g.subtasks.length}</span>
                </div>
              )}
              {!isCollapsed && (
                <div
                  className="col"
                  style={{
                    gap: 6,
                    marginLeft: 18,
                    paddingLeft: 12,
                    borderLeft: '2px solid var(--border)'
                  }}
                >
                  {g.subtasks.map(sub => renderTaskCard(sub, inProject))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    );
  };

  return (
    <div className={`app-shell ${layout === 'top_hub' ? 'layout-top' : ''}`}>
      {layout === 'side_rail' && (
        <aside className="sidebar">
          <div className="brand"><div className="brand-badge">Б24</div> Битрикс24</div>
          {navItems.map(n => (
            <button key={n.id} className={`nav-btn ${section === n.id ? 'active' : ''}`} onClick={() => onNav(n.id)}>
              {n.icon} <span>{n.label}</span>
              {n.badge ? <span className={`nav-count ${n.alert ? 'alert' : ''}`}>{n.badge}</span> : null}
            </button>
          ))}
          <div style={{ flex: 1 }} />
          <div className="muted" style={{ padding: '4px 10px' }}>{session.portalDomain}</div>
          <button className="nav-btn" onClick={() => window.b24.logout().then(() => setSession(null))}>
            <LogOut size={16} /> Выйти
          </button>
        </aside>
      )}

      {layout === 'top_hub' && (
        <header className="topbar">
          <div className="brand" style={{ padding: 0, marginRight: 10 }}><div className="brand-badge">Б24</div></div>
          {navItems.map(n => (
            <button key={n.id} className={`chip ${section === n.id ? 'active' : ''}`} onClick={() => onNav(n.id)}>
              {n.label}{n.badge ? ` (${n.badge})` : ''}
            </button>
          ))}
        </header>
      )}

      <main className={`main-area ${layout === 'classic_dock' ? 'with-dock' : ''}`}>
        {/* ---- TASKS ---- */}
        {section === 'tasks' && (
          <div className="col" style={{ gap: 12 }}>
            <div className="row between wrap">
              <h2>Задачи ({visibleTasks.length})</h2>
              <div className="row">
                <button className="btn primary" onClick={() => setShowCreateTask(true)}><Plus size={15} /> Новая</button>
                <button className="btn" onClick={loadTasks} disabled={loading}><RefreshCw size={15} /></button>
              </div>
            </div>
            <div className="row wrap">
              <input className="input" style={{ maxWidth: 320 }} placeholder="Поиск по задаче, #ID, проекту, стадии..." value={taskSearch} onChange={e => setTaskSearch(e.target.value)} />
              {([['all', 'Все'], ['3', 'В работе'], ['2', 'Ожидают'], ['5', 'Завершены']] as const).map(([id, lbl]) => (
                <button key={id} className={`chip ${taskStatusFilter === id ? 'active' : ''}`} onClick={() => setTaskStatusFilter(id)}>{lbl}</button>
              ))}
              {taskStatusFilter !== '5' && (
                <button className={`chip ${hideCompleted ? 'active' : ''}`} onClick={() => setHideCompleted(!hideCompleted)}>
                  {hideCompleted ? 'Без завершённых' : 'С завершёнными'}
                </button>
              )}
              <button className={`chip ${groupByParent ? 'active' : ''}`} onClick={() => setGroupByParent(!groupByParent)}>
                {groupByParent ? 'По родительским' : 'Плоский список'}
              </button>
            </div>
            <div className={selectedTask ? 'split' : 'col'}>
              {renderGroupedTasks(visibleTasks, false)}
              {renderTaskDetailPanel()}
            </div>
          </div>
        )}

        {/* ---- PROJECTS ---- */}
        {section === 'projects' && (
          <div className="col" style={{ gap: 12 }}>
            <div className="row between">
              <h2>Проекты ({projects.length})</h2>
              <button className="btn" onClick={loadProjects}><RefreshCw size={15} /></button>
            </div>
            <div className="grid-cards">
              {projects.map(p => (
                <div key={p.ID} className={`card clickable col ${selectedProject?.ID === p.ID ? 'selected' : ''}`} onClick={() => { openProject(p); }}>
                  <strong>{p.NAME}</strong>
                  <span className="muted">Участников: {p.NUMBER_OF_MEMBERS || 0}</span>
                </div>
              ))}
            </div>
            {selectedProject && (() => {
              const stageFiltered = projectTasks.filter(t => !projectStageFilter || String(t.stageId) === projectStageFilter);
              const completedInProject = stageFiltered.filter(t => String(t.status) === '5').length;
              const visibleProjectTasks = projectHideCompleted
                ? stageFiltered.filter(t => String(t.status) !== '5')
                : stageFiltered;
              return (
                <>
                  <div className="divider" />
                  <div className="row between wrap">
                    <h3>
                      {selectedProject.NAME} ({visibleProjectTasks.length}
                      {projectHideCompleted && completedInProject > 0 ? ` · скрыто заверш.: ${completedInProject}` : ''})
                    </h3>
                    <div className="row wrap">
                      <button
                        className={`chip ${!projectHideCompleted ? 'active' : ''}`}
                        onClick={() => setProjectHideCompleted(!projectHideCompleted)}
                      >
                        {projectHideCompleted ? `Показать завершённые (${completedInProject})` : 'Скрыть завершённые'}
                      </button>
                      <button
                        className={`chip ${groupByParent ? 'active' : ''}`}
                        onClick={() => setGroupByParent(!groupByParent)}
                      >
                        {groupByParent ? 'По родительским' : 'Плоский список'}
                      </button>
                    </div>
                  </div>
                  <div className="row wrap">
                    <button className={`chip ${!projectStageFilter ? 'active' : ''}`} onClick={() => setProjectStageFilter(null)}>Все стадии</button>
                    {projectStages.map(st => (
                      <button key={st.ID} className={`chip ${projectStageFilter === String(st.ID) ? 'active' : ''}`} onClick={() => setProjectStageFilter(String(st.ID))}>
                        {st.TITLE}
                      </button>
                    ))}
                  </div>
                  {visibleProjectTasks.length === 0 ? (
                    <div className="muted" style={{ padding: 12 }}>Нет задач по текущему фильтру</div>
                  ) : (
                    renderGroupedTasks(visibleProjectTasks, true)
                  )}
                </>
              );
            })()}
          </div>
        )}

        {/* ---- PRODUCTION (ASSEMBLER / COORDINATOR) ---- */}
        {section === 'production' && (
          <div className="col" style={{ gap: 12 }}>
            <div className="row between wrap">
              <h2>Сборщик / Координатор · {selectedProject?.NAME || 'Производство'}</h2>
              <button className="btn" onClick={() => selectedProject && openProject(selectedProject)}><RefreshCw size={15} /></button>
            </div>
            <div className="row wrap">
              {([['assembler', 'Сборщик'], ['coordinator', 'Координатор (1С)'], ['all', 'Все подзадачи'], ['summary', 'Сводка по заказам']] as const).map(([m, l]) => (
                <button key={m} className={`chip ${prodMode === m ? 'active' : ''}`} onClick={() => setProdMode(m)}>{l}</button>
              ))}
            </div>
            <div className="row wrap">
              {([['all', 'Все направления'], ['orders', 'Под заказы'], ['stock', 'Под склад']] as const).map(([s, l]) => (
                <button key={s} className={`chip ${prodScope === s ? 'active' : ''}`} onClick={() => setProdScope(s)}>{l}</button>
              ))}
            </div>
            {prodMode === 'summary' ? (() => {
              const isDone = (t: any) => {
                if (String(t.status) === '5') return true;
                const st = projectStages.find(s => String(s.ID) === String(t.stageId));
                return /сделан|готов|завершен|завершён/i.test(String(st?.TITLE || ''));
              };
              const byParent: Record<string, any[]> = {};
              projectTasks.filter(t => t.parentId && String(t.parentId) !== '0').forEach(sub => {
                const pid = String(sub.parentId);
                (byParent[pid] ||= []).push(sub);
              });
              const hasExactDigits = (text: string, digits: string) =>
                Boolean(digits) && new RegExp(`(?<!\\d)${digits.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!\\d)`).test(text);
              const extractFrDigits = (text: string) =>
                text.match(/(?:^|[^а-яa-z0-9])фр[-\s]?(\d{2,6})(?!\d)/i)?.[1] || null;
              const matchesFr = (text: string, frDigits: string | null) =>
                Boolean(frDigits) && new RegExp(`(?:^|[^а-яa-z0-9])фр[-\\s]?${frDigits!.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!\\d)`, 'i').test(text);
              const findPurchasesForOrder = (order: any) => {
                const cleanOrder = stripAssemblyPrefix(String(order.title || '')).toLowerCase();
                const inv6 = extractInvoice6(cleanOrder);
                const frDigits = extractFrDigits(cleanOrder);
                const trailingDealId = cleanOrder.match(/(?<!\d)(\d{4,6})\s*$/)?.[1] || null;
                const orderBinds: string[] = Array.isArray(order.ufCrmTask) ? order.ufCrmTask : [];
                const dealIds = new Set<string>(
                  orderBinds.filter(b => b.startsWith('D_')).map(b => b.slice(2))
                );
                if (trailingDealId) dealIds.add(trailingDealId);
                if (cleanOrder.length < 3 && !inv6 && !frDigits && dealIds.size === 0) return [];
                return tasks.filter(t => {
                  const tl = String(t.title || '').toLowerCase();
                  if (!tl.includes('закупк')) return false;
                  const tBinds: string[] = Array.isArray(t.ufCrmTask) ? t.ufCrmTask : [];
                  const boundSame = Array.from(dealIds).some(id => tBinds.includes(`D_${id}`));
                  const matchesDealId = Array.from(dealIds).some(id => hasExactDigits(tl, id));
                  return (
                    boundSame ||
                    (cleanOrder.length >= 4 && tl.includes(cleanOrder)) ||
                    (Boolean(inv6) && tl.includes(inv6!)) ||
                    matchesFr(tl, frDigits) ||
                    matchesDealId
                  );
                });
              };
              const rows = projectTasks
                .filter(t => (!t.parentId || String(t.parentId) === '0') && (byParent[String(t.id)]?.length || String(t.title || '').toLowerCase().includes('сборка')))
                .map(order => {
                  const subs = (byParent[String(order.id)] || []).slice().sort((a, b) => String(a.deadline || '9999').localeCompare(String(b.deadline || '9999')));
                  const produced = subs.filter(isDone);
                  const inProg = subs.filter(s => !isDone(s));
                  const purchaseTasks = findPurchasesForOrder(order);
                  const fullyDone = subs.length > 0 ? inProg.length === 0 : String(order.status) === '5';
                  const dl = deadlineCountdown(order.deadline);
                  const overdueSub = inProg.some(s => deadlineCountdown(s.deadline)?.tone === 'red');
                  const isOverdue = !fullyDone && (dl?.tone === 'red' || overdueSub);
                  const isStock = String(order.title || '').toLowerCase().includes('склад');
                  return { order, produced, inProg, purchaseTasks, total: subs.length, fullyDone, dl, isOverdue, isStock };
                })
                .filter(r => prodScope === 'all' ? true : prodScope === 'stock' ? r.isStock : !r.isStock)
                .sort((a, b) => Number(a.fullyDone) - Number(b.fullyDone) || String(a.order.deadline || '9999').localeCompare(String(b.order.deadline || '9999')));

              const kpiActive = rows.filter(r => !r.fullyDone).length;
              const kpiProduced = rows.reduce((s, r) => s + r.produced.length, 0);
              const kpiInProg = rows.reduce((s, r) => s + r.inProg.length, 0);
              const kpiOverdue = rows.filter(r => r.isOverdue).length;
              const q = summarySearch.trim().toLowerCase();
              const visible = rows
                .filter(r => summaryFilter === 'all' ? true : summaryFilter === 'overdue' ? r.isOverdue : !r.fullyDone)
                .filter(r => !q || String(r.order.title || '').toLowerCase().includes(q) || String(r.order.id).includes(q) || [...r.inProg, ...r.produced].some(s => String(s.title || '').toLowerCase().includes(q)));

              return (
                <div className="col" style={{ gap: 12 }}>
                  <div className="grid-cards">
                    <div className="card col" style={{ gap: 2 }}><span className="muted">Заказов в работе</span><strong style={{ fontSize: 22 }}>{kpiActive}</strong></div>
                    <div className="card col" style={{ gap: 2 }}><span className="muted">Позиций произведено</span><strong style={{ fontSize: 22, color: '#059669' }}>{kpiProduced}</strong></div>
                    <div className="card col" style={{ gap: 2 }}><span className="muted">В производстве</span><strong style={{ fontSize: 22, color: '#d97706' }}>{kpiInProg}</strong></div>
                    <div className="card col" style={{ gap: 2 }}><span className="muted">Просрочено</span><strong style={{ fontSize: 22, color: '#dc2626' }}>{kpiOverdue}</strong></div>
                  </div>
                  <div className="row wrap">
                    <input className="input" style={{ maxWidth: 320 }} placeholder="Поиск по заказу, позиции или #ID..." value={summarySearch} onChange={e => setSummarySearch(e.target.value)} />
                    <button className={`chip ${summaryFilter === 'active' ? 'active' : ''}`} onClick={() => setSummaryFilter('active')}>В работе ({kpiActive})</button>
                    <button className={`chip ${summaryFilter === 'all' ? 'active' : ''}`} onClick={() => setSummaryFilter('all')}>Все ({rows.length})</button>
                    <button className={`chip ${summaryFilter === 'overdue' ? 'active' : ''}`} onClick={() => setSummaryFilter('overdue')}>Просроченные ({kpiOverdue})</button>
                  </div>
                  <div className="col" style={{ gap: 10 }}>
                    {visible.map(r => {
                      const pct = r.total ? Math.round((r.produced.length / r.total) * 100) : (r.fullyDone ? 100 : 0);
                      const orderSt = projectStages.find(s => String(s.ID) === String(r.order.stageId));
                      return (
                        <div key={r.order.id} className="card col" style={{ gap: 8 }}>
                          <div className="row between wrap">
                            <div className="col" style={{ gap: 2 }}>
                              <strong style={{ fontSize: 15 }}>{r.order.title}</strong>
                              <span className="muted">#{r.order.id}{r.order.deadline ? ` · Срок: ${fmtDate(r.order.deadline)}` : ''}</span>
                            </div>
                            <div className="row wrap">
                              {r.isStock && <span className="pill amber">Склад</span>}
                              {orderSt && <span className="pill" style={getStageTone(orderSt.COLOR)}>{orderSt.TITLE}</span>}
                              {r.fullyDone ? <span className="pill green">Готово</span> : (r.dl && <span className={`pill ${r.dl.tone}`}>{r.dl.text}</span>)}
                              {r.purchaseTasks.length > 0 && (
                                <span className={`pill ${r.purchaseTasks.every((p: any) => String(p.status) === '5') ? 'green' : 'amber'}`}>
                                  Закупка: {r.purchaseTasks.length}
                                </span>
                              )}
                              <span className="pill">{r.produced.length} / {r.total} ({pct}%)</span>
                            </div>
                          </div>
                          {r.total > 0 && (
                            <div style={{ height: 7, background: 'var(--surface-muted)', borderRadius: 99, overflow: 'hidden' }}>
                              <div style={{ height: '100%', width: `${pct}%`, background: r.fullyDone ? '#10b981' : 'var(--primary)' }} />
                            </div>
                          )}
                          {r.inProg.length > 0 && (
                            <div className="col" style={{ gap: 4 }}>
                              <strong style={{ fontSize: 12, color: '#d97706' }}>В производстве ({r.inProg.length})</strong>
                              {r.inProg.map(sub => {
                                const st = projectStages.find(s => String(s.ID) === String(sub.stageId));
                                const dl = deadlineCountdown(sub.deadline);
                                return (
                                  <div key={sub.id} className="row between wrap clickable" style={{ background: 'var(--surface-muted)', padding: '6px 10px', borderRadius: 9, fontSize: 12.5 }} onClick={() => openTask(sub)}>
                                    <span>{sub.title}</span>
                                    <div className="row wrap">
                                      {st && <span className="pill" style={getStageTone(st.COLOR)}>{st.TITLE}</span>}
                                      {sub.deadline && <span className="muted">{fmtDate(sub.deadline)}</span>}
                                      {dl && <span className={`pill ${dl.tone}`}>{dl.text}</span>}
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                          {r.purchaseTasks.length > 0 && (
                            <div className="col" style={{ gap: 4 }}>
                              <strong style={{ fontSize: 12, color: '#4f46e5' }}>Закупка комплектующих ({r.purchaseTasks.length})</strong>
                              {r.purchaseTasks.map((pt: any) => {
                                const pDone = String(pt.status) === '5';
                                const pDl = !pDone ? deadlineCountdown(pt.deadline) : null;
                                return (
                                  <div key={pt.id} className="row between wrap clickable" style={{ background: pDone ? 'rgba(16,185,129,0.1)' : 'rgba(79,70,229,0.08)', padding: '6px 10px', borderRadius: 9, fontSize: 12.5 }} onClick={() => openTask(pt)}>
                                    <span>{pDone ? '✓ ' : '🛒 '}{pt.title}</span>
                                    <div className="row wrap">
                                      <span className="muted">#{pt.id}</span>
                                      <span className={`pill ${pDone ? 'green' : 'amber'}`}>{pDone ? 'Завершено' : 'В работе'}</span>
                                      {pDl && <span className={`pill ${pDl.tone}`}>{pDl.text}</span>}
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                          {r.produced.length > 0 && (
                            <div className="col" style={{ gap: 4 }}>
                              <strong style={{ fontSize: 12, color: '#059669' }}>Произведено ({r.produced.length})</strong>
                              {r.produced.map(sub => {
                                const st = projectStages.find(s => String(s.ID) === String(sub.stageId));
                                return (
                                  <div key={sub.id} className="row between wrap clickable" style={{ background: 'rgba(16,185,129,0.1)', padding: '6px 10px', borderRadius: 9, fontSize: 12.5 }} onClick={() => openTask(sub)}>
                                    <span>✓ {sub.title}</span>
                                    {st && <span className="pill green">{st.TITLE}</span>}
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })() : (
            <div className={selectedTask ? 'split' : 'grid-cards'}>
              <div className="col">
                {prodTasks.filter(t => {
                  if (prodScope === 'all') return true;
                  const pTitle = String(knownTasksById[String(t.parentId)]?.title || '');
                  const isSt = `${t.title || ''} ${pTitle}`.toLowerCase().includes('склад');
                  return prodScope === 'stock' ? isSt : !isSt;
                }).map(t => {
                  const st = projectStages.find(s => String(s.ID) === String(t.stageId));
                  const stLow = String(st?.TITLE || '').trim().toLowerCase();
                  const isMatSt = stLow === 'заказ материалов' || (stLow.includes('заказ') && stLow.includes('материал'));
                  const gorbSt = projectStages.find(s => /горбатов|гобатов/i.test(String(s.TITLE || '')));
                  const dl = deadlineCountdown(t.deadline);
                  const t1c = projectStages.find(s => /отчет|отчёт|1с|1c/i.test(String(s.TITLE || '')));
                  const tDone = projectStages.find(s => /сделан/i.test(String(s.TITLE || '')));
                  const parentTask = knownTasksById[String(t.parentId)];
                  const pTitle = String(parentTask?.title || '');
                  const isStTask = `${t.title || ''} ${pTitle}`.toLowerCase().includes('склад');
                  const linkedPurchases = (() => {
                    const cleanOrder = stripAssemblyPrefix(pTitle).toLowerCase();
                    const inv6 = extractInvoice6(cleanOrder);
                    const frDigits = cleanOrder.match(/(?:^|[^а-яa-z0-9])фр[-\s]?(\d{2,6})(?!\d)/i)?.[1] || null;
                    const trailingDealId = cleanOrder.match(/(?<!\d)(\d{4,6})\s*$/)?.[1] || null;
                    const pBinds: string[] = Array.isArray(parentTask?.ufCrmTask) ? parentTask.ufCrmTask : [];
                    const dealIds = new Set<string>(pBinds.filter(b => b.startsWith('D_')).map(b => b.slice(2)));
                    if (trailingDealId) dealIds.add(trailingDealId);
                    if (cleanOrder.length < 3 && !inv6 && !frDigits && dealIds.size === 0) return [];
                    const frRe = frDigits ? new RegExp(`(?:^|[^а-яa-z0-9])фр[-\\s]?${frDigits.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!\\d)`, 'i') : null;
                    return tasks.filter(pt => {
                      const tl = String(pt.title || '').toLowerCase();
                      if (!tl.includes('закупк')) return false;
                      const ptBinds: string[] = Array.isArray(pt.ufCrmTask) ? pt.ufCrmTask : [];
                      const boundSame = Array.from(dealIds).some(id => ptBinds.includes(`D_${id}`));
                      const matchesDealId = Array.from(dealIds).some(id => new RegExp(`(?<!\\d)${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!\\d)`).test(tl));
                      return boundSame || (cleanOrder.length >= 4 && tl.includes(cleanOrder)) || (Boolean(inv6) && tl.includes(inv6!)) || Boolean(frRe?.test(tl)) || matchesDealId;
                    });
                  })();
                  const donePurchases = linkedPurchases.filter(pt => String(pt.status) === '5').length;
                  const allBought = linkedPurchases.length > 0 && donePurchases === linkedPurchases.length;
                  return (
                    <div key={t.id} className={`card clickable col ${selectedTask?.id === t.id ? 'selected' : ''}`} onClick={() => openTask(t)}>
                      <div className="row between">
                        <div className="row">
                          {isStTask && <span className="pill amber">Склад</span>}
                          {st && <span className="pill" style={getStageTone(st.COLOR)}>{st.TITLE}</span>}
                        </div>
                        <span className="muted">#{t.id}</span>
                      </div>
                      <strong style={{ fontSize: 14 }}>{t.title}</strong>
                      {linkedPurchases.length > 0 && (
                        <div className="col" style={{ gap: 3 }}>
                          <span className={`pill ${allBought ? 'green' : 'amber'}`} style={{ alignSelf: 'flex-start' }}>
                            {allBought ? `Закупка: ${donePurchases}/${linkedPurchases.length} (вып.)` : `Закупка: ${linkedPurchases.length} (вып. ${donePurchases})`}
                          </span>
                          {linkedPurchases.slice(0, 2).map(pt => (
                            <span key={pt.id} className="muted" style={{ fontSize: 12, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                              {String(pt.status) === '5' ? '✓' : '•'} {pt.title}
                            </span>
                          ))}
                          {linkedPurchases.length > 2 && <span className="muted" style={{ fontSize: 11.5 }}>и ещё {linkedPurchases.length - 2}...</span>}
                        </div>
                      )}
                      <div className="row between wrap">
                        <div className="row">
                          {t.deadline && <span className="muted">Срок: {fmtDate(t.deadline)}</span>}
                          {dl && <span className={`pill ${dl.tone}`}>{dl.text}</span>}
                        </div>
                        <div className="row">
                          {isMatSt && gorbSt && String(gorbSt.ID) !== String(t.stageId) && (
                            <button className="btn sm primary" onClick={e => { e.stopPropagation(); moveTaskStage(t.id, gorbSt.ID, gorbSt.TITLE); }}>
                              → {gorbSt.TITLE}
                            </button>
                          )}
                          {prodMode !== 'coordinator' && t1c && (
                            <button className="btn sm primary" onClick={e => { e.stopPropagation(); moveTaskStage(t.id, t1c.ID, t1c.TITLE); }}>В 1С</button>
                          )}
                          {prodMode === 'coordinator' && (
                            <button className="btn sm success" onClick={e => {
                              e.stopPropagation();
                              if (tDone) moveTaskStage(t.id, tDone.ID, tDone.TITLE);
                              runTaskAction(t.id, 'complete', 'Завершено');
                            }}>→ Сделаны</button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
              {renderTaskDetailPanel()}
            </div>
            )}
          </div>
        )}

        {/* ---- STOREKEEPER ---- */}
        {section === 'storekeeper' && (
          <div className="col" style={{ gap: 12 }}>
            <div className="row between wrap">
              <h2>Кладовщик ({storeTasks.length})</h2>
              <div className="row">
                <button className="btn" onClick={() => { setSection('qc'); loadQcFolder([], 'Отгрузки'); }}>
                  <Camera size={14} /> Фото склада
                </button>
                <button className="btn" onClick={loadTasks}><RefreshCw size={15} /></button>
              </div>
            </div>
            <div className="row wrap">
              <input className="input" style={{ maxWidth: 300 }} placeholder="Поиск..." value={storeSearch} onChange={e => setStoreSearch(e.target.value)} />
              <button className={`chip ${storeMode === 'receive' ? 'active' : ''}`} onClick={() => { setStoreMode('receive'); setSelectedTask(null); }}>Получение</button>
              <button className={`chip ${storeMode === 'ship' ? 'active' : ''}`} onClick={() => { setStoreMode('ship'); setSelectedTask(null); }}>Отгрузить</button>
              <button className={`chip ${storeShowAll ? 'active' : ''}`} onClick={() => setStoreShowAll(!storeShowAll)}>{storeShowAll ? 'Все' : 'Активные'}</button>
            </div>
            <div className={selectedTask ? 'split' : 'grid-cards'}>
              <div className="col">
                {storeTasks.map(t => (
                  <div key={t.id} className={`card clickable col ${selectedTask?.id === t.id ? 'selected' : ''}`} onClick={() => openTask(t, storeMode)}>
                    <div className="row between">
                      <span className={`pill ${String(t.status) === '5' ? 'green' : ''}`}>{STATUS_LABELS[String(t.status)] || 'Задача'}</span>
                      <span className="muted">#{t.id}</span>
                    </div>
                    <strong style={{ fontSize: 14 }}>{t.title}</strong>
                    {t.deadline && <span className="muted">Срок: {fmtDate(t.deadline)}</span>}
                  </div>
                ))}
              </div>
              {renderTaskDetailPanel(storeMode)}
            </div>
          </div>
        )}

        {/* ---- QC / BITRIX24 DISK ---- */}
        {section === 'qc' && (
          <div className="col" style={{ gap: 12 }}>
            <div className="row between wrap">
              <div>
                <h2>{qcRootName === 'Отгрузки' ? 'Фото склада / Отгрузки' : 'Фото ОТК'}</h2>
                <div className="muted">{[qcRootName, ...qcStack.map(f => f.NAME)].join(' / ')}</div>
              </div>
              <div className="row wrap">
                <button className={`chip ${qcRootName === 'ОТК' ? 'active' : ''}`} onClick={() => loadQcFolder([], 'ОТК')}>ОТК</button>
                <button className={`chip ${qcRootName === 'Отгрузки' ? 'active' : ''}`} onClick={() => loadQcFolder([], 'Отгрузки')}>Склад / Отгрузки</button>
                {qcStack.length > 0 && <button className="btn" onClick={() => loadQcFolder(qcStack.slice(0, -1))}>← Назад</button>}
                {qcRootName === 'ОТК' && (
                  <button className="btn primary" onClick={() => {
                    setQcUploadParent(qcStack[0]?.NAME || '');
                    setQcUploadProduct(qcStack[1]?.NAME || '');
                    setQcUploadSerial(qcStack[2]?.NAME || '');
                    setShowQcUploadModal(true);
                  }}><Camera size={14} /> Загрузить фото ОТК</button>
                )}
                <button className="btn" onClick={() => loadQcFolder(qcStack)}><RefreshCw size={15} /></button>
              </div>
            </div>
            <div className="row wrap">
              <input className="input" style={{ maxWidth: 360 }} placeholder="Фильтр папок и файлов..." value={qcSearch} onChange={e => setQcSearch(e.target.value)} />
              {qcRootName === 'ОТК' && qcStack.length === 0 && (
                <>
                  <button className={`chip ${qcScope === 'all' ? 'active' : ''}`} onClick={() => setQcScope('all')}>Все</button>
                  <button className={`chip ${qcScope === 'orders' ? 'active' : ''}`} onClick={() => setQcScope('orders')}>Под заказы</button>
                  <button className={`chip ${qcScope === 'stock' ? 'active' : ''}`} onClick={() => setQcScope('stock')}>Под склад</button>
                </>
              )}
            </div>
            <div className="grid-cards">
              {qcFolders
                .filter(f => !qcSearch || String(f.NAME).toLowerCase().includes(qcSearch.toLowerCase()))
                .filter(f => {
                  if (qcRootName !== 'ОТК' || qcStack.length > 0 || qcScope === 'all') return true;
                  const isSt = String(f.NAME || '').toLowerCase().includes('склад');
                  return qcScope === 'stock' ? isSt : !isSt;
                })
                .map(f => (
                <div key={f.ID} className="card clickable row" onClick={() => loadQcFolder([...qcStack, f])}>
                  <Folder size={18} color="var(--primary)" />
                  <div className="col" style={{ gap: 2 }}>
                    <strong style={{ fontSize: 14 }}>{f.NAME}</strong>
                    <span className="muted">{fmtDate(f.UPDATE_TIME || f.CREATE_TIME)}</span>
                  </div>
                </div>
              ))}
              {qcFiles.filter(f => !qcSearch || String(f.NAME).toLowerCase().includes(qcSearch.toLowerCase())).map(f => (
                <div key={f.ID} className="card clickable row between" onClick={() => window.b24.openExternal(f.DOWNLOAD_URL || f.DETAIL_URL)}>
                  <div className="row" style={{ overflow: 'hidden' }}>
                    <Paperclip size={16} />
                    <span style={{ fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{f.NAME}</span>
                  </div>
                  <span className="pill">Открыть</span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* ---- CRM ---- */}
        {section === 'crm' && (
          <div className="col" style={{ gap: 12 }}>
            <div className="row between wrap">
              <h2>CRM</h2>
              <div className="row">
                {crmTab === 'deals' && (
                  <button className="btn sm" onClick={() => setIsKanban(!isKanban)}>
                    {isKanban ? <List size={14} /> : <LayoutGrid size={14} />} {isKanban ? 'Список' : 'Канбан'}
                  </button>
                )}
                <button className="btn" onClick={() => loadCrm(crmTab, selectedCategoryId)}><RefreshCw size={15} /></button>
              </div>
            </div>
            <div className="row wrap">
              {([['deals', 'Сделки'], ['leads', 'Лиды'], ['contacts', 'Контакты'], ['companies', 'Компании'], ['activities', 'Дела']] as const).map(([id, lbl]) => (
                <button key={id} className={`chip ${crmTab === id ? 'active' : ''}`} onClick={() => { setCrmTab(id); loadCrm(id, selectedCategoryId); }}>{lbl}</button>
              ))}
              {crmTab === 'deals' && dealCategories.length > 0 && (
                <select className="select" style={{ width: 'auto' }} value={selectedCategoryId} onChange={e => { setSelectedCategoryId(e.target.value); loadCrm('deals', e.target.value); }}>
                  {dealCategories.map(c => <option key={c.ID} value={String(c.ID)}>{c.NAME}</option>)}
                </select>
              )}
              <input className="input" style={{ maxWidth: 260 }} placeholder="Поиск..." value={crmSearch} onChange={e => setCrmSearch(e.target.value)} />
            </div>

            {crmTab === 'deals' && isKanban ? (
              <div className="kanban-board">
                {dealStages.map(st => {
                  const colDeals = deals.filter(d => String(d.STAGE_ID) === String(st.STATUS_ID) && (!crmSearch || String(d.TITLE || '').toLowerCase().includes(crmSearch.toLowerCase())));
                  return (
                    <div key={st.STATUS_ID} className="kanban-col">
                      <div className="row between"><strong style={{ fontSize: 12.5 }}>{st.NAME}</strong><span className="pill slate">{colDeals.length}</span></div>
                      {colDeals.map(d => (
                        <div key={d.ID} className="card clickable col" style={{ padding: 12 }} onClick={() => openDealModal(d)}>
                          <strong style={{ fontSize: 13 }}>{d.TITLE}</strong>
                          <span className="muted">{fmtMoney(Number(d.OPPORTUNITY || 0))}</span>
                        </div>
                      ))}
                    </div>
                  );
                })}
              </div>
            ) : crmTab === 'deals' ? (
              <div className="grid-cards">
                {deals.filter(d => !crmSearch || String(d.TITLE || '').toLowerCase().includes(crmSearch.toLowerCase())).map(d => {
                  const st = dealStages.find(s => String(s.STATUS_ID) === String(d.STAGE_ID));
                  return (
                    <div key={d.ID} className="card clickable col" onClick={() => openDealModal(d)}>
                      <div className="row between"><span className="pill">{st?.NAME || d.STAGE_ID}</span><span className="muted">#{d.ID}</span></div>
                      <strong>{d.TITLE}</strong>
                      <div className="row between"><span style={{ fontWeight: 700, color: 'var(--primary)' }}>{fmtMoney(Number(d.OPPORTUNITY || 0))}</span><span className="muted">{fmtDate(d.DATE_CREATE)}</span></div>
                    </div>
                  );
                })}
              </div>
            ) : crmTab === 'leads' ? (
              <div className="grid-cards">
                {leads.filter(l => !crmSearch || String(l.TITLE || '').toLowerCase().includes(crmSearch.toLowerCase())).map(l => (
                  <div key={l.ID} className="card col"><strong>{l.TITLE}</strong><span className="muted">{l.STATUS_ID}</span></div>
                ))}
              </div>
            ) : crmTab === 'contacts' ? (
              <div className="grid-cards">
                {contacts.filter(c => !crmSearch || `${c.NAME} ${c.LAST_NAME}`.toLowerCase().includes(crmSearch.toLowerCase())).map(c => (
                  <div key={c.ID} className="card col"><strong>{c.NAME} {c.LAST_NAME}</strong><span className="muted">{c.POST || 'Контакт'}</span></div>
                ))}
              </div>
            ) : crmTab === 'companies' ? (
              <div className="grid-cards">
                {companies.filter(c => !crmSearch || String(c.TITLE || '').toLowerCase().includes(crmSearch.toLowerCase())).map(c => (
                  <div key={c.ID} className="card col"><strong>{c.TITLE}</strong><span className="muted">#{c.ID}</span></div>
                ))}
              </div>
            ) : (
              <div className="grid-cards">
                {activities.map(a => (
                  <div key={a.ID} className="card col">
                    <div className="row between"><span className={`pill ${a.COMPLETED === 'Y' ? 'green' : 'amber'}`}>{a.COMPLETED === 'Y' ? 'Готово' : 'Активно'}</span><span className="muted">#{a.ID}</span></div>
                    <strong>{a.SUBJECT || 'Дело'}</strong>
                    <span className="muted">{fmtDate(a.DEADLINE || a.CREATED)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ---- REPORTS ---- */}
        {section === 'reports' && (
          <div className="col" style={{ gap: 12 }}>
            <div className="row between">
              <h2>Отчёты CRM (основная воронка)</h2>
              <button className="btn" onClick={loadReports} disabled={reportLoading}><RefreshCw size={15} /></button>
            </div>
            <div className="kpi-row">
              <div className="kpi-tile"><div className="kpi-label">Сделок</div><div className="kpi-value">{scopedReportDeals.length}</div></div>
              <div className="kpi-tile"><div className="kpi-label">Сумма</div><div className="kpi-value">{fmtMoney(scopedReportDeals.reduce((s, d) => s + Number(d.OPPORTUNITY || 0), 0))}</div></div>
              <div className="kpi-tile"><div className="kpi-label">Товаров</div><div className="kpi-value">{reportProductRows.length}</div></div>
              <div className="kpi-tile"><div className="kpi-label">Контрагентов</div><div className="kpi-value">{reportCpRows.length}</div></div>
            </div>
            <div className="row wrap">
              {([['all', 'Всё время'], ['today', 'Сегодня'], ['7d', '7 дней'], ['30d', '30 дней'], ['month', 'Этот месяц'], ['prev_month', 'Прошлый месяц'], ['year', 'Этот год'], ['custom', 'Свой период']] as const).map(([p, l]) => (
                <button key={p} className={`chip ${reportPeriod === p ? 'active' : ''}`} onClick={() => setReportPeriod(p)}>{l}</button>
              ))}
              {reportPeriod === 'custom' && (
                <>
                  <input type="date" className="input" style={{ width: 'auto' }} value={reportFrom} onChange={e => setReportFrom(e.target.value)} />
                  <input type="date" className="input" style={{ width: 'auto' }} value={reportTo} onChange={e => setReportTo(e.target.value)} />
                </>
              )}
            </div>
            <div className="row wrap">
              <button className={`chip ${reportTab === 'products' ? 'active' : ''}`} onClick={() => setReportTab('products')}>По товарам</button>
              <button className={`chip ${reportTab === 'counterparties' ? 'active' : ''}`} onClick={() => setReportTab('counterparties')}>По контрагентам</button>
              <button className={`chip ${reportOnlyWon ? 'active' : ''}`} onClick={() => setReportOnlyWon(!reportOnlyWon)}>{reportOnlyWon ? 'Только выигранные' : 'Все стадии'}</button>
              <button className={`chip ${reportSort === 'revenue' ? 'active' : ''}`} onClick={() => setReportSort('revenue')}>По выручке</button>
              <button className={`chip ${reportSort === 'qty' ? 'active' : ''}`} onClick={() => setReportSort('qty')}>{reportTab === 'products' ? 'По кол-ву' : 'По сделкам'}</button>
              <button className={`chip ${reportSort === 'freq' ? 'active' : ''}`} onClick={() => setReportSort('freq')}>{reportTab === 'products' ? 'По частоте' : 'По позициям'}</button>
              <input className="input" style={{ maxWidth: 260 }} placeholder="Поиск..." value={reportSearch} onChange={e => setReportSearch(e.target.value)} />
            </div>
            {reportLoading ? <div className="card">Загрузка отчётов и товарных позиций…</div> : (
              <div className="col">
                {reportTab === 'products' ? reportProductRows.map(r => (
                  <div key={r.name} className="card row between wrap">
                    <div className="col" style={{ gap: 2 }}>
                      <strong>{r.name}</strong>
                      <span className="muted">Сделок: {r.deals.size} · Кол-во: {r.qty} {r.unit} · Сред.: {fmtMoney(r.qty > 0 ? r.rev / r.qty : 0)}</span>
                    </div>
                    <strong style={{ color: 'var(--primary)' }}>{fmtMoney(r.rev)}</strong>
                  </div>
                )) : reportCpRows.map(r => (
                  <div key={r.name} className="card row between wrap">
                    <div className="col" style={{ gap: 2 }}>
                      <strong>{r.name}</strong>
                      <span className="muted">Сделок: {r.deals} · Позиций: {r.positions} · Сред. чек: {fmtMoney(r.deals > 0 ? r.rev / r.deals : 0)}</span>
                    </div>
                    <strong style={{ color: 'var(--primary)' }}>{fmtMoney(r.rev)}</strong>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ---- NOTIFICATIONS ---- */}
        {section === 'notifications' && (
          <div className="col" style={{ gap: 12 }}>
            <div className="row between">
              <h2>Уведомления {unreadCount > 0 ? `(${unreadCount})` : ''}</h2>
              <div className="row">
                {unreadCount > 0 && (
                  <button className="btn" onClick={async () => { await window.b24.rest('im.notify.read.all'); loadNotifications(false); }}>
                    <CheckSquare size={14} /> Прочитать все
                  </button>
                )}
                <button className="btn" onClick={() => loadNotifications(false)}><RefreshCw size={15} /></button>
              </div>
            </div>
            <div className="col">
              {notifications.map(n => {
                const unread = isNotificationUnread(n);
                return (
                  <div key={n.id} className="card clickable col" onClick={async () => { if (unread) { await window.b24.rest('im.notify.read', { id: n.id }); loadNotifications(false); } }}>
                    <div className="row between">
                      <div className="row">{unread && <span className="unread-dot" />}<strong>{cleanText(n.title) || 'Уведомление'}</strong></div>
                      <span className="muted">{fmtDate(n.date)}</span>
                    </div>
                    <div className="muted" style={{ fontSize: 13 }}>{cleanText(n.text)}</div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* ---- SETTINGS ---- */}
        {section === 'settings' && (
          <div className="col" style={{ gap: 16, maxWidth: 800 }}>
            <h2>Настройки</h2>
            <div className="card col">
              <div className="row between wrap">
                <div className="col" style={{ gap: 2 }}>
                  <strong>Обновление приложения</strong>
                  <span className="muted" style={{ fontSize: 12.5 }}>
                    Текущая версия: <strong>v{appVersion}</strong>
                    {updateStatusText ? ` · ${updateStatusText}` : ''}
                  </span>
                </div>
                <div className="row">
                  {updateInfo?.hasUpdate && (
                    <button className="btn primary sm" onClick={() => setShowUpdateModal(true)}>
                      <Download size={13} /> Обновить до v{updateInfo.latestVersion}
                    </button>
                  )}
                  <button className="btn sm" onClick={() => checkForUpdates(true)} disabled={updateChecking}>
                    <RefreshCw size={13} /> {updateChecking ? 'Проверка…' : 'Проверить обновления'}
                  </button>
                </div>
              </div>
            </div>
            <div className="card col">
              <strong>Системные уведомления Windows</strong>
              <label className="row" style={{ cursor: 'pointer' }}>
                <input type="checkbox" checked={desktopNotify} onChange={e => setDesktopNotify(e.target.checked)} />
                Показывать всплывающие уведомления о новых событиях (проверка каждые 60 сек)
              </label>
            </div>
            <div className="card col">
              <strong>Тема оформления (6 стилей)</strong>
              <div className="grid-cards">
                {THEMES.map(t => (
                  <button key={t.id} className={`card clickable col ${theme === t.id ? 'selected' : ''}`} style={{ textAlign: 'left' }} onClick={() => setTheme(t.id)}>
                    <strong>{t.name}</strong><span className="muted">{t.desc}</span>
                  </button>
                ))}
              </div>
            </div>
            <div className="card col">
              <strong>Компоновка интерфейса</strong>
              <div className="grid-cards">
                {LAYOUTS.map(l => (
                  <button key={l.id} className={`card clickable col ${layout === l.id ? 'selected' : ''}`} style={{ textAlign: 'left' }} onClick={() => setLayout(l.id)}>
                    <strong>{l.name}</strong><span className="muted">{l.desc}</span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}
      </main>

      {layout === 'classic_dock' && (
        <nav className="dock-bottom">
          {navItems.slice(0, 7).map(n => (
            <button key={n.id} className={`chip ${section === n.id ? 'active' : ''}`} onClick={() => onNav(n.id)}>{n.label}</button>
          ))}
        </nav>
      )}

      {/* ---- MODALS ---- */}
      {showCreateTask && (
        <div className="modal-backdrop" onClick={() => setShowCreateTask(false)}>
          <div className="card modal col" onClick={e => e.stopPropagation()}>
            <h3>Новая задача</h3>
            <input className="input" placeholder="Название задачи" value={newTaskTitle} onChange={e => setNewTaskTitle(e.target.value)} />
            <textarea className="textarea" rows={4} placeholder="Описание" value={newTaskDesc} onChange={e => setNewTaskDesc(e.target.value)} />
            <div className="row" style={{ justifyContent: 'flex-end' }}>
              <button className="btn" onClick={() => setShowCreateTask(false)}>Отмена</button>
              <button className="btn primary" onClick={createTask} disabled={!newTaskTitle.trim()}>Создать</button>
            </div>
          </div>
        </div>
      )}

      {showProductsModal && selectedTask && (() => {
        const stages = stagesCache[String(selectedTask.groupId)] || projectStages;
        const matSt = stages.find(s => String(s.TITLE || '').toLowerCase().includes('заказ') && String(s.TITLE || '').toLowerCase().includes('материал'))
          || stages.find(s => String(s.TITLE || '').toLowerCase().includes('материал'));
        const gorbSt = stages.find(s => /горбатов|гобатов/i.test(String(s.TITLE || '')));
        return (
          <div className="modal-backdrop" onClick={() => setShowProductsModal(false)}>
            <div className="card modal col" onClick={e => e.stopPropagation()}>
              <h3>Подзадачи из товаров ({selectedProductIdx.size}/{productCandidates.length})</h3>
              <div className="col" style={{ maxHeight: 300, overflowY: 'auto' }}>
                {productCandidates.map((title, idx) => (
                  <label key={idx} className="row" style={{ cursor: 'pointer', fontSize: 13 }}>
                    <input
                      type="checkbox"
                      checked={selectedProductIdx.has(idx)}
                      onChange={e => {
                        const next = new Set(selectedProductIdx);
                        if (e.target.checked) next.add(idx); else next.delete(idx);
                        setSelectedProductIdx(next);
                      }}
                    />
                    {title}
                  </label>
                ))}
              </div>
              <div className="row wrap" style={{ justifyContent: 'flex-end' }}>
                {matSt && <button className="btn" onClick={() => createSubtasksFromProducts(matSt.ID)}>Закупка → {matSt.TITLE}</button>}
                {gorbSt && <button className="btn primary" onClick={() => createSubtasksFromProducts(gorbSt.ID)}>Производство → {gorbSt.TITLE}</button>}
                <button className="btn" onClick={() => createSubtasksFromProducts(null)}>Просто создать</button>
                <button className="btn" onClick={() => setShowProductsModal(false)}>Отмена</button>
              </div>
            </div>
          </div>
        );
      })()}

      {selectedDeal && (() => {
        const dealTitleLow = String(selectedDeal.TITLE || '').trim().toLowerCase();
        const dealInv6 = extractInvoice6(dealTitleLow);
        const dealIdStr = String(selectedDeal.ID || '');
        const dealFrDigits = dealTitleLow.match(/(?:^|[^а-яa-z0-9])фр[-\s]?(\d{2,6})(?!\d)/i)?.[1] || null;
        const dealIdRe = dealIdStr ? new RegExp(`(?<!\\d)${dealIdStr.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!\\d)`) : null;
        const dealFrRe = dealFrDigits ? new RegExp(`(?:^|[^а-яa-z0-9])фр[-\\s]?${dealFrDigits.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!\\d)`, 'i') : null;
        const allKnown = Array.from(new Map([...tasks, ...projectTasks].map(t => [String(t.id), t])).values());
        const parentIds = new Set(
          allKnown
            .filter(t => {
              if (t.parentId && String(t.parentId) !== '0') return false;
              const binds: string[] = Array.isArray(t.ufCrmTask) ? t.ufCrmTask : [];
              const bound = binds.includes(`D_${dealIdStr}`);
              const tl = String(t.title || '').toLowerCase();
              return (
                bound ||
                (dealTitleLow.length >= 4 && tl.includes(dealTitleLow)) ||
                (Boolean(dealInv6) && tl.includes(dealInv6!)) ||
                Boolean(dealFrRe?.test(tl)) ||
                Boolean(dealIdRe?.test(tl))
              );
            })
            .map(t => String(t.id))
        );
        const prodSubs = allKnown.filter(t => {
          const tl = String(t.title || '').toLowerCase();
          if (tl.includes('закупк') || tl.includes('получен') || tl.includes('отгруз')) return false;
          const binds: string[] = Array.isArray(t.ufCrmTask) ? t.ufCrmTask : [];
          return parentIds.has(String(t.parentId)) || (t.parentId && String(t.parentId) !== '0' && binds.includes(`D_${dealIdStr}`));
        });
        const dealPurchases = allKnown.filter(t => {
          const tl = String(t.title || '').toLowerCase();
          if (!tl.includes('закупк')) return false;
          const binds: string[] = Array.isArray(t.ufCrmTask) ? t.ufCrmTask : [];
          return (
            binds.includes(`D_${dealIdStr}`) ||
            (dealTitleLow.length >= 4 && tl.includes(dealTitleLow)) ||
            (Boolean(dealInv6) && tl.includes(dealInv6!)) ||
            Boolean(dealFrRe?.test(tl)) ||
            Boolean(dealIdRe?.test(tl))
          );
        });
        return (
        <div className="modal-backdrop" onClick={() => setSelectedDeal(null)}>
          <div className="card modal col" onClick={e => e.stopPropagation()}>
            <div className="row between"><h3>{selectedDeal.TITLE}</h3><button className="btn sm" onClick={() => setSelectedDeal(null)}>Закрыть</button></div>
            <span className="pill">{fmtMoney(Number(selectedDeal.OPPORTUNITY || 0))} · #{selectedDeal.ID}</span>
            <strong style={{ fontSize: 13 }}>Состав оборудования / товаров ({selectedDealProducts.length})</strong>
            {selectedDealProducts.length === 0 ? <span className="muted">Товаров нет</span> : (
              <div className="col" style={{ gap: 6 }}>
                {selectedDealProducts.map((p: any, i: number) => {
                  const pLow = String(p.PRODUCT_NAME || '').trim().toLowerCase().replace(/\s+/g, ' ');
                  const stop = new Set(['для', 'или', 'без', 'при', 'под', 'над', 'что', 'как', 'это', 'шт', 'компл', 'комплект', 'сборка', 'модель', 'серия', 'тип']);
                  const tokenize = (s: string) => Array.from(new Set(
                    s.toLowerCase().replace(/[^a-zа-яё0-9]+/g, ' ').split(' ').filter(t => t.length >= 2 && !stop.has(t))
                  ));
                  const pTokens = new Set(tokenize(pLow));
                  let sub: any = null;
                  let bestScore = 0;
                  for (const s of prodSubs) {
                    const sRaw = String(s.title || '');
                    const core = (sRaw.includes('|') ? sRaw.split('|').pop()! : sRaw)
                      .replace(/\s*[-–—]\s*\d+(?:[.,]\d+)?\s*(?:шт|компл|ед|м|уп)\.?\s*$/i, '')
                      .replace(/\(\s*\d+(?:[.,]\d+)?\s*(?:шт|компл|ед)\.?\s*\)/i, '')
                      .replace(/\s+/g, ' ').trim().toLowerCase();
                    let score = 0;
                    if (core === pLow) score = 100;
                    else if (core.includes(pLow) || sRaw.toLowerCase().includes(pLow)) score = 90;
                    else if (core.length >= 4 && pLow.includes(core)) score = 80;
                    else {
                      const sToks = tokenize(core);
                      const matched = sToks.filter(st => pTokens.has(st) || (st.length >= 4 && Array.from(pTokens).some(pt => pt.includes(st) || st.includes(pt)))).length;
                      const digits = sToks.filter(t => /\d/.test(t));
                      const allDigits = digits.length > 0 && digits.every(dt => pTokens.has(dt) || Array.from(pTokens).some(pt => pt.includes(dt)));
                      const ratio = sToks.length ? matched / sToks.length : 0;
                      if (allDigits && ratio >= 0.45) score = 60 + ratio * 15;
                      else if (ratio >= 0.6) score = 40 + ratio * 20;
                    }
                    if (score > bestScore) { bestScore = score; sub = s; }
                  }
                  const st = sub ? (stagesCache[String(sub.groupId)] || projectStages).find(x => String(x.ID) === String(sub.stageId)) : null;
                  const isDone = sub && (String(sub.status) === '5' || /сделан|готов|завершен/i.test(String(st?.TITLE || '')));
                  return (
                    <div key={i} className="col" style={{ background: 'var(--surface-muted)', padding: '7px 10px', borderRadius: 10, fontSize: 13, gap: 4 }}>
                      <div className="row between">
                        <span>{p.PRODUCT_NAME}</span>
                        <strong>{p.QUANTITY} {p.MEASURE_NAME || 'шт.'}</strong>
                      </div>
                      {sub ? (
                        <button
                          className={`pill ${isDone ? 'green' : 'amber'}`}
                          style={{ alignSelf: 'flex-start', cursor: 'pointer', border: 'none' }}
                          onClick={() => { setSelectedDeal(null); setSection('tasks'); openTask(sub); }}
                        >
                          {isDone ? '✓ Произведено' : `В производстве${st ? ` · ${st.TITLE}` : ''}`}
                        </button>
                      ) : (
                        <span className="pill" style={{ alignSelf: 'flex-start' }}>Не в производстве</span>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
            <div className="divider" />
            <strong style={{ fontSize: 13 }}>Закупки по сделке ({dealPurchases.length})</strong>
            {dealPurchases.length === 0 ? <span className="muted" style={{ fontSize: 12 }}>Задач на закупку по этой сделке не найдено</span> : (
              <div className="col" style={{ gap: 6 }}>
                {dealPurchases.map(pt => {
                  const pDone = String(pt.status) === '5';
                  return (
                    <div key={pt.id} className="row between clickable" style={{ background: 'var(--surface-muted)', padding: '7px 10px', borderRadius: 10, fontSize: 12.5 }} onClick={() => { setSelectedDeal(null); setSection('tasks'); openTask(pt); }}>
                      <span>{pt.title} (#{pt.id})</span>
                      <span className={`pill ${pDone ? 'green' : 'amber'}`}>{pDone ? 'Завершено' : 'В работе'}</span>
                    </div>
                  );
                })}
              </div>
            )}
            <div className="divider" />
            <strong style={{ fontSize: 13 }}>Комментарии и файлы ({selectedDealComments.length})</strong>
            {selectedDealComments.map((c: any) => (
              <div key={c.ID} style={{ background: 'var(--surface-muted)', padding: '8px 10px', borderRadius: 10 }}>
                <div style={{ fontSize: 12.5 }}>{cleanText(c.COMMENT)}</div>
                {resolveTimelineFiles(c).map(f => (
                  <button key={f.id + f.name} className="btn sm" style={{ marginTop: 4 }} onClick={() => window.b24.openExternal(f.url)}><Paperclip size={12} /> {f.name}</button>
                ))}
              </div>
            ))}
          </div>
        </div>
        );
      })()}

      {showShipPhotoModal && selectedTask && (
        <div className="modal-backdrop" onClick={() => !shipUploading && setShowShipPhotoModal(false)}>
          <div className="card modal col" style={{ maxWidth: 560, maxHeight: '86vh', overflowY: 'auto' }} onClick={e => e.stopPropagation()}>
            <div className="row between">
              <h3>Фотофиксация отгрузки по местам</h3>
              <button className="btn sm" onClick={() => setShowShipPhotoModal(false)} disabled={shipUploading}>Закрыть</button>
            </div>
            <div className="muted" style={{ fontSize: 12 }}>
              Отгрузки / {shipFolderName || '...'} / {shipPlaces.map(p => p.name || 'Место').join(', ')}
            </div>
            <input
              className="input"
              placeholder="Название сделки (папка на Диске)"
              value={shipFolderName}
              onChange={e => setShipFolderName(e.target.value)}
            />
            <div className="col" style={{ gap: 10 }}>
              {shipPlaces.map((place, idx) => (
                <div key={place.id} style={{ background: 'var(--surface-muted)', padding: '10px 12px', borderRadius: 12 }} className="col">
                  <div className="row between">
                    <input
                      className="input"
                      style={{ maxWidth: 260 }}
                      value={place.name}
                      placeholder={`Место ${idx + 1}`}
                      onChange={e => setShipPlaces(prev => prev.map(p => p.id === place.id ? { ...p, name: e.target.value } : p))}
                    />
                    {shipPlaces.length > 1 && (
                      <button
                        className="btn sm"
                        onClick={() => setShipPlaces(prev => prev.filter(p => p.id !== place.id))}
                        disabled={shipUploading}
                      >
                        <Trash2 size={13} />
                      </button>
                    )}
                  </div>
                  <label className="col" style={{ gap: 4 }}>
                    <span style={{ fontSize: 12.5, fontWeight: 600 }}>
                      Общий вид места * ({place.general.length}) {place.general.length > 0 ? '✓' : ''}
                    </span>
                    <input
                      type="file"
                      accept="image/*"
                      multiple
                      disabled={shipUploading}
                      onChange={e => {
                        const files = Array.from(e.target.files || []);
                        setShipPlaces(prev => prev.map(p => p.id === place.id ? { ...p, general: files } : p));
                      }}
                    />
                  </label>
                  <label className="col" style={{ gap: 4 }}>
                    <span style={{ fontSize: 12.5 }}>Дополнительные фото (необязательно: {place.optional.length})</span>
                    <input
                      type="file"
                      accept="image/*"
                      multiple
                      disabled={shipUploading}
                      onChange={e => {
                        const files = Array.from(e.target.files || []);
                        setShipPlaces(prev => prev.map(p => p.id === place.id ? { ...p, optional: files } : p));
                      }}
                    />
                  </label>
                </div>
              ))}
            </div>
            <button className="btn sm" onClick={addShipPlace} disabled={shipUploading} style={{ alignSelf: 'flex-start' }}>
              <Plus size={13} /> Добавить место
            </button>
            {shipUploadStatus && <div className="muted" style={{ fontSize: 12 }}>{shipUploadStatus}</div>}
            <div className="row" style={{ justifyContent: 'flex-end' }}>
              <button className="btn" onClick={() => setShowShipPhotoModal(false)} disabled={shipUploading}>Отмена</button>
              <button
                className="btn primary"
                onClick={uploadShipPhotos}
                disabled={shipUploading || shipPlaces.some(p => !p.name.trim() || p.general.length === 0)}
              >
                {shipUploading ? 'Загрузка…' : 'Загрузить на Диск'}
              </button>
            </div>
          </div>
        </div>
      )}

      {showQcUploadModal && (
        <div className="modal-backdrop" onClick={() => !qcUploading && setShowQcUploadModal(false)}>
          <div className="card modal col" onClick={e => e.stopPropagation()}>
            <h3>Загрузить фото ОТК</h3>
            <div className="muted">ОТК / {qcUploadParent || '...'} / {qcUploadProduct || '...'} / {qcUploadSerial || '...'}</div>
            <label className="row" style={{ cursor: 'pointer', fontSize: 12.5 }}>
              <input type="checkbox" checked={qcAllowSingle} onChange={e => setQcAllowSingle(e.target.checked)} />
              Сборка на склад (можно загружать по 1 фото)
            </label>
            <input className="input" placeholder="Заказ (родительская задача без «Сборка»)" value={qcUploadParent} onChange={e => setQcUploadParent(e.target.value)} />
            <input className="input" placeholder="Наименование товара" value={qcUploadProduct} onChange={e => setQcUploadProduct(e.target.value)} />
            <input className="input" placeholder="Серийный номер *" value={qcUploadSerial} onChange={e => setQcUploadSerial(e.target.value)} />
            <label className="col" style={{ gap: 4 }}><span style={{ fontSize: 12.5, fontWeight: 600 }}>Общий вид {qcAllowSingle ? '' : '*'} ({qcPhotoGeneral.length})</span><input type="file" accept="image/*" multiple onChange={e => setQcPhotoGeneral(Array.from(e.target.files || []))} /></label>
            <label className="col" style={{ gap: 4 }}><span style={{ fontSize: 12.5, fontWeight: 600 }}>Комплектация {qcAllowSingle ? '' : '*'} ({qcPhotoKit.length})</span><input type="file" accept="image/*" multiple onChange={e => setQcPhotoKit(Array.from(e.target.files || []))} /></label>
            <label className="col" style={{ gap: 4 }}><span style={{ fontSize: 12.5 }}>Шильдик / S/N ({qcPhotoLabel.length})</span><input type="file" accept="image/*" multiple onChange={e => setQcPhotoLabel(Array.from(e.target.files || []))} /></label>
            <label className="col" style={{ gap: 4 }}><span style={{ fontSize: 12.5 }}>Упаковка ({qcPhotoPack.length})</span><input type="file" accept="image/*" multiple onChange={e => setQcPhotoPack(Array.from(e.target.files || []))} /></label>
            <div className="row" style={{ justifyContent: 'flex-end' }}>
              <button className="btn" onClick={() => setShowQcUploadModal(false)} disabled={qcUploading}>Отмена</button>
              <button
                className="btn primary"
                onClick={uploadQcFiles}
                disabled={
                  qcUploading ||
                  !qcUploadParent.trim() ||
                  !qcUploadSerial.trim() ||
                  (qcAllowSingle
                    ? (qcPhotoGeneral.length + qcPhotoKit.length + qcPhotoLabel.length + qcPhotoPack.length === 0)
                    : (!qcPhotoGeneral.length || !qcPhotoKit.length))
                }
              >
                {qcUploading ? 'Загрузка…' : 'Загрузить на Диск'}
              </button>
            </div>
          </div>
        </div>
      )}

      {pendingCopyMatches.length > 0 && (
        <div className="modal-backdrop" onClick={() => !copyingQcPhotos && setPendingCopyMatches([])}>
          <div className="card modal col" onClick={e => e.stopPropagation()}>
            <h3>Найдены фото ОТК</h3>
            <p className="muted" style={{ fontSize: 13 }}>
              Для добавленных серийных номеров уже есть фото ОТК. Скопировать их в текущий заказ?
            </p>
            <div className="col" style={{ gap: 6 }}>
              {pendingCopyMatches.map(m => (
                <div key={m.serialNumber} style={{ background: 'var(--surface-muted)', padding: '8px 10px', borderRadius: 10, fontSize: 12.5 }}>
                  <strong>{m.serialNumber}</strong> ({m.photos.length} фото){m.isFromStock ? ' [Склад]' : ''}
                  <div className="muted">{m.sourcePath}</div>
                </div>
              ))}
            </div>
            <div className="row" style={{ justifyContent: 'flex-end' }}>
              <button className="btn" onClick={() => setPendingCopyMatches([])} disabled={copyingQcPhotos}>Не нужно</button>
              <button className="btn primary" onClick={confirmCopyQcPhotos} disabled={copyingQcPhotos}>
                {copyingQcPhotos ? 'Копирование…' : 'Скопировать'}
              </button>
            </div>
          </div>
        </div>
      )}

      {showUpdateModal && updateInfo?.hasUpdate && (
        <div className="modal-backdrop" onClick={() => !updateDownloading && setShowUpdateModal(false)}>
          <div className="card modal col" onClick={e => e.stopPropagation()}>
            <div className="row between">
              <div className="row">
                <Download size={18} style={{ color: 'var(--accent)' }} />
                <h3>Доступно обновление</h3>
              </div>
              <span className="pill green">v{updateInfo.currentVersion} → v{updateInfo.latestVersion}</span>
            </div>
            <div style={{ fontSize: 13.5, fontWeight: 600 }}>{updateInfo.name || updateInfo.tagName}</div>
            {updateInfo.body ? (
              <div style={{ background: 'var(--surface-muted)', padding: '10px 12px', borderRadius: 10, fontSize: 12.5, whiteSpace: 'pre-wrap', maxHeight: 240, overflowY: 'auto' }}>
                <strong style={{ display: 'block', marginBottom: 4 }}>Что нового:</strong>
                {updateInfo.body}
              </div>
            ) : (
              <div className="muted" style={{ fontSize: 12.5 }}>Описание изменений не указано.</div>
            )}
            {updateInfo.assetSize ? (
              <span className="muted" style={{ fontSize: 12 }}>
                Файл: {updateInfo.assetName} ({(updateInfo.assetSize / 1024 / 1024).toFixed(1)} МБ)
              </span>
            ) : null}
            {updateDownloading && (
              <div className="col" style={{ gap: 4 }}>
                <div className="row between" style={{ fontSize: 12 }}>
                  <span>Загрузка обновления…</span>
                  <strong>{updateProgress}%</strong>
                </div>
                <div style={{ height: 8, background: 'var(--surface-muted)', borderRadius: 99, overflow: 'hidden' }}>
                  <div style={{ height: '100%', width: `${updateProgress}%`, background: 'var(--accent)', transition: 'width 0.15s ease' }} />
                </div>
              </div>
            )}
            <div className="row wrap" style={{ justifyContent: 'flex-end' }}>
              <button className="btn" onClick={() => setShowUpdateModal(false)} disabled={updateDownloading}>Позже</button>
              {updateInfo.htmlUrl && (
                <button className="btn" onClick={() => window.b24.openExternal(updateInfo.htmlUrl!)} disabled={updateDownloading}>
                  Открыть на GitHub
                </button>
              )}
              <button className="btn primary" onClick={handleDownloadUpdate} disabled={updateDownloading}>
                <Download size={14} /> {updateDownloading ? `Загрузка ${updateProgress}%…` : 'Скачать и запустить'}
              </button>
            </div>
          </div>
        </div>
      )}

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
