// Transactional e-mails, sent by the worker (src/worker/send-email.ts). Their
// texts are in messages/fr.json, under Email.<template>.
export const EMAIL_TEMPLATES = [
  'verifyEmail',
  'resetPassword',
  'passwordChanged',
  'existingAccount',
  'inactiveAccount',
  'accountSuspended',
  'accountRestored',
  // To the administrator (src/lib/admin-alerts.ts)
  'adminSignIn',
  'adminTwoFactor',
  'adminSignInFailures',
  'signInFailures',
  'serverErrors',
  'backupMissing',
] as const;
export type EmailTemplate = (typeof EMAIL_TEMPLATES)[number];

export interface EmailJob {
  template: EmailTemplate;
  to: string;
  /** The link the e-mail's button opens. */
  url: string;
  /** A suspension's reason, written by the back-office: shown after the intro. */
  reason?: string;
  /** An alert's figure, in its intro. */
  count?: number;
  /** An alert's details, one per line after the intro. */
  lines?: string[];
}
