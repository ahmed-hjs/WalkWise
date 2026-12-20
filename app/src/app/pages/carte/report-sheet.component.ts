import { Component, OnDestroy, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { Router } from '@angular/router';
import { Subscription } from 'rxjs';
import { AuthService } from '../../core/auth.service';
import { ConnexionService } from '../../core/connexion.service';
import { REPORT_TTL_HOURS, Signalement, Vote } from '../../core/models';
import {
  REPORT_UI, ReportService, VoteValue, isVerified, placeName,
} from '../../core/report.service';
import { WwIconComponent } from '../../core/ww-icon.component';

type ToastTone = 'ok' | 'dark' | 'err';
const HOUR = 3_600_000;
const pad = (n: number) => String(n).padStart(2, '0');
const AVATAR_TONES = ['amber', 'blue', 'green'] as const;

/**
 * Écran 8 du prototype : détail et confiance d'un signalement (feuille en bas de la carte).
 * Les compteurs viennent du document signalements/{id} ; la liste des votants, de la sous-collection votes.
 */
@Component({
  selector: 'ww-report-sheet',
  templateUrl: 'report-sheet.component.html',
  styleUrls: ['report-sheet.component.scss'],
  imports: [WwIconComponent],
})
export class ReportSheetComponent implements OnDestroy {
  private reports = inject(ReportService);
  private router = inject(Router);
  readonly auth = inject(AuthService);
  /** Hors ligne : pas de vote (il serait mis en attente sans que l'utilisateur le sache). */
  readonly connexion = inject(ConnexionService);

  report = input.required<Signalement>();
  /** Distance depuis l'utilisateur en mètres (null si sa position est inconnue). */
  distance = input<number | null>(null);
  closed = output<void>();

  readonly ui = REPORT_UI;
  readonly ttl = REPORT_TTL_HOURS;

  now = signal(Date.now());
  votes = signal<Vote[]>([]);
  place = signal('');
  photo = signal<string | null>(null);
  busy = signal(false);
  toast = signal<{ text: string; tone: ToastTone } | null>(null);

  private votesSub?: Subscription;
  private tick = setInterval(() => this.now.set(Date.now()), 30_000);
  private toastTimer?: ReturnType<typeof setTimeout>;
  private placeCache = new Map<string, string>();

  info = computed(() => REPORT_UI[this.report().type]);
  verified = computed(() => isVerified(this.report()));
  confirmations = computed(() => this.report().confirmations ?? 0);
  infirmations = computed(() => this.report().infirmations ?? 0);

  uid = computed(() => this.auth.me()?.uid ?? null);
  isMine = computed(() => !!this.uid() && this.report().authorId === this.uid());
  canDelete = computed(() => this.isMine() || this.auth.isAdmin());
  myVote = computed<VoteValue | null>(() => {
    const u = this.uid();
    return (u && this.votes().find((v) => v.id === u)?.value) || null;
  });

  // ---------- Âge et validité ----------
  createdMs = computed(() => this.report().createdAt?.toMillis?.() ?? this.now());
  expiresMs = computed(() => this.report().expiresAt?.toMillis?.() ?? this.now());
  remainingMs = computed(() => Math.max(0, this.expiresMs() - this.now()));
  ageText = computed(() => this.ago(this.createdMs()));
  remainingText = computed(() => {
    const r = this.remainingMs();
    return r >= HOUR ? `${Math.round(r / HOUR)} h` : `${Math.max(1, Math.ceil(r / 60_000))} min`;
  });
  validityPct = computed(() => Math.min(100, Math.round((this.remainingMs() / (REPORT_TTL_HOURS * HOUR)) * 100)));
  expiryText = computed(() => {
    const d = new Date(this.expiresMs());
    const today = new Date(this.now());
    const dayDiff = Math.round(
      (new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
        - new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()) / (24 * HOUR),
    );
    const day = dayDiff <= 0 ? 'aujourd’hui' : dayDiff === 1 ? 'demain' : d.toLocaleDateString('fr-FR');
    return `Expire ${day} à ${pad(d.getHours())} h ${pad(d.getMinutes())}`;
  });

  // ---------- Votes ----------
  countsText = computed(() => {
    const c = this.confirmations();
    const i = this.infirmations();
    return `${c} confirmation${c > 1 ? 's' : ''} · ${i} infirmation${i > 1 ? 's' : ''}`;
  });
  lastConfirmText = computed(() => {
    const t = this.report().lastConfirmedAt?.toMillis?.();
    if (!t) return this.confirmations() ? 'Confirmé par la communauté' : 'Pas encore confirmé';
    return this.myVote() === 'confirm' && this.now() - t < 120_000
      ? 'Dernière confirmation : à l’instant (vous)'
      : `Dernière confirmation ${this.ago(t)}`;
  });
  avatars = computed(() =>
    [...this.votes()]
      .filter((v) => !!v.initials)
      .sort((a, b) => (b.updatedAt?.toMillis?.() ?? Date.now()) - (a.updatedAt?.toMillis?.() ?? Date.now()))
      .slice(0, 3)
      .map((v, i) => ({ text: v.initials as string, tone: AVATAR_TONES[i % AVATAR_TONES.length] })),
  );

  placeLine = computed(() => {
    const d = this.distance();
    const dist = d == null ? '' : d < 1000 ? ` · à ${Math.max(10, Math.round(d / 10) * 10)} m` : ` · à ${(d / 1000).toFixed(1).replace('.', ',')} km`;
    return (this.place() || 'Position du signalement') + dist;
  });

  constructor() {
    // Nouveau signalement affiché : on (re)branche les votes, le lieu et la photo
    effect(() => {
      const r = this.report();
      const id = r.id;
      untracked(() => this.load(id, r));
    });
  }

  ngOnDestroy() {
    clearInterval(this.tick);
    clearTimeout(this.toastTimer);
    this.votesSub?.unsubscribe();
  }

  private lastId?: string;
  private load(id: string | undefined, r: Signalement) {
    if (!id || id === this.lastId) return;
    this.lastId = id;
    this.votes.set([]);
    this.photo.set(null);
    this.toast.set(null);

    this.votesSub?.unsubscribe();
    this.votesSub = this.reports.votes$(id).subscribe({
      next: (v) => this.votes.set(v),
      error: (e) => console.error(e),
    });

    const cached = this.placeCache.get(id);
    if (cached) this.place.set(cached);
    else {
      this.place.set('');
      void placeName(r.lat, r.lng).then((label) => {
        this.placeCache.set(id, label);
        if (this.lastId === id) this.place.set(label);
      });
    }
    if (r.hasPhoto) {
      void this.reports.photoOf(id).then((p) => {
        if (this.lastId === id) this.photo.set(p);
      });
    }
  }

  // ---------- Actions ----------
  async vote(v: VoteValue) {
    const id = this.report().id;
    if (!id || this.busy()) return;
    this.busy.set(true);
    try {
      await this.reports.vote(id, v);
      this.say(v === 'confirm' ? 'Merci ! Signalement confirmé, validité prolongée' : 'Merci, votre avis est pris en compte', v === 'confirm' ? 'ok' : 'dark');
    } catch (e) {
      console.error(e);
      this.say(this.reports.errorText(e), 'err');
    } finally {
      this.busy.set(false);
    }
  }

  async undo() {
    const id = this.report().id;
    if (!id || this.busy()) return;
    this.busy.set(true);
    try {
      await this.reports.unvote(id);
      this.say('Votre avis a été annulé', 'dark');
    } catch (e) {
      console.error(e);
      this.say(this.reports.errorText(e), 'err');
    } finally {
      this.busy.set(false);
    }
  }

  async remove() {
    const r = this.report();
    if (!r.id || this.busy() || !confirm('Supprimer ce signalement ?')) return;
    this.busy.set(true);
    try {
      await this.reports.remove(r);
      this.closed.emit();
    } catch (e) {
      console.error(e);
      this.say(this.reports.errorText(e), 'err');
    } finally {
      this.busy.set(false);
    }
  }

  goLogin() {
    void this.router.navigateByUrl('/tabs/profil');
  }

  private say(text: string, tone: ToastTone) {
    this.toast.set({ text, tone });
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => this.toast.set(null), 3200);
  }

  private ago(ms: number): string {
    const min = Math.floor((this.now() - ms) / 60_000);
    if (min < 1) return 'à l’instant';
    if (min < 60) return `il y a ${min} min`;
    const h = Math.floor(min / 60);
    return h < 24 ? `il y a ${h} h` : `il y a ${Math.floor(h / 24)} j`;
  }
}
