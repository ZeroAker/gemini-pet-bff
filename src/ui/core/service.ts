import type { UiCoreSkeletonModule } from '../ui-module-types';
/* [DESKTOP-ADAPTER-ONLY] Do not modify during standard Web Self-Upgrade */
import desktopAdapterScript from './desktop-adapter.js';
import desktopAdapterLive2dScript from './desktop-adapter-live2d.js';
import desktopAdapterSettingsScript from './desktop-adapter-settings.js';
import desktopAdapterBubbleScript from './desktop-adapter-bubble.js';
import desktopAdapterStageScript from './desktop-adapter-stage.js';
import desktopAdapterWhatsappScript from './desktop-adapter-whatsapp.js';
import desktopAdapterVisionConfigScript from './desktop-adapter-vision-config.js';
import desktopAdapterVisionReactScript from './desktop-adapter-vision-react.js';
import desktopAdapterVisionUiScript from './desktop-adapter-vision-ui.js';
import desktopAdapterInitScript from './desktop-adapter-init.js';
import coreConfigScript from './core-config.js';
import coreA11yThemeScript from './core-a11y-theme.js';
import coreMarkdownScript from './core-markdown.js';
import coreChatRenderScript from './core-chat-render.js';
import coreModelSettingsScript from './core-model-settings.js';
import coreStateHistoryScript from './core-state-history.js';
import coreStickersReactionsScript from './core-stickers-reactions.js';
import coreChatSendScript from './core-chat-send.js';
import footerHtml from './footer.html';
import headerHtml from './header.html';
import mainHtml from './main.html';
import modalHtml from './modal.html';
import script from './script.js';
import styles from './styles.css';

export const moduleCore: UiCoreSkeletonModule = {
  id: 'core',
  styles,
  headerHtml,
  mainHtml,
  footerHtml,
  modalHtml,
  script: `${desktopAdapterScript}\n${desktopAdapterLive2dScript}\n${desktopAdapterSettingsScript}\n${desktopAdapterBubbleScript}\n${desktopAdapterStageScript}\n${desktopAdapterWhatsappScript}\n${desktopAdapterVisionConfigScript}\n${desktopAdapterVisionReactScript}\n${desktopAdapterVisionUiScript}\n${desktopAdapterInitScript}\n${coreConfigScript}\n${coreA11yThemeScript}\n${coreMarkdownScript}\n${coreChatRenderScript}\n${coreModelSettingsScript}\n${coreStateHistoryScript}\n${coreStickersReactionsScript}\n${coreChatSendScript}\n${script}`,
};
