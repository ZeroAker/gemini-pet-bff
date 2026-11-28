import fs from 'node:fs';
import path from 'node:path';
import makeWASocket, {
  DisconnectReason,
  fetchLatestBaileysVersion,
  useMultiFileAuthState,
} from '@whiskeysockets/baileys';
import qrcode from 'qrcode-terminal';

function loadLocalEnvFiles() {
  const candidates = ['.env', '.env.local', '.dev.vars'];
  for (const file of candidates) {
    const fullPath = path.resolve(process.cwd(), file);
    if (!fs.existsSync(fullPath)) continue;
    const lines = fs.readFileSync(fullPath, 'utf8').split(/\r?\n/);
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eqIdx = trimmed.indexOf('=');
      if (eqIdx <= 0) continue;
      const key = trimmed.slice(0, eqIdx).trim();
      let val = trimmed.slice(eqIdx + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      if (!(key in process.env)) {
        process.env[key] = val;
      }
    }
  }
}

loadLocalEnvFiles();

const BFF_URL = (process.env.WA_BFF_URL || 'http://127.0.0.1:8787').replace(/\/+$/, '');
const BFF_TOKEN = process.env.BFF_ACCESS_TOKEN || '';
const USER_ID = process.env.WA_USER_ID || 'zero_main';
const AUTH_DIR = path.resolve(process.cwd(), '.wa-auth');

if (!BFF_TOKEN) {
  console.error('[WA-Bridge] 找不到 BFF_ACCESS_TOKEN！請於 .dev.vars、.env 或環境變數設定 BFF_ACCESS_TOKEN。');
  process.exit(1);
}

const groupNameCache = new Map();
const GROUP_CACHE_TTL_MS = 10 * 60 * 1000;

function normalizeJid(jid) {
  if (!jid || typeof jid !== 'string') return '';
  const [userPart, serverPart] = jid.split('@');
  if (!userPart || !serverPart) return jid;
  const cleanUser = userPart.split(':')[0];
  return `${cleanUser}@${serverPart}`;
}

function getJidUserPart(jid) {
  if (!jid || typeof jid !== 'string') return '';
  return jid.split('@')[0].split(':')[0];
}

function unwrapMessage(msgContent) {
  let curr = msgContent;
  for (let i = 0; i < 4 && curr; i++) {
    if (curr.ephemeralMessage?.message) {
      curr = curr.ephemeralMessage.message;
    } else if (curr.viewOnceMessage?.message) {
      curr = curr.viewOnceMessage.message;
    } else if (curr.viewOnceMessageV2?.message) {
      curr = curr.viewOnceMessageV2.message;
    } else if (curr.documentWithCaptionMessage?.message) {
      curr = curr.documentWithCaptionMessage.message;
    } else {
      break;
    }
  }
  return curr;
}

function extractContextInfo(msgContent) {
  const unwrapped = unwrapMessage(msgContent);
  if (!unwrapped || typeof unwrapped !== 'object') return null;
  const candidates = [
    unwrapped.extendedTextMessage,
    unwrapped.imageMessage,
    unwrapped.videoMessage,
    unwrapped.audioMessage,
    unwrapped.documentMessage,
    unwrapped.stickerMessage,
    unwrapped.buttonsResponseMessage,
    unwrapped.listResponseMessage,
  ];
  for (const part of candidates) {
    if (part && part.contextInfo) {
      return part.contextInfo;
    }
  }
  return null;
}

async function resolveGroupName(sock, groupJid) {
  const cached = groupNameCache.get(groupJid);
  if (cached && Date.now() - cached.ts < GROUP_CACHE_TTL_MS) {
    return cached.name;
  }
  try {
    const meta = await sock.groupMetadata(groupJid);
    const name = meta?.subject || 'WhatsApp 群組';
    groupNameCache.set(groupJid, { name, ts: Date.now() });
    return name;
  } catch {
    return 'WhatsApp 群組';
  }
}

