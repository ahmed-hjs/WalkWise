import { Component } from '@angular/core';
import { IonContent, IonHeader, IonTitle, IonToolbar } from '@ionic/angular';

@Component({
  selector: 'app-signaler',
  imports: [IonContent, IonHeader, IonTitle, IonToolbar],
  template: `
    <ion-header>
      <ion-toolbar><ion-title>Signalement</ion-title></ion-toolbar>
    </ion-header>
    <ion-content class="ion-padding">Le formulaire de signalement arrive à l'étape 8.</ion-content>
  `,
})
export class SignalerPage {}
