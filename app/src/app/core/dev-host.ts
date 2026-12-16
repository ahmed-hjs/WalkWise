import { Capacitor } from '@capacitor/core';
import { WALKWISE } from './walkwise.config';

const CLE = 'ww.devHost';

/**
 * Adresse de l'ordinateur qui fait tourner les émulateurs Firebase et le serveur de vérification.
 * Sur téléphone (Android, iPhone), elle peut être changée sans recompiler depuis le menu Démo (utile si
 * le réseau Wi-Fi change le jour de la démo) ; sinon, nativeEmulatorHost de walkwise.config.ts.
 */
export function devHost(): string {
  if (!Capacitor.isNativePlatform()) return WALKWISE.emulatorHost;
  try {
    const v = localStorage.getItem(CLE)?.trim();
    if (v) return v;
  } catch { /* stockage indisponible */ }
  return WALKWISE.nativeEmulatorHost;
}

export function setDevHost(host: string): void {
  try {
    if (host.trim()) localStorage.setItem(CLE, host.trim());
    else localStorage.removeItem(CLE);
  } catch { /* stockage indisponible */ }
}
