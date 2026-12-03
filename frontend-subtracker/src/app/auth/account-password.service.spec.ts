import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../environments/environment';
import { AccountPasswordService } from './account-password.service';

const PASSWORD_URL = `${environment.apiUrl}/account/password`;

function setUp() {
  TestBed.configureTestingModule({
    providers: [provideHttpClient(), provideHttpClientTesting()],
  });
  return {
    service: TestBed.inject(AccountPasswordService),
    httpTesting: TestBed.inject(HttpTestingController),
  };
}

// The oracle is the API contract (backend auth/controllers/account-password.controller.ts and
// dtos/set-password.dto.ts).
describe('AccountPasswordService', () => {
  afterEach(() => {
    try {
      TestBed.inject(HttpTestingController).verify();
    } finally {
      TestBed.resetTestingModule();
    }
  });

  it('reads the state with GET /account/password', async () => {
    const { service, httpTesting } = setUp();

    const answer = firstValueFrom(service.get());
    httpTesting
      .expectOne({ method: 'GET', url: PASSWORD_URL })
      .flush({ hasPassword: true, currentPasswordRequired: false });

    expect(await answer).toStrictEqual({ hasPassword: true, currentPasswordRequired: false });
  });

  it.each([
    { newPassword: 'nowe-dobre-haslo' },
    { newPassword: 'nowe-dobre-haslo', currentPassword: 'stare' },
  ])('saves %j with PUT /account/password', async (request) => {
    const { service, httpTesting } = setUp();

    const answer = firstValueFrom(service.set(request));
    const sent = httpTesting.expectOne({ method: 'PUT', url: PASSWORD_URL });
    expect(sent.request.body).toStrictEqual(request);
    sent.flush(null, { status: 204, statusText: 'No Content' });

    await answer;
  });
});
