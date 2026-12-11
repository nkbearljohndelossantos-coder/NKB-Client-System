/**
 * Telegram Bot Service
 * Dispatches automated reminders, delivery receipts, and milestone alerts via Telegram Bot API.
 */

const https = require('https');
const db = require('../database/db');

/**
 * Get Telegram Bot Configuration from environment or database settings
 */
function getTelegramConfig() {
    let token = process.env.TELEGRAM_BOT_TOKEN || '';
    let defaultChatId = process.env.TELEGRAM_DEFAULT_CHAT_ID || '';
    let botUsername = process.env.TELEGRAM_BOT_USERNAME || 'NKBManufbot';

    // Check if dynamic system settings table has stored credentials
    try {
        const rows = db.prepare(`SELECT setting_key, setting_value FROM system_settings WHERE setting_key LIKE 'telegram_%'`).all();
        for (const row of rows) {
            if (row.setting_key === 'telegram_bot_token' && row.setting_value) token = row.setting_value.trim();
            if (row.setting_key === 'telegram_default_chat_id' && row.setting_value) defaultChatId = row.setting_value.trim();
            if (row.setting_key === 'telegram_bot_username' && row.setting_value) botUsername = row.setting_value.trim().replace(/^@/, '');
        }
    } catch (_) {}

    return {
        botToken: token,
        defaultChatId: defaultChatId,
        botUsername: botUsername ? botUsername.replace(/^@/, '') : 'NKBManufbot'
    };
}

/**
 * Helper for GET requests to Telegram Bot API
 */
function telegramGet(method) {
    return new Promise((resolve) => {
        const config = getTelegramConfig();
        const token = config.botToken;

        if (!token) {
            return resolve({ success: false, error: 'TELEGRAM_BOT_TOKEN not configured.' });
        }

        const options = {
            hostname: 'api.telegram.org',
            port: 443,
            path: `/bot${token}/${method}`,
            method: 'GET',
            timeout: 8000
        };

        const req = https.request(options, (res) => {
            let body = '';
            res.on('data', (chunk) => { body += chunk; });
            res.on('end', () => {
                try {
                    const parsed = JSON.parse(body);
                    if (parsed.ok) {
                        return resolve({ success: true, result: parsed.result });
                    }
                    return resolve({
                        success: false,
                        error: parsed.description || 'Telegram API error.'
                    });
                } catch (e) {
                    return resolve({ success: false, error: e.message });
                }
            });
        });

        req.on('timeout', () => {
            req.destroy();
            resolve({ success: false, error: 'Connection to Telegram timed out.' });
        });

        req.on('error', (err) => {
            resolve({ success: false, error: err.message });
        });

        req.end();
    });
}

/**
 * Send a message via Telegram Bot API (POST https://api.telegram.org/bot<TOKEN>/sendMessage)
 *
 * @param {Object} options
 * @param {string|number} [options.chatId] - Recipient numeric chat_id or @channel_username
 * @param {string} options.text - Formatted message text
 * @param {string} [options.parseMode='HTML'] - 'HTML' or 'Markdown'
 * @returns {Promise<{success: boolean, messageId?: number, needsChatId?: boolean, botUsername?: string, error?: string}>}
 */
