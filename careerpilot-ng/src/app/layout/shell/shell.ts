import { Component, signal } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { SidebarComponent } from '../sidebar/sidebar';

@Component({
  selector: 'app-shell',
  standalone: true,
  imports: [RouterOutlet, SidebarComponent],
  templateUrl: './shell.html'
})
export class ShellComponent {
  sidebarOpen = signal(false);
  closeSidebar()  { this.sidebarOpen.set(false); }
}
