import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import { environment } from '../../environments/environment';

// The API contract of GET /account/password (backend-subtracker/src/auth/account-password.types.ts).
export interface AccountPassword {
  hasPassword: boolean;
  // Whether a change in this session takes the current password.
  currentPasswordRequired: boolean;
}

// The API contract of PUT /account/password (backend-subtracker/src/auth/dtos/set-password.dto.ts).
export interface SetPasswordRequest {
  newPassword: string;
  // Absent when the form does not ask for it.
  currentPassword?: string;
}

// Outside /auth/, so sessionExpiredInterceptor handles a 401.
@Injectable({ providedIn: 'root' })
export class AccountPasswordService {
  private readonly http = inject(HttpClient);
  private readonly url = `${environment.apiUrl}/account/password`;

  get(): Observable<AccountPassword> {
    return this.http.get<AccountPassword>(this.url);
  }

  // Signs out every other session of the account.
  set(request: SetPasswordRequest): Observable<void> {
    return this.http.put<void>(this.url, request);
  }
}
