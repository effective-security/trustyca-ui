import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { ApplicationRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatSelectHarness } from '@angular/material/select/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { RpcError } from '@protobuf-ts/runtime-rpc';
import { Role_Enum } from 'src/services/trustyca/protogen/orgs';
import {
  AuthorityType_Enum,
  CeremonyStatus_Enum,
  CeremonyType_Enum,
  IssuerStatus_Enum,
} from 'src/services/trustyca/protogen/pkix';
import { CaUnavailableError } from 'src/services/trustyca/rpc/errors';
import { routes } from '../../app.routes';
import {
  callerScope,
  ceremony,
  CERT_PEM,
  clearStorage,
  createTestApi,
  CSR_PEM,
  OWNER_METHODS,
  REQUEST_SHA256,
  ROOT_PEM,
  SECURITY_METHODS,
  SIGNED_SHA256,
  signIn,
  signInAsSecond,
  TestApi,
  USER_TWO,
  VIEWER_METHODS,
} from '../../testing/test-api';

describe('Ceremonies', () => {
  let api: TestApi;

  beforeEach(() => {
    clearStorage();
    api = createTestApi();
    TestBed.configureTestingModule({ providers: [provideRouter(routes), ...api.providers] });
    signIn(api.user);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    clearStorage();
  });

  /** Lets the fakes answer and renders the page and the overlays */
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
  /** Another page in the same test: a test has one harness */
  const go = async (harness: RouterTestingHarness, path: string) => {
    await harness.navigateByUrl(path);
    await flush(harness);
  };
  const url = () => TestBed.inject(Router).url;
  const pemText = (root: ParentNode, selector: string) =>
    root.querySelector(`${selector} .pem-text`)?.textContent;
  const page = (harness: RouterTestingHarness) => harness.fixture.nativeElement as HTMLElement;
  const texts = (root: ParentNode | null | undefined, selector: string) =>
    Array.from(root?.querySelectorAll(selector) ?? []).map((e) => e.textContent?.trim());
  const text = (root: ParentNode | null | undefined, selector: string) =>
    root?.querySelector(selector)?.textContent?.replace(/\s+/g, ' ').trim();
  const setValue = (input: Element | null | undefined, value: string) => {
    if (input instanceof HTMLInputElement || input instanceof HTMLTextAreaElement) {
      input.value = value;
      input.dispatchEvent(new Event('input'));
    }
  };
  const submit = (form: Element | null | undefined) => form?.dispatchEvent(new Event('submit'));
  const click = (root: ParentNode | null | undefined, selector: string) =>
    root?.querySelector<HTMLElement>(selector)?.click();
  const select = async (harness: RouterTestingHarness, selector: string, option: string) => {
    const loader = TestbedHarnessEnvironment.loader(harness.fixture);
    const field = await loader.getHarness(MatSelectHarness.with({ selector }));
    await field.open();
    await field.clickOptions({ text: new RegExp('^' + option) });
    await flush(harness);
  };
  /** The second person of a dual control: the requests that follow are theirs */
  const asSecondPerson = () => {
    api.ca.caller = { id: USER_TWO.id, email: USER_TWO.email };
    signInAsSecond(api.user);
  };
  /** A ceremony for the key of an issuing CA without a parent here, asked by the signed-in user */
  const requestKey = (label = 'issuing-2') =>
    api.ca.createCeremony({
      IssuerKey: {
        Label: label,
        Type: AuthorityType_Enum.Issuing,
        Subject: { CommonName: 'Acme Issuing CA 2' },
        KeySpec: { Algo: 'ECDSA', Size: 256 },
        KeyProvider: 'kms-issuing',
      },
    });

  describe('list', () => {
    it('lists the ceremonies of the org with their status and approvals', async () => {
      api.ca.ceremonies = [
        ceremony(),
        ceremony({
          ID: 'cm2',
          ProjectID: 'p1',
          Type: CeremonyType_Enum.PolicyChange,
          Status: CeremonyStatus_Enum.Executed,
          Label: 'policy',
          Required: 1,
        }),
      ];
      const h = await open('/ceremonies');
      const el = page(h);
      expect(api.ca.listCeremonies).toHaveBeenCalledWith({
        ProjectID: '',
        Status: CeremonyStatus_Enum.Unknown,
        Type: CeremonyType_Enum.Unknown,
        Limit: 25,
        Cursor: 'initial',
      });
      expect(texts(el, 'th')).toEqual([
        'Ceremony',
        'Type',
        'Status',
        'Approvals',
        'Scope',
        'Requested by',
        'Waits',
      ]);
      expect(texts(el, 'td.primary')).toEqual([
        'issuing-2Makes the key of a new issuer',
        'policyChanges the approval policy',
      ]);
      expect(texts(el, 'app-status-chip')).toEqual(['Pending', 'Executed']);
      expect(texts(el, '.row-mono')).toEqual(['1 of 2', '1 of 1']);
      const rows = Array.from(el.querySelectorAll('tbody tr'));
      // a ceremony that waits says for how long, one that ended does not
      expect(rows[0].textContent).toContain('expires in');
      expect(rows[1].textContent).not.toContain('expires in');
    });

    it('filters by status and type and follows the project selection', async () => {
      api.ca.ceremonies = [
        ceremony(),
        ceremony({ ID: 'cm2', Type: CeremonyType_Enum.IssuerActivation, Label: 'external' }),
        ceremony({
          ID: 'cm3',
          ProjectID: 'p1',
          Status: CeremonyStatus_Enum.Approved,
          Label: 'pay',
        }),
      ];
      const h = await open('/ceremonies');
      const el = page(h);
      await select(h, '.status-filter', 'Pending');
      expect(api.ca.listCeremonies).toHaveBeenLastCalledWith(
        expect.objectContaining({ Status: CeremonyStatus_Enum.Pending, Cursor: 'initial' }),
      );
      expect(texts(el, 'td.primary').length).toBe(2);
      await select(h, '.type-filter', 'Issuer Activation');
      expect(api.ca.listCeremonies).toHaveBeenLastCalledWith(
        expect.objectContaining({
          Status: CeremonyStatus_Enum.Pending,
          Type: CeremonyType_Enum.IssuerActivation,
        }),
      );
      expect(texts(el, 'td.primary')).toEqual([
        'externalActivates an issuer with its signed certificate',
      ]);
      click(el, '.clear-filters');
      await flush(h);
      expect(texts(el, 'td.primary').length).toBe(3);

      api.user.setProjectId('p1');
      await flush(h);
      expect(api.ca.listCeremonies).toHaveBeenLastCalledWith(
        expect.objectContaining({ ProjectID: 'p1' }),
      );
      expect(texts(el, 'td.primary')).toEqual(['payMakes the key of a new issuer']);
    });

    it('opens a ceremony with its project in the link', async () => {
      api.ca.ceremonies = [ceremony({ ID: 'cm3', ProjectID: 'p1' })];
      const h = await open('/ceremonies');
      click(page(h), 'tbody tr');
      await flush(h);
      expect(url()).toBe('/ceremonies/cm3?project=p1');
      expect(api.ca.getCeremony).toHaveBeenCalledWith({ ID: 'cm3', ProjectID: 'p1' });
    });

    it('says when there is none and when the CA does not answer', async () => {
      const h = await open('/ceremonies');
      const el = page(h);
      expect(el.textContent).toContain('No ceremonies yet');

      api.ca.listCeremonies.mockRejectedValueOnce(
        new CaUnavailableError(new RpcError('CA is not available', 'UNAVAILABLE')),
      );
      await select(h, '.status-filter', 'Pending');
      expect(el.querySelector('app-ca-unavailable')).not.toBeNull();
    });
  });

  describe('review', () => {
    it('shows what runs, the digest and the approvals of a ceremony that waits', async () => {
      api.ca.policy.Approvals = 2;
      const c = await requestKey();
      const h = await open(`/ceremonies/${c.ID}`);
      const el = page(h);
      expect(api.ca.getCeremony).toHaveBeenCalledWith({ ID: c.ID, ProjectID: '' });
      expect(text(el, 'h1')).toBe('issuing-2');
      expect(text(el, '.eyebrow')).toBe('Issuer Key ceremony');
      expect(texts(el, '.issuer-chips app-status-chip')).toEqual(['Pending']);
      expect(text(el, '.approvals-tag')).toBe('1 of 2 approvals');
      expect(text(el, '.ceremony-note')).toContain('Waiting for 1 more approval.');
      expect(texts(el, '.preview-list dt')).toEqual([
        'Subject',
        'Basic constraints',
        'Key',
        'Key provider',
      ]);
      expect(texts(el, '.preview-list dd')).toEqual([
        'CN=Acme Issuing CA 2',
        'CA',
        'ECDSA 256',
        'kms-issuing',
      ]);
      // the digest in groups, as two people read it to each other
      expect(text(el, '.ceremony-digest')).toBe(c.Digest.match(/.{4}/g)?.join(' '));
      expect(texts(el, '.approval-who')).toEqual(['user1@trustyca.io']);
      expect(text(el, '.request-text')).toContain('"Label": "issuing-2"');
      // the requester approved by asking, and nothing runs before the second approval
      expect(el.querySelector('.approve-button')).toBeNull();
      expect(el.querySelector('.reject-button')).toBeNull();
      expect(el.querySelector('.execute-button')).toBeNull();
      expect(el.querySelector('.cancel-button')).not.toBeNull();
    });

    it('takes the approval of a second person with the digest they were shown', async () => {
      api.ca.policy.Approvals = 2;
      const c = await requestKey();
      asSecondPerson();
      const h = await open(`/ceremonies/${c.ID}`);
      const el = page(h);
      click(el, '.approve-button');
      await flush(h);
      const dialog = document.querySelector('app-decision-dialog');
      expect(dialog?.textContent).toContain('Approve issuing-2');
      expect(text(dialog, '.decision-digest')).toBe(c.Digest.match(/.{4}/g)?.join(' '));
      setValue(dialog?.querySelector('.decision-comment'), ' compared by phone ');
      submit(dialog?.querySelector('form'));
      await flush(h);
      expect(api.ca.approveCeremony).toHaveBeenCalledWith({
        ID: c.ID,
        ProjectID: '',
        Comment: 'compared by phone',
        Digest: c.Digest,
      });
      expect(document.querySelector('app-decision-dialog')).toBeNull();
      expect(texts(el, '.issuer-chips app-status-chip')).toEqual(['Approved']);
      expect(text(el, '.approvals-tag')).toBe('2 of 2 approvals');
      expect(texts(el, '.approval-who')).toEqual(['user1@trustyca.io', 'user2@trustyca.io']);
      expect(text(el, '.approval-comment')).toBe('compared by phone');
      expect(el.querySelector('.approve-button')).toBeNull();
      expect(el.querySelector('.execute-button')).not.toBeNull();
    });

    it('names the Active issuer that the key of a Pending issuer renews', async () => {
      api.ca.policy.Approvals = 2;
      const c = await requestKey('issuing');
      expect(c.Preview).toMatchObject({ ReplaceID: '', ActiveID: 'i1' });
      asSecondPerson();
      const h = await open(`/ceremonies/${c.ID}`);
      const el = page(h);
      const wording = () => {
        // the issuer and its digest are the ones of the request, never called current
        expect(texts(el, '.preview-list dt')).toEqual(
          expect.arrayContaining([
            'Active issuer when requested',
            'Its certificate SHA-256 when requested',
          ]),
        );
        expect(texts(el, '.preview-list dd')).toContain('i1');
        expect(el.querySelector('.renews a')?.getAttribute('href')).toBe('/issuers/i1');
        expect(text(el, '.renews p')).toContain('when the ceremony was requested');
        expect(text(el, '.renews p')).toContain('It may have changed since');
        expect(text(el, '.renews p')).toContain('The ceremony replaces nothing');
        expect(el.textContent).not.toContain('Current certificate');
        expect(el.textContent).not.toContain('has an Active issuer');
      };
      wording();
      // nothing is replaced, so the state of that issuer blocks no approval
      await api.ca.updateIssuer({ ID: 'i1', Status: IssuerStatus_Enum.Archived });
      await h.navigateByUrl(`/ceremonies/${c.ID}`);
      await flush(h);
      wording();
      click(el, '.approve-button');
      await flush(h);
      expect(document.querySelector('app-decision-dialog')).not.toBeNull();
    });

    it('reads the issuer to replace again before an approval', async () => {
      api.ca.policy.Approvals = 2;
      const c = await requestKey();
      c.Preview = { ...c.Preview!, ReplaceID: 'i1' };
      asSecondPerson();
      const h = await open(`/ceremonies/${c.ID}`);
      const el = page(h);
      expect(el.querySelector('.approve-button')).not.toBeNull();
      // another ceremony archives the issuer while the page is open
      await api.ca.updateIssuer({ ID: 'i1', Status: IssuerStatus_Enum.Archived });
      click(el, '.approve-button');
      await flush(h);
      expect(document.querySelector('app-decision-dialog')).toBeNull();
      expect(el.textContent).toContain('no longer Active');
      expect(el.querySelector('.approve-button')).toBeNull();
      expect(api.ca.approveCeremony).not.toHaveBeenCalled();
    });

    it('keeps the refusal of an approval in the dialog', async () => {
      api.ca.policy.Approvals = 2;
      const c = await requestKey();
      signInAsSecond(api.user);
      const h = await open(`/ceremonies/${c.ID}`);
      api.ca.approveCeremony.mockRejectedValueOnce(
        new RpcError(
          'the caller has already decided about the ceremony: a person counts once',
          'ALREADY_EXISTS',
        ),
      );
      click(page(h), '.approve-button');
      await flush(h);
      const dialog = document.querySelector('app-decision-dialog');
      submit(dialog?.querySelector('form'));
      await flush(h);
      expect(dialog?.querySelector('app-request-error')?.textContent).toContain(
        'a person counts once',
      );
      expect(document.querySelector('app-decision-dialog')).not.toBeNull();
      expect(api.ca.getCeremony).toHaveBeenCalledTimes(1);
      click(dialog, 'button[mat-dialog-close]');
      await flush(h);
      expect(texts(page(h), '.issuer-chips app-status-chip')).toEqual(['Pending']);
      // someone else may have moved it: the page reads it again
      expect(api.ca.getCeremony).toHaveBeenCalledTimes(2);
    });

    it('does not let who asked reject: a person decides once', async () => {
      api.ca.policy.Approvals = 2;
      const c = await requestKey();
      await expect(api.ca.rejectCeremony({ ID: c.ID })).rejects.toThrow('a person counts once');
      expect(api.ca.ceremonies[0].Status).toBe(CeremonyStatus_Enum.Pending);
      const h = await open(`/ceremonies/${c.ID}`);
      expect(page(h).querySelector('.reject-button')).toBeNull();
      expect(page(h).querySelector('.cancel-button')).not.toBeNull();
    });

    it('offers nothing once the ceremony expired under an open page', async () => {
      api.ca.policy.Approvals = 2;
      const c = await requestKey();
      asSecondPerson();
      const h = await open(`/ceremonies/${c.ID}`);
      const el = page(h);
      expect(el.querySelector('.approve-button')).not.toBeNull();
      // the page stayed open past the time of the ceremony
      const later = Date.parse(c.ExpiresAt) + 1000;
      vi.spyOn(Date, 'now').mockReturnValue(later);
      click(el, '.approve-button');
      await flush(h);
      expect(document.querySelector('app-decision-dialog')).toBeNull();
      expect(api.ca.approveCeremony).not.toHaveBeenCalled();
      expect(document.body.textContent).toContain('Ceremony issuing-2 has expired');
      expect(api.ca.getCeremony).toHaveBeenCalledTimes(2);
    });

    it('leaves the execution of a policy change to an Owner', async () => {
      const c = await api.ca.createCeremony({ PolicyChange: { Approvals: 2 } });
      expect(c.Status).toBe(CeremonyStatus_Enum.Approved);
      // an Admin executes the others; the change of the policy runs as who executes it
      api.auth.scope = callerScope(
        Role_Enum.Admin,
        OWNER_METHODS.filter((m) => m !== '/pb.CA/SetPolicy'),
      );
      api.ca.callerIsOwner = false;
      const h = await open(`/ceremonies/${c.ID}`);
      const el = page(h);
      expect(text(el, '.ceremony-note')).toContain('Approved. An Owner executes it;');
      expect(el.querySelector('.execute-button')).toBeNull();
      expect(el.querySelector('.cancel-button')).not.toBeNull();
      // the server would refuse it, and leave the ceremony to the Owner
      await expect(api.ca.executeCeremony({ ID: c.ID })).rejects.toThrow('no access');
      expect(api.ca.ceremonies[0].Status).toBe(CeremonyStatus_Enum.Approved);
    });

    it('lets an Owner execute a policy change', async () => {
      const c = await api.ca.createCeremony({ PolicyChange: { Approvals: 2 } });
      const h = await open(`/ceremonies/${c.ID}`);
      const el = page(h);
      expect(text(el, '.ceremony-note')).toContain('An Owner executes it');
      click(el, '.execute-button');
      await flush(h);
      click(document.querySelector('app-confirm-dialog'), '.confirm-button');
      await flush(h);
      expect(texts(el, '.issuer-chips app-status-chip')).toEqual(['Executed']);
      expect(api.ca.policy.Approvals).toBe(2);
    });

    it('says before an activation that the CRLs of the upstream CAs are brought as files', async () => {
      const c = await api.ca.createCeremony({
        IssuerActivation: { ID: 'i3', Certificate: CERT_PEM, Root: ROOT_PEM },
      });
      const h = await open(`/ceremonies/${c.ID}`);
      click(page(h), '.execute-button');
      await flush(h);
      const dialog = document.querySelector('app-confirm-dialog');
      expect(dialog?.textContent).toContain('registered as upstream CAs of the organization');
      expect(dialog?.textContent).toContain(
        'Their CRLs are not fetched: bring each one as a file and import it',
      );
      expect(dialog?.textContent).not.toContain('their CRLs are imported');
    });

    it('ends a ceremony with a rejection and its reason', async () => {
      api.ca.policy.Approvals = 2;
      const c = await requestKey();
      asSecondPerson();
      const h = await open(`/ceremonies/${c.ID}`);
      const el = page(h);
      click(el, '.reject-button');
      await flush(h);
      const dialog = document.querySelector('app-decision-dialog');
      expect(dialog?.textContent).toContain('A rejection ends the ceremony');
      expect(dialog?.querySelector('.decision-digest')).toBeNull();
      setValue(dialog?.querySelector('.decision-comment'), 'wrong key provider');
      submit(dialog?.querySelector('form'));
      await flush(h);
      expect(api.ca.rejectCeremony).toHaveBeenCalledWith({
        ID: c.ID,
        ProjectID: '',
        Comment: 'wrong key provider',
      });
      expect(texts(el, '.issuer-chips app-status-chip')).toEqual(['Rejected']);
      expect(text(el, '.ceremony-note')).toContain('The ceremony is Rejected: it runs nothing.');
      expect(texts(el, '.approval app-status-chip')).toEqual(['Approved', 'Rejected']);
      for (const button of [
        '.approve-button',
        '.reject-button',
        '.execute-button',
        '.cancel-button',
      ]) {
        expect(el.querySelector(button)).toBeNull();
      }
    });

    it('executes an approved ceremony after a confirmation and points to the issuer', async () => {
      const c = await requestKey();
      expect(c.Status).toBe(CeremonyStatus_Enum.Approved);
      const h = await open(`/ceremonies/${c.ID}`);
      const el = page(h);
      expect(text(el, '.ceremony-note')).toContain('nothing has run yet');
      click(el, '.execute-button');
      await flush(h);
      let dialog = document.querySelector('app-confirm-dialog');
      expect(dialog?.textContent).toContain('Execute issuing-2?');
      expect(dialog?.textContent).toContain('A key is made in the key provider');
      expect(dialog?.querySelector('input')).toBeNull();
      click(dialog, 'button[mat-dialog-close]');
      await flush(h);
      expect(api.ca.executeCeremony).not.toHaveBeenCalled();

      click(el, '.execute-button');
      await flush(h);
      dialog = document.querySelector('app-confirm-dialog');
      click(dialog, '.confirm-button');
      await flush(h);
      expect(api.ca.executeCeremony).toHaveBeenCalledWith({ ID: c.ID, ProjectID: '' });
      expect(texts(el, '.issuer-chips app-status-chip')).toEqual(['Executed']);
      expect(text(el, '.ceremony-note')).toContain('Executed by user1@trustyca.io');
      const made = api.ca.issuers.find((i) => i.Label === 'issuing-2');
      expect(made?.Status).toBe(IssuerStatus_Enum.Pending);
      expect(el.querySelector('.result-link')?.getAttribute('href')).toBe(`/issuers/${made?.ID}`);
      // the issuer has its key and no certificate: the request goes to the signing tier
      expect(el.textContent).toContain('waits for its certificate');
      expect(el.querySelector('.execute-button')).toBeNull();
      expect(el.querySelector('.cancel-button')).toBeNull();
    });

    it('shows a failed execution and runs it again', async () => {
      const c = await requestKey('issuing');
      // A second requester registered a Pending key before execution.
      await api.ca.registerIssuer({ Label: 'issuing', Type: AuthorityType_Enum.Issuing });
      const h = await open(`/ceremonies/${c.ID}`);
      const el = page(h);
      click(el, '.execute-button');
      await flush(h);
      click(document.querySelector('app-confirm-dialog'), '.confirm-button');
      await flush(h);
      // the label is taken: the server refuses, and the ceremony stays to run again
      expect(el.querySelector('app-request-error')?.textContent).toContain(
        'issuer label is already registered',
      );
      expect(texts(el, '.issuer-chips app-status-chip')).toEqual(['Failed']);
      expect(text(el, '.ceremony-note')).toContain(
        'The execution failed: issuer label is already registered.',
      );
      expect(text(el, '.execute-button')).toBe('Execute again');

      api.ca.issuers = api.ca.issuers.filter(
        (i) => i.Label !== 'issuing' || i.Status !== IssuerStatus_Enum.Pending,
      );
      click(el, '.execute-button');
      await flush(h);
      click(document.querySelector('app-confirm-dialog'), '.confirm-button');
      await flush(h);
      expect(texts(el, '.issuer-chips app-status-chip')).toEqual(['Executed']);
      expect(el.querySelector('app-request-error')?.textContent?.trim()).toBe('');
    });

    it('asks for the label before it destroys a key', async () => {
      const c = await api.ca.createCeremony({
        IssuerDestruction: { ID: 'i4', Status: IssuerStatus_Enum.Destroyed },
      });
      const h = await open(`/ceremonies/${c.ID}`);
      const el = page(h);
      expect(text(el, 'h1')).toBe('legacy');
      // an approver reads it too, before the execution
      expect(el.textContent).toContain('Destroyed, unless its key provider removes no keys');
      click(el, '.execute-button');
      await flush(h);
      const dialog = document.querySelector('app-confirm-dialog');
      expect(dialog?.textContent).toContain('The private key of the issuer is destroyed');
      expect(dialog?.textContent).toContain('A key provider that removes no keys keeps it');
      const confirm = dialog?.querySelector<HTMLButtonElement>('.confirm-button');
      expect(confirm?.disabled).toBe(true);
      setValue(dialog?.querySelector('input'), 'legacy');
      await flush(h);
      expect(confirm?.disabled).toBe(false);
      confirm?.click();
      await flush(h);
      expect(api.ca.issuers.find((i) => i.ID === 'i4')?.Status).toBe(IssuerStatus_Enum.Destroyed);
      expect(el.querySelector('.result-link')?.getAttribute('href')).toBe('/issuers/i4');
    });

    it('says that the key is left, to who approves and to who executes', async () => {
      api.ca.issuers = api.ca.issuers.map((i) =>
        i.ID === 'i4' ? { ...i, KeyProvider: 'kms-issuing' } : i,
      );
      const c = await api.ca.createCeremony({
        IssuerDestruction: { ID: 'i4', Status: IssuerStatus_Enum.Destroyed, LeaveKey: true },
      });
      const h = await open(`/ceremonies/${c.ID}`);
      const el = page(h);
      expect(text(el, '.issuer-subject')).toBe('Destroys an issuer and leaves its key');
      expect(el.textContent).toContain('Left in kms-issuing');
      click(el, '.execute-button');
      await flush(h);
      const dialog = document.querySelector('app-confirm-dialog');
      expect(dialog?.textContent).toContain('kms-issuing is not asked to remove the private key');
      expect(dialog?.textContent).not.toContain('The private key of the issuer is destroyed');
      expect(dialog?.textContent).toContain('No CRL and no OCSP response');
      // it cannot be undone either: the label is typed
      expect(dialog?.querySelector<HTMLButtonElement>('.confirm-button')?.disabled).toBe(true);
    });

    it('shows the signed certificate of a signing step, and reads it again later', async () => {
      const c = await api.ca.createCeremony({
        IssuerCertificate: {
          IssuerID: 'i2',
          Profile: 'payments-ca',
          Request: CSR_PEM,
          RequestSha256: REQUEST_SHA256,
        },
        ProjectID: 'p1',
      });
      const h = await open(`/ceremonies/${c.ID}?project=p1`);
      const el = page(h);
      expect(texts(el, '.preview-list dt')).toContain('SHA-256 of the request');
      expect(texts(el, '.preview-list dd')).toContain(REQUEST_SHA256);
      expect(texts(el, '.preview-list dd')).toContain('CA, path length 0');
      click(el, '.execute-button');
      await flush(h);
      click(document.querySelector('app-confirm-dialog'), '.confirm-button');
      await flush(h);
      expect(api.ca.executeCeremony).toHaveBeenCalledWith({ ID: c.ID, ProjectID: 'p1' });
      expect(text(el, '.signed-digest')).toBe(SIGNED_SHA256.match(/.{4}/g)?.join(' '));
      expect(pemText(el, '.signed-certificate')).toBe(CERT_PEM);
      expect(pemText(el, '.signed-root')).toBe(ROOT_PEM);
      // the RefID of a signing step is a certificate, not an issuer
      expect(el.querySelector('.result-link')).toBeNull();

      // Switching IDs reuses this page. The certificate belongs only to the first ceremony.
      const other = await requestKey();
      await go(h, '/ceremonies/' + other.ID);
      expect(page(h).querySelector('.signed-certificate')).toBeNull();
      await go(h, `/ceremonies/${c.ID}?project=p1`);
      const again = page(h);
      expect(again.querySelector('.signed-certificate')).toBeNull();
      click(again, '.read-signed');
      await flush(h);
      expect(api.ca.signIssuerCertificate).toHaveBeenCalledTimes(1);
      expect(pemText(again, '.signed-certificate')).toBe(CERT_PEM);
      expect(again.querySelector('.read-signed')).toBeNull();
    });

    it('discards a certificate returned after opening another ceremony', async () => {
      const c = await api.ca.createCeremony({
        IssuerCertificate: {
          IssuerID: 'i2',
          Profile: 'payments-ca',
          Request: CSR_PEM,
          RequestSha256: REQUEST_SHA256,
        },
        ProjectID: 'p1',
      });
      const result = await api.ca.executeCeremony({ ID: c.ID, ProjectID: 'p1' });
      const other = await requestKey();
      const h = await open('/ceremonies/' + c.ID + '?project=p1');
      let finish!: () => void;
      const pending = new Promise<typeof result>((resolve) => {
        finish = () => resolve(result);
      });
      api.ca.executeCeremony.mockReturnValueOnce(pending);
      click(page(h), '.read-signed');
      expect(api.ca.executeCeremony).toHaveBeenCalledTimes(2);
      await go(h, '/ceremonies/' + other.ID);
      finish();
      await flush(h);
      expect(page(h).querySelector('.signed-certificate')).toBeNull();
      expect(page(h).querySelector('.execute-button')).not.toBeNull();
    });

    it('names the files of a signed certificate after the CA that was signed', async () => {
      // jsdom has no object URLs: the download is given one for the test
      const original = { create: URL.createObjectURL, revoke: URL.revokeObjectURL };
      URL.createObjectURL = () => 'blob:signed';
      URL.revokeObjectURL = () => undefined;
      const names: string[] = [];
      vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
        this: HTMLAnchorElement,
      ) {
        names.push(this.download);
      });
      try {
        const c = await api.ca.createCeremony({
          IssuerCertificate: {
            IssuerID: 'i1',
            Profile: 'tenant_ca',
            Request: CSR_PEM,
            Label: 'partner l2',
          },
        });
        // the ceremony is labelled after the issuer that signs
        expect(c.Label).toBe('issuing');
        const h = await open(`/ceremonies/${c.ID}`);
        const el = page(h);
        click(el, '.execute-button');
        await flush(h);
        click(document.querySelector('app-confirm-dialog'), '.confirm-button');
        await flush(h);
        const download = (selector: string) =>
          Array.from(el.querySelectorAll<HTMLButtonElement>(`${selector} button`))
            .find((b) => b.textContent?.includes('Download'))
            ?.click();
        download('.signed-certificate');
        download('.signed-intermediates');
        download('.signed-root');
        expect(names).toEqual(['partner-l2.pem', 'partner-l2.chain.pem', 'partner-l2.root.pem']);
      } finally {
        URL.createObjectURL = original.create;
        URL.revokeObjectURL = original.revoke;
      }
    });

    it('cancels a ceremony that waits, after a confirmation', async () => {
      api.ca.policy.Approvals = 2;
      const c = await requestKey();
      const h = await open(`/ceremonies/${c.ID}`);
      const el = page(h);
      click(el, '.cancel-button');
      await flush(h);
      const dialog = document.querySelector('app-confirm-dialog');
      expect(dialog?.textContent).toContain('Cancel issuing-2?');
      click(dialog, '.confirm-button');
      await flush(h);
      expect(api.ca.cancelCeremony).toHaveBeenCalledWith({ ID: c.ID, ProjectID: '' });
      expect(texts(el, '.issuer-chips app-status-chip')).toEqual(['Canceled']);
      expect(el.querySelector('.cancel-button')).toBeNull();
    });

    it('offers the record as a file', async () => {
      // jsdom has no object URLs: the download is given one for the test
      const blobs: Blob[] = [];
      const original = { create: URL.createObjectURL, revoke: URL.revokeObjectURL };
      URL.createObjectURL = (blob: Blob | MediaSource) => {
        blobs.push(blob as Blob);
        return 'blob:record';
      };
      URL.revokeObjectURL = () => undefined;
      const anchor = vi
        .spyOn(HTMLAnchorElement.prototype, 'click')
        .mockImplementation(() => undefined);
      try {
        const c = await requestKey();
        const h = await open(`/ceremonies/${c.ID}`);
        click(page(h), '.record-button');
        expect(anchor).toHaveBeenCalledTimes(1);
        expect(blobs.length).toBe(1);
        const record = JSON.parse(await blobs[0].text()) as Record<string, unknown>;
        expect(record['ID']).toBe(c.ID);
        expect(record['Digest']).toBe(c.Digest);
        expect(record['Label']).toBe('issuing-2');
      } finally {
        URL.createObjectURL = original.create;
        URL.revokeObjectURL = original.revoke;
      }
    });

    it('offers a Security member the decision, not the execution', async () => {
      api.ca.policy.Approvals = 2;
      const c = await requestKey();
      signInAsSecond(api.user);
      api.auth.scope = callerScope(Role_Enum.Security, SECURITY_METHODS);
      const h = await open(`/ceremonies/${c.ID}`);
      const el = page(h);
      expect(el.querySelector('.approve-button')).not.toBeNull();
      expect(el.querySelector('.reject-button')).not.toBeNull();
      expect(el.querySelector('.cancel-button')).toBeNull();
      expect(el.querySelector('.execute-button')).toBeNull();
    });

    it('offers a Viewer nothing but the record', async () => {
      api.ca.policy.Approvals = 2;
      const c = await requestKey();
      signInAsSecond(api.user);
      api.auth.scope = callerScope(Role_Enum.Viewer, VIEWER_METHODS);
      const h = await open(`/ceremonies/${c.ID}`);
      const el = page(h);
      expect(text(el, 'h1')).toBe('issuing-2');
      for (const button of [
        '.approve-button',
        '.reject-button',
        '.cancel-button',
        '.execute-button',
      ]) {
        expect(el.querySelector(button)).toBeNull();
      }
      expect(el.querySelector('.record-button')).not.toBeNull();
    });

    it('says when there is no such ceremony', async () => {
      const h = await open('/ceremonies/nope');
      const el = page(h);
      expect(el.textContent).toContain('No such ceremony');
      expect(el.querySelector('a[href="/ceremonies"]')).not.toBeNull();
    });

    it('says when the CA does not answer, and tries again', async () => {
      const c = await requestKey();
      api.ca.getCeremony.mockRejectedValueOnce(
        new CaUnavailableError(new RpcError('CA is not available', 'UNAVAILABLE')),
      );
      const h = await open(`/ceremonies/${c.ID}`);
      const el = page(h);
      expect(el.querySelector('app-ca-unavailable')).not.toBeNull();
      click(el, 'app-ca-unavailable button');
      await flush(h);
      expect(text(el, 'h1')).toBe('issuing-2');
    });
  });
});
