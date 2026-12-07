'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useActionState } from 'react';
import { SubmitButton } from '@/components/account/SubmitButton';
import { Notice } from '@/components/ui/Notice';
import { TextField } from '@/components/ui/TextField';
import { joinBeta } from './actions';
import styles from './page.module.css';

/** The Play Store address, then what happens next. */
export function BetaForm() {
  const t = useTranslations('Beta');
  const [state, action, pending] = useActionState(joinBeta, null);

  if (state && 'sent' in state) {
    return (
      <Notice tone="success">
        <p>{t.rich('sent', { email: state.sent, strong: (chunks) => <strong>{chunks}</strong> })}</p>
        <p>{t('sentNext')}</p>
      </Notice>
    );
  }
  return (
    <form action={action} className={styles.form}>
      <TextField
        label={t('email')}
        hint={t('emailHint')}
        name="email"
        type="email"
        autoComplete="email"
        inputMode="email"
        maxLength={254}
        required
        error={state && 'error' in state && state.error === 'invalid' ? t('errors.invalid') : undefined}
      />
      {state && 'error' in state && state.error === 'tooMany' && (
        <Notice tone="danger">
          <p>{t('errors.tooMany')}</p>
        </Notice>
      )}
      <SubmitButton variant="primary" block pending={pending}>
        {t('submit')}
      </SubmitButton>
      <p className={styles.privacy}>
        {t.rich('privacy', { link: (chunks) => <Link href="/privacy">{chunks}</Link> })}
      </p>
    </form>
  );
}
