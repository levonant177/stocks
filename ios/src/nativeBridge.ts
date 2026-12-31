import { registerPlugin } from '@capacitor/core';

interface BitrixNativeAPI {
  getSession(): Promise<{ session: any | null }>;
  login(opts: { domain: string }): Promise<{ session?: any; error?: string }>;
  logout(): Promise<{ ok: boolean }>;
  rest(opts: { method: string; params?: Record<string, any>; httpMethod?: string }): Promise<any>;
  uploadDiskFile(opts: {
    uploadUrl: string;
    fieldName?: string;
    fileName: string;
    base64Data: string;
    mimeType?: string;
  }): Promise<any>;
  openExternal(opts: { url: string }): Promise<{ ok: boolean }>;
  notify(opts: { title: string; body: string }): Promise<{ ok: boolean }>;
  getVersion(): Promise<{ version: string }>;
  checkUpdate(): Promise<any>;
}

const BitrixNative = registerPlugin<BitrixNativeAPI>('BitrixNative');

if (typeof window !== 'undefined' && !(window as any).b24) {
  (window as any).b24 = {
    getSession: async () => {
      const res = await BitrixNative.getSession();
      return res?.session || null;
    },
    login: async (domain: string) => BitrixNative.login({ domain }),
    logout: async () => {
      await BitrixNative.logout();
      return true;
    },
    rest: async (method: string, params: Record<string, any> = {}, httpMethod = 'POST') =>
      BitrixNative.rest({ method, params, httpMethod }),
    uploadDiskFile: async (payload: any) => BitrixNative.uploadDiskFile(payload),
    openExternal: async (url: string) => {
      await BitrixNative.openExternal({ url });
    },
    notify: async (title: string, body: string) => {
      await BitrixNative.notify({ title, body });
      return true;
    },
    getVersion: async () => {
      const res = await BitrixNative.getVersion();
      return res?.version || '1.0.0';
    },
    checkUpdate: async () => BitrixNative.checkUpdate(),
    downloadUpdate: async (url: string) => {
      await BitrixNative.openExternal({ url });
      return { ok: true, opened: true };
    },
    onUpdateProgress: () => () => {}
  };
}
