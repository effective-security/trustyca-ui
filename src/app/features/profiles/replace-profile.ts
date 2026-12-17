import { CertProfile } from 'src/services/trustyca/protogen/pkix';
import type { ICaService } from 'src/services/trustyca/rpc/CaService';
import { toUiError } from '../../core/api/errors';
import { ConfirmOptions } from '../../shared/confirm-dialog/confirm-dialog';
import { SIGNING_CACHE_NOTE } from './profile.model';

/**
 * The profile that RegisterProfile with this label would replace: the one
 * of the same scope, or undefined when the label is free there. The server
 * creates or replaces by the label in the scope and says nothing of which,
 * so the pages that register under a new label ask first (DESIGN.md
 * section 8.3).
 */
export async function profileInScope(
  ca: Pick<ICaService, 'getProfile'>,
  projectId: string,
  label: string,
): Promise<CertProfile | undefined> {
  try {
    const row = await ca.getProfile({ ProjectID: projectId, Label: label });
    // the label resolves in the project, then in the org: only the same scope is replaced
    return row.ProjectID === projectId ? row : undefined;
  } catch (err) {
    if (toUiError(err).kind === 'not-found') {
      return undefined;
    }
    throw err;
  }
}

/** The question before a registration that replaces the profile of the label */
export function replaceProfileConfirm(label: string): ConfirmOptions {
  return {
    title: `Replace the profile ${label}?`,
    message: 'A profile with this label already exists in this scope.',
    details: [
      'Registering replaces its definition: certificates issued after this use the new one.',
      'The certificates already issued with it do not change.',
      SIGNING_CACHE_NOTE,
    ],
    confirmLabel: 'Replace profile',
    destructive: true,
  };
}
