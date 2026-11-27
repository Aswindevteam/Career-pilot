import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApplicationService } from '../../core/services/application';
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
  apps = signal<Application[]>([]);
  loading = signal(true);
  status = signal('all');
  portal = signal('all');
  search = signal('');
  selectedDescription = signal<{ title: string; description: string } | null>(null);
  readonly pageSizeSelector = [10, 20, 50, 100];

  readonly columnDefs: ColDef[] = [
    { headerName: 'Job', field: 'jobTitle', minWidth: 260, flex: 2, tooltip: p => p.data?.jobDescription || '' },
    { headerName: 'Description', field: 'jobDescription', minWidth: 280, flex: 2, tooltip: p => p.value || '', cellClass: 'grid-description', onCellClicked: p => this.openDescription(p.data) },
    { headerName: 'Company', field: 'company', minWidth: 170, flex: 1 },
    { headerName: 'Portal', field: 'portal', width: 105 },
    { headerName: 'Status', field: 'status', width: 140, filter: true, cellRenderer: (p: any) => `<span class=\"grid-status status-${String(p.value || '').replace(/[^a-z_]/g, '')}\">${String(p.value || '').replaceAll('_', ' ')}</span>` },
    { headerName: 'Match', field: 'matchScore', width: 95, cellRenderer: (p: any) => `<span class=\"grid-match\">${p.value || 0}%</span>` },
    { headerName: 'Date', field: 'date', width: 135 },
    { headerName: 'Skip reason', field: 'skipReason', minWidth: 150, flex: 1 },
    { headerName: 'Missing skills', field: 'missingSkills', minWidth: 170, flex: 1, tooltip: p => p.value || '' }
  ];

  readonly defaultColDef: ColDef = { sortable: true, resizable: true, filter: true, floatingFilter: true };
  readonly rows = computed(() => {
    const status = this.status();
    const portal = this.portal();
    const search = this.search().toLowerCase().trim();
    const matches = (a: Application) => status === 'all' || (status === 'applied' ? a.status === 'applied' : a.status === status);
    const portalMatches = (a: Application) => portal === 'all' || a.portal === portal;
    const textMatches = (a: Application) => !search || `${a.job?.title || ''} ${a.job?.company || ''} ${a.portal || ''}`.toLowerCase().includes(search);
    return this.apps().filter(a => matches(a) && portalMatches(a) && textMatches(a)).map(a => ({
      ...a,
      jobTitle: a.job?.title || 'Job',
      company: a.job?.company || '',
      jobDescription: a.job?.description || '',
      jobUrl: (a as any).externalApplyUrl || a.job?.url || '',
      date: this.formatDate(a.appliedAt || a.skippedAt || a.createdAt),
      skipReason: a.status === 'skipped' ? ((a as any).skipReason || 'filtered') : '—',
      missingSkills: ((a as any).missingSkills || []).join(', ') || '—'
    }));
  });

  ngOnInit() {
    this.appSvc.getAll().subscribe({ next: a => { this.apps.set(a); this.loading.set(false); }, error: () => this.loading.set(false) });
  }

  openDescription(row: any) {
    const description = String(row?.jobDescription || '').trim();
    if (description) this.selectedDescription.set({ title: row.jobTitle || 'Job description', description });
  }

  closeDescription() { this.selectedDescription.set(null); }

  openJob(row: any) {
    const url = String(row?.jobUrl || '').trim();
    if (url) window.open(url, '_blank', 'noopener,noreferrer');
  }

  formatDate(d?: string): string {
    if (!d || Number.isNaN(new Date(d).getTime())) return 'Date unavailable';
    return new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
  }
}
