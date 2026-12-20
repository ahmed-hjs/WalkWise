import { Component, inject } from '@angular/core';
import { IonTabs, IonTabBar, IonTabButton, IonIcon, IonLabel } from '@ionic/angular';
import { addIcons } from 'ionicons';
import { locationOutline, warningOutline, sunnyOutline, personOutline } from 'ionicons/icons';
import { ConnexionService } from '../core/connexion.service';

@Component({
  selector: 'app-tabs',
  templateUrl: 'tabs.page.html',
  styleUrl: 'tabs.page.scss',
  imports: [IonTabs, IonTabBar, IonTabButton, IonIcon, IonLabel],
})
export class TabsPage {
  /** Bandeau « Hors ligne » au-dessus des onglets, sur tous les écrans. */
  readonly connexion = inject(ConnexionService);

  constructor() {
    addIcons({ locationOutline, warningOutline, sunnyOutline, personOutline });
  }
}
