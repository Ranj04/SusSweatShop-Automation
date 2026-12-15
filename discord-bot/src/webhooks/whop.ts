import express, { Request, Response, Router } from 'express';
import crypto from 'crypto';
import { Client } from 'discord.js';
import { config } from '../config';
import { settingsRepo } from '../database/repositories/settings';
import { subscriptionsRepo } from '../database/repositories/subscriptions';
import { logger } from '../utils/logger';

/**
 * Whop Webhook Events:
 * - membership.went_valid: Subscription became active
 * - membership.went_invalid: Subscription expired/canceled
 * - membership.cancelled: User canceled (may still have access until end of period)
 */

interface WhopWebhookPayload {
  action: string;
  data: {
    id: string;
    product: { id: string; name: string };
    user: {
      id: string;
      username: string;
      email: string;
      discord?: {
        id: string;
        username: string;
      };
    };
    status: string;
    valid: boolean;
    cancel_at_period_end: boolean;
    created_at: number;
    renewal_period_start: number;
    renewal_period_end: number;
  };
}

let discordClient: Client | null = null;

export function setDiscordClient(client: Client): void {
  discordClient = client;
}

export function createWhopRouter(
  getSecret: () => string = () => config.whop.webhookSecret
): Router {
  const router = Router();

  // GET handler for Whop webhook verification
  router.get('/whop', (req: Request, res: Response) => {
    logger.info('Whop webhook verification request received');
    res.status(200).json({
      status: 'ok',
      message: 'SUSSWEATSHOP Whop webhook endpoint is ready'
    });
  });

  router.post('/whop', express.raw({ type: () => true, limit: '1mb' }), async (req: Request, res: Response) => {
    try {
      const secret = getSecret();
      if (!secret) {
        logger.error('Whop webhook secret not configured');
        res.status(503).json({ error: 'Webhook not configured' });
        return;
      }

      const rawBody = req.body;
      if (!Buffer.isBuffer(rawBody) || !verifyWhopSignature(rawBody, req.headers, secret)) {
        logger.warn('Invalid Whop webhook signature');
        res.status(401).json({ error: 'Invalid signature' });
        return;
      }

      let payload: unknown;
      try {
        payload = JSON.parse(rawBody.toString('utf8'));
      } catch {
        res.status(400).json({ error: 'Invalid JSON' });
        return;
      }

      if (!isWhopWebhookPayload(payload)) {
        res.status(400).json({ error: 'Invalid payload' });
        return;
      }

      logger.info(`Whop webhook received: ${payload.action}`, {
        userId: payload.data.user.id,
        discordId: payload.data.user.discord?.id,
      });

      // Handle the event
      await handleWebhookEvent(payload);

      res.status(200).json({ success: true });
    } catch (error) {
      logger.error('Error processing Whop webhook', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  return router;
}

function getHeader(
  headers: Record<string, string | string[] | undefined>,
  name: string
): string | undefined {
  const entry = Object.entries(headers).find(([key]) => key.toLowerCase() === name);
  const value = entry?.[1];
  return Array.isArray(value) ? value[0] : value;
}

function safeEqual(actual: Buffer, expected: Buffer): boolean {
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

export function verifyWhopSignature(
  rawBody: Buffer,
  headers: Record<string, string | string[] | undefined>,
  secret: string,
  nowSeconds = Math.floor(Date.now() / 1000)
): boolean {
  if (!secret) {
    return false;
  }

  const webhookId = getHeader(headers, 'webhook-id');
  const timestampHeader = getHeader(headers, 'webhook-timestamp');
  const standardSignature = getHeader(headers, 'webhook-signature');

  if (webhookId && timestampHeader && standardSignature) {
    if (!/^-?\d+$/.test(timestampHeader)) {
      return false;
    }

    const timestamp = Number(timestampHeader);
    if (!Number.isSafeInteger(timestamp) || Math.abs(nowSeconds - timestamp) > 300) {
      return false;
    }

    const signedContent = Buffer.concat([
      Buffer.from(`${webhookId}.${timestampHeader}.`, 'utf8'),
      rawBody,
    ]);
    const expected = crypto.createHmac('sha256', secret).update(signedContent).digest();

    return standardSignature.split(/\s+/).some((entry) => {
      const separator = entry.indexOf(',');
      if (separator === -1 || entry.slice(0, separator) !== 'v1') {
        return false;
      }

      try {
        const actual = Buffer.from(entry.slice(separator + 1), 'base64');
        return safeEqual(actual, expected);
      } catch {
        return false;
      }
    });
  }

  const legacySignature = getHeader(headers, 'whop-signature')
    ?? getHeader(headers, 'x-whop-signature');
  if (!legacySignature) {
    return false;
  }

  const signatureHex = legacySignature.startsWith('sha256=')
    ? legacySignature.slice('sha256='.length)
    : legacySignature;

  if (!/^[a-fA-F0-9]+$/.test(signatureHex) || signatureHex.length % 2 !== 0) {
    return false;
  }

  const expected = crypto.createHmac('sha256', secret).update(rawBody).digest();
  const actual = Buffer.from(signatureHex, 'hex');
  return safeEqual(actual, expected);
}

function isWhopWebhookPayload(payload: unknown): payload is WhopWebhookPayload {
  if (!payload || typeof payload !== 'object') {
    return false;
  }

  const candidate = payload as {
    action?: unknown;
    data?: { user?: { id?: unknown } };
  };

  return typeof candidate.action === 'string'
    && candidate.action.trim().length > 0
    && !!candidate.data
    && typeof candidate.data === 'object'
    && !!candidate.data.user
    && typeof candidate.data.user === 'object'
    && typeof candidate.data.user.id === 'string';
}

async function handleWebhookEvent(payload: WhopWebhookPayload): Promise<void> {
  const { action, data } = payload;
  const discordId = data.user.discord?.id;
  const whopCustomerId = data.user.id;

  if (!discordId) {
    logger.warn('Whop webhook: No Discord ID linked', { whopCustomerId });
    return;
  }

  switch (action) {
    case 'membership.went_valid':
      await handleSubscriptionActive(discordId, whopCustomerId);
      break;

    case 'membership.went_invalid':
      await handleSubscriptionInvalid(discordId, whopCustomerId);
      break;

    case 'membership.cancelled':
      // User canceled but may still have access until period end
      logger.info(`Subscription canceled (still active until period end): ${discordId}`);
      subscriptionsRepo.upsert(discordId, whopCustomerId, 'active');
      break;

    default:
      logger.debug(`Unhandled Whop event: ${action}`);
  }
}

async function handleSubscriptionActive(discordId: string, whopCustomerId: string): Promise<void> {
  logger.info(`Subscription active: ${discordId}`);

  // Save to database
  subscriptionsRepo.upsert(discordId, whopCustomerId, 'active');

  // Assign Premium role
  if (discordClient) {
    await assignPremiumRole(discordId);
  }
}

async function handleSubscriptionInvalid(discordId: string, whopCustomerId: string): Promise<void> {
  logger.info(`Subscription invalid: ${discordId}`);

  // Update database
  subscriptionsRepo.upsert(discordId, whopCustomerId, 'expired');

  // Remove Premium role
  if (discordClient) {
    await removePremiumRole(discordId);
  }
}

async function assignPremiumRole(discordId: string): Promise<void> {
  try {
    const guild = discordClient?.guilds.cache.get(config.discord.guildId);
    if (!guild) return;

    const premiumRoleId = settingsRepo.get('premiumRoleId');
    if (!premiumRoleId) {
      logger.warn('Premium role not configured');
      return;
    }

    const role = guild.roles.cache.get(premiumRoleId);
    if (!role) {
      logger.warn(`Premium role ${premiumRoleId} not found`);
      return;
    }

    const member = await guild.members.fetch(discordId).catch(() => null);
    if (!member) {
      logger.warn(`Member ${discordId} not found in guild`);
      return;
    }

    await member.roles.add(role);
    logger.info(`Assigned Premium role to ${member.user.tag}`);

    // Optionally DM the user
    try {
      await member.send({
        content: `🎉 **Welcome to SUSSWEATSHOP Premium!**\n\n` +
          `Your subscription is now active. You have access to:\n` +
          `• VIP Picks Channel\n` +
          `• Early Access to plays\n` +
          `• Detailed analysis\n` +
          `• And more!\n\n` +
          `Thanks for supporting us. Let's get this bread! 💰`,
      });
    } catch {
      // DMs may be disabled
    }
  } catch (error) {
    logger.error('Error assigning premium role', error);
  }
}

async function removePremiumRole(discordId: string): Promise<void> {
  try {
    const guild = discordClient?.guilds.cache.get(config.discord.guildId);
    if (!guild) return;

    const premiumRoleId = settingsRepo.get('premiumRoleId');
    if (!premiumRoleId) return;

    const role = guild.roles.cache.get(premiumRoleId);
    if (!role) return;

    const member = await guild.members.fetch(discordId).catch(() => null);
    if (!member) return;

    if (member.roles.cache.has(premiumRoleId)) {
      await member.roles.remove(role);
      logger.info(`Removed Premium role from ${member.user.tag}`);
    }
  } catch (error) {
    logger.error('Error removing premium role', error);
  }
}
