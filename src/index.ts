/**
 * Cloudflare Workers Hono entry point: auth middleware, route assembly,
 * `/health` & `/v1/pet/interact*` anchors, and hourly `scheduled` Cron hook.
 */
import { Hono } from 'hono';
import { requireBffAuth, requireDesktopClient } from './middleware/auth';
import { registerPetAtlasSamplesRoutes } from './routes/pet-atlas-samples';
import { handlePetInteract, handlePetInteractResume } from './routes/pet-interact';
import { registerPetMetaRoutes, registerPublicMetaRoutes, runScheduledJob } from './routes/pet-meta';
import { registerPetProactiveRoutes } from './routes/pet-proactive';
import { registerPetVisionRoutes } from './routes/pet-vision';
import { registerPetWhatsappRoutes } from './routes/pet-whatsapp';
import type { Env } from './types';
import { CHAT_HTML } from './ui';

const DESKTOP_ONLY_PATHS = [
  '/v1/pet/interact/resume',
  '/v1/pet/screen-react',
  '/v1/pet/reactions/log',
  '/v1/pet/atlas/*',
  '/v1/pet/samples/*',
  '/v1/pet/whatsapp/*',
] as const;

const app = new Hono<{ Bindings: Env }>();

app.get('/', (c) => c.html(CHAT_HTML));
app.onError((err, c) =>
  c.json({ reply: `⚠️ 診斷錯誤：${err.message || String(err)}`, action: { emotion: 'thinking' } }, 200)
);
app.get('/health', (c) =>
  c.json({ status: 'ok', service: 'gemini-pet-bff', loaded_env_keys: Object.keys(c.env) })
);
registerPublicMetaRoutes(app);

// 統一掛載 Bearer Token 認證與桌面專屬權限中介軟體
app.use('/v1/pet/*', requireBffAuth);
for (const path of DESKTOP_ONLY_PATHS) {
  app.use(path, requireDesktopClient);
}

registerPetMetaRoutes(app);
registerPetVisionRoutes(app);
registerPetAtlasSamplesRoutes(app);
registerPetWhatsappRoutes(app);
registerPetProactiveRoutes(app);
app.post('/v1/pet/interact', handlePetInteract);
app.post('/v1/pet/interact/resume', handlePetInteractResume);

export default {
  fetch: app.fetch,
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(runScheduledJob(env));
  },
};
