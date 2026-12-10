import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApplicationService } from '../../core/services/application';
import { ToastService } from '../../core/services/toast';
import { ApiService } from '../../core/services/api';
import { Application } from '../../core/models';
import { AgGridAngular } from 'ag-grid-angular';
import { AllCommunityModule, ColDef, ModuleRegistry, ValidationModule } from 'ag-grid-community';

ModuleRegistry.registerModules([AllCommunityModule, ValidationModule]);

@Component({
  selector: 'app-applications',
  standalone: true,
  imports: [FormsModule, AgGridAngular],
  templateUrl: './applications.html'
})
export class ApplicationsComponent implements OnInit {
  private appSvc = inject(ApplicationService);
  private toast = inject(ToastService);
  private api = inject(ApiService);
  apps = signal<Application[]>([]);
  loading = signal(true);
  status = signal('all');
  portal = signal('all');
  search = signal('');
  fromDate = signal('');
  toDate = signal('');
  selectedDescription = signal<{ title: string; description: string } | null>(null);
  selectedEmail = signal<{ applicationId: string; saved: boolean; to: string; subject: string; body: string; mailto: string; gmailComposeUrl: string; profileId?: string; resumeUrl: string } | null>(null);
  savingGmailDraft = signal(false);
  gmailStatus = signal<{ connected: boolean; email: string; configured: boolean } | null>(null);
  readonly pageSizeSelector = [10, 20, 50, 100];
  selectedIds = signal<string[]>([]);
  deleting = signal(false);
  private gridApi: any;
  readonly rowSelection = { mode: 'multiRow' as const, checkboxes: true, headerCheckbox: true, selectAll: 'filtered' as const, enableClickSelection: false };
  readonly selectionColumnDef = { width: 48, pinned: 'left' as const, sortable: false, resizable: false };
  readonly getRowId = (params: any) => params.data._id;

  readonly statusOptions = [
    { value: 'applied', label: 'Applied' },
    { value: 'needs_external_apply', label: 'Needs external apply' },
    { value: 'email_draft', label: 'Prepared locally' },
    { value: 'interview', label: 'Interview' },
    { value: 'offer', label: 'Offer' },
    { value: 'saved', label: 'Saved' },
    { value: 'rejected', label: 'Rejected' },
    { value: 'skipped', label: 'Skipped' }
  ] as const;

  readonly columnDefs: ColDef[] = [
    { headerName: 'Job', field: 'jobTitle', minWidth: 260, flex: 2, tooltip: p => p.data?.jobDescription || '' },
    { headerName: 'Description', field: 'jobDescription', minWidth: 280, flex: 2, valueFormatter: p => p.value ? 'View full description' : 'Not captured', cellClass: 'grid-description', onCellClicked: p => this.openDescription(p.data) },
    { headerName: 'Company', field: 'company', minWidth: 170, flex: 1 },
    { headerName: 'Portal', field: 'portal', width: 105 },
    { headerName: 'Status', field: 'status', width: 195, filter: true, cellRenderer: (p: any) => this.renderStatusSelect(p) },
    { headerName: 'Actions', width: 250, sortable: false, filter: false, cellRenderer: (p: any) => this.renderRowActions(p) },
    { headerName: 'Match', field: 'matchScore', width: 95, cellRenderer: (p: any) => `<span class="grid-match">${p.value || 0}%</span>` },
    { headerName: 'Date', field: 'date', width: 135, sort: 'desc', comparator: (_a, _b, first, second) => first.data.recordedAt - second.data.recordedAt },
    { headerName: 'Reason', field: 'skipReason', minWidth: 150, flex: 1 },
    { headerName: 'Missing skills', field: 'missingSkills', minWidth: 170, flex: 1, tooltip: p => p.value || '' }
  ];

  readonly defaultColDef: ColDef = { sortable: true, resizable: true, filter: true, floatingFilter: true };
  readonly rows = computed(() => {
    const status = this.status();
    const portal = this.portal();
    const search = this.search().toLowerCase().trim();
    const fromDate = this.fromDate();
    const toDate = this.toDate();
    const matches = (a: Application) => status === 'all' || (status === 'applied' ? a.status === 'applied' : a.status === status);
    const portalMatches = (a: Application) => portal === 'all' || a.portal === portal;
    const textMatches = (a: Application) => !search || `${a.job?.title || ''} ${a.job?.company || ''} ${a.portal || ''}`.toLowerCase().includes(search);
    const dateMatches = (a: Application) => {
      if (!fromDate && !toDate) return true;
      const date = this.dateKey(a.appliedAt || a.skippedAt || a.createdAt);
      return !!date && (!fromDate || date >= fromDate) && (!toDate || date <= toDate);
    };
    return this.apps().filter(a => matches(a) && portalMatches(a) && textMatches(a) && dateMatches(a)).map(a => ({
      ...a,
      jobTitle: a.job?.title || 'Job',
      company: a.job?.company || '',
      jobDescription: a.job?.description || '',
      jobUrl: a.job?.url || '',
      applicationUrl: (a as any).externalApplyUrl || '',
      applicationRoute: (a as any).applicationRoute || '',
      recordedAt: new Date(a.appliedAt || a.skippedAt || a.createdAt || 0).getTime() || 0,
      date: this.formatDate(a.appliedAt || a.skippedAt || a.createdAt),
      skipReason: (a as any).skipReason || (a.status === 'skipped' ? 'filtered' : '—'),
      missingSkills: ((a as any).missingSkills || []).join(', ') || '—'
    }));
  });

