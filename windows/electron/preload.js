const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('reimbur', {
  platform: process.platform,
  listClaims: () => ipcRenderer.invoke('db:list'),
  saveClaim: claim => ipcRenderer.invoke('claim:save', claim),
  deleteClaims: ids => ipcRenderer.invoke('claim:delete', ids),
  dataPath: () => ipcRenderer.invoke('system:data-path'),
  openDataDir: () => ipcRenderer.invoke('system:open-data-dir'),
  copyText: text => ipcRenderer.invoke('system:copy', text),
  openExternal: url => ipcRenderer.invoke('system:open-external', url),
  respondToCloseConfirmation: close => ipcRenderer.invoke('window:close-confirmation-response', close),
  importAttachments: options => ipcRenderer.invoke('attachment:import', options),
  storeSelectedInvoices: (session, files) => ipcRenderer.invoke('attachment:store-selected', session, files),
  readAttachment: storedName => ipcRenderer.invoke('attachment:read', storedName),
  recognizeImages: payload => ipcRenderer.invoke('attachment:ocr', payload),
  duplicateAttachment: storedName => ipcRenderer.invoke('attachment:duplicate', storedName),
  copyAttachmentFile: storedName => ipcRenderer.invoke('attachment:copy-file', storedName),
  deleteAttachment: storedName => ipcRenderer.invoke('attachment:delete', storedName),
  exportAttachmentZip: payload => ipcRenderer.invoke('attachment:export-zip', payload),
  exportLedger: payload => ipcRenderer.invoke('ledger:export', payload),
  exportPrintDocx: payload => ipcRenderer.invoke('print:docx', payload),
  saveFormImage: payload => ipcRenderer.invoke('form:save-image', payload),
  beginUtility: tool => ipcRenderer.invoke('utility:begin', tool),
  endUtility: session => ipcRenderer.invoke('utility:end', session),
  pickUtilityFiles: (session, original) => ipcRenderer.invoke('utility:pick', session, original),
  readUtilityFile: (session, file) => ipcRenderer.invoke('utility:read', session, file),
  chooseUtilityDestination: session => ipcRenderer.invoke('utility:destination', session),
  executeUtility: (session, payload) => ipcRenderer.invoke('utility:run', session, payload),
  revealUtilityOutput: session => ipcRenderer.invoke('utility:reveal', session),
  appVersion: () => ipcRenderer.invoke('app:version'),
  onNew: callback => ipcRenderer.on('menu:new', (_event, kind) => callback(kind)),
  onHome: callback => ipcRenderer.on('menu:home', callback),
  onSettings: callback => ipcRenderer.on('menu:settings', callback),
  onCloseConfirmationRequested: callback => {
    const listener = () => callback();
    ipcRenderer.on('window:close-confirmation-requested', listener);
    return () => ipcRenderer.removeListener('window:close-confirmation-requested', listener);
  }
});
