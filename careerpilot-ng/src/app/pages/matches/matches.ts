import { Component, OnInit, computed, signal, inject } from '@angular/core';
import { JobService } from '../../core/services/job';
import { ToastService } from '../../core/services/toast';
import { Job } from '../../core/models';

@Component({
  selector: 'app-matches',
  standalone: true,
  templateUrl: './matches.html'
})
export class MatchesComponent implements OnInit {
  private jobSvc = inject(JobService);
  toast = inject(ToastService);
  jobs  = signal<Job[]>([]);
  loading = signal(false);
  page = signal(1);
  pageSize = signal(10);
  readonly pageSizeOptions = [10, 20, 50];
  readonly totalPages = computed(() => Math.max(1, Math.ceil(this.jobs().length / this.pageSize())));
  readonly pageEnd = computed(() => Math.min(this.page() * this.pageSize(), this.jobs().length));
  readonly pagedJobs = computed(() => {
    const start = (this.page() - 1) * this.pageSize();
    return this.jobs().slice(start, start + this.pageSize());
  });

  ngOnInit() { this.load(); }

  load() {
    this.loading.set(true);
    this.jobSvc.getAll().subscribe({
      next: j => { this.jobs.set(j); this.page.set(1); this.loading.set(false); this.toast.show(j.length + ' matches loaded'); },
      error: () => { this.loading.set(false); this.toast.show('Failed to load matches — is the backend running?'); }
    });
  }

  setPageSize(size: number) { this.pageSize.set(Number(size)); this.page.set(1); }
  previousPage() { if (this.page() > 1) this.page.update(p => p - 1); }
  nextPage() { if (this.page() < this.totalPages()) this.page.update(p => p + 1); }

  logoColor(co?: string): string {
    const colors = ['#a67f48','#536f9a','#c66f62','#7564c7','#7b6fd4','#d9a94c'];
    let h = 0; for (const c of (co || '')) h = ((h << 5) - h + c.charCodeAt(0)) | 0;
    return colors[Math.abs(h) % colors.length];
  }
}
