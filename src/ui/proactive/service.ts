import type { UiFeatureModule } from '../ui-module-types';
import modalHtml from './modal.html';
import proactiveStateScript from './proactive-state.js';
import proactiveAudioNotifyScript from './proactive-audio-notify.js';
import proactivePanelScript from './proactive-panel.js';
import proactiveSchedulerScript from './proactive-scheduler.js';
import script from './script.js';
import styles from './styles.css';
import topHtml from './top.html';

export const moduleProactive: UiFeatureModule = {
  id: 'proactive',
  styles,
  topHtml,
  modalHtml,
  script: `${proactiveStateScript}\n${proactiveAudioNotifyScript}\n${proactivePanelScript}\n${proactiveSchedulerScript}\n${script}`,
};
