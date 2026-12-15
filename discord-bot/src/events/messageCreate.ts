import { Client, Events, Message } from 'discord.js';
import { logger } from '../utils/logger';
import { settingsRepo } from '../database/repositories/settings';
import { activityRepo } from '../database/repositories/activity';
import { introductionsRepo } from '../database/repositories/introductions';
import { hasLinkAndImage, postToTwitter } from '../services/twitter';

export function registerMessageCreateEvent(client: Client): void {
  client.on(Events.MessageCreate, async (message: Message) => {
    // Ignore bots
    if (message.author.bot) return;

    // Ignore DMs
    if (!message.guild) return;

    // Track activity in configured channels
    await trackActivity(message);

    // Handle introduction posts
    await handleIntroduction(message);

    // Auto-post to Twitter when pick with link + image is posted
    await handleTwitterAutoPost(message);
  });
}

async function trackActivity(message: Message): Promise<void> {
  const trackedChannels = settingsRepo.getTrackedChannels();
  const sweatsChannelId = settingsRepo.getChannelId('sweats');

  // Always track sweats channel
  if (sweatsChannelId) {
    trackedChannels.push(sweatsChannelId);
  }

  // Check if message is in a tracked channel or thread
  const channelId = message.channel.isThread()
    ? message.channel.parentId || message.channel.id
    : message.channel.id;

  if (!trackedChannels.includes(channelId)) return;

  try {
    activityRepo.trackMessage(message.author.id, channelId);
  } catch (error) {
    logger.error('Error tracking activity', error);
  }
}

async function handleIntroduction(message: Message): Promise<void> {
  const introChannelId = settingsRepo.getChannelId('introductions');
  if (!introChannelId) return;

  // Check if message is in introductions channel
  if (message.channel.id !== introChannelId) return;

  // Check if user has already introduced themselves
  if (introductionsRepo.hasIntroduced(message.author.id)) return;

  // Message too short? Probably not a real intro
  if (message.content.length < 20) return;

  try {
    // Mark as introduced
    introductionsRepo.markIntroduced(message.author.id);

    // React with checkmark
    await message.react('✅');

    // Assign Member role if configured
    const memberRoleId = settingsRepo.get('memberRoleId');
    if (memberRoleId && message.member) {
      const role = message.guild?.roles.cache.get(memberRoleId);
      if (role) {
        await message.member.roles.add(role);
        logger.info(`Assigned Member role to ${message.author.tag}`);
      }
    }

    logger.info(`New introduction from ${message.author.tag}`);
  } catch (error) {
    logger.error('Error handling introduction', error);
  }
}

/**
 * Auto-post to Twitter when a pick with both link and image is posted
 */
async function handleTwitterAutoPost(message: Message): Promise<void> {
  // Get the picks channel (freePicks or a configured Twitter channel)
  const picksChannelId = settingsRepo.getChannelId('freePicks');
  if (!picksChannelId) return;

  // Only trigger for messages in the picks channel
  if (message.channel.id !== picksChannelId) return;

  // Check if message has both a link AND an image
  const { hasLink, hasImage, link, imageUrl } = hasLinkAndImage(message);

  logger.info(`Checking message ${message.id} - hasLink: ${hasLink}, hasImage: ${hasImage}`);

  if (!hasLink || !hasImage) {
    logger.info(`Skipping Twitter post - needs both link AND image attachment`);
    return;
  }

  logger.info(`Pick detected with link + image from ${message.author.tag}`);
  logger.info(`Link: ${link}`);
  logger.info(`Image: ${imageUrl}`);

  try {
    // Small delay to let Discord fully process the message
    await new Promise(resolve => setTimeout(resolve, 3000));

    // Post to Twitter
    const success = await postToTwitter(message);

    if (success) {
      // React to show it was posted
      await message.react('🐦');
      logger.info(`Successfully posted to Twitter for message ${message.id}`);
    } else {
      // React with X to show it failed
      await message.react('❌');
      logger.error(`Failed to post to Twitter for message ${message.id}`);
    }
  } catch (error) {
    logger.error('Error in Twitter auto-post', error);
    try {
      await message.react('❌');
    } catch {
      // Reacting is best effort
    }
  }
}
