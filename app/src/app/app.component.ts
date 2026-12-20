import { Component, inject } from '@angular/core';
import { IonApp, IonRouterOutlet } from '@ionic/angular';
import { AlertesPluieService } from './core/alertes-pluie.service';

@Component({
  selector: 'app-root',
  templateUrl: 'app.component.html',
  imports: [IonApp, IonRouterOutlet],
})
export class AppComponent {
  constructor() {
    // Alertes de pluie (notifications locales, sur téléphone uniquement)
    inject(AlertesPluieService).demarrer();
  }
}
