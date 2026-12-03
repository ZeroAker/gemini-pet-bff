export type DesktopWindowLayer = 'top' | 'normal';

export interface DesktopDisplaySettings {
  avatarScale: number;
  bubbleScale: number;
  windowLayer?: DesktopWindowLayer;
}

export interface WhatsAppStatusPayload {
  status: 'disconnected' | 'connecting' | 'qr' | 'connected';
  qrDataUrl?: string;
  accountName?: string;
  error?: string;
}

export interface WhatsAppAlertPayload {
  id: string;
  type: 'dm' | 'group_mention' | 'group_reply';
  sender: string;
  group_name?: string;
  ts: number;
}

export interface ElectronPetBridge {
  isElectron: boolean;
  setExpanded: (expanded: boolean) => void;
  setIgnoreMouseEvents: (ignore: boolean) => void;
  ensureOnTop: () => void;
  moveWindowBy: (dx: number, dy: number) => void;
  setWindowLayer: (layer: DesktopWindowLayer) => void;
  setAlwaysOnTop: (isTop: boolean, level?: string) => void;
  openExternal: (url: string) => void;
  saveServerUrl: (url: string) => Promise<{ ok: boolean; url: string }>;
  openUrlSetup: () => void;
  getSettings: () => Promise<DesktopDisplaySettings>;
  saveSettings: (settings: DesktopDisplaySettings) => Promise<DesktopDisplaySettings>;
  resetSettings: () => Promise<DesktopDisplaySettings>;
  openSettings: () => void;
  waConnect: () => Promise<WhatsAppStatusPayload>;
  waDisconnect: () => Promise<WhatsAppStatusPayload>;
  waGetStatus: () => Promise<WhatsAppStatusPayload>;
  onWaStatus: (cb: (payload: WhatsAppStatusPayload) => void) => () => void;
  onWaAlert: (cb: (alert: WhatsAppAlertPayload) => void) => () => void;
  onTogglePanel: (cb: () => void) => () => void;
  onDisplaySettings: (cb: (settings: DesktopDisplaySettings) => void) => () => void;
}
