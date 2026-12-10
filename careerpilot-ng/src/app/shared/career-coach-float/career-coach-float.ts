import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { Application } from '../../core/models';
import { ApplicationService } from '../../core/services/application';
import { UserService } from '../../core/services/user';
import { CareerCoachService, CareerCoachProvider } from '../../core/services/career-coach';

type ChatMessage = { role: 'user' | 'assistant'; text: string };
type CoachProvider = '' | CareerCoachProvider;

@Component({
  selector: 'app-career-coach-float',
  standalone: true,
  imports: [FormsModule, RouterLink],
  templateUrl: './career-coach-float.html',
  styleUrl: './career-coach-float.css'
})
export class CareerCoachFloatComponent implements OnInit {
  private users = inject(UserService);
  private applications = inject(ApplicationService);
  private coach = inject(CareerCoachService);

  open = signal(false);
  provider: CoachProvider = '';
  providerKey = '';
  providerHasKey = signal(false);
  draft = '';
  busy = signal(false);
  loadingContext = signal(true);
  notice = signal('');
  user = this.users.user;
  apps = signal<Application[]>([]);
  messages = signal<ChatMessage[]>([
    { role: 'assistant', text: 'Ask about your job search, application outcomes, skipped jobs, or what to focus on next.' }
  ]);

  ngOnInit() {
    const tasks: Promise<unknown>[] = [];
    if (!this.user()) tasks.push(firstValueFrom(this.users.load()).catch(() => null));
    tasks.push(firstValueFrom(this.applications.getAll()).then(rows => this.apps.set(rows || [])).catch(() => {}));
    Promise.all(tasks).finally(() => { this.loadingContext.set(false); this.providerChanged(); });
  }

  providerChanged() {
    this.providerHasKey.set(this.provider ? this.coach.hasKey(this.provider, this.user()?._id) : false);
    this.notice.set('');
  }

  saveProviderKey() {
    if (!this.provider) {
      this.notice.set('Choose a provider before adding a provider key.');
      return;
    }
    if (!this.user()?._id) {
      this.notice.set('Your CareerPilot account is still loading. Try again in a moment.');
      return;
    }
    if (!this.providerKey.trim()) {
      this.notice.set('Paste your own provider API key first.');
      return;
    }
    if (!this.coach.saveKey(this.provider, this.user()?._id, this.providerKey)) {
      this.notice.set('This browser could not keep the key for this tab. Check browser storage settings.');
      return;
    }
    this.providerKey = '';
    this.providerHasKey.set(true);
    this.notice.set('Key kept in this browser tab session.');
  }

  forgetProviderKey() {
    if (!this.provider) return;
    this.coach.forgetKey(this.provider, this.user()?._id);
    this.providerHasKey.set(false);
    this.providerKey = '';
    this.notice.set('Provider key removed from this tab session.');
  }

  async sendQuestion() {
    const question = this.draft.trim();
    const provider = this.provider;
    if (!question || this.busy()) return;
    if (!provider) {
      this.messages.update(items => [...items, { role: 'assistant', text: 'Choose OpenAI, Gemini, or local Ollama above before sending your question.' }]);
      return;
    }
    if (!this.user()?._id) {
      this.messages.update(items => [...items, { role: 'assistant', text: 'Your CareerPilot account is still loading. Try again in a moment.' }]);
      return;
    }
    if (!this.providerHasKey() && this.providerKey.trim()) this.saveProviderKey();
    if (!this.coach.hasKey(provider, this.user()?._id)) {
      this.messages.update(items => [...items, { role: 'assistant', text: `Add your own ${provider === 'chatgpt' ? 'OpenAI' : 'Gemini'} API key above before sending.` }]);
      return;
    }
    if (this.loadingContext()) {
      this.messages.update(items => [...items, { role: 'assistant', text: 'Your application summary is still loading. Try Send again in a moment.' }]);
      return;
    }

    this.messages.update(items => [...items, { role: 'user', text: question }]);
    this.draft = '';
    this.busy.set(true);
    try {
      const result = await this.coach.ask(question, provider, this.user(), this.apps());
      this.messages.update(items => [...items, { role: 'assistant', text: result.reply }]);
    } catch (error) {
      this.messages.update(items => [...items, { role: 'assistant', text: error instanceof Error ? error.message : 'Career Coach could not get a reply. Try again.' }]);
    } finally {
      this.busy.set(false);
    }
  }
}
