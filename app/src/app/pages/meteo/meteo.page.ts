import { Component } from '@angular/core';
import { IonContent, IonHeader, IonTitle, IonToolbar } from '@ionic/angular';

@Component({
  selector: 'app-meteo',
  imports: [IonContent, IonHeader, IonTitle, IonToolbar],
  template: `
    <ion-header>
      <ion-toolbar><ion-title>Météo</ion-title></ion-toolbar>
    </ion-header>
    <ion-content class="ion-padding">La météo (Open-Meteo) arrive à l'étape 7.</ion-content>
  `,
})
export class MeteoPage {}
