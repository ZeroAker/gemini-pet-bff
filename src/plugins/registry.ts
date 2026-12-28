import type { PluginTool } from '../types';
import { petCareGamePlugin } from './pet-care-game';
import { proactiveMessagesPlugin } from './proactive-messages';
import { getWeatherPlugin } from './weather';

export const CUSTOM_PLUGINS: PluginTool[] = [
  proactiveMessagesPlugin,
  petCareGamePlugin,
  getWeatherPlugin,
];

