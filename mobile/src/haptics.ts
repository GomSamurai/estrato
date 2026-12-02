const HAPTICS_KEY = 'estrato_mobile_haptics_v1';

declare global {
  interface Window {
    AndroidBridge?: {
      vibrate?: (ms: number) => void;
    };
    __estratoAndroidBack?: () => string;
    __estratoOnAppPause?: () => void;
    __estratoOnAppResume?: () => void;
  }
}

export function loadHapticsEnabled(): boolean {
  try {
    const raw = localStorage.getItem(HAPTICS_KEY);
    return raw === null ? true : raw === '1';
  } catch {
    return true;
  }
}

export function saveHapticsEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(HAPTICS_KEY, enabled ? '1' : '0');
  } catch {
    // Ignore storage errors
  }
}

export function triggerHaptic(ms = 12, enabled = loadHapticsEnabled()): void {
  if (!enabled) return;
  try {
    if (window.AndroidBridge?.vibrate) {
      window.AndroidBridge.vibrate(ms);
    } else if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(ms);
    }
  } catch {
    // Ignore vibration permission/platform errors
  }
}

