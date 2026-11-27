import { Injectable } from '@angular/core';
import { ApiService } from './api';
import { Application, SkipAnalytics } from '../models';

@Injectable({ providedIn: 'root' })
export class ApplicationService {
  constructor(private api: ApiService) {}
  getAll() { return this.api.get<Application[]>('/applications'); }
  getAnalytics() { return this.api.get<SkipAnalytics>('/applications/analytics'); }
  update(id: string, body: Partial<Application>) { return this.api.patch<Application>(`/applications/${id}`, body); }
}
