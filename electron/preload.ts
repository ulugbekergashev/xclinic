import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('electron', {
    platform: process.platform,
    version: process.versions.electron,
    selectBackupFolder: () => ipcRenderer.invoke('select-backup-folder'),
    updateAppIcon: (pngBuffer: ArrayBuffer) => ipcRenderer.invoke('update-app-icon', pngBuffer),
    /* Brauzer bufer API si oyna fokusiga bog'liq va jim xato qiladi —
       mashina ID si shu yo'l bilan nusxalanadi (utils/copyText.ts). */
    copyText: (text: string) => ipcRenderer.invoke('copy-text', text),
    /* Navbat taloni — oynasiz, tanlangan printerga (utils/visitTicket.ts) */
    printSilent: (html: string, deviceName?: string) => ipcRenderer.invoke('print-silent', html, deviceName),
    listPrinters: () => ipcRenderer.invoke('list-printers'),
});
