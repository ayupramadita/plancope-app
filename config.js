/**
 * Plancope frontend configuration.
 * apiUrl: the Apps Script web-app deployment that acts as the backend.
 * This file lives in the PUBLIC repo on purpose — the backend URL is not a
 * secret (it is visible to anyone who opens the site anyway); the data is
 * protected by the app's own login on the Apps Script side.
 */
window.PLANCOPE_CONFIG = {
  apiUrl: 'https://script.google.com/macros/s/AKfycbxJZ-bJBmgx5kNbBoxJbj-Sz-4Af8X-JZug1Zefc1Q6CURyWUpBnLnr2u5fIboWA8Es/exec',
};
