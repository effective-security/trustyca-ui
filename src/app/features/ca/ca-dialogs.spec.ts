import { ApplicationRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from '../../app.routes';
import { CA_SERVICE, CIS_SERVICE } from '../../core/api/tokens';
import {
  certificate,
  clearStorage,
  createTestApi,
  signIn,
  TestApi,
  upstreamIssuer,
} from '../../testing/test-api';

/**
 * The CA and CIS services exist on the lazy CA routes only
 * (`provideCaApi()`), while MatDialog creates a dialog from the root
 * injector unless it is given another. The other specs provide the fakes
 * at the root, where every dialog finds them; here they are provided on a
 * route, as in the application, so a dialog opened without the injector
 * of its page fails as it would there.
 */
describe('Dialogs of the CA pages', () => {
  let api: TestApi;

  beforeEach(() => {
    clearStorage();
    api = createTestApi();
    api.ca.certificates = [certificate({ ID: 'c5' })];
    // an upstream CA, whose CRL is imported
    api.ca.issuers = [...api.ca.issuers, upstreamIssuer()];
    const root = api.providers.filter(
      (p) => !('provide' in p && (p.provide === CA_SERVICE || p.provide === CIS_SERVICE)),
    );
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          {
            path: '',
            providers: [
              { provide: CA_SERVICE, useValue: api.ca },
              { provide: CIS_SERVICE, useValue: api.cis },
            ],
            children: routes,
          },
        ]),
        ...root,
      ],
    });
    signIn(api.user);
  });

  afterEach(() => clearStorage());

  const flush = async (harness: RouterTestingHarness) => {
    await harness.fixture.whenStable();
    await new Promise((resolve) => setTimeout(resolve));
    harness.detectChanges();
    TestBed.inject(ApplicationRef).tick();
  };
  const open = async (path: string) => {
    const harness = await RouterTestingHarness.create(path);
    await flush(harness);
    return harness;
  };
  const page = (harness: RouterTestingHarness) => harness.fixture.nativeElement as HTMLElement;

  it('has no CA service outside the CA routes, as in the application', () => {
    expect(TestBed.inject(CA_SERVICE, null)).toBeNull();
    expect(TestBed.inject(CIS_SERVICE, null)).toBeNull();
  });

  // the page, the control that opens the dialog, and the dialog
  const dialogs = [
    ['/certificates/c5', '.revoke-button', 'app-revoke-dialog'],
    ['/issuers/i3/chain', '.activate-button', 'app-activate-issuer-dialog'],
    ['/issuers/u1', '.import-crl-button', 'app-import-crl-dialog'],
    ['/roots', '.register-button', 'app-register-root-dialog'],
    ['/profiles/catalog', '.adopt-button', 'app-adopt-profile-dialog'],
  ] as const;

  for (const [path, opener, selector] of dialogs) {
    it(`opens ${selector} with the services of its page`, async () => {
      const h = await open(path);
      const button = page(h).querySelector<HTMLElement>(opener);
      expect(button).not.toBeNull();
      button?.click();
      await flush(h);
      expect(document.querySelector(selector)).not.toBeNull();
    });
  }
});
