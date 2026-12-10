import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../../core/services/api';
import { ToastService } from '../../core/services/toast';
import { UserService } from '../../core/services/user';

interface WalkInPlan { status: 'interested' | 'going' | 'dismissed'; date: string; venue: string }
interface WalkInLead {
  jobId: string; title: string; company: string; location: string; portal: string;
  url: string; matchScore: number; plan: WalkInPlan | null;
  dateInput: string; venueInput: string;
}
interface RecruiterLead { email: string; company: string; jobTitle: string; portal: string; source: string }
interface CareerContact {
  _id: string; type: 'recruiter' | 'referral'; name: string; company: string;
  email: string; linkedInUrl: string; notes: string;
}
interface CareerSignalsResponse {
  threshold: number; walkIns: Omit<WalkInLead, 'dateInput' | 'venueInput'>[];
  recruiters: RecruiterLead[]; contacts: CareerContact[];
}

@Component({
  selector: 'app-opportunities',
  standalone: true,
  imports: [FormsModule],
  templateUrl: './opportunities.html',
  styleUrl: './opportunities.css'
})
export class OpportunitiesComponent implements OnInit {
  private api = inject(ApiService);
  private toast = inject(ToastService);
  private userSvc = inject(UserService);

  tab = signal<'walkins' | 'people'>('walkins');
  loading = signal(true);
  error = signal('');
  threshold = signal(75);
  walkIns = signal<WalkInLead[]>([]);
  recruiters = signal<RecruiterLead[]>([]);
  contacts = signal<CareerContact[]>([]);
  showDismissed = signal(false);
  savingJob = signal('');
  savingContact = signal(false);

  contactType: 'recruiter' | 'referral' = 'referral';
  contactName = '';
  contactCompany = '';
  contactEmail = '';
  contactLinkedIn = '';
  contactNotes = '';

  visibleWalkIns = computed(() => this.walkIns().filter(item => this.showDismissed() || item.plan?.status !== 'dismissed'));
  referrals = computed(() => this.contacts().filter(item => item.type === 'referral'));
  manualRecruiters = computed(() => this.contacts().filter(item => item.type === 'recruiter'));

  ngOnInit() {
    if (!this.userSvc.user()) this.userSvc.load().subscribe();
    this.load();
  }

  get walkInSearchUrl(): string {
    const user = this.userSvc.user();
    const profile = user?.jobProfiles?.find(item => item.isActive) || user?.jobProfiles?.[0];
    const query = [profile?.role || 'software developer', 'walk-in interview', profile?.cities?.[0] || '', profile?.targetCountry || 'India'].filter(Boolean).join(' ');
    return 'https://www.google.com/search?q=' + encodeURIComponent(query);
  }

  load() {
    this.loading.set(true);
    this.error.set('');
    this.api.get<CareerSignalsResponse>('/career-signals').subscribe({
      next: result => {
        this.threshold.set(result.threshold);
        this.walkIns.set(result.walkIns.map(item => ({ ...item, dateInput: item.plan?.date || '', venueInput: item.plan?.venue || '' })));
        this.recruiters.set(result.recruiters);
        this.contacts.set(result.contacts);
        this.loading.set(false);
      },
      error: err => {
        this.error.set(err.error?.error || 'Could not load walk-ins and people. Check that the backend is running.');
        this.loading.set(false);
      }
    });
  }

  updatePlan(item: WalkInLead, status: WalkInPlan['status']) {
    if (this.savingJob()) return;
    if (status === 'going' && !item.dateInput) {
      this.toast.show('Enter a confirmed walk-in date first');
      return;
    }
    this.savingJob.set(item.jobId);
    this.api.post<WalkInPlan>(`/career-signals/walk-ins/${encodeURIComponent(item.jobId)}/plan`, {
      status, date: item.dateInput, venue: item.venueInput
    }).subscribe({
      next: plan => {
        this.walkIns.update(items => items.map(row => row.jobId === item.jobId ? { ...row, plan } : row));
        this.savingJob.set('');
        this.toast.show(status === 'dismissed' ? 'Walk-in hidden; you can restore it' : 'Walk-in plan saved');
      },
      error: err => { this.savingJob.set(''); this.toast.show(err.error?.error || 'Could not save walk-in plan'); }
    });
  }

  savePlan(item: WalkInLead) {
    this.updatePlan(item, item.dateInput ? 'going' : 'interested');
  }

  calendarUrl(item: WalkInLead): string {
    const day = item.plan?.date || '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return '';
    const start = day.replace(/-/g, '');
    const next = new Date(`${day}T00:00:00Z`);
    next.setUTCDate(next.getUTCDate() + 1);
    const end = next.toISOString().slice(0, 10).replace(/-/g, '');
    const query = new URLSearchParams({
      action: 'TEMPLATE', text: `Walk-in: ${item.title} · ${item.company}`,
      dates: `${start}/${end}`, location: item.plan?.venue || item.location || '',
      details: `Check the original listing for the confirmed time and requirements. ${item.url || ''}`
    });
    return `https://calendar.google.com/calendar/render?${query.toString()}`;
  }

  addContact() {
    if (this.savingContact()) return;
    this.savingContact.set(true);
    this.api.post<CareerContact>('/career-signals/contacts', {
      type: this.contactType, name: this.contactName, company: this.contactCompany,
      email: this.contactEmail, linkedInUrl: this.contactLinkedIn, notes: this.contactNotes
    }).subscribe({
      next: contact => {
        this.contacts.update(items => [contact, ...items]);
        this.contactName = this.contactCompany = this.contactEmail = this.contactLinkedIn = this.contactNotes = '';
        this.savingContact.set(false);
        this.toast.show('Contact saved privately');
      },
      error: err => { this.savingContact.set(false); this.toast.show(err.error?.error || 'Could not save contact'); }
    });
  }

  deleteContact(contact: CareerContact) {
    if (!window.confirm(`Remove ${contact.name || contact.email} from your contacts?`)) return;
    this.api.delete<void>(`/career-signals/contacts/${encodeURIComponent(contact._id)}`).subscribe({
      next: () => { this.contacts.update(items => items.filter(item => item._id !== contact._id)); this.toast.show('Contact removed'); },
      error: err => this.toast.show(err.error?.error || 'Could not remove contact')
    });
  }
}
