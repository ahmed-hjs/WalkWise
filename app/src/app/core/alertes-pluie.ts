// Calcul des alertes de pluie (sans dépendance : testé à part, utilisé par AlertesPluieService).

/** Prévisions quotidiennes d'Open-Meteo (paramètre daily=precipitation_probability_max,precipitation_sum). */
export interface PrevisionsJour {
  time: string[];                           // 'AAAA-MM-JJ', heure locale de la zone pilote
  precipitation_probability_max: (number | null)[]; // %
  precipitation_sum: (number | null)[];             // mm
}

export interface AlertePluie {
  id: number;     // identifiant de la notification (plage réservée ALERTE_IDS, annulée avant chaque reprogrammation)
  at: Date;       // la veille, à l'heure choisie
  jour: string;   // 'AAAA-MM-JJ' du jour pluvieux
  proba: number;  // %
  mm: number;
  titre: string;
  texte: string;
}

/** Seuils : une averse probable ou une vraie quantité d'eau prévue. */
export const PLUIE_PROBA_MIN = 50;
export const PLUIE_MM_MIN = 1;
/** Plage d'identifiants réservée aux alertes de pluie (une par jour de prévision, 16 jours au plus). */
export const ALERTE_ID_BASE = 7100;
export const ALERTE_IDS = Array.from({ length: 16 }, (_, i) => ALERTE_ID_BASE + i);

const JOURS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];

/**
 * Pour chaque jour pluvieux des prévisions : une notification la veille à `heure` (18 h par défaut),
 * seulement si ce moment est encore à venir. Les heures sont celles de l'appareil (zone pilote en Tunisie).
 */
export function planifierAlertes(p: PrevisionsJour, maintenant: Date, heure = 18): AlertePluie[] {
  const out: AlertePluie[] = [];
  for (let i = 0; i < Math.min(p.time?.length ?? 0, ALERTE_IDS.length); i++) {
    const proba = Number(p.precipitation_probability_max?.[i] ?? 0);
    const mm = Number(p.precipitation_sum?.[i] ?? 0);
    if (!(proba >= PLUIE_PROBA_MIN || mm >= PLUIE_MM_MIN)) continue;
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(p.time[i]);
    if (!m) continue;
    const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    const at = new Date(y, mo - 1, d - 1, heure, 0, 0, 0);
    if (at.getTime() <= maintenant.getTime()) continue;
    const jourSemaine = JOURS[new Date(y, mo - 1, d).getDay()];
    const detail = [proba ? `${Math.round(proba)} % de risque` : '', mm >= 0.1 ? `${mm.toFixed(1).replace('.', ',')} mm` : '']
      .filter(Boolean).join(' · ');
    out.push({
      id: ALERTE_ID_BASE + i,
      at,
      jour: p.time[i],
      proba,
      mm,
      titre: `🌧️ Pluie prévue demain (${jourSemaine})`,
      texte: `${detail}. WalkWise vous proposera des trajets qui évitent les zones inondées signalées.`,
    });
  }
  return out;
}
