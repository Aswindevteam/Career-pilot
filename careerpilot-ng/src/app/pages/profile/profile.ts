import { Component, OnInit, signal, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TitleCasePipe } from '@angular/common';
import { UserService } from '../../core/services/user';
import { ToastService } from '../../core/services/toast';
import { ApiService } from '../../core/services/api';
import { User, JobProfile, ApplicationQuestion } from '../../core/models';

const PORTALS = ['naukri','shine','linkedin','indeed','hirist','foundit','workable'];
const SKILLS = ['JavaScript','TypeScript','React','Angular','Vue.js','Node.js','Express','Python','Django','Flask','Java','Spring Boot','C#','.NET','Go','Rust','PHP','SQL','PostgreSQL','MySQL','MongoDB','Redis','Docker','Kubernetes','AWS','GCP','Azure','Git','HTML','CSS','Tailwind','GraphQL','REST API','Machine Learning','TensorFlow','Data Science'];
const CITIES = ['Bangalore','Chennai','Mumbai','Delhi','Hyderabad','Pune','Kolkata','Ahmedabad','Jaipur','Noida','Gurgaon','Kochi','Chandigarh','Coimbatore','Mysore','Surat','Dubai','Abu Dhabi','Sharjah','Ajman','Ras Al Khaimah','Fujairah','Riyadh','Jeddah','Dammam','Doha','Kuwait City','Muscat','Salalah','Manama','Remote'];
const TARGET_COUNTRIES = ['India','UAE','Saudi Arabia','Qatar','Kuwait','Oman','Bahrain'];

type PortalSyncStatus = {
  portal: string;
  enabled: boolean;
  applicationSupport: 'extension' | 'discovery_only';
  automaticProfileSync: boolean;
  state: 'not_synced' | 'needs_sync' | 'confirmed_by_user' | 'failed';
  reason: string;
  confirmedAt: string | null;
};

@Component({
  selector: 'app-profile',
  standalone: true,
  imports: [FormsModule, TitleCasePipe],
  templateUrl: './profile.html'
})
export class ProfileComponent implements OnInit {
  userSvc = inject(UserService);
  toast   = inject(ToastService);
  api     = inject(ApiService);
  gmail = signal<{ connected: boolean; email: string; configured: boolean } | null>(null);
  connectingGmail = signal(false);
  openai = signal<{ connected: boolean; configured: boolean; savedAt: string | null } | null>(null);
  openaiKey = '';
  savingOpenai = signal(false);
  testingOpenai = signal(false);
  user    = this.userSvc.user;
  saving  = signal(false);
  questions = signal<ApplicationQuestion[]>([]);
  syncRows = signal<PortalSyncStatus[]>([]);
  syncProfileId = '';
  loadingSync = signal(false);

  // form fields
  name = '';
  phone = '';
  avoidCompanies: string[] = [];
  autoApply = false; dailyCap = 50; minMatch = 75; linkedinConnectionAssist = false;
  portals: Record<string, { checked: boolean; email: string; password: string }> = {};
  profiles: JobProfile[] = [];

  // chip input helpers
  skillInput = ''; cityInput = '';
  PORTALS = PORTALS; SKILLS = SKILLS; CITIES = CITIES; TARGET_COUNTRIES = TARGET_COUNTRIES;

  loadSync() {
    if (!this.syncProfileId) { this.syncRows.set([]); return; }
    const profileId = this.syncProfileId;
    this.loadingSync.set(true);
    this.api.get<{ portals: PortalSyncStatus[] }>('/profile-sync?profileId=' + encodeURIComponent(profileId)).subscribe({
      next: result => {
        if (this.syncProfileId !== profileId) return;
        this.syncRows.set(result.portals);
        this.loadingSync.set(false);
      },
      error: error => {
        if (this.syncProfileId !== profileId) return;
        this.syncRows.set([]);
        this.loadingSync.set(false);
        this.toast.show(error.error?.error || 'Could not load portal sync status');
      }
    });
  }

  confirmManualSync(portal: string) {
    if (!this.syncProfileId) return;
    if (!window.confirm(`Confirm that you personally updated your ${portal} profile to match this saved CareerPilot profile? CareerPilot cannot verify this.`)) return;
    this.api.post('/profile-sync/' + encodeURIComponent(portal) + '/confirm', { profileId: this.syncProfileId }).subscribe({
      next: () => { this.loadSync(); this.toast.show(`${portal} marked as manually updated`); },
      error: error => this.toast.show(error.error?.error || 'Could not record manual update')
    });
  }

