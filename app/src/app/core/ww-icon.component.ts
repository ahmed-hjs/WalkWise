import { Component, computed, inject, input } from '@angular/core';
import { DomSanitizer } from '@angular/platform-browser';
import { IconName, svg } from './icons';

/** <ww-icon name="drop" [size]="20" />. Le SVG vient d'une table constante (icons.ts), jamais de données utilisateur. */
@Component({
  selector: 'ww-icon',
  template: `<span class="i" [innerHTML]="html()"></span>`,
  styles: [`:host{display:inline-flex;line-height:0;flex:none}.i{display:inline-flex}`],
})
export class WwIconComponent {
  name = input.required<IconName>();
  size = input(20);
  stroke = input(2);
  private san = inject(DomSanitizer);
  html = computed(() => this.san.bypassSecurityTrustHtml(svg(this.name(), this.size(), this.stroke())));
}
