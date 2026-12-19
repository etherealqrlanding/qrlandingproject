// Avisos push en el celular (PWA): pedir permiso, suscribir este dispositivo y avisarle al servidor.
// La parte del servidor está en api/src/services/push.ts. Funciona igual para el recomendador y para el admin:
// cada uno pasa su adaptador (sus propias llamadas autenticadas a la API).
import { api } from './api';

export interface PushCategoryInfo { key: string; label: string; description: string }
export interface PushPreferences {
  categories: Record<string, boolean>;
  quiet: { enabled: boolean; from: string; to: string };
}

export interface PushApi {
  preferences: {
    get: () => Promise<{ preferences: PushPreferences; categories: PushCategoryInfo[] }>;
    save: (preferences: PushPreferences) => Promise<{ preferences: PushPreferences }>;
  };
  subscribe: (subscription: unknown) => Promise<unknown>;
  unsubscribe: (endpoint: string) => Promise<unknown>;
  check: (endpoint: string) => Promise<{ subscribed: boolean }>;
  test: () => Promise<{ sent: number }>;
}

export type PushState =
  | 'loading'
  | 'hidden'        // el servidor no tiene las claves: no se ofrece nada
  | 'unsupported'   // este navegador no sabe de avisos push
  | 'ios-install'   // iPhone: hay que instalar la app en la pantalla de inicio
  | 'denied'        // la persona bloqueó los avisos en el navegador
  | 'off'
  | 'on';

const esIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent)
  || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const esAppInstalada = () => window.matchMedia('(display-mode: standalone)').matches
  || (navigator as unknown as { standalone?: boolean }).standalone === true;
const soportaPush = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

function claveABytes(base64: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + padding).replace(/-/g, '+').replace(/_/g, '/'));
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

// Espera a que el service worker nuevo esté activo. Una app instalada antes de este cambio tiene el service worker
// viejo (sin la parte que muestra los avisos): hay que actualizarlo ANTES de suscribir, o el aviso llega y no se ve.
function esperarActivo(sw: ServiceWorker | null | undefined): Promise<void> {
  if (!sw || sw.state === 'activated') return Promise.resolve();
  return new Promise((resolve) => {
    const fin = setTimeout(resolve, 8000);
    sw.addEventListener('statechange', () => { if (sw.state === 'activated') { clearTimeout(fin); resolve(); } });
  });
}

async function registro(): Promise<ServiceWorkerRegistration> {
  let reg = await navigator.serviceWorker.getRegistration('/');
  if (!reg) {
    await navigator.serviceWorker.register('/sw.js');
    return navigator.serviceWorker.ready;
  }
  // Busca la versión nueva del service worker y la deja activa (el archivo trae skipWaiting).
  try { await reg.update(); } catch { /* sin red: se sigue con el que hay */ }
  reg = (await navigator.serviceWorker.getRegistration('/')) ?? reg;
  await esperarActivo(reg.installing ?? reg.waiting);
  return reg;
}

export async function getPushState(adapter: PushApi): Promise<PushState> {
  try {
    const clave = await api.push.publicKey();
    if (!clave.enabled) return 'hidden';
    if (!soportaPush()) return esIos() && !esAppInstalada() ? 'ios-install' : 'unsupported';
    if (Notification.permission === 'denied') return 'denied';
    const reg = await registro();
    const sub = await reg.pushManager.getSubscription();
    if (!sub) return 'off';
    // Está suscripto en el navegador: se confirma que el servidor lo tenga para esta cuenta.
    const { subscribed } = await adapter.check(sub.endpoint);
    return subscribed ? 'on' : 'off';
  } catch {
    return 'hidden';
  }
}

export async function enablePush(adapter: PushApi): Promise<PushState> {
  const clave = await api.push.publicKey();
  if (!clave.enabled || !clave.key) return 'hidden';
  if (!soportaPush()) return esIos() && !esAppInstalada() ? 'ios-install' : 'unsupported';
  const permiso = await Notification.requestPermission();
  if (permiso !== 'granted') return permiso === 'denied' ? 'denied' : 'off';
  const reg = await registro();
  const sub = (await reg.pushManager.getSubscription())
    ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: claveABytes(clave.key) }));
  await adapter.subscribe(sub.toJSON());
  return 'on';
}

export async function disablePush(adapter: PushApi): Promise<PushState> {
  const reg = await navigator.serviceWorker.getRegistration('/');
  const sub = await reg?.pushManager.getSubscription();
  if (sub) {
    await adapter.unsubscribe(sub.endpoint).catch(() => {});
    await sub.unsubscribe().catch(() => {});
  }
  return 'off';
}