  ngOnInit() {
    if (this.user()) this.populate();
    else this.userSvc.load().subscribe(() => this.populate());
    this.loadQuestions();
    this.loadGmail();
    this.loadOpenAi();
    const gmailResult = new URLSearchParams(window.location.search).get('gmail');
    if (gmailResult) {
      this.toast.show(gmailResult === 'connected' ? 'Gmail connected. Future email applications will be saved as drafts.' : 'Gmail connection failed: ' + gmailResult);
      window.history.replaceState({}, '', window.location.pathname);
    }
  }

  loadGmail() {
    this.api.get<{ connected: boolean; email: string; configured: boolean }>('/gmail/status').subscribe({
      next: result => this.gmail.set(result), error: () => this.gmail.set(null)
    });
  }

  connectGmail() {
    this.connectingGmail.set(true);
    this.api.post<{ url: string }>('/gmail/connect').subscribe({
      next: result => window.location.assign(result.url),
      error: error => { this.connectingGmail.set(false); this.toast.show(error.error?.error || 'Could not start Gmail connection'); }
    });
  }

  disconnectGmail() {
    this.api.delete('/gmail/connect').subscribe({
      next: () => { this.loadGmail(); this.toast.show('Gmail disconnected'); },
      error: () => this.toast.show('Could not disconnect Gmail')
    });
  }

  loadOpenAi() {
    this.api.get<{ connected: boolean; configured: boolean; savedAt: string | null }>('/ai/key').subscribe({
      next: result => this.openai.set(result),
      error: () => this.openai.set(null)
    });
  }

  saveOpenAiKey() {
    if (!this.openaiKey.trim() || this.savingOpenai()) return;
    this.savingOpenai.set(true);
    this.api.patch<{ connected: boolean; configured: boolean; savedAt: string | null }>('/ai/key', {
      apiKey: this.openaiKey.trim()
    }).subscribe({
      next: result => {
        this.openaiKey = '';
        this.openai.set(result);
        this.savingOpenai.set(false);
        this.toast.show('OpenAI key saved for your account');
      },
      error: error => {
        this.savingOpenai.set(false);
        this.toast.show(error.error?.error || 'Could not save OpenAI key');
      }
    });
  }

  removeOpenAiKey() {
    if (!window.confirm('Remove your OpenAI key? AI form help will stop for your account.')) return;
    this.api.delete<{ connected: boolean; configured: boolean; savedAt: string | null }>('/ai/key').subscribe({
      next: result => {
        this.openaiKey = '';
        this.openai.set(result);
        this.toast.show('OpenAI key removed');
      },
      error: () => this.toast.show('Could not remove OpenAI key')
    });
  }

  testOpenAiKey() {
    if (this.testingOpenai()) return;
    this.testingOpenai.set(true);
    this.api.post<{ ok: boolean }>('/ai/key/test').subscribe({
      next: result => {
        this.testingOpenai.set(false);
        this.toast.show(result.ok ? 'OpenAI key works' : 'OpenAI did not confirm this key');
      },
      error: error => {
        this.testingOpenai.set(false);
        this.toast.show(error.error?.error || 'Could not test OpenAI key');
      }
    });
  }

  loadQuestions() {
    this.userSvc.applicationQuestions().subscribe({
      next: q => this.questions.set(q.filter(item => !String(item.answer || '').trim())),
      error: () => {}
    });
  }

  saveQuestion(question: ApplicationQuestion) {
    this.userSvc.answerApplicationQuestion(question._id, question.answer || '').subscribe({
      next: updated => {
        this.questions.update(items => updated.answer
          ? items.filter(item => item._id !== updated._id)
          : items.map(item => item._id === updated._id ? updated : item));
        this.toast.show(updated.answer ? 'Answer saved for future applications' : 'Answer cleared');
      },
      error: () => this.toast.show('Could not save answer')
    });
  }

  populate() {
    const u = this.user(); if (!u) return;
    this.name = u.name || '';
    this.phone = u.phone || '';
    this.avoidCompanies = [...(u.avoidCompanies || [])];
    this.autoApply = u.settings?.autoApply || false;
    this.dailyCap  = u.settings?.dailyCap  || 50;
    this.minMatch  = u.settings?.minMatch  || 75;
    this.linkedinConnectionAssist = !!u.settings?.linkedinConnectionAssist;
    this.profiles  = JSON.parse(JSON.stringify(u.jobProfiles || []));
    this.syncProfileId = String((this.profiles.find(p => p.isActive) || this.profiles[0])?._id || '');
    this.loadSync();
    PORTALS.forEach(p => {
      const pc = (u.portals as any)?.[p] || {};
      this.portals[p] = { checked: p === 'workable' ? !!pc.enabled : !!pc.email, email: pc.email || '', password: pc.passwordEnc || '' };
    });
  }