function sendTelegramMessage({ chatId, text, parseMode = 'HTML' }) {
    return new Promise((resolve) => {
        const config = getTelegramConfig();
        const token = config.botToken;
        const targetChatId = (chatId !== undefined && chatId !== null && String(chatId).trim() !== '')
            ? String(chatId).trim()
            : config.defaultChatId;

        if (!token) {
            console.log('[TelegramBot] Notice: TELEGRAM_BOT_TOKEN not configured.');
            return resolve({
                success: false,
                simulated: true,
                error: 'TELEGRAM_BOT_TOKEN not configured in environment or settings.'
            });
        }

        if (!targetChatId) {
            console.log('[TelegramBot] Notice: No recipient chat_id or default chat_id specified.');
            return resolve({
                success: false,
                simulated: true,
                needsChatId: true,
                botUsername: config.botUsername,
                error: `No Telegram Chat ID configured. Message @${config.botUsername} on Telegram (/start) and link your Chat ID.`
            });
        }

        const payload = JSON.stringify({
            chat_id: targetChatId,
            text: text,
            parse_mode: parseMode,
            disable_web_page_preview: false
        });

        const options = {
            hostname: 'api.telegram.org',
            port: 443,
            path: `/bot${token}/sendMessage`,
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Content-Length': Buffer.byteLength(payload)
            },
            timeout: 10000
        };

        const req = https.request(options, (res) => {
            let body = '';
            res.on('data', (chunk) => { body += chunk; });
            res.on('end', () => {
                try {
                    const parsed = JSON.parse(body);
                    if (parsed.ok) {
                        return resolve({
                            success: true,
                            messageId: parsed.result?.message_id,
                            chatId: parsed.result?.chat?.id ? String(parsed.result.chat.id) : targetChatId,
                            chat: parsed.result?.chat
                        });
                    } else {
                        console.warn('[TelegramBot] API Error:', parsed.description);
                        return resolve({
                            success: false,
                            botUsername: config.botUsername,
                            error: parsed.description || 'Telegram API returned not ok'
                        });
                    }
                } catch (jsonErr) {
                    return resolve({
                        success: false,
                        error: `Invalid response from Telegram: ${jsonErr.message}`
                    });
                }
            });
        });

        req.on('timeout', () => {
            req.destroy();
            resolve({ success: false, error: 'Telegram API request timed out.' });
        });

        req.on('error', (err) => {
            console.warn('[TelegramBot] Network Error:', err.message);
            resolve({ success: false, error: err.message });
        });

        req.write(payload);
        req.end();
    });
}

/**
 * Fetch recent incoming chats from Telegram Bot API (getUpdates) to auto-detect Chat IDs
 */
async function getTelegramUpdates() {
    const res = await telegramGet('getUpdates?limit=30');
    if (!res.success) return { success: false, chats: [], error: res.error };

    const chatMap = new Map();
    for (const upd of (res.result || [])) {
        const msg = upd.message || upd.edited_message || upd.channel_post || upd.my_chat_member;
        const chat = msg?.chat || upd.callback_query?.message?.chat;
        if (!chat || !chat.id) continue;
        const idStr = String(chat.id);
        chatMap.set(idStr, {
            chatId: idStr,
            type: chat.type || 'private',
            title: chat.title || [chat.first_name, chat.last_name].filter(Boolean).join(' ') || chat.username || idStr,
            username: chat.username || null,
            lastMessage: msg?.text || msg?.caption || '(started bot)',
            date: msg?.date ? new Date(msg.date * 1000).toISOString() : null
        });
    }

    return {
        success: true,
        chats: Array.from(chatMap.values()).reverse()
    };
}

/**
 * Generate a direct web/app Telegram share or bot deep link
 */
function getTelegramUrl(targetUsernameOrChat, text = '') {
    const config = getTelegramConfig();
    const cleanTarget = targetUsernameOrChat ? String(targetUsernameOrChat).trim().replace(/^@/, '') : '';
    const cleanBot = config.botUsername ? config.botUsername.replace(/^@/, '') : 'NKBManufbot';

    const encodedText = encodeURIComponent(text);

    // If direct username is provided (e.g., 'john_doe')
    if (cleanTarget && !cleanTarget.startsWith('-') && !/^\d+$/.test(cleanTarget)) {
        return `https://t.me/${cleanTarget}`;
    }

    // Direct Telegram share link
    if (encodedText) {
        return `https://t.me/share/url?url=${encodeURIComponent('https://my.nkbmanufacturing.com')}&text=${encodedText}`;
    }

    return `https://t.me/${cleanBot}`;
}

/**
 * Test Telegram Bot connection by querying getMe
 */
async function testTelegramConnection() {
    const res = await telegramGet('getMe');
    if (res.success) {
        return { success: true, bot: res.result };
    }
    return { success: false, error: res.error };
}

