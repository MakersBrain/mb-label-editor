// SPDX-License-Identifier: AGPL-3.0-or-later
/** @OnlyCurrentDoc */

// The build supplies a default. Only the current user's preference can override it.
const pilotEditorOrigin = '';
const destinationKey = 'labels.editorOrigin.v1';
const languageKey = 'labels.language.v1';

function onInstall(e) {
  onOpen(e);
}

function googleLanguage_() {
  return /^fr(?:[-_]|$)/i.test(Session.getActiveUserLocale()) ? 'fr' : 'en';
}

function languageSettings_(canRead = true) {
  const saved = canRead && PropertiesService.getUserProperties().getProperty(languageKey);
  const preference = saved === 'fr' || saved === 'en' ? saved : 'auto';
  const language = preference === 'auto' ? googleLanguage_() : preference;
  return { preference, language };
}

// Before activation only the user's locale is available, not User Properties.
function onOpen(e) {
  refreshMenu_(!e || e.authMode !== ScriptApp.AuthMode.NONE);
}

// Also refresh on the first authorized action, including in an already open tab.
function refreshMenu_(canRead = true) {
  const settings = languageSettings_(canRead);
  const en = settings.language === 'en';
  SpreadsheetApp.getUi()
    .createAddonMenu()
    .addItem(en ? 'Configure columns' : 'Configurer les colonnes', 'configureColumns')
    .addSeparator()
    .addItem(en ? 'Print selection' : 'Imprimer la sélection', 'printSelection')
    .addItem(en ? 'Print requested quantities' : 'Imprimer les quantités demandées', 'printRequested')
    .addSeparator()
    .addItem(en ? 'Preview selected rows' : 'Aperçu des lignes sélectionnées', 'previewSelection')
    .addItem(en ? 'Preview entire sheet' : 'Aperçu de la feuille entière', 'previewSheet')
    .addSeparator()
    .addItem(en ? 'Settings' : 'Paramètres', 'showSettings')
    .addToUi();
  return settings;
}

function printSelection() {
  prepare_('selection', 'print');
}
function printRequested() {
  prepare_('sheet', 'requested');
}
function previewSelection() {
  prepare_('selection', 'preview');
}
function previewSheet() {
  prepare_('sheet', 'preview');
}

const defaultFields = {
  name: 'Name',
  sku: 'Internal Reference',
  salesPrice: 'Sales Price',
  labelQuantity: "Qté d'étiquettes",
};

function mappingContext_() {
  const book = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = book.getActiveSheet();
  const key = 'labels.v1.' + book.getId() + '.' + sheet.getSheetId();
  const count = sheet.getLastColumn();
  const headers = count
    ? sheet
        .getRange(1, 1, 1, count)
        .getDisplayValues()[0]
        .map((s) => s.trim())
    : [];
  const user = PropertiesService.getUserProperties();
  const saved = user.getProperty(key);
  const active = user.getProperty(key + '.active');
  const origin = editorOrigin_();
  return {
    key,
    tab: sheet.getName(),
    headers,
    fields: saved ? JSON.parse(saved) : defaultFields,
    hasPreset: !!saved || validFields_(headers, defaultFields),
    origin,
    active,
  };
}

function validHeader_(headers, name) {
  return (
    typeof name === 'string' &&
    name.length > 0 &&
    name.length <= 128 &&
    headers.includes(name) &&
    headers.indexOf(name) === headers.lastIndexOf(name)
  );
}

function validFields_(headers, fields) {
  if (!fields || typeof fields !== 'object' || Object.keys(fields).length !== 4) return false;
  const names = Object.keys(defaultFields).map((field) => fields[field]);
  return new Set(names).size === names.length && names.every((name) => validHeader_(headers, name));
}

function validMapping_(headers, mapping) {
  if (!mapping || typeof mapping !== 'object' || Object.keys(mapping).length !== 3) return false;
  const { template, columns, quantity } = mapping;
  if (!template || typeof template !== 'object' || Object.keys(template).length !== 4) return false;
  const { source, id, title, fields } = template;
  return (
    (source === 'drive' || source === 'library') &&
    typeof id === 'string' &&
    /^[\w-]{1,256}$/.test(id) &&
    typeof title === 'string' &&
    title.trim().length > 0 &&
    title.length <= 256 &&
    Array.isArray(fields) &&
    fields.length <= 64 &&
    new Set(fields).size === fields.length &&
    fields.every(
      (field) =>
        typeof field === 'string' &&
        field.trim() === field &&
        /^[^@{}|][^{}|]{0,127}$/.test(field) &&
        !['__proto__', 'constructor', 'prototype'].includes(field),
    ) &&
    Array.isArray(columns) &&
    columns.length === fields.length &&
    columns.every((value) => typeof value !== 'string' || validHeader_(headers, value)) &&
    ((quantity === '' && fields.length > 0) || validHeader_(headers, quantity)) &&
    !!compileMapping_(mapping)
  );
}

