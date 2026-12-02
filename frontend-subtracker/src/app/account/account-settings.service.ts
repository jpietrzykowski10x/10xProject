import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import { environment } from '../../environments/environment';
import type { AccountSettings } from './account-settings.types';

// credentialsInterceptor attaches the session cookie to every call under environment.apiUrl.
@Injectable({ providedIn: 'root' })
export class AccountSettingsService {
  private readonly http = inject(HttpClient);
  private readonly apiUrl = environment.apiUrl;

  // The preferences of the signed-in account.
  get(): Observable<AccountSettings> {
    return this.http.get<AccountSettings>(`${this.apiUrl}/account/settings`);
  }

  // Saves the whole object; answers with the settings as stored.
  update(settings: AccountSettings): Observable<AccountSettings> {
    return this.http.put<AccountSettings>(`${this.apiUrl}/account/settings`, settings);
  }
}
