import { Component, OnInit, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TitleCasePipe, UpperCasePipe, DecimalPipe } from '@angular/common';
import { UserService } from '../../core/services/user';
import { ApplicationService } from '../../core/services/application';
import { ToastService } from '../../core/services/toast';
import { Application, User, SkipAnalytics } from '../../core/models';

@Component({
  selector: 'app-dashboard',
  standalone: true,
  imports: [RouterLink, TitleCasePipe, UpperCasePipe, DecimalPipe],
  templateUrl: './dashboard.html'
})
export class DashboardComponent implements OnInit {
  userSvc  = inject(UserService);
  appSvc   = inject(ApplicationService);
  toast    = inject(ToastService);

  user     = this.userSvc.user;

  apps     = signal<Application[]>([]);
  loading  = signal(true);
  analytics = signal<SkipAnalytics>({ total: 0, applied: 0, skipped: 0, reasons: [], missingSkills: [], daily: [] });

  get dailySeries() {
    const appliedStatuses = new Set(['applied', 'interview', 'offer']);
    const skippedStatuses = new Set(['skipped']);
    const records = this.apps();
    return Array.from({ length: 7 }, (_, index) => {
      const date = new Date(); date.setHours(0, 0, 0, 0); date.setDate(date.getDate() - (6 - index));
      const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
      const sameDay = (a: Application) => { const d = new Date(a.appliedAt || a.skippedAt || a.createdAt || ''); return !Number.isNaN(d.getTime()) && d.getFullYear() === date.getFullYear() && d.getMonth() === date.getMonth() && d.getDate() === date.getDate(); };
      return { date: key, applied: records.filter(a => sameDay(a) && appliedStatuses.has(a.status)).length, skipped: records.filter(a => sameDay(a) && skippedStatuses.has(a.status)).length };
    });
  }
  get dailyMax() { return Math.max(1, ...this.dailySeries.map(d => d.applied + d.skipped)); }
  dayLabel(date: string) { return new Date(`${date}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric' }); }
  dailyHeight(value: number) { return value ? Math.max(6, Math.round((value / this.dailyMax) * 100)) : 0; }

  get applied()    { return this.apps().filter(a => ['applied','interview','offer'].includes(a.status)).length; }
  get interviews() { return this.apps().filter(a => a.status === 'interview').length; }
  get offers()     { return this.apps().filter(a => a.status === 'offer').length; }
  get rejected()   { return this.apps().filter(a => a.status === 'rejected').length; }
  get sentEmails() { return this.apps().filter(a => a.emailSent).length; }
  get externalToFinish() { return this.apps().filter(a => a.status === 'needs_external_apply').length; }
  get emailsToSave() { return this.apps().filter(a => a.status === 'email_draft' && !a.gmailDraftId).length; }
  get draftsToReview() { return this.apps().filter(a => a.status === 'email_draft' && !!a.gmailDraftId).length; }

  get recentActivity() {
    return [...this.apps()]
      .sort((a, b) => this.activityTime(b) - this.activityTime(a))
      .slice(0, 6);
  }

  private activityTime(app: Application): number {
    return new Date(app.updatedAt || app.appliedAt || app.skippedAt || app.createdAt || 0).getTime() || 0;
  }

  activityLabel(app: Application): string {
    return ({
      applied: 'Recorded as applied', interview: 'Interview', offer: 'Offer',
      rejected: 'Rejected', skipped: 'Skipped', saved: 'Saved',
      needs_external_apply: 'Needs external apply', email_draft: app.gmailDraftId ? 'Gmail draft saved' : 'Email prepared'
    } as Record<string, string>)[app.status] || app.status;
  }

  activityDetails(app: Application): string {
    const parts: string[] = [];
    if (app.status === 'needs_external_apply') parts.push('Employer-site form still needs completion; this is not a confirmed application.');
    if (app.status === 'email_draft') parts.push(app.gmailDraftId ? 'Saved in Gmail Drafts; not sent.' : 'Prepared locally; not saved in Gmail or sent.');
    if (app.skipReason) parts.push(app.skipReason);
    if (Number.isFinite(app.matchScore)) parts.push(`Recorded match: ${app.matchScore}%.`);
    const profile = this.user()?.jobProfiles?.find(item => item._id === app.profileId) || this.activeProfile;
    const profileSkills = new Set((profile?.skills || []).map(skill => this.skillKey(skill)));
    const overlaps = (app.job?.skills || []).filter(skill => profileSkills.has(this.skillKey(skill))).slice(0, 5);
    if (overlaps.length) parts.push(`Stored skill overlap: ${overlaps.join(', ')}.`);
    if (app.missingSkills?.length) parts.push(`Missing skills: ${app.missingSkills.slice(0, 5).join(', ')}.`);
    return parts.join(' ') || 'No match explanation was recorded.';
  }

  get activeProfile() { return this.user()?.jobProfiles?.find(p => p.isActive) || this.user()?.jobProfiles?.[0]; }

  get missingSkills() {
    const profileSkills = new Set((this.activeProfile?.skills || []).map(s => this.skillKey(s)));
    return this.analytics().missingSkills.filter(row => !profileSkills.has(this.skillKey(row.skill)));
  }

  private skillKey(value: string): string {
    const key = String(value || '').toLowerCase().replace(/\s+/g, '');
    return ({ js: 'javascript', javascript: 'javascript', ts: 'typescript', typescript: 'typescript', nodejs: 'node.js', 'node.js': 'node.js', html5: 'html', css3: 'css', restapi: 'rest' } as Record<string, string>)[key] || key;
  }

  get enabledPortals(): string[] {
    const p = this.user()?.portals || {};
    return Object.keys(p).filter(k => (p as any)[k]?.email);
  }


  get greeting(): string {
    const h = new Date().getHours();
    const name = this.user()?.name || 'there';
    return (h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening') + ', ' + name + ' 👋';
  }

  get todayDate(): string {
    return new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' }).toUpperCase();
  }

  get funnelBase() { return this.applied || 1; }
  funnelPct(n: number) { return Math.round((n / this.funnelBase) * 100); }

  get byPortal(): { portal: string; count: number }[] {
    const map: Record<string, number> = {};
    this.apps().filter(a => ['applied','interview','offer'].includes(a.status)).forEach(a => { const p = a.portal || 'other'; map[p] = (map[p] || 0) + 1; });
    return Object.entries(map).map(([portal, count]) => ({ portal, count }))
      .sort((a, b) => b.count - a.count);
  }

  get portalMax(): number { return this.byPortal[0]?.count || 1; }

  get kanbanCols() {
    const cols: Record<string, Application[]> = { applied: [], interview: [], offer: [], saved: [], skipped: [] };
    this.apps().forEach(a => { const k = cols[a.status] ? a.status : 'applied'; cols[k].push(a); });
    return Object.entries(cols).map(([status, items]) => ({ status, items }));
  }

  ngOnInit() {
    if (!this.user()) this.userSvc.load().subscribe();
    this.appSvc.getAll().subscribe({ next: a => { this.apps.set(a); this.loading.set(false); }, error: () => this.loading.set(false) });
    this.appSvc.getAnalytics().subscribe({ next: a => this.analytics.set(a), error: () => {} });
  }

  addMissingSkill(skill: string) {
    const profile = this.activeProfile;
    if (!profile?._id || profile.skills.includes(skill)) return;
    this.userSvc.updateJobProfile(profile._id, { skills: [...profile.skills, skill] }).subscribe({
      next: profiles => { this.userSvc.user.update(u => u ? { ...u, jobProfiles: profiles } : u); this.toast.show(`${skill} added to your active profile`); },
      error: () => this.toast.show(`Could not add ${skill}`)
    });
  }

  formatDate(d?: string): string {
    if (!d || Number.isNaN(new Date(d).getTime())) return 'Date unavailable';
    return new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
  }

  logoColor(co?: string): string {
    const colors = ['#a67f48','#536f9a','#c66f62','#7564c7','#7b6fd4','#d9a94c'];
    let h = 0; for (const c of (co || '')) h = ((h << 5) - h + c.charCodeAt(0)) | 0;
    return colors[Math.abs(h) % colors.length];
  }
}
