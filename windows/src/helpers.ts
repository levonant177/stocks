export type Section =
  | 'tasks'
  | 'projects'
  | 'production'
  | 'storekeeper'
  | 'qc'
  | 'crm'
  | 'reports'
  | 'notifications'
  | 'settings';

export type CrmTab = 'deals' | 'leads' | 'contacts' | 'companies' | 'activities';
export type ThemeId = 'liquid_glass' | 'obsidian_dark' | 'warm_bento' | 'mint_aurora' | 'cyber_slate' | 'minimal_paper';
export type LayoutId = 'side_rail' | 'top_hub' | 'classic_dock';
export type ReportPeriod = 'all' | 'today' | '7d' | '30d' | 'month' | 'prev_month' | 'year' | 'custom';

export const STATUS_LABELS: Record<string, string> = {
  '2': 'Ждёт выполнения',
  '3': 'Выполняется',
  '4': 'Ждёт контроля',
  '5': 'Завершена',
  '6': 'Отложена'
};

export const THEMES: { id: ThemeId; name: string; desc: string }[] = [
  { id: 'liquid_glass', name: 'Liquid Glass', desc: 'OriginOS 7 × Telegram iOS' },
  { id: 'obsidian_dark', name: 'Obsidian Dark', desc: 'AMOLED графит и неон' },
  { id: 'warm_bento', name: 'Warm Bento', desc: 'Тёплый крем и терракота' },
  { id: 'mint_aurora', name: 'Mint Aurora', desc: 'Свежее изумрудное стекло' },
  { id: 'cyber_slate', name: 'Cyber Slate', desc: 'Строгая геометрия и лайм' },
  { id: 'minimal_paper', name: 'Minimal Paper', desc: 'Плоская графика без теней' }
];

export const LAYOUTS: { id: LayoutId; name: string; desc: string }[] = [
  { id: 'side_rail', name: 'Боковой навигатор', desc: 'Максимум места для ПК' },
  { id: 'top_hub', name: 'Верхняя панель', desc: 'Навигация сверху' },
  { id: 'classic_dock', name: 'Парящий док', desc: 'Капсула снизу' }
];

export function fmtDate(raw?: string | null): string {
  if (!raw) return '—';
  const part = String(raw).split('T')[0].split(' ')[0];
  const seg = part.split('-');
  if (seg.length === 3) return `${seg[2]}.${seg[1]}.${seg[0]}`;
  return part;
}

export function fmtMoney(val: number): string {
  if (val >= 1_000_000) return `${(val / 1_000_000).toFixed(2)}M ₽`;
  if (val >= 1_000) return `${(val / 1_000).toFixed(1)}K ₽`;
  return `${Math.round(val)} ₽`;
}

export function cleanText(raw?: string | null): string {
  return String(raw || '')
    .replace(/\[\/?[A-Za-z]+(?:=[^\]]*)?\]/g, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .trim();
}

export function stripAssemblyPrefix(raw: string): string {
  const cleaned = raw
    .replace(/\bсборка\b/gi, '')
    .replace(/^\s*[-—:·|]+\s*/, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || raw.trim();
}

export function extractProductName(rawSubtask: string): string {
  const trimmed = rawSubtask.trim();
  if (trimmed.includes('|')) {
    return trimmed.split('|').slice(-1)[0].trim() || trimmed;
  }
  return trimmed;
}

export function deadlineCountdown(raw?: string | null): { text: string; tone: string } | null {
  if (!raw) return null;
  const part = String(raw).split('T')[0].split(' ')[0];
  const d = new Date(`${part}T00:00:00`);
  if (Number.isNaN(d.getTime())) return null;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const diff = Math.round((d.getTime() - today.getTime()) / 86_400_000);
  if (diff < 0) return { text: `Просрочено: ${-diff} дн.`, tone: 'red' };
  if (diff === 0) return { text: 'Сегодня', tone: 'red' };
  if (diff === 1) return { text: 'Завтра (1 дн.)', tone: 'amber' };
  if (diff <= 3) return { text: `Осталось ${diff} дн.`, tone: 'amber' };
  return { text: `Осталось ${diff} дн.`, tone: 'green' };
}

export function parseSerialExpectation(rawTitle: string): { expected: number | null; isKit: boolean } {
  const tail = rawTitle.includes('|') ? rawTitle.split('|').slice(-1)[0] : rawTitle;
  const lower = tail.trim().toLowerCase();
  const isKit = lower.includes('комплектная система') || lower.includes('система бесперебойного питания');
  const m = lower.match(/(?:-|–|—|x|×|\s)\s*(\d+(?:[.,]\d+)?)\s*(шт\.?|компл\.?|к-т\.?|ед\.?|набор\w*|уп\.?)\s*$/);
  const count = m ? parseFloat(m[1].replace(',', '.')) : NaN;
  const expected = !Number.isNaN(count) && count % 1 === 0 && count >= 1 ? count : null;
  return { expected, isKit };
}

export function extractInvoice6(parentTitle?: string | null): string | null {
  if (!parentTitle) return null;
  const m = parentTitle.match(/\d{6}/);
  return m ? m[0] : null;
}

export function generateSerials(invoice6: string, count: number, existing: string[]): string[] {
  const now = new Date();
  const yy = String(now.getFullYear() % 100).padStart(2, '0');
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const re = new RegExp(`^${invoice6}\\d{4}(\\d{3})(?:\\s*\\(.*\\))?$`);
  let maxSeq = 0;
  existing.forEach(sn => {
    const m = sn.trim().match(re);
    if (m) maxSeq = Math.max(maxSeq, parseInt(m[1], 10) || 0);
  });
  const storedKey = `b24_seq_${invoice6}`;
  const stored = parseInt(localStorage.getItem(storedKey) || '0', 10) || 0;
  let seq = Math.max(maxSeq, stored);
  const out: string[] = [];
  for (let i = 0; i < Math.max(1, count); i++) {
    seq += 1;
    out.push(`${invoice6}${yy}${mm}${String(seq).padStart(3, '0')}`);
  }
  localStorage.setItem(storedKey, String(seq));
  return out;
}

export function isPowerOfAttorneyText(raw?: string | null): boolean {
  const l = String(raw || '').toLowerCase();
  return l.includes('доверенност') || l.includes('доверительн') || l.includes('письмо') || l.includes('дов.');
}

export function resolveTimelineFiles(comment: any): { id: string; name: string; url: string }[] {
  const files = comment?.FILES;
  if (!files) return [];
  const arr = Array.isArray(files) ? files : Object.values(files);
  return arr
    .map((f: any) => ({
      id: String(f?.id || f?.ID || ''),
      name: String(f?.name || f?.NAME || 'file'),
      url: String(f?.urlDownload || f?.urlMachine || f?.urlShow || f?.detailUrl || f?.DOWNLOAD_URL || '')
    }))
    .filter((f: any) => f.url);
}
