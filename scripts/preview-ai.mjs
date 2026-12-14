// Dev-only fixture imported by capture-landing.mjs. No model call or account.
import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { AiCaptureModal } from '../src/components/AiCaptureModal.tsx';

export function openPreview() {
  const container = document.createElement('div');
  document.body.append(container);
  createRoot(container).render(createElement(AiCaptureModal, {
    isOpen: true, accessToken: '', subscriptions: [], onClose: () => {},
  }));
}