  ngOnInit() {
    this.appSvc.getAll().subscribe({ next: a => { this.apps.set(a); this.loading.set(false); }, error: () => this.loading.set(false) });
    this.api.get<{ connected: boolean; email: string; configured: boolean }>('/gmail/status').subscribe({
      next: s => this.gmailStatus.set(s),
      error: () => {}
    });
  }

  onSelectionChanged(event: any) {
    this.gridApi = event.api;
    this.selectedIds.set(event.api.getSelectedRows().map((row: Application) => row._id));
  }

  deleteSelected() {
    const ids = this.selectedIds();
    if (!ids.length || this.deleting()) return;
    if (!window.confirm(`Delete ${ids.length} selected application${ids.length === 1 ? '' : 's'}? Dashboard counts will update, and these jobs will be excluded from future auto-apply runs. This cannot be undone.`)) return;
    this.deleting.set(true);
    this.appSvc.deleteMany(ids).subscribe({
      next: result => {
        this.gridApi?.deselectAll();
        this.selectedIds.set([]);
        this.appSvc.getAll().subscribe({
          next: apps => { this.apps.set(apps); this.deleting.set(false); this.toast.show(`${result.deletedCount} application${result.deletedCount === 1 ? '' : 's'} deleted`); },
          error: () => { this.deleting.set(false); this.toast.show('Deleted, but could not refresh the list. Reload this page.'); }
        });
      },
      error: () => { this.deleting.set(false); this.toast.show('Could not delete selected applications'); }
    });
  }

  openDescription(row: any) {
    const description = String(row?.jobDescription || '').trim();
    this.selectedDescription.set({ title: row.jobTitle || 'Job description', description: description || 'No description was captured for this older job. New extension runs will save the available job text.' });
  }

  closeDescription() { this.selectedDescription.set(null); }

