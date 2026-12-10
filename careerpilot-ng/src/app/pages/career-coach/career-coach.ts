import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { Application } from '../../core/models';
import { ApplicationService } from '../../core/services/application';
import { ToastService } from '../../core/services/toast';
import { UserService } from '../../core/services/user';
import { CareerCoachService, CareerCoachProvider } from '../../core/services/career-coach';

type CoachProvider = '' | CareerCoachProvider;

@Component({
  selector: 'app-career-coach',
  standalone: true,
  imports: [FormsModule, RouterLink],
  templateUrl: './career-coach.html',
  styleUrl: './career-coach.css'
})
export class CareerCoachComponent implements OnInit {
  private applications = inject(ApplicationService);
  private userService = inject(UserService);
  private toast = inject(ToastService);
  private coach = inject(CareerCoachService);

  apps = signal<Application[]>([]);
  loading = signal(true);
  question = 'Review my job search. What patterns do you see in my applications, what should I focus on next, and what should I improve in my résumé or targeting? Separate facts from hypotheses.';
  provider: CoachProvider = '';
  providerKey = '';
  providerHasKey = signal(false);
  notice = signal('');
  busy = signal(false);
  reply = signal('');
  user = this.userService.user;

  profile = computed(() => {
    const user = this.user();
    return user?.jobProfiles?.find(item => item.isActive) || user?.jobProfiles?.[0] || null;
  });

  stats = computed(() => {
    const rows = this.apps();
    const count = (status: Application['status']) => rows.filter(row => row.status === status).length;
    const reasons = new Map<string, number>();
    const missingSkills = new Map<string, number>();
    const portals = new Map<string, number>();
    for (const row of rows) {
      if (row.skipReason) reasons.set(row.skipReason, (reasons.get(row.skipReason) || 0) + 1);
      for (const skill of row.missingSkills || []) missingSkills.set(skill, (missingSkills.get(skill) || 0) + 1);
      const portal = row.portal || 'other';
      portals.set(portal, (portals.get(portal) || 0) + 1);
    }
    const sorted = (map: Map<string, number>) => [...map.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
    const scored = rows.filter(row => Number.isFinite(Number(row.matchScore)) && Number(row.matchScore) > 0);
    return {
      total: rows.length,
      confirmed: count('applied') + count('interview') + count('offer'),
      interviews: count('interview'),
      offers: count('offer'),
      skipped: count('skipped'),
      external: count('needs_external_apply'),
      emailDrafts: count('email_draft'),
      rejected: count('rejected'),
      averageMatch: scored.length ? Math.round(scored.reduce((sum, row) => sum + Number(row.matchScore), 0) / scored.length) : 0,
      reasons: sorted(reasons),
      missingSkills: sorted(missingSkills),
      portals: sorted(portals)
    };
  });

  recentApps = computed(() => [...this.apps()]
    .sort((a, b) => this.timestamp(b) - this.timestamp(a) || new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime() || String(b._id).localeCompare(String(a._id)))
    .slice(0, 40));

  ngOnInit() {
    if (!this.user()) this.userService.load().subscribe({ next: () => this.providerChanged(), error: () => {} });
    this.applications.getAll().subscribe({
      next: rows => { this.apps.set(rows || []); this.loading.set(false); },
      error: () => { this.loading.set(false); this.toast.show('Could not load application history'); }
    });
  }

  promptText(): string {
    const user = this.user();
    const profile = this.profile();
    const skills = profile?.skills?.length ? profile.skills : user?.skills || [];
    const locations = profile?.cities?.length ? profile.cities : user?.cities || [];
    const candidateProfile = {
      role: this.clean(profile?.role || user?.role, 120),
      locations: locations.slice(0, 10).map(value => this.clean(value, 80)).filter(Boolean),
      skills: skills.slice(0, 30).map(value => this.clean(value, 80)).filter(Boolean),
      experienceYears: Number(profile?.experienceYears) || 0
    };
    const recentApplications = this.recentApps().slice(0, 40).map(row => ({
      job: this.clean(row.job?.title, 120),
      company: this.clean(row.job?.company, 120),
      location: this.clean(row.job?.location, 120),
      portal: this.clean(row.portal, 40),
      status: row.status,
      matchScore: Number(row.matchScore) || 0,
      skipReason: this.clean(row.skipReason, 180),
      missingSkills: (row.missingSkills || []).slice(0, 20).map(skill => this.clean(skill, 80))
    }));
    return JSON.stringify({
      question: this.question.trim(),
      candidateProfile,
      recentApplications
    }, null, 2);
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
    const question = this.question.trim();
    const provider = this.provider;
    if (!question || this.busy()) return;
    if (!provider) {
      this.reply.set('Choose OpenAI, Gemini, or local Ollama before sending your question.');
      return;
    }
    if (!this.user()?._id) {
      this.reply.set('Your CareerPilot account is still loading. Try again in a moment.');
      return;
    }
    if (!this.providerHasKey() && this.providerKey.trim()) this.saveProviderKey();
    if (!this.coach.hasKey(provider, this.user()?._id)) {
      this.reply.set(`Add your own ${provider === 'chatgpt' ? 'OpenAI' : 'Gemini'} API key before sending.`);
      return;
    }

    this.busy.set(true);
    this.reply.set('');
    this.notice.set('');
    try {
      const result = await this.coach.ask(question, provider, this.user(), this.apps());
      this.reply.set(result.reply);
    } catch (error) {
      this.reply.set(error instanceof Error ? error.message : 'Career Coach could not get a reply. Try again.');
    } finally {
      this.busy.set(false);
    }
  }

  formatStatus(status: Application['status']) {
    return status.replaceAll('_', ' ');
  }

  private timestamp(row: Application) {
    return new Date(row.updatedAt || row.createdAt || row.appliedAt || row.skippedAt || 0).getTime() || 0;
  }

  private clean(value: unknown, limit: number) {
    return String(value || '').replace(/[\u0000-\u001f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, limit);
  }
}
