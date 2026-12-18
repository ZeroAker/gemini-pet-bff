import { CUSTOM_PLUGINS } from './plugins/registry';
import type { StateService } from './services';
import { executeBuiltinTool } from './tools/builtin-handlers';
import type { ComplexityTier, Env, ToolDeclaration } from './types';
import { PROTECTED_CORE_TOOLS } from './upgrader';

const CORE_TOOL_DECLARATIONS: ToolDeclaration[] = [
  {
    name: 'get_current_time',
    description: '取得目前日期、星期與時間（UTC+8）。',
    parameters: { type: 'OBJECT', properties: {} },
  },
  {
    name: 'manage_todos',
    description: '管理待辦清單（add/list/complete/delete）。',
    parameters: {
      type: 'OBJECT',
      properties: {
        action: { type: 'STRING', description: 'add | list | complete | delete' },
        text: { type: 'STRING', description: '待辦內容（add 必填）' },
        id: { type: 'STRING', description: '待辦 ID（complete/delete 必填）' },
      },
      required: ['action'],
    },
  },
  {
    name: 'web_search',
    description:
      '使用 Google Search 搜尋最新即時資訊、新聞、天氣、價格、軟體／遊戲版本更新或任何不確定的事實，回傳精簡摘要與來源連結。若需深入閱讀某來源頁面全文，可再配合 fetch_webpage。',
    parameters: {
      type: 'OBJECT',
      properties: {
        query: {
          type: 'STRING',
          description: '精準搜尋關鍵字或問題（建議直接用繁體中文或英文關鍵字，如「香港 明日 天氣預報 天文台」）',
        },
        freshness: {
          type: 'STRING',
          description: 'realtime（即時新聞／今日天氣／股價）| recent（近期更新／攻略）| any（一般資料，預設）',
        },
        max_results: {
          type: 'NUMBER',
          description: '最多回傳的來源連結數量（1–8，預設 5）',
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'fetch_webpage',
    description: '讀取指定 URL 純文字內容。',
    parameters: {
      type: 'OBJECT',
      properties: {
        url: { type: 'STRING', description: '完整 http/https 網址' },
      },
      required: ['url'],
    },
  },
  {
    name: 'request_self_upgrade',
    description: '要求桌寵自我升級，可新增或修改後端程式碼、插件、路由服務或 PWA 前端 UI。',
    parameters: {
      type: 'OBJECT',
      properties: {
        instruction: {
          type: 'STRING',
          description: '升級、插件或 UI 修改規格說明',
        },
      },
      required: ['instruction'],
    },
  },
  {
    name: 'check_upgrade_status',
    description: '查詢最近升級進度/PR 與已安裝自訂插件。',
    parameters: { type: 'OBJECT', properties: {} },
  },
  {
    name: 'skill_view',
    description: '讀取指定程序性技能（Skill/SOP）完整內容；找不到時回傳可用技能清單。',
    parameters: {
      type: 'OBJECT',
      properties: {
        name: { type: 'STRING', description: '技能名稱（^[a-z0-9-]{2,40}$）' },
      },
      required: ['name'],
    },
  },
  {
    name: 'skill_manage',
    description: '管理可複用程序性技能與 SOP（list/create/patch/delete）。',
    parameters: {
      type: 'OBJECT',
      properties: {
        action: { type: 'STRING', description: 'list | create | patch | delete' },
        name: { type: 'STRING', description: '技能名稱 ^[a-z0-9-]{2,40}$（create/patch/delete 必填）' },
        description: { type: 'STRING', description: '80字內簡介（create 必填）' },
        content: { type: 'STRING', description: 'Markdown SOP 內容，上限2000字（create 必填）' },
        search: { type: 'STRING', description: '欲替換的唯一原文片段（patch 必填）' },
        replace: { type: 'STRING', description: '替換後的新片段（patch 必填）' },
        tags: { type: 'STRING', description: '逗號分隔標籤，最多5個（選填）' },
      },
      required: ['action'],
    },
  },
];

// 過濾掉任何試圖冒充核心名稱的插件，確保核心不可被覆寫
const CORE_NAME_SET = new Set<string>(PROTECTED_CORE_TOOLS);
const SAFE_CUSTOM_PLUGINS = CUSTOM_PLUGINS.filter((p) => !CORE_NAME_SET.has(p.declaration.name));

const ALWAYS_ON_CORE_TOOLS = new Set(['get_current_time', 'manage_todos', 'web_search', 'fetch_webpage']);
const UPGRADE_TOOL_NAMES = new Set([
  'request_self_upgrade',
  'check_upgrade_status',
  'fetch_upgrade_actions_status',
]);
const PET_CARE_TOOL_NAMES = new Set(['manage_pet_care_game']);
const PROACTIVE_TOOL_NAMES = new Set(['manage_proactive_messages']);
const SKILL_TOOL_NAMES = new Set(['skill_view', 'skill_manage']);
export const DESKTOP_TOOL_NAMES = new Set([
  'pc_clipboard',
  'pc_files',
  'pc_app_control',
  'pc_run_powershell',
  'pc_look_at_screen',
  'pc_gui_action',
]);
const SCOPED_TOOL_NAMES = new Set([
  ...UPGRADE_TOOL_NAMES,
  ...PET_CARE_TOOL_NAMES,
  ...PROACTIVE_TOOL_NAMES,
  ...SKILL_TOOL_NAMES,
  ...DESKTOP_TOOL_NAMES,
]);

const DESKTOP_TOOL_DECLARATIONS: ToolDeclaration[] = [
  {
    name: 'pc_clipboard',
    description: '讀取或寫入主人 Windows 電腦的剪貼簿文字（僅桌面版可用）。',
    parameters: {
      type: 'OBJECT',
      properties: {
        action: { type: 'STRING', description: 'read | write' },
        text: { type: 'STRING', description: '寫入剪貼簿的內容（write 必填）' },
      },
      required: ['action'],
    },
  },
  {
    name: 'pc_files',
    description: '管理主人電腦檔案與資料夾（list/read/write/mkdir/move/delete）。預設安全工作區為 workspace/（即 Documents/GeminiPetWorkspace）；亦可使用 desktop/、downloads/、documents/ 或完整路徑；工作區外寫入與任何刪除會觸發本機確認視窗。',
    parameters: {
      type: 'OBJECT',
      properties: {
        action: { type: 'STRING', description: 'list | read | write | mkdir | move | delete' },
        path: { type: 'STRING', description: '目標檔案或目錄路徑（如 workspace/note.md 或 desktop/）' },
        dest_path: { type: 'STRING', description: '搬移目的路徑（move 必填）' },
        content: { type: 'STRING', description: '寫入的 UTF-8 文字內容（write 必填）' },
        reason: { type: 'STRING', description: '簡述執行原因（高風險操作時顯示給主人確認）' },
      },
      required: ['action', 'path'],
    },
  },
  {
    name: 'pc_app_control',
    description: '查詢開啟中視窗、切換視窗焦點、開啟網址、媒體鍵控制，或啟動本機應用程式／檔案。',
    parameters: {
      type: 'OBJECT',
      properties: {
        action: { type: 'STRING', description: 'list_windows | focus_window | open_url | media_key | launch_app | open_path' },
        target: { type: 'STRING', description: '網址、程式名、檔案路徑、視窗關鍵字或媒體鍵(play_pause|next|prev|mute|vol_up|vol_down)' },
        reason: { type: 'STRING', description: '啟動程式或開檔時簡述原因' },
      },
      required: ['action'],
    },
  },
  {
    name: 'pc_run_powershell',
    description: '在主人電腦執行 PowerShell 指令以完成系統查詢、批次處理、腳本或複雜本機操作（每次皆會彈出本機確認視窗由主人批准）。',
    parameters: {
      type: 'OBJECT',
      properties: {
        command: { type: 'STRING', description: '要執行的單行或精簡 PowerShell 指令' },
        reason: { type: 'STRING', description: '向主人說明為何需要執行此指令' },
        cwd: { type: 'STRING', description: '選填工作目錄（預設為 workspace/）' },
      },
      required: ['command', 'reason'],
    },
  },
  {
    name: 'pc_look_at_screen',
    description: '在任務過程中重新擷取並觀察主人目前的電腦畫面。進行 GUI 滑鼠點擊前可設 for_gui=true 取得精準 0-1000 座標截圖；純閱讀摘要時保持預設即可。',
    parameters: {
      type: 'OBJECT',
      properties: {
        prompt: { type: 'STRING', description: '想特別確認的畫面重點' },
        for_gui: { type: 'BOOLEAN', description: 'true 時回傳截圖影像以定位 GUI 座標（僅 GUI 模式可用）' },
      },
    },
  },
];

const DESKTOP_GUI_TOOL_DECLARATIONS: ToolDeclaration[] = [
  {
    name: 'pc_gui_action',
    description: '在主人電腦畫面執行 GUI 滑鼠與鍵盤操作（僅桌面版且開啟 GUI 操控授權時可用）。座標 x, y 一律使用 0-1000 正規化比例（左上角 0,0，右下角 1000,1000）；點擊／輸入／執行性快捷鍵會彈出原生視窗由主人批准。',
    parameters: {
      type: 'OBJECT',
      properties: {
        action: { type: 'STRING', description: 'move | click | double_click | right_click | scroll | type_text | hotkey' },
        x: { type: 'NUMBER', description: '目標水平正規化座標 0-1000（move/click/scroll 必填）' },
        y: { type: 'NUMBER', description: '目標垂直正規化座標 0-1000（move/click/scroll 必填）' },
        delta_y: { type: 'NUMBER', description: '滾動格數（正數向上、負數向下，如 -3）' },
        text: { type: 'STRING', description: '要輸入的文字內容（type_text 必填）' },
        keys: { type: 'STRING', description: '快捷鍵組合（hotkey 必填，如 ctrl+c、alt+tab、enter、escape）' },
        reason: { type: 'STRING', description: '操作目的說明（顯示於原生確認視窗）' },
      },
      required: ['action'],
    },
  },
];

const UPGRADE_INTENT_PATTERN =
  /升級|upgrade|新增功能|加一個|修改功能|刪除功能|移除功能|插件|plugin|進度|介面|ui|外觀|配色|主題|排版|按鈕|畫面|貼圖規則|作息規則|github|actions|workflow|\bpr\b|部署|deploy/i;
const PET_CARE_INTENT_PATTERN =
  /餵|吃|食|點心|零食|小魚乾|蛋糕|咖啡|肚子|餓|活力|能量|猜拳|石頭|剪刀|布|接愛心|愛心|小遊戲|玩遊戲|\bgame\b|\bfeed\b|\bsnack\b|\brps\b/i;
const PROACTIVE_INTENT_PATTERN =
  /提醒|排程|定時|鬧鐘|主動訊息|主動通知|閒置|追蹤升級|追蹤進度|回報升級|叫醒|幾點叫|分鐘後|proactive|schedule|remind|alarm|timer/i;
const SKILL_INTENT_PATTERN =
  /技能|\bskill\b|記住流程|\bsop\b|步驟|下次這樣做|照這個流程|工作流|標準流程|避坑/i;
const CORE_ONLY_INTENT_PATTERN =
  /幾點|時間|日期|星期|\btime\b|待辦|todo|清單|記下|備忘|https?:\/\/|網頁|連結|網址|文章|摘要|搜尋|搜索|搵下|查下|查詢|\bsearch\b|\bgoogle\b|天氣|新聞|股價|匯率|攻略|最新|幾錢|價錢|邊度|幾時出|版本|更新|評測|賽果|比分/i;

export function getAllToolDeclarations(
  includeDesktopTools = false,
  includeGuiTools = false
): ToolDeclaration[] {
  return [
    ...CORE_TOOL_DECLARATIONS,
    ...(includeDesktopTools ? DESKTOP_TOOL_DECLARATIONS : []),
    ...(includeDesktopTools && includeGuiTools ? DESKTOP_GUI_TOOL_DECLARATIONS : []),
    ...SAFE_CUSTOM_PLUGINS.map((p) => p.declaration),
  ];
}

export function getToolDeclarationsForIntent(
  userMessage: string,
  tier?: ComplexityTier,
  hasSavedSkills = false,
  includeDesktopTools = false,
  includeGuiTools = false
): ToolDeclaration[] {
  const allDeclarations = getAllToolDeclarations(includeDesktopTools, includeGuiTools);
  if (tier === 'complex' || includeDesktopTools) {
    return allDeclarations;
  }

  const trimmed = userMessage.trim();
  const wantsUpgrade = UPGRADE_INTENT_PATTERN.test(trimmed);
  const wantsPetCare = PET_CARE_INTENT_PATTERN.test(trimmed);
  const wantsProactive = PROACTIVE_INTENT_PATTERN.test(trimmed);
  const wantsSkillsIntent = SKILL_INTENT_PATTERN.test(trimmed);
  const wantsSkills = hasSavedSkills || wantsSkillsIntent;
  const wantsCoreOnly = CORE_ONLY_INTENT_PATTERN.test(trimmed);

  // 無法明確分類時，安全回退掛載全部工具，避免漏判
  if (!wantsUpgrade && !wantsPetCare && !wantsProactive && !wantsSkillsIntent && !wantsCoreOnly) {
    return allDeclarations;
  }

  return allDeclarations.filter((decl) => {
    if (ALWAYS_ON_CORE_TOOLS.has(decl.name)) return true;
    if (UPGRADE_TOOL_NAMES.has(decl.name)) return wantsUpgrade;
    if (PET_CARE_TOOL_NAMES.has(decl.name)) return wantsPetCare;
    if (PROACTIVE_TOOL_NAMES.has(decl.name)) return wantsProactive;
    if (SKILL_TOOL_NAMES.has(decl.name)) return wantsSkills;
    // 其他未分類的未來自訂插件預設保留，避免影響後續自我升級擴充
    return !SCOPED_TOOL_NAMES.has(decl.name);
  });
}

export async function executeAgentTool(
  name: string,
  args: Record<string, unknown>,
  ctx: {
    userId: string;
    stateSvc: StateService;
    env: Env;
    waitUntil?: (p: Promise<unknown>) => void;
  }
): Promise<Record<string, unknown>> {
  try {
    const builtinResult = await executeBuiltinTool(name, args, ctx, SAFE_CUSTOM_PLUGINS);
    if (builtinResult !== null) {
      return builtinResult;
    }

    // 執行自訂插件（獨立沙盒攔截，避免單一插件異常拖垮核心）
    const plugin = SAFE_CUSTOM_PLUGINS.find((p) => p.declaration.name === name);
    if (plugin) {
      return await plugin.execute(args, { userId: ctx.userId, stateSvc: ctx.stateSvc });
    }

    return { error: `未知工具：${name}` };
  } catch (err) {
    return { error: `工具 ${name} 執行異常：${err instanceof Error ? err.message : String(err)}` };
  }
}
