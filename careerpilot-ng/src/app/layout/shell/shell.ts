import { Component, signal } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { SidebarComponent } from '../sidebar/sidebar';
import { CareerCoachFloatComponent } from '../../shared/career-coach-float/career-coach-float';

@Component({
  selector: 'app-shell',
  standalone: true,
  imports: [RouterOutlet, SidebarComponent, CareerCoachFloatComponent],
  templateUrl: './shell.html'
})
export class ShellComponent {
  sidebarOpen = signal(false);
  closeSidebar()  { this.sidebarOpen.set(false); }
}
