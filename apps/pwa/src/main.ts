// SPDX-License-Identifier: AGPL-3.0-or-later
import { mount } from 'svelte';
import App from './App.svelte';
import GoogleSheets from './integrations/google-sheets/GoogleSheets.svelte';
import './theme.css';
import { language, sheetsReview } from './locale.js';
if (sheetsReview) document.documentElement.lang = language;
const target = document.getElementById('app')!;
// Browser tests can mount a test-only host instead of the app; production builds drop this branch.
if (import.meta.env.MODE === 'test' && new URLSearchParams(location.search).get('test-host') === 'services')
  import('./testing/ServicesHost.svelte').then(
    ({ default: ServicesHost }) => mount(ServicesHost, { target }),
    (error: unknown) => (target.textContent = String(error)),
  );
else mount(sheetsReview ? GoogleSheets : App, { target });
if ('serviceWorker' in navigator) {
  if (import.meta.env.PROD || import.meta.env.MODE === 'test')
    window.addEventListener(
      'load',
      () =>
        void navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).then((registration) => {
          registration.addEventListener('updatefound', () => {
            if (registration.active) window.dispatchEvent(new Event('mb-pwa-update'));
          });
        }),
    );
  else
    window.addEventListener(
      'load',
      () =>
        void navigator.serviceWorker
          .getRegistrations()
          .then((registrations) => Promise.all(registrations.map((registration) => registration.unregister()))),
    );
}