  save() {
    this.saving.set(true);
    const portalsBody: any = {};
    PORTALS.forEach(p => {
      const pc = this.portals[p];
      portalsBody[p] = p === 'workable' ? { enabled: pc.checked } : (pc.checked ? { email: pc.email, passwordEnc: pc.password } : { email: '', passwordEnc: '' });
    });
    const active = this.profiles.find(p => p.isActive) || this.profiles[0];
    const body = {
      name: this.name, phone: this.phone.trim(), role: active?.role || '',
      skills: active?.skills || [], cities: active?.cities || [],
      avoidCompanies: this.avoidCompanies,
      jobProfiles: this.profiles,
      portals: portalsBody,
      settings: { autoApply: this.autoApply, dailyCap: this.dailyCap, minMatch: this.minMatch, linkedinConnectionAssist: this.linkedinConnectionAssist }
    };
    this.userSvc.patch(body as any).subscribe({
      next: () => { this.toast.show('Profile saved. Check portals needing manual update.'); this.saving.set(false); this.loadSync(); },
      error: e => { this.toast.show('Save failed: ' + (e.error?.error || e.message)); this.saving.set(false); }
    });
  }

  addProfile() {
    this.userSvc.addJobProfile({ label: 'New Profile', role: '', skills: [], cities: [], isActive: this.profiles.length === 0 })
      .subscribe({ next: profiles => this.profiles = profiles, error: () => this.toast.show('Failed to add') });
  }

  deleteProfile(id: string) {
    if (this.profiles.length === 1) { this.toast.show('Keep at least one profile'); return; }
    this.userSvc.deleteJobProfile(id).subscribe({ next: profiles => this.profiles = profiles, error: () => {} });
  }

  setActive(id: string) {
    this.userSvc.updateJobProfile(id, { isActive: true })
      .subscribe({ next: profiles => this.profiles = profiles, error: () => {} });
  }

  addSkillChip(profile: JobProfile, val: string) {
    const v = val.trim(); if (!v || profile.skills.includes(v)) return;
    profile.skills = [...profile.skills, v]; this.skillInput = '';
  }
  removeSkillChip(profile: JobProfile, s: string) { profile.skills = profile.skills.filter(x => x !== s); }

  addCityChip(profile: JobProfile, val: string) {
    const v = val.trim(); if (!v || profile.cities.includes(v)) return;
    profile.cities = [...profile.cities, v]; this.cityInput = '';
  }
  removeCityChip(profile: JobProfile, c: string) { profile.cities = profile.cities.filter(x => x !== c); }

  uploadProfileResume(profile: JobProfile, file?: File) {
    if (!file || !profile._id) return;
    this.userSvc.uploadProfileResume(profile._id, file).subscribe({
      next: updated => {
        // Replace the item rather than mutating it so Angular refreshes the
        // bound role, skill, and city fields immediately in zoneless mode.
        this.profiles = this.profiles.map(item =>
          item._id === updated._id ? { ...updated } : item
        );
        this.toast.show('Résumé saved and profile filled from it');
        this.loadSync();
      },
      error: e => this.toast.show(e.error?.error || 'Résumé upload failed')
    });
  }

  onSkillKey(e: KeyboardEvent, profile: JobProfile, input: HTMLInputElement) {
    if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); this.addSkillChip(profile, input.value); input.value = ''; }
  }
  onCityKey(e: KeyboardEvent, profile: JobProfile, input: HTMLInputElement) {
    if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); this.addCityChip(profile, input.value); input.value = ''; }
  }

  addAvoidCompany(val: string) {
    const entries = String(val || '').split(',').map(v => v.trim()).filter(Boolean);
    if (!entries.length) return;
    const seen = new Set(this.avoidCompanies.map(c => c.toLowerCase()));
    const next = [...this.avoidCompanies];
    for (const entry of entries) {
      if (seen.has(entry.toLowerCase())) continue;
      seen.add(entry.toLowerCase());
      next.push(entry);
    }
    this.avoidCompanies = next;
  }
  removeAvoidCompany(company: string) {
    this.avoidCompanies = this.avoidCompanies.filter(x => x !== company);
  }
  onAvoidCompanyKey(e: KeyboardEvent, input: HTMLInputElement) {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault();
      this.addAvoidCompany(input.value);
      input.value = '';
    }
  }
}
