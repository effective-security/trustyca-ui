import type { PartialMessage } from '@protobuf-ts/runtime';
import { ApprovalPolicy, CreateCeremonyRequest } from 'src/services/trustyca/protogen/ca';

/** The shortest and the longest time a ceremony waits that the form offers, in days (the server takes 1h to 2160h) */
export const MIN_TTL_DAYS = 1 / 24;
export const MAX_TTL_DAYS = 90;
/** The time a ceremony waits when the policy names none */
export const DEFAULT_TTL_DAYS = 7;
const HOURS_PER_DAY = 24;
/** A Go duration of hours, minutes and seconds, as the server writes it: 168h, 168h0m0s, 90m */
const DURATION = /^(?:(\d+(?:\.\d+)?)h)?(?:(\d+(?:\.\d+)?)m)?(?:(\d+(?:\.\d+)?)s)?$/;

/** What the form of a policy change collects */
export interface PolicyValues {
  /** The people who must approve a ceremony, the requester among them */
  readonly approvals: number;
  /** How long a ceremony waits, in days */
  readonly days: number;
  /** Keep the exact server duration until the user edits the day field. */
  readonly originalTtl?: string;
  /** What the approvers of the change should know; optional */
  readonly note: string;
}

/** The hours of a duration of the server; undefined for a text that is not one */
export function ttlHours(ttl: string): number | undefined {
  const m = DURATION.exec(ttl.trim());
  if (!m || !ttl.trim()) {
    return undefined;
  }
  const [h, min, s] = m.slice(1).map((v) => Number(v ?? 0));
  return h + min / 60 + s / 3600;
}

/** A duration of the server in words: '7 days', '36 hours'; the text itself when it is not one */
export function ttlText(ttl: string): string {
  const hours = ttlHours(ttl);
  if (hours === undefined) {
    return ttl;
  }
  const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  return hours > 0 && hours % HOURS_PER_DAY === 0
    ? count(hours / HOURS_PER_DAY, 'day', 'days')
    : count(Math.round(hours * 100) / 100, 'hour', 'hours');
}

/** The duration in days, including partial days */
export function ttlDays(ttl: string): number {
  const hours = ttlHours(ttl);
  return hours === undefined ? DEFAULT_TTL_DAYS : hours / HOURS_PER_DAY;
}

/** A number of days as the duration the server takes */
export function daysToTtl(days: number): string {
  return `${days * HOURS_PER_DAY}h`;
}

/** What a number of approvals means for who asks */
export function approvalsMeaning(approvals: number): string {
  if (approvals <= 1) {
    return '1: who asks for a key operation runs it alone';
  }
  const others = approvals - 1;
  return `${approvals}: who asks and ${others} other ${others === 1 ? 'person' : 'people'}`;
}

/** True when the form asks for another policy than the one in force */
export function policyChanges(policy: ApprovalPolicy, values: PolicyValues): boolean {
  return (
    values.approvals !== policy.Approvals ||
    (values.originalTtl
      ? policy.CeremonyTTL !== values.originalTtl
      : ttlHours(policy.CeremonyTTL) !== values.days * HOURS_PER_DAY)
  );
}

/**
 * The ceremony of a policy change (DESIGN.md section 8.10): of the scope
 * the policy is for, and under the policy that is in force there, so one
 * person cannot lower the number and then act alone
 */
export function buildPolicyCeremony(
  projectId: string,
  values: PolicyValues,
): PartialMessage<CreateCeremonyRequest> {
  return {
    ProjectID: projectId,
    Description: values.note.trim(),
    PolicyChange: {
      ProjectID: projectId,
      Approvals: values.approvals,
      CeremonyTTL: values.originalTtl || daysToTtl(values.days),
    },
  };
}
