// Content script entry point. Loaded two ways (see design.md §12):
//  - Dynamically, on-demand, when the user triggers "Fill this page" (activeTab-scoped).
//  - Persistently, on page load, only for origins where the user opted into capture.
// Either way it always installs the message listener; capture-specific setup only runs if
// the site has captureEnabled.
//
// Named distinctly from background/index.ts: crxjs maps manifest fields to built chunks by
// entry basename, and two entries both named "index.ts" collided, wiring this content
// script's chunk in as the service worker (and vice versa). See commit history for the bug.

import type { Msg, Resp } from '@shared/messages';
import { ok } from '@shared/messages';
import type { FieldDescriptor } from '@shared/types';
import { scanPage } from './scanner';
import { applyFillPlan } from './filler';
import { showFillOverlay } from './overlay';
import { attachCapture } from './capture';

type FillableElement = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

let lastScan: { fields: FieldDescriptor[]; elements: Map<string, FillableElement> } | null = null;

function ensureScan(): { fields: FieldDescriptor[]; elements: Map<string, FillableElement> } {
  lastScan = scanPage();
  return lastScan;
}

chrome.runtime.onMessage.addListener((msg: Msg, _sender, sendResponse) => {
  switch (msg.type) {
    case 'DO_SCAN': {
      const { fields } = ensureScan();
      sendResponse(ok({ fields }));
      return false;
    }
    case 'APPLY_FILL': {
      const elements = lastScan?.elements ?? ensureScan().elements;
      applyFillPlan(msg.plan, elements);
      sendResponse(ok(undefined));
      return false;
    }
    case 'SHOW_OVERLAY': {
      if (msg.payload.kind === 'fill-confirm' || msg.payload.kind === 'sensitive-confirm') {
        showFillOverlay(
          msg.payload,
          (plan) => {
            chrome.runtime.sendMessage({ type: 'CONFIRM_APPLY_FILL', plan } satisfies Msg);
          },
          () => {},
        );
      }
      sendResponse(ok(undefined));
      return false;
    }
    default:
      // chrome.runtime.onMessage is extension-wide: this listener also receives messages
      // meant only for the background (e.g. popup/options -> background traffic). Do NOT
      // call sendResponse here — an active response would race the background's real
      // handler and can win, silently hijacking the reply. Simply ignore what we don't own.
      return false;
  }
});

async function maybeSetupCapture(): Promise<void> {
  const origin = window.location.origin;
  const resp = (await chrome.runtime.sendMessage({ type: 'GET_SITE_SETTING', origin } satisfies Msg)) as Resp<{
    captureEnabled: boolean;
  }>;
  if (!resp.ok || !resp.data.captureEnabled) return;

  const { fields, elements } = ensureScan();
  attachCapture(fields, elements, origin, (capturedFields, title) => {
    chrome.runtime.sendMessage({
      type: 'CAPTURE_SUBMIT',
      record: { origin, urlPath: window.location.pathname, title, fields: capturedFields },
    } satisfies Msg);
  });
}

void maybeSetupCapture();
