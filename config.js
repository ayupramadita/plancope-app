/**
 * Plancope frontend configuration.
 * apiUrl: the Apps Script web-app deployment that acts as the backend.
 * This file lives in the PUBLIC repo on purpose — the backend URL is not a
 * secret (it is visible to anyone who opens the site anyway); the data is
 * protected by the app's own login on the Apps Script side.
 */
window.PLANCOPE_CONFIG = {
  apiUrl: 'https://script.google.com/macros/s/AKfycbxVyGevURAf7zdS6hZ1BaATFASRrKxXAgD2VCmq3e9zVvju_LLvRrJhl7VLLzhCA-aB/exec',
};