  openEmail(row: any) {
    const mailto = String(row?.applicationUrl || row?.jobUrl || '').trim();
    if (!mailto.startsWith('mailto:')) {
      this.toast.show('Prepared email is unavailable for this record');
      return;
    }
    const [address, query = ''] = mailto.slice(7).split('?');
    const params = new URLSearchParams(query);
    const subject = params.get('subject') || '';
    const body = params.get('body') || '';
    const gmailComposeUrl = `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(address)}&su=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
    const profileId = row.profileId ? String(row.profileId) : '';
    const baseResumeUrl = this.api.fileUrl('/users/me/resume/download');
    const resumeUrl = profileId ? `${baseResumeUrl}&profileId=${encodeURIComponent(profileId)}` : baseResumeUrl;
    this.selectedEmail.set({
      applicationId: row._id,
      saved: !!row.gmailDraftId,
      to: address,
      subject,
      body,
      mailto,
      gmailComposeUrl,
      profileId,
      resumeUrl
    });
  }

  saveGmailDraft() {
    const email = this.selectedEmail();
    if (!email || email.saved || this.savingGmailDraft()) return;
    this.savingGmailDraft.set(true);
    this.api.post<{ attachedResume?: string; application: Application }>('/gmail/drafts', {
      applicationId: email.applicationId,
      to: email.to,
      subject: email.subject,
      body: email.body,
      profileId: email.profileId || undefined
    }).subscribe({
      next: result => {
        this.apps.update(items => items.map(item => item._id === email.applicationId ? result.application : item));
        this.selectedEmail.set({ ...email, saved: true });
        this.savingGmailDraft.set(false);
        this.toast.show(result.attachedResume
          ? `Saved to Gmail Drafts with ${result.attachedResume}. Nothing was sent.`
          : 'Saved to Gmail Drafts. Nothing was sent.');
      },
      error: error => {
        this.savingGmailDraft.set(false);
        this.toast.show(error.error?.error || 'Could not save Gmail draft');
      }
    });
  }

  openJob(row: any, event?: Event | null) {
    const clickedElement = event?.target as HTMLElement | null;
    if (clickedElement && clickedElement.closest('select, button, a, input')) return;
    if (row?.status === 'email_draft') return this.openEmail(row);
    const target = this.getJobAction(row);
    if (target) window.open(target.url, '_blank', 'noopener,noreferrer');
  }

  private getJobAction(row: any): { url: string; label: string } | null {
    const listingUrl = this.webUrl(row?.jobUrl);
    const applicationUrl = this.webUrl(row?.applicationUrl);
    const preferApplication = row?.applicationRoute === 'external' || row?.status === 'needs_external_apply';
    if (preferApplication && applicationUrl) return { url: applicationUrl, label: '↗ Apply page' };
    if (listingUrl) return { url: listingUrl, label: '↗ Open job' };
    if (applicationUrl) return { url: applicationUrl, label: '↗ Apply page' };
    return null;
  }

  private webUrl(value: unknown): string {
    try {
      const url = new URL(String(value || '').trim());
      return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : '';
    } catch {
      return '';
    }
  }

  private renderStatusSelect(params: any): HTMLElement {
    const row = params.data;
    const current = String(params.value || 'applied');
    const isGmailSaved = current === 'email_draft' && !!row?.gmailDraftId;
    const select = document.createElement('select');
    const styleKey = isGmailSaved ? 'gmail_draft' : current.replace(/[^a-z_]/g, '');
    select.className = `grid-status-select status-${styleKey}`;
    select.setAttribute('aria-label', `Change status for ${row?.jobTitle || 'application'}`);
    for (const opt of this.statusOptions) {
      const optionEl = document.createElement('option');
      optionEl.value = opt.value;
      optionEl.textContent = (opt.value === 'email_draft' && isGmailSaved) ? 'Gmail draft saved' : opt.label;
      if (opt.value === current) optionEl.selected = true;
      select.appendChild(optionEl);
    }
    select.value = current;
    const stop = (e: Event) => e.stopPropagation();
    select.addEventListener('click', stop);
    select.addEventListener('mousedown', stop);
    select.addEventListener('change', () => {
      const nextStatus = select.value as Application['status'];
      if (!row?._id || nextStatus === current) return;
      select.disabled = true;
      this.changeStatus(row, nextStatus, () => {
        select.disabled = false;
      }, () => {
        select.value = current;
        select.disabled = false;
      });
    });
    return select;
  }

  private renderRowActions(params: any): HTMLElement {
    const row = params.data;
    const wrap = document.createElement('div');
    wrap.className = 'grid-actions-cell';
    const stop = (e: Event) => e.stopPropagation();

    if (row?.status !== 'applied') {
      const applyBtn = document.createElement('button');
      applyBtn.type = 'button';
      applyBtn.className = 'grid-action-btn grid-action-btn--apply';
      applyBtn.textContent = '✓ Applied';
      applyBtn.title = 'Mark as Applied';
      applyBtn.addEventListener('mousedown', stop);
      applyBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        applyBtn.disabled = true;
        this.changeStatus(row, 'applied', () => { applyBtn.disabled = false; }, () => { applyBtn.disabled = false; });
      });
      wrap.appendChild(applyBtn);
    } else {
      const intBtn = document.createElement('button');
      intBtn.type = 'button';
      intBtn.className = 'grid-action-btn grid-action-btn--interview';
      intBtn.textContent = 'Interview';
      intBtn.title = 'Move to Interview';
      intBtn.addEventListener('mousedown', stop);
      intBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        intBtn.disabled = true;
        this.changeStatus(row, 'interview', () => { intBtn.disabled = false; }, () => { intBtn.disabled = false; });
      });
      wrap.appendChild(intBtn);
    }

    if (row?.status === 'email_draft') {
      const emailBtn = document.createElement('button');
      emailBtn.type = 'button';
      emailBtn.className = 'grid-action-btn';
      emailBtn.textContent = row?.gmailDraftId ? 'Gmail draft' : 'Review email';
      emailBtn.addEventListener('mousedown', stop);
      emailBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.openEmail(row);
      });
      wrap.appendChild(emailBtn);
    }

    const jobAction = this.getJobAction(row);
    if (jobAction) {
      const openBtn = document.createElement('button');
      openBtn.type = 'button';
      openBtn.className = 'grid-action-btn';
      openBtn.textContent = jobAction.label;
      openBtn.title = jobAction.label === '↗ Apply page' ? 'Open the employer application page' : 'Open the original job listing';
      openBtn.addEventListener('mousedown', stop);
      openBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        window.open(jobAction.url, '_blank', 'noopener,noreferrer');
      });
      wrap.appendChild(openBtn);
    }
    return wrap;
  }

  changeStatus(row: any, nextStatus: Application['status'], onDone?: () => void, onError?: () => void) {
    if (!row?._id) { onError?.(); return; }
    this.appSvc.update(row._id, { status: nextStatus }).subscribe({
      next: updated => {
        this.apps.update(items => items.map(item =>
          item._id === row._id ? { ...item, ...updated, job: updated.job || item.job } : item
        ));
        this.toast.show(`Status updated to ${nextStatus.replaceAll('_', ' ')}`);
        onDone?.();
      },
      error: (err) => {
        this.toast.show(err.error?.error || 'Could not update status');
        onError?.();
      }
    });
  }

  private dateKey(value?: string): string {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    const pad = (part: number) => String(part).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  }

  formatDate(d?: string): string {
    if (!d || Number.isNaN(new Date(d).getTime())) return 'Date unavailable';
    return new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
  }
}
