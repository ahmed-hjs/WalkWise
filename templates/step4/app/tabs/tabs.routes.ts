import { Routes } from '@angular/router';
import { TabsPage } from './tabs.page';

export const routes: Routes = [
  {
    path: 'tabs',
    component: TabsPage,
    children: [
      {
        path: 'carte',
        loadComponent: () => import('../pages/carte/carte.page').then((m) => m.CartePage),
      },
      {
        path: 'signaler',
        loadComponent: () => import('../pages/signaler/signaler.page').then((m) => m.SignalerPage),
      },
      {
        path: 'meteo',
        loadComponent: () => import('../pages/meteo/meteo.page').then((m) => m.MeteoPage),
      },
      {
        path: 'profil',
        loadComponent: () => import('../pages/profil/profil.page').then((m) => m.ProfilPage),
      },
      { path: '', redirectTo: '/tabs/carte', pathMatch: 'full' },
    ],
  },
  { path: '', redirectTo: '/tabs/carte', pathMatch: 'full' },
];