async function pushAlertToBff(payload) {
  try {
    const res = await fetch(`${BFF_URL}/v1/pet/whatsapp/event`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${BFF_TOKEN}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      console.error(`[WA-Bridge] 推送失敗 (${res.status}): ${errText}`);
    } else {
      console.log(
        `[WA-Bridge] 已推送提示 [${payload.type}] 發訊者=${payload.sender}${payload.group_name ? ` 群組=${payload.group_name}` : ''}`
      );
    }
  } catch (err) {
    console.error('[WA-Bridge] 連線至 BFF 失敗:', err instanceof Error ? err.message : String(err));
  }
}

async function startBridge() {
  const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
  const { version } = await fetchLatestBaileysVersion();

  const sock = makeWASocket({
    version,
    auth: state,
    printQRInTerminal: false,
    syncFullHistory: false,
    markOnlineOnConnect: false,
  });

  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('connection.update', (update) => {
    const { connection, lastDisconnect, qr } = update;
    if (qr) {
      console.log('\n[WA-Bridge] 請用手機 WhatsApp 掃描以下 QR Code（設定 > 已連結裝置）：\n');
      qrcode.generate(qr, { small: true });
    }
    if (connection === 'open') {
      console.log(`[WA-Bridge] 已連線 WhatsApp！目標 BFF: ${BFF_URL} (uid=${USER_ID})`);
    }
    if (connection === 'close') {
      const statusCode = lastDisconnect?.error?.output?.statusCode;
      const shouldReconnect = statusCode !== DisconnectReason.loggedOut;
      console.warn(`[WA-Bridge] 連線中斷 (code=${statusCode})，${shouldReconnect ? '3 秒後自動重連...' : '已登出，請刪除 .wa-auth 後重新掃碼。'}`);
      if (shouldReconnect) {
        setTimeout(() => {
          startBridge().catch((err) => console.error('[WA-Bridge] 重連失敗:', err));
        }, 3000);
      }
    }
  });

  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify' || !Array.isArray(messages)) return;

    const myJid = normalizeJid(sock.user?.id || '');
    const myLid = normalizeJid(sock.user?.lid || '');
    const myIdentifiers = new Set([myJid, myLid].filter(Boolean));
    const myUserParts = new Set([getJidUserPart(myJid), getJidUserPart(myLid)].filter(Boolean));

    const isMe = (jid) => {
      if (!jid) return false;
      const norm = normalizeJid(jid);
      if (myIdentifiers.has(norm)) return true;
      const userPart = getJidUserPart(norm);
      return Boolean(userPart && myUserParts.has(userPart));
    };

    for (const msg of messages) {
      if (!msg?.key || !msg.message) continue;
      if (msg.key.fromMe) continue;

      const remoteJid = msg.key.remoteJid || '';
      if (!remoteJid || remoteJid === 'status@broadcast' || remoteJid.endsWith('@newsletter')) {
        continue;
      }

      const isGroup = remoteJid.endsWith('@g.us');
      const senderJid = isGroup ? msg.key.participant || '' : remoteJid;
      const sender = (msg.pushName || getJidUserPart(senderJid) || '未知聯絡人').trim();
      const msgId = msg.key.id || `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

      if (!isGroup) {
        await pushAlertToBff({
          uid: USER_ID,
          id: msgId,
          type: 'dm',
          sender,
          ts: Date.now(),
        });
        continue;
      }

      const ctxInfo = extractContextInfo(msg.message);
      if (!ctxInfo) continue;

      const mentionedList = Array.isArray(ctxInfo.mentionedJid) ? ctxInfo.mentionedJid : [];
      const isMentioned = mentionedList.some((jid) => isMe(jid));
      const isReplyToMe = Boolean(ctxInfo.participant && isMe(ctxInfo.participant));

      if (!isMentioned && !isReplyToMe) continue;

      const groupName = await resolveGroupName(sock, remoteJid);
      await pushAlertToBff({
        uid: USER_ID,
        id: msgId,
        type: isMentioned ? 'group_mention' : 'group_reply',
        sender,
        group_name: groupName,
        ts: Date.now(),
      });
    }
  });
}

startBridge().catch((err) => {
  console.error('[WA-Bridge] 啟動失敗:', err);
  process.exit(1);
});