function mappingPrefix_(context) {
  return context.key + '.template.' + context.origin + '/';
}

function configureColumns() {
  openColumns_(false);
}

function openColumns_(needsQuantity) {
  const context = mappingContext_();
  if (!context.origin) return showSettings();
  const prefix = mappingPrefix_(context);
  const mappings = Object.entries(PropertiesService.getUserProperties().getProperties())
    .filter(([key]) => key.startsWith(prefix))
    .map(([key, value]) => ({ ...JSON.parse(value), active: key === context.active }));
  const sidebar = HtmlService.createTemplateFromFile('Columns');
  sidebar.settings = JSON.stringify({
    ...context,
    active: !!context.active,
    mappings,
    needsQuantity,
    language: refreshMenu_().language,
  });
  SpreadsheetApp.getUi().showSidebar(sidebar.evaluate().setTitle('MakersBrain Labels'));
}

function showSettings() {
  const { language, preference } = refreshMenu_();
  const dialog = HtmlService.createTemplateFromFile('Settings');
  dialog.settings = JSON.stringify({
    preference,
    googleLanguage: googleLanguage_(),
    defaultOrigin: pilotEditorOrigin,
    origin: editorOrigin_(),
  });
  SpreadsheetApp.getUi().showModalDialog(
    dialog.evaluate().setWidth(480).setHeight(395),
    language === 'en' ? 'MakersBrain Labels · Settings' : 'MakersBrain Labels · Paramètres',
  );
}

// Apps Script V8 has no browser URL constructor. Restrict destinations to HTTPS
// DNS origins, with an optional port. Do not copy URLs or redirects from cells.
function normalizeOrigin_(value) {
  if (typeof value !== 'string' || value.length > 270) return '';
  const match = /^https:\/\/([a-z0-9.-]+)(?::([1-9][0-9]{0,4}))?\/?$/.exec(value.trim().toLowerCase());
  if (!match || match[1].length > 253 || Number(match[2]) > 65535) return '';
  const parts = match[1].split('.');
  if (parts.length < 2 || !/^[a-z][a-z0-9-]*$/.test(parts[parts.length - 1])) return '';
  if (parts.some((part) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part))) return '';
  return 'https://' + match[1] + (match[2] && match[2] !== '443' ? ':' + match[2] : '');
}

function editorOrigin_() {
  const saved = PropertiesService.getUserProperties().getProperty(destinationKey);
  return saved === null || saved === undefined ? pilotEditorOrigin : normalizeOrigin_(saved);
}

// Validate the full submission first. Only write fields changed in this window.
function saveSettings(changes) {
  if (!changes || typeof changes !== 'object' || Array.isArray(changes)) return false;
  const { preference, origin } = changes;
  if (preference !== undefined && !['auto', 'en', 'fr'].includes(preference)) return false;
  const address = normalizeOrigin_(origin);
  if (origin !== undefined && !address) return false;
  const user = PropertiesService.getUserProperties();
  if (origin !== undefined) {
    if (address === pilotEditorOrigin) user.deleteProperty(destinationKey);
    else user.setProperty(destinationKey, address);
  }
  if (preference !== undefined) {
    if (preference === 'auto') user.deleteProperty(languageKey);
    else user.setProperty(languageKey, preference);
  }
  refreshMenu_();
  return true;
}

function saveColumns(key, fields, origin) {
  // Treat all sidebar input as untrusted. Never accept a key for another tab.
  const current = mappingContext_();
  if (key !== current.key || !current.origin || origin !== current.origin) return false;
  const user = PropertiesService.getUserProperties();
  if (validMapping_(current.headers, fields)) {
    const ref = fields.template;
    const path = mappingPrefix_(current) + ref.source + '/' + ref.id;
    const saved = JSON.stringify(fields);
    if (Utilities.newBlob(saved).getBytes().length > 9 * 1024) return false;
    user.setProperties({ [path]: saved, [key + '.active']: path });
  } else {
    if (!validFields_(current.headers, fields)) return false;
    user.setProperty(key, JSON.stringify(fields));
    user.deleteProperty(key + '.active');
  }
  return true;
}

function prepare_(scope, intent) {
  const context = mappingContext_();
  const { headers, fields, origin, active } = context;
  if (!origin) return showSettings();
  if (active) {
    // Never silently substitute the workshop layout or send a file ID to a different editor.
    if (!active.startsWith(mappingPrefix_(context))) return configureColumns();
    const saved = PropertiesService.getUserProperties().getProperty(active);
    const mapping = saved && JSON.parse(saved);
    if (!validMapping_(headers, mapping)) return configureColumns();
    if (intent === 'requested' && !mapping.quantity) return openColumns_(true);
    return showPreview_(scope, intent, mapping, origin, refreshMenu_().language);
  }
  if (!validFields_(headers, fields)) return configureColumns();
  showPreview_(scope, intent, fields, origin, refreshMenu_().language);
}
