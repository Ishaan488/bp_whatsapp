import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

dotenv.config({ quiet: true });

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const PROJECT_ROOT = path.resolve(__dirname, '..');

function envBool(defaultValue) {
  return z.preprocess((value) => {
    if (value === undefined || value === null || value === '') {
      return defaultValue;
    }
    if (typeof value === 'boolean') return value;
    const normalized = String(value).trim().toLowerCase();
    if (['true', '1', 'yes', 'on'].includes(normalized)) return true;
    if (['false', '0', 'no', 'off'].includes(normalized)) return false;
    return value;
  }, z.boolean());
}

function envInt(defaultValue, { min = 0, max = Number.MAX_SAFE_INTEGER } = {}) {
  return z.preprocess((value) => {
    if (value === undefined || value === null || value === '') {
      return defaultValue;
    }
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : value;
  }, z.number().int().min(min).max(max));
}

function envString(defaultValue = '') {
  return z.preprocess((value) => {
    if (value === undefined || value === null) return defaultValue;
    return String(value).trim();
  }, z.string());
}

const configSchema = z.object({
  PORT: envInt(3000, { min: 0, max: 65535 }),
  NODE_ENV: envString('development'),
  APP_BASE_URL: envString('http://localhost:3000'),
  DRY_RUN: envBool(true),
  DEFAULT_COUNTRY_CODE: envString('91'),

  ADMIN_PASSWORD: envString(''),

  WHATSAPP_API_VERSION: envString('v27.0'),
  WHATSAPP_PHONE_NUMBER_ID: envString(''),
  WHATSAPP_ACCESS_TOKEN: envString(''),
  WHATSAPP_VERIFY_TOKEN: envString('change-me-local-verify-token'),
  WHATSAPP_APP_SECRET: envString(''),
  WHATSAPP_SEND_MODE: z.preprocess((v) => {
    const s = String(v ?? '').trim().toLowerCase();
    return s === 'template' ? 'template' : s === 'image' || s === '' ? 'image' : s;
  }, z.enum(['image', 'template'])),
  WHATSAPP_TEMPLATE_NAME: envString('weekly_poster_note'),
  WHATSAPP_TEMPLATE_LANG: envString('en_US'),
  ADMIN_PHONE_NUMBER: envString(''),
  BROADCAST_DELAY_MS: envInt(250, { min: 0, max: 60000 }),

  GEMINI_API_KEY: envString(''),
  GEMINI_PRIMARY_MODEL: envString('gemini-3.8-flash'),
  GEMINI_FALLBACK_MODEL: envString('gemini-3.5-flash-lite'),
  GEMINI_IMAGE_MODEL: envString('gemini-3.1-flash-image'),

  GOOGLE_CLIENT_ID: envString(''),
  GOOGLE_CLIENT_SECRET: envString(''),
  GOOGLE_REDIRECT_URI: envString('http://localhost:3000/auth/google/callback'),

  COMPANY_NAME: envString('bajpai printers'),
  COMPANY_TAGLINE: envString('35, Jagannath Ganj, Unnao - 209 801 (U.P.)'),
  COMPANY_CONTACT: envString(
    '8009334488 (Rahul Bajpai) · 8090334488, 7080334488 (Office) | For Flex: 8604334488 (Saurabh Chauhan)',
  ),

  CRON_ENABLED: envBool(false),
  CRON_SCHEDULE: envString('0 9 * * 1'),
  CRON_TIMEZONE: envString('Asia/Kolkata'),

  DB_PATH: envString('./data/app.db'),
});

export function loadConfig(env = process.env) {
  const parsed = configSchema.safeParse(env);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${details}`);
  }

  const data = parsed.data;
  const resolvedDbPath =
    data.DB_PATH === ':memory:' ? ':memory:' : path.resolve(PROJECT_ROOT, data.DB_PATH);

  return {
    ...data,
    DB_PATH: resolvedDbPath,
    APP_BASE_URL: data.APP_BASE_URL.replace(/\/+$/, ''),
    DEFAULT_COUNTRY_CODE: data.DEFAULT_COUNTRY_CODE.replace(/\D/g, '') || '91',
    FONTS_DIR: path.join(PROJECT_ROOT, 'assets', 'fonts'),
    PUBLIC_DIR: path.join(PROJECT_ROOT, 'public'),
    ILLUSTRATIONS_DIR: path.join(PROJECT_ROOT, 'data', 'illustrations'),
  };
}

export const config = loadConfig();