/**
 * Send a photo (JPEG/PNG Buffer) via Telegram Bot API (POST https://api.telegram.org/bot<TOKEN>/sendPhoto)
 *
 * @param {Object} options
 * @param {string|number} [options.chatId] - Recipient numeric chat_id or @channel_username (falls back to defaultChatId)
 * @param {Buffer} options.imageBuffer - Binary image buffer
 * @param {string} [options.filename='so-receipt.jpg'] - Filename for Telegram upload
 * @param {string} [options.caption=''] - Optional photo caption
 * @param {string} [options.parseMode='HTML'] - 'HTML' or 'Markdown'
 * @returns {Promise<{success: boolean, messageId?: number, chatId?: string, needsChatId?: boolean, botUsername?: string, error?: string}>}
 */
function sendTelegramPhoto({ chatId, imageBuffer, filename = 'so-receipt.jpg', caption = '', parseMode = 'HTML' }) {
    return new Promise((resolve) => {
        const config = getTelegramConfig();
        const token = config.botToken;
        const targetChatId = (chatId !== undefined && chatId !== null && String(chatId).trim() !== '')
            ? String(chatId).trim()
            : config.defaultChatId;

        if (!token) {
            return resolve({
                success: false,
                needsToken: true,
                botUsername: config.botUsername,
                error: 'Telegram Bot Token is not configured.'
            });
        }

        if (!targetChatId) {
            return resolve({
                success: false,
                needsChatId: true,
                botUsername: config.botUsername,
                error: 'No Telegram group/chat ID configured. Set Default Group Chat ID in Telegram Settings.'
            });
        }

        if (!imageBuffer || !Buffer.isBuffer(imageBuffer) || imageBuffer.length === 0) {
            return resolve({ success: false, error: 'Image buffer is empty or invalid.' });
        }

        const boundary = '----NKBTelegramBoundary' + Date.now().toString(16) + Math.random().toString(16).slice(2);
        const parts = [];
        const addField = (name, value) => {
            parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`, 'utf8'));
        };

        addField('chat_id', targetChatId);
        if (caption) {
            addField('caption', caption);
            addField('parse_mode', parseMode);
        }

        const safeFilename = String(filename || 'so-receipt.jpg').replace(/[^a-zA-Z0-9._-]/g, '_');
        parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="photo"; filename="${safeFilename}"\r\nContent-Type: image/jpeg\r\n\r\n`, 'utf8'));
        parts.push(imageBuffer);
        parts.push(Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8'));

        const bodyBuffer = Buffer.concat(parts);

        const options = {
            hostname: 'api.telegram.org',
            port: 443,
            path: `/bot${token}/sendPhoto`,
            method: 'POST',
            headers: {
                'Content-Type': `multipart/form-data; boundary=${boundary}`,
                'Content-Length': bodyBuffer.length
            },
            timeout: 20000
        };

        const req = https.request(options, (res) => {
            let body = '';
            res.on('data', (chunk) => { body += chunk; });
            res.on('end', () => {
                try {
                    const parsed = JSON.parse(body);
                    if (parsed.ok) {
                        return resolve({
                            success: true,
                            messageId: parsed.result?.message_id,
                            chatId: targetChatId
                        });
                    }
                    return resolve({
                        success: false,
                        botUsername: config.botUsername,
                        error: parsed.description || 'Telegram sendPhoto error.'
                    });
                } catch (e) {
                    return resolve({ success: false, error: e.message });
                }
            });
        });

        req.on('timeout', () => {
            req.destroy();
            resolve({ success: false, error: 'Telegram photo upload timed out.' });
        });

        req.on('error', (err) => {
            resolve({ success: false, error: err.message });
        });

        req.write(bodyBuffer);
        req.end();
    });
}

module.exports = {
    getTelegramConfig,
    sendTelegramMessage,
    sendTelegramPhoto,
    getTelegramUpdates,
    getTelegramUrl,
    testTelegramConnection
};
