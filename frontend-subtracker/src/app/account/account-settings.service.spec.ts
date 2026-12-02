import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../environments/environment';
import { AccountSettingsService } from './account-settings.service';

const SETTINGS_URL = `${environment.apiUrl}/account/settings`;

function setUp() {
  TestBed.configureTestingModule({
    providers: [provideHttpClient(), provideHttpClientTesting()],
  });
  return {
    service: TestBed.inject(AccountSettingsService),
    httpTesting: TestBed.inject(HttpTestingController),
  };
}

// The oracle is the API contract (backend users/controllers/account-settings.controller.ts and
// dtos/update-account-settings.dto.ts): GET and PUT /account/settings with the whole object.
describe('AccountSettingsService', () => {
  afterEach(() => {
    try {
      TestBed.inject(HttpTestingController).verify();
    } finally {
      TestBed.resetTestingModule();
    }
  });

  it('reads the settings with GET /account/settings', async () => {
    const { service, httpTesting } = setUp();

    const answer = firstValueFrom(service.get());
    httpTesting.expectOne({ method: 'GET', url: SETTINGS_URL }).flush({ alertSummaryEmails: true });

    expect(await answer).toStrictEqual({ alertSummaryEmails: true });
  });

  it('saves the whole object with PUT /account/settings and answers with the stored settings', async () => {
    const { service, httpTesting } = setUp();

    const answer = firstValueFrom(service.update({ alertSummaryEmails: false }));
    const request = httpTesting.expectOne({ method: 'PUT', url: SETTINGS_URL });
    expect(request.request.body).toStrictEqual({ alertSummaryEmails: false });
    request.flush({ alertSummaryEmails: false });

    expect(await answer).toStrictEqual({ alertSummaryEmails: false });
  });
});
