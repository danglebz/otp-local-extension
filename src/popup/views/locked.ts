import { errorMessage } from '../../lib/otpauth.ts';
import * as vault from '../../lib/vault.ts';
import { $, armButton, toast } from '../dom.ts';
import { on, refresh } from '../state.ts';

export function initLocked(): void {
  const form = $<HTMLFormElement>('#unlock-form');
  const input = $<HTMLInputElement>('#unlock-password');
  const error = $('#unlock-error');

  on<SubmitEvent>(form, 'submit', async (e) => {
    e.preventDefault();
    const btn = $<HTMLButtonElement>('button[type=submit]', form);
    error.textContent = '';
    btn.disabled = true;
    try {
      await vault.unlock(input.value);
      input.value = '';
      await refresh();
    } catch (err) {
      error.textContent = errorMessage(err);
      input.select();
    } finally {
      btn.disabled = false;
    }
  });

  on($('#btn-wipe'), 'click', async (e) => {
    if (!armButton(e.currentTarget as HTMLElement, 'Click again — every account will be deleted')) return;
    await vault.wipe();
    await refresh();
    toast('All data erased');
  });
}
