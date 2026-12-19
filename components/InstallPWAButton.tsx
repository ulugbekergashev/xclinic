import React, { useState } from 'react';
import { Download, X } from 'lucide-react';
import { usePWAInstall } from '@/hooks/usePWAInstall';
import { IOSInstallModal } from './IOSInstallModal';
import { useLanguage } from '../context/LanguageContext';

/* Yopilgani shu brauzerda 30 kun eslab qolinadi — keyin tugma yana chiqadi
   (abadiy yashirilsa, Android'da o'rnatishning boshqa yo'li qolmasdi). */
const HIDE_KEY = 'xclinic_pwa_install_hidden_until';
const HIDE_DAYS = 30;
const readHidden = () => {
    try { return Number(localStorage.getItem(HIDE_KEY) || 0) > Date.now(); } catch { return false; }
};

export const InstallPWAButton = () => {
    const { t } = useLanguage();
    const { isInstallable, install, isIOS, isStandalone } = usePWAInstall();
    const [showIOSModal, setShowIOSModal] = useState(false);
    const [hidden, setHidden] = useState(readHidden);

    // Don't show if already installed
    if (isStandalone || hidden) {
        return null;
    }

    // Show on iOS (even if not "installable" via beforeinstallprompt)
    // OR if it's installable via official prompt
    const shouldShow = isInstallable || (isIOS && !isStandalone);

    if (!shouldShow) {
        return null;
    }

    const handleClick = () => {
        if (isIOS) {
            setShowIOSModal(true);
        } else {
            install();
        }
    };

    const hide = () => {
        setHidden(true);
        try { localStorage.setItem(HIDE_KEY, String(Date.now() + HIDE_DAYS * 86400000)); } catch { /* sessiya davomida yashirin */ }
    };

    /* TELEFONDA — PASTKI MENYU USTIDA (2026-12-19). Ilgari `bottom-4` da
       turib, iPhone da pastki menyuning «Kassa» va «Statsionar» tugmalarini
       yopardi va hech qachon yo'qolmasdi (iOS da har doim chiqadi). Endi
       menyu ustida, ixchamroq va × bilan yopiladi. */
    return (
        <>
            <div className="fixed right-3 lg:right-4 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] lg:bottom-4 z-50 flex items-center rounded-full bg-primary-600 text-white shadow-lg animate-fade-in">
                <button aria-label={t('installpwabutton.yuklab_olish')}
                    onClick={handleClick}
                    className="flex items-center gap-2 pl-4 pr-2 py-2 max-lg:py-1.5 max-lg:text-[13px] rounded-l-full hover:bg-primary-700 transition-colors"
                >
                    <Download size={18} />
                    <span>{t('app.install')}</span>
                </button>
                <button type="button" onClick={hide} aria-label={t('common.close')}
                    className="p-2 max-lg:p-1.5 mr-1 rounded-full text-white/80 hover:text-white hover:bg-primary-700 transition-colors">
                    <X size={16} />
                </button>
            </div>
            <IOSInstallModal isOpen={showIOSModal} onClose={() => setShowIOSModal(false)} />
        </>
    );
};
