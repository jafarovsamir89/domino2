import type { IncomingHttpHeaders } from "node:http";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { Observable, Subject } from "rxjs";

import { ConflictException, BadRequestException, ForbiddenException, Injectable, NotFoundException, UnauthorizedException } from "@nestjs/common";
import { initializeApp, getApps } from "firebase-admin/app";
import { getMessaging } from "firebase-admin/messaging";
import type { MessageEvent } from "@nestjs/common";
import { Prisma, type CoinLedgerType } from "@prisma/client";

import { AuthService } from "../auth/auth.service.js";
import { CHAT_MESSAGE_FLOOD_MAX, CHAT_MESSAGE_FLOOD_WINDOW_MS, maskProfanity } from "./chatModeration.js";
import { PrismaService } from "../prisma/prisma.service.js";

type PlayerSummary = {
  id: string;
  displayName: string;
  avatarSeed: string | null;
  avatarUrl: string | null;
  isGuest: boolean;
  createdAt?: Date | string | null;
};

type ModerationState = {
  blockStatus: "self" | "none" | "blocked_by_you" | "blocked_you" | "blocked_both";
  currentPlayerBanned: boolean;
  targetPlayerBanned: boolean;
  blocked: boolean;
  blockedByCurrent: boolean;
  blockedByTarget: boolean;
};

type FriendRow = {
  id: string;
  status: string;
  note: string | null;
  createdAt: string;
  updatedAt: string;
  respondedAt: string | null;
  relation: "incoming" | "outgoing" | "accepted";
  friend: PlayerSummary;
};

type RoomInviteRow = {
  id: string;
  status: string;
  roomId: string;
  roomCode: string | null;
  roomMode: string;
  stakeKey: string | null;
  stakeAmount: number;
  humanSeats: number;
  totalPlayers: number;
  isTeamMode: boolean;
  note: string | null;
  createdAt: string;
  updatedAt: string;
  respondedAt: string | null;
  expiresAt: string | null;
  inviter: PlayerSummary;
  invitee: PlayerSummary;
};

type PlayInviteRow = {
  id: string;
  gameMode: string | null;
  roomId: string | null;
  roomCode: string | null;
  stakeKey: string | null;
  stakeAmount: number;
  humanSeats: number;
  totalPlayers: number;
  isTeamMode: boolean;
  status: string;
  kind: "play";
  note: string | null;
  createdAt: string;
  updatedAt: string;
  respondedAt: string | null;
  expiresAt: string | null;
  inviter: PlayerSummary;
  invitee: PlayerSummary;
};

type GiftCatalogRow = {
  id: string;
  key: string;
  name: string;
  description: string | null;
  assetKey: string;
  coinCost: number;
  exchangeRateBps: number;
  rarity: string;
  sortOrder: number;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
};

type GiftInventoryRow = {
  id: string;
  playerId: string;
  giftCatalogId: string;
  quantity: number;
  receivedCount: number;
  sentCount: number;
  exchangedCount: number;
  lastReceivedAt: Date | null;
  lastSentAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  catalog: GiftCatalogRow;
};

type GiftTransactionRow = {
  id: string;
  senderPlayerId: string;
  recipientPlayerId: string;
  giftCatalogId: string;
  giftKeySnapshot: string;
  giftNameSnapshot: string;
  assetKeySnapshot: string;
  coinCost: number;
  exchangeValue: number;
  contextType: string;
  contextId: string | null;
  note: string | null;
  status: string;
  createdAt: Date;
  updatedAt: Date;
  sender: PlayerSummary;
  recipient: PlayerSummary;
};

type DirectMessageRow = {
  id: string;
  senderPlayerId: string;
  receiverPlayerId: string;
  text: string;
  clientMessageId?: string | null;
  createdAt: Date;
  readAt: Date | null;
  sender: PlayerSummary;
  receiver: PlayerSummary;
};

type MessageThreadRow = {
  player: PlayerSummary;
  lastMessage: any;
  unreadCount: number;
  messageCount: number;
};

type InboxMessageRow = {
  id: string;
  playerId: string;
  type: string;
  title: string;
  body: string | null;
  status: string;
  payloadJson: Prisma.JsonValue | null;
  rewardJson: Prisma.JsonValue | null;
  createdAt: Date;
  readAt: Date | null;
  claimedAt: Date | null;
  expiresAt: Date | null;
};

type SocialSummaryRow = {
  inboxUnreadCount: number;
  chatUnreadCount: number;
  inviteUnreadCount: number;
  friendRequestCount: number;
  totalUnreadCount: number;
};

type SocialLiveEvent = {
  playerId: string;
  type: string;
  data: any;
};

type SocialRealtimeEmitOptions = {
  emitEvents?: boolean;
};

const DEFAULT_GIFT_CATALOG = [
  { key: "gift_001", name: "Gift 001", assetKey: "gift_001", rarity: "common", sortOrder: 1 },
  { key: "gift_002", name: "Gift 002", assetKey: "gift_002", rarity: "common", sortOrder: 2 },
  { key: "gift_003", name: "Gift 003", assetKey: "gift_003", rarity: "common", sortOrder: 3 },
  { key: "gift_004", name: "Gift 004", assetKey: "gift_004", rarity: "common", sortOrder: 4 },
  { key: "gift_005", name: "Gift 005", assetKey: "gift_005", rarity: "common", sortOrder: 5 },
  { key: "gift_006", name: "Gift 006", assetKey: "gift_006", rarity: "common", sortOrder: 6 },
  { key: "gift_007", name: "Gift 007", assetKey: "gift_007", rarity: "rare", sortOrder: 7 },
  { key: "gift_008", name: "Gift 008", assetKey: "gift_008", rarity: "rare", sortOrder: 8 },
  { key: "gift_009", name: "Gift 009", assetKey: "gift_009", rarity: "rare", sortOrder: 9 },
  { key: "gift_010", name: "Gift 010", assetKey: "gift_010", rarity: "rare", sortOrder: 10 },
  { key: "gift_011", name: "Gift 011", assetKey: "gift_011", rarity: "epic", sortOrder: 11 },
  { key: "gift_012", name: "Gift 012", assetKey: "gift_012", rarity: "epic", sortOrder: 12 }
] as const;
const DEFAULT_GIFT_COIN_COST = 1000;

@Injectable()
export class SocialService {
  isPlayerOnlineHandler?: (playerId: string) => boolean;
  friendPresenceStatusHandler?: (playerId: string) => "online" | "in_game" | "offline" | undefined;
  private readonly fcmAvailable: boolean;
  private readonly sseEmitter = new EventEmitter();
  private readonly liveEmitter = new EventEmitter();
  private readonly socialRateLimits = {
    directMessage: new Map<string, number[]>(),
    friendRequest: new Map<string, number[]>(),
    roomInvite: new Map<string, number[]>(),
    playInvite: new Map<string, number[]>()
  };
  private readonly chatFloodBuckets = new Map<string, number[]>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly authService: AuthService
  ) {
    // Initialize Firebase Admin
    try {
      if (getApps().length === 0) {
        initializeApp();
      }
      this.fcmAvailable = true;
    } catch (err: any) {
      console.warn("[SocialService] FCM failed to initialize (local fallback active):", err.message);
      this.fcmAvailable = false;
    }

    // Run initial sweep
    this.purgeExpiredSocialData().catch((err) => {
      console.error("[SocialService] Initial purge sweep error:", err);
    });

    // Schedule hourly sweep
    const intervalId = setInterval(() => {
      this.purgeExpiredSocialData().catch((err) => {
        console.error("[SocialService] Scheduled purge sweep error:", err);
      });
    }, 1000 * 60 * 60);

    // Call unref so Node event loop doesn't hang in tests or during shutdown
    if (typeof intervalId.unref === "function") {
      intervalId.unref();
    }
  }

  subscribeToLiveEvents(listener: (event: SocialLiveEvent) => void) {
    this.liveEmitter.on("event", listener);
    return () => {
      this.liveEmitter.off("event", listener);
    };
  }

  private emitSseEvent(playerId: string, type: string, data: any) {
    const payload: SocialLiveEvent = {
      playerId: String(playerId || "").trim(),
      type,
      data
    };
    this.sseEmitter.emit(`player:${playerId}`, { type, data });
    this.liveEmitter.emit("event", payload);
  }

  subscribeToSocialEvents(headers: IncomingHttpHeaders): Observable<MessageEvent> {
    return new Observable<MessageEvent>((subscriber) => {
      let active = true;
      let listener: ((event: { type: string; data: any }) => void) | null = null;
      let eventName = "";
      let heartbeat: NodeJS.Timeout | null = null;

      const cleanup = () => {
        if (listener && eventName) {
          this.sseEmitter.off(eventName, listener);
        }
        listener = null;
        eventName = "";
        if (heartbeat) {
          clearInterval(heartbeat);
          heartbeat = null;
        }
      };

      this.getCurrentPlayer(headers)
        .then((player) => {
          if (!active) return;
          const playerId = player.id;
          eventName = `player:${playerId}`;

          listener = (event: { type: string; data: any }) => {
            subscriber.next({
              data: event.data,
              type: event.type
            });
          };

          this.sseEmitter.on(eventName, listener);

          // Send initial connection event
          subscriber.next({ data: { status: "connected" }, type: "connection" });

          heartbeat = setInterval(() => {
            if (!active) return;
            subscriber.next({
              data: { ts: Date.now() },
              type: "heartbeat"
            });
          }, 20000);

          if (typeof heartbeat.unref === "function") {
            heartbeat.unref();
          }
        })
        .catch((err) => {
          active = false;
          cleanup();
          subscriber.error(err);
        });

      return () => {
        active = false;
        cleanup();
      };
    });
  }

  async purgeExpiredSocialData() {
    try {
      if (!this.prisma?.roomInvitation?.deleteMany || !this.prisma?.playInvite?.deleteMany || !this.prisma?.inboxMessage?.deleteMany) {
        return;
      }
      const now = new Date();
      const threeDaysAgo = new Date(now.getTime() - 1000 * 60 * 60 * 24 * 3);
      const sevenDaysAgo = new Date(now.getTime() - 1000 * 60 * 60 * 24 * 7);

      const invitePurgeResult = await this.prisma.roomInvitation.deleteMany({
        where: {
          status: { in: ["expired", "declined", "revoked"] },
          updatedAt: { lt: threeDaysAgo }
        }
      });

      const playInvitePurgeResult = await this.prisma.playInvite.deleteMany({
        where: {
          status: { in: ["expired", "declined", "cancelled"] },
          updatedAt: { lt: threeDaysAgo }
        }
      });

      const inboxPurgeResult = await this.prisma.inboxMessage.deleteMany({
        where: {
          status: { in: ["read", "claimed", "deleted"] },
          createdAt: { lt: sevenDaysAgo }
        }
      });

      const hiddenThreadPurgeResult = await this.prisma.inboxMessage.deleteMany({
        where: {
          type: "direct_message_thread_hidden",
          createdAt: { lt: new Date(now.getTime() - 1000 * 60 * 60 * 24 * 30) }
        }
      });

      console.log(`[SocialService Purge] Purged ${invitePurgeResult.count} room invitations, ${playInvitePurgeResult.count} play invites, ${inboxPurgeResult.count} inbox notifications and ${hiddenThreadPurgeResult.count} hidden chat markers.`);
    } catch (error) {
      console.error("[SocialService Purge] Error running hourly sweep:", error);
    }
  }

  private async getCurrentPlayer(headers: IncomingHttpHeaders) {
    const profile = await this.authService.getCurrentProfile(headers);
    if (!profile?.player?.id) {
      throw new UnauthorizedException("Sign in required");
    }

    return profile.player;
  }

  private async getActivePlayerBan(playerId: string) {
    const cleanPlayerId = String(playerId || "").trim();
    if (!cleanPlayerId) return false;
    if (typeof this.prisma?.playerBan?.findFirst !== "function") {
      return false;
    }
    const now = new Date();
    const row = await this.prisma.playerBan.findFirst({
      where: {
        playerId: cleanPlayerId,
        revokedAt: null,
        OR: [
          { expiresAt: null },
          { expiresAt: { gt: now } }
        ]
      },
      select: {
        id: true
      }
    });
    return Boolean(row);
  }

  private async getModerationState(currentPlayerId: string, targetPlayerId: string): Promise<ModerationState> {
    const currentId = String(currentPlayerId || "").trim();
    const targetId = String(targetPlayerId || "").trim();
    if (!currentId || !targetId) {
      return {
        blockStatus: "none",
        currentPlayerBanned: false,
        targetPlayerBanned: false,
        blocked: false,
        blockedByCurrent: false,
        blockedByTarget: false
      };
    }
    if (currentId === targetId) {
      const banned = await this.getActivePlayerBan(currentId);
      return {
        blockStatus: "self",
        currentPlayerBanned: banned,
        targetPlayerBanned: banned,
        blocked: false,
        blockedByCurrent: false,
        blockedByTarget: false
      };
    }

    const friendConnection = this.prisma.friendConnection;
    const [currentPlayerBanned, targetPlayerBanned, rows] = await Promise.all([
      this.getActivePlayerBan(currentId),
      this.getActivePlayerBan(targetId),
      typeof friendConnection?.findMany === "function"
        ? friendConnection.findMany({
            where: {
              status: "blocked",
              OR: [
                {
                  requesterPlayerId: currentId,
                  addresseePlayerId: targetId
                },
                {
                  requesterPlayerId: targetId,
                  addresseePlayerId: currentId
                }
              ]
            },
            select: {
              requesterPlayerId: true,
              addresseePlayerId: true
            }
          })
        : Promise.resolve([])
    ]);

    const blockedByCurrent = rows.some((row) => row.requesterPlayerId === currentId && row.addresseePlayerId === targetId);
    const blockedByTarget = rows.some((row) => row.requesterPlayerId === targetId && row.addresseePlayerId === currentId);
    const blocked = blockedByCurrent || blockedByTarget;
    return {
      blockStatus: blockedByCurrent && blockedByTarget
        ? "blocked_both"
        : blockedByCurrent
          ? "blocked_by_you"
          : blockedByTarget
            ? "blocked_you"
            : "none",
      currentPlayerBanned,
      targetPlayerBanned,
      blocked,
      blockedByCurrent,
      blockedByTarget
    };
  }

  private async ensureInteractionAllowed(currentPlayerId: string, targetPlayerId: string, options: { allowSelf?: boolean } = {}) {
    const currentId = String(currentPlayerId || "").trim();
    const targetId = String(targetPlayerId || "").trim();
    if (!currentId || !targetId) {
      throw new NotFoundException("Player not found");
    }
    if (!options.allowSelf && currentId === targetId) {
      throw new ForbiddenException("You cannot act on yourself");
    }

    const moderation = await this.getModerationState(currentId, targetId);
    if (moderation.currentPlayerBanned) {
      throw new ForbiddenException("Your account is banned");
    }
    if (moderation.targetPlayerBanned) {
      throw new ForbiddenException("Player is banned");
    }
    if (moderation.blocked) {
      throw new ForbiddenException("Player is blocked");
    }
    return moderation;
  }

  async submitFeedback(
    headers: IncomingHttpHeaders,
    body: {
      message?: string;
      category?: string;
      contactEmail?: string;
      locale?: string;
      appVersion?: string;
    }
  ) {
    const profile = await this.authService.getCurrentProfile(headers);
    const message = String(body?.message || "").trim();
    if (!message) {
      throw new BadRequestException("Feedback message is required");
    }

    const category = String(body?.category || "general").trim() || "general";
    const contactEmail = String(body?.contactEmail || profile?.user?.email || "").trim() || null;
    const locale = String(body?.locale || profile?.player?.language || "").trim() || null;
    const appVersion = String(body?.appVersion || "").trim() || null;

    const row = await this.prisma.feedback.create({
      data: {
        playerId: profile?.player?.id || null,
        message,
        category,
        contactEmail,
        status: "new",
        appVersion,
        locale
      }
    });

    return { item: row };
  }

  private async getInboxMessageForCurrentPlayer(headers: IncomingHttpHeaders, id: string) {
    const currentPlayer = await this.getCurrentPlayer(headers);
    const messageId = String(id || "").trim();
    if (!messageId) {
      throw new NotFoundException("Inbox message not found");
    }

    const row = await this.prisma.inboxMessage.findUnique({
      where: { id: messageId }
    });
    if (!row || row.playerId !== currentPlayer.id) {
      throw new NotFoundException("Inbox message not found");
    }

    return { currentPlayer, row };
  }

  private playerSelect() {
    return {
      id: true,
      displayName: true,
      avatarSeed: true,
      avatarUrl: true,
      isGuest: true,
      createdAt: true
    } as const;
  }

  private playerProfileSelect() {
    return {
      id: true,
      displayName: true,
      avatarSeed: true,
      avatarUrl: true,
      isGuest: true,
      createdAt: true,
      stats: {
        select: {
          rating: true,
          matchesPlayed: true,
          wins: true,
          losses: true
        }
      }
    } as const;
  }

  private summarizePlayer(player: { id: string; displayName: string; avatarSeed?: string | null; avatarUrl?: string | null; isGuest?: boolean; createdAt?: Date | string | null }): PlayerSummary {
    return {
      id: player.id,
      displayName: player.displayName,
      avatarSeed: player.avatarSeed ?? null,
      avatarUrl: player.avatarUrl ?? null,
      isGuest: Boolean(player.isGuest),
      createdAt: player.createdAt ?? null
    };
  }

  private giftCostBps(exchangeRateBps: number) {
    const rate = Math.max(0, Math.min(10_000, Math.trunc(exchangeRateBps || 0)));
    return rate || 7_000;
  }

  private giftExchangeValue(coinCost: number, exchangeRateBps: number) {
    return Math.max(0, Math.floor((Math.max(0, Math.trunc(coinCost)) * this.giftCostBps(exchangeRateBps)) / 10_000));
  }

  private isUniqueConstraintError(error: unknown) {
    return Boolean(error && typeof error === "object" && "code" in error && (error as { code?: string }).code === "P2002");
  }

  private enforceRateLimit(bucket: Map<string, number[]>, key: string, limit: number, windowMs: number) {
    const cleanKey = String(key || "").trim();
    if (!cleanKey) return;
    const now = Date.now();
    const values = Array.isArray(bucket.get(cleanKey)) ? bucket.get(cleanKey)! : [];
    const nextValues = values.filter((ts) => Number(ts || 0) > now - windowMs);
    if (nextValues.length >= limit) {
      throw new BadRequestException("Too many requests");
    }
    nextValues.push(now);
    bucket.set(cleanKey, nextValues);
  }

  private enforceChatFloodLimit(playerId: string) {
    const cleanPlayerId = String(playerId || "").trim();
    if (!cleanPlayerId) return;
    const now = Date.now();
    const values = Array.isArray(this.chatFloodBuckets.get(cleanPlayerId)) ? this.chatFloodBuckets.get(cleanPlayerId)! : [];
    const nextValues = values.filter((ts) => Number(ts || 0) > now - CHAT_MESSAGE_FLOOD_WINDOW_MS);
    if (nextValues.length >= CHAT_MESSAGE_FLOOD_MAX) {
      throw new ForbiddenException("Too many messages. Please slow down.");
    }
    nextValues.push(now);
    this.chatFloodBuckets.set(cleanPlayerId, nextValues);
  }

  private async clearHiddenDirectMessageThreadMarkers(playerIds: string[], relatedPlayerId: string) {
    const cleanRelatedPlayerId = String(relatedPlayerId || "").trim();
    const cleanPlayerIds = Array.from(new Set((Array.isArray(playerIds) ? playerIds : []).map((value) => String(value || "").trim()).filter(Boolean)));
    if (!cleanRelatedPlayerId || !cleanPlayerIds.length) return 0;

    const rows = await this.prisma.inboxMessage.findMany({
      where: {
        playerId: { in: cleanPlayerIds },
        type: "direct_message_thread_hidden"
      },
      select: {
        id: true,
        payloadJson: true
      }
    });

    const ids = rows
      .filter((row) => {
        const payload = row.payloadJson && typeof row.payloadJson === "object" && !Array.isArray(row.payloadJson)
          ? row.payloadJson as Record<string, unknown>
          : null;
        const hiddenPlayerId = String(payload?.relatedPlayerId || payload?.playerId || "").trim();
        return hiddenPlayerId === cleanRelatedPlayerId;
      })
      .map((row) => row.id);

    if (!ids.length) return 0;

    const result = await this.prisma.inboxMessage.deleteMany({
      where: {
        id: { in: ids }
      }
    });
    return result.count;
  }

  private giftSeedRows() {
    return DEFAULT_GIFT_CATALOG.map((gift) => ({
      key: gift.key,
      name: gift.name,
      description: `Gift asset ${gift.assetKey}`,
      assetKey: gift.assetKey,
      coinCost: DEFAULT_GIFT_COIN_COST,
      exchangeRateBps: 7000,
      rarity: gift.rarity,
      sortOrder: gift.sortOrder,
      isActive: true
    }));
  }

  private async ensureWallet(db: Prisma.TransactionClient | PrismaService, playerId: string) {
    return db.coinWallet.upsert({
      where: { playerId },
      update: {},
      create: { playerId }
    });
  }

  private async getLockedWallet(db: Prisma.TransactionClient | PrismaService, playerId: string) {
    await this.ensureWallet(db, playerId);
    const rows = await db.$queryRaw<Array<{
      id: string;
      playerId: string;
      balance: number;
      reserved: number;
      lifetimeEarned: number;
      lifetimeSpent: number;
    }>>(Prisma.sql`
      SELECT
        "id",
        "playerId",
        "balance",
        "reserved",
        "lifetimeEarned",
        "lifetimeSpent"
      FROM "CoinWallet"
      WHERE "playerId" = ${playerId}
      FOR UPDATE
    `);

    const wallet = rows[0];
    if (!wallet) {
      throw new BadRequestException("Wallet not found");
    }

    return wallet;
  }

  private async getWalletBalance(playerId: string) {
    const wallet = await this.prisma.coinWallet.findUnique({
      where: { playerId },
      select: {
        balance: true
      }
    });
    return Math.max(0, Math.trunc(Number(wallet?.balance || 0)));
  }

  private async assertRoomJoinWalletGate(
    playerId: string,
    roomContext: { stakeAmount?: number | null; stakeKey?: string | null } | null,
    fallback: { stakeAmount?: number | null; stakeKey?: string | null } | null = null
  ) {
    const requiredStake = Math.max(
      0,
      Math.trunc(Number(
        roomContext?.stakeAmount
        ?? fallback?.stakeAmount
        ?? 0
      ))
    );
    const stakeKey = String(roomContext?.stakeKey || fallback?.stakeKey || "").trim() || null;
    if (!requiredStake) {
      return {
        ok: true,
        requiredStake: 0,
        balance: 0,
        stakeKey
      };
    }
    const balance = await this.getWalletBalance(playerId);
    if (requiredStake > 0 && balance < requiredStake) {
      return {
        ok: false,
        reason: "insufficient_coins",
        requiredStake,
        balance,
        stakeKey
      };
    }
    return {
      ok: true,
      requiredStake,
      balance,
      stakeKey
    };
  }

  private async debitWallet(
    db: Prisma.TransactionClient | PrismaService,
    playerId: string,
    amount: number,
    type: CoinLedgerType,
    referenceType: string,
    referenceId: string,
    extras: { idempotencyKey?: string | null; note?: string | null; payloadJson?: Prisma.InputJsonValue; createdByUserId?: string | null } = {}
  ) {
    const nextAmount = Math.max(0, Math.trunc(amount));
    if (!nextAmount) {
      return this.ensureWallet(db, playerId);
    }

    const wallet = await this.getLockedWallet(db, playerId);
    if (wallet.balance < nextAmount) {
      throw new BadRequestException("Insufficient balance");
    }

    const updated = await db.coinWallet.update({
      where: { playerId },
      data: {
        balance: { decrement: nextAmount },
        lifetimeSpent: { increment: nextAmount }
      }
    });

    await db.coinLedgerEntry.create({
      data: {
        playerId,
        type,
        amount: -nextAmount,
        balanceBefore: wallet.balance,
        balanceAfter: updated.balance,
        reservedBefore: wallet.reserved,
        reservedAfter: updated.reserved,
        referenceType,
        referenceId,
        idempotencyKey: extras.idempotencyKey ?? undefined,
        note: extras.note ?? undefined,
        payloadJson: extras.payloadJson ?? undefined,
        createdByUserId: extras.createdByUserId ?? undefined
      }
    });

    return updated;
  }

  private async creditWallet(
    db: Prisma.TransactionClient | PrismaService,
    playerId: string,
    amount: number,
    type: CoinLedgerType,
    referenceType: string,
    referenceId: string,
    extras: { idempotencyKey?: string | null; note?: string | null; payloadJson?: Prisma.InputJsonValue; createdByUserId?: string | null } = {}
  ) {
    const nextAmount = Math.max(0, Math.trunc(amount));
    if (!nextAmount) {
      return this.ensureWallet(db, playerId);
    }

    const wallet = await this.getLockedWallet(db, playerId);
    const updated = await db.coinWallet.update({
      where: { playerId },
      data: {
        balance: { increment: nextAmount },
        lifetimeEarned: { increment: nextAmount }
      }
    });

    await db.coinLedgerEntry.create({
      data: {
        playerId,
        type,
        amount: nextAmount,
        balanceBefore: wallet.balance,
        balanceAfter: updated.balance,
        reservedBefore: wallet.reserved,
        reservedAfter: updated.reserved,
        referenceType,
        referenceId,
        idempotencyKey: extras.idempotencyKey ?? undefined,
        note: extras.note ?? undefined,
        payloadJson: extras.payloadJson ?? undefined,
        createdByUserId: extras.createdByUserId ?? undefined
      }
    });

    return updated;
  }

  private async ensureGiftCatalog(db: Prisma.TransactionClient | PrismaService = this.prisma) {
    // Seed missing SKUs atomically, without racing on the second unique key or
    // overwriting active catalog settings on every player's inbox load.
    await db.giftCatalog.createMany({ data: this.giftSeedRows(), skipDuplicates: true });
  }

  private async getGiftCatalogByKey(db: Prisma.TransactionClient | PrismaService, key: string) {
    return db.giftCatalog.findUnique({
      where: { key }
    });
  }

  private summarizeGiftCatalog(row: GiftCatalogRow) {
    return {
      id: row.id,
      key: row.key,
      name: row.name,
      description: row.description,
      assetKey: row.assetKey,
      coinCost: row.coinCost,
      exchangeRateBps: row.exchangeRateBps,
      exchangeValue: this.giftExchangeValue(row.coinCost, row.exchangeRateBps),
      rarity: row.rarity,
      sortOrder: row.sortOrder,
      isActive: row.isActive,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString()
    };
  }

  private summarizeGiftInventory(row: GiftInventoryRow) {
    return {
      id: row.id,
      playerId: row.playerId,
      giftCatalogId: row.giftCatalogId,
      quantity: row.quantity,
      receivedCount: row.receivedCount,
      sentCount: row.sentCount,
      exchangedCount: row.exchangedCount,
      lastReceivedAt: row.lastReceivedAt ? row.lastReceivedAt.toISOString() : null,
      lastSentAt: row.lastSentAt ? row.lastSentAt.toISOString() : null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      catalog: this.summarizeGiftCatalog(row.catalog)
    };
  }

  private summarizeGiftTransaction(row: GiftTransactionRow) {
    return {
      id: row.id,
      senderPlayerId: row.senderPlayerId,
      recipientPlayerId: row.recipientPlayerId,
      giftCatalogId: row.giftCatalogId,
      giftKey: row.giftKeySnapshot,
      giftName: row.giftNameSnapshot,
      assetKey: row.assetKeySnapshot,
      coinCost: row.coinCost,
      exchangeValue: row.exchangeValue,
      contextType: row.contextType,
      contextId: row.contextId,
      note: row.note,
      status: row.status,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      sender: row.sender,
      recipient: row.recipient
    };
  }

  private summarizeDirectMessage(row: DirectMessageRow) {
    return {
      id: row.id,
      senderPlayerId: row.senderPlayerId,
      receiverPlayerId: row.receiverPlayerId,
      text: row.text,
      clientMessageId: row.clientMessageId || null,
      createdAt: row.createdAt.toISOString(),
      readAt: row.readAt ? row.readAt.toISOString() : null,
      sender: row.sender,
      receiver: row.receiver
    };
  }

  private summarizeInboxMessage(row: InboxMessageRow) {
    const payload = row.payloadJson && typeof row.payloadJson === "object" && !Array.isArray(row.payloadJson)
      ? row.payloadJson as Record<string, unknown>
      : null;
    const relatedPlayerId = typeof payload?.senderPlayerId === "string"
      ? String(payload.senderPlayerId || "").trim()
      : typeof payload?.relatedPlayerId === "string"
        ? String(payload.relatedPlayerId || "").trim()
        : typeof payload?.receiverPlayerId === "string"
          ? String(payload.receiverPlayerId || "").trim()
          : "";
    return {
      id: row.id,
      playerId: row.playerId,
      type: row.type,
      title: row.title,
      body: row.body ?? null,
      status: row.status,
      payloadJson: row.payloadJson ?? null,
      rewardJson: row.rewardJson ?? null,
      createdAt: row.createdAt.toISOString(),
      readAt: row.readAt ? row.readAt.toISOString() : null,
      claimedAt: row.claimedAt ? row.claimedAt.toISOString() : null,
      expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
      isUnread: row.status === "unread",
      isClaimable: this.isInboxClaimable(row),
      relatedPlayerId: relatedPlayerId || null,
      relatedMessageId: typeof payload?.messageId === "string" ? String(payload.messageId || "").trim() || null : null,
      threadKey: typeof payload?.threadKey === "string" ? String(payload.threadKey || "").trim() || null : null
    };
  }

  private async getHiddenDirectMessageThreadPlayerIds(headers: IncomingHttpHeaders) {
    const currentPlayer = await this.getCurrentPlayer(headers);
    const rows = await this.prisma.inboxMessage.findMany({
      where: {
        playerId: currentPlayer.id,
        type: "direct_message_thread_hidden"
      },
      select: {
        payloadJson: true
      }
    });
    const hiddenPlayerIds = new Set<string>();
    rows.forEach((row) => {
      const payload = row.payloadJson && typeof row.payloadJson === "object" && !Array.isArray(row.payloadJson)
        ? row.payloadJson as Record<string, unknown>
        : null;
      const relatedPlayerId = String(payload?.relatedPlayerId || payload?.playerId || "").trim();
      if (relatedPlayerId) hiddenPlayerIds.add(relatedPlayerId);
    });
    return { currentPlayer, hiddenPlayerIds };
  }

  private async getBlockedPeerIds(currentPlayerId: string) {
    const currentId = String(currentPlayerId || "").trim();
    if (!currentId) return new Set<string>();
    if (typeof this.prisma?.friendConnection?.findMany !== "function") {
      return new Set<string>();
    }
    const rows = await this.prisma.friendConnection.findMany({
      where: {
        status: "blocked",
        OR: [
          { requesterPlayerId: currentId },
          { addresseePlayerId: currentId }
        ]
      },
      select: {
        requesterPlayerId: true,
        addresseePlayerId: true
      }
    });
    const blockedIds = new Set<string>();
    rows.forEach((row) => {
      const partnerId = row.requesterPlayerId === currentId ? row.addresseePlayerId : row.requesterPlayerId;
      const cleanPartnerId = String(partnerId || "").trim();
      if (cleanPartnerId) {
        blockedIds.add(cleanPartnerId);
      }
    });
    return blockedIds;
  }

  private isInboxClaimable(row: Pick<InboxMessageRow, "type" | "rewardJson" | "status">) {
    if (row.status === "deleted" || row.status === "expired") {
      return false;
    }
    if (row.rewardJson && typeof row.rewardJson === "object") {
      return true;
    }
    return ["gift_received", "reward", "compensation", "daily_bonus", "tournament"].includes(String(row.type || ""));
  }

  private summarizeMessageThread(currentPlayerId: string, rows: DirectMessageRow[]): MessageThreadRow {
    const sortedRows = Array.isArray(rows) ? rows : [];
    const lastMessage = sortedRows[0];
    const partnerRow = lastMessage?.senderPlayerId === currentPlayerId ? lastMessage.receiver : lastMessage?.sender;
    return {
      player: this.summarizePlayer(partnerRow || { id: "", displayName: "Player", isGuest: false, avatarSeed: null, avatarUrl: null }),
      lastMessage: lastMessage ? this.summarizeDirectMessage(lastMessage) : null,
      unreadCount: sortedRows.filter((row) => row.receiverPlayerId === currentPlayerId && !row.readAt).length,
      messageCount: sortedRows.length
    };
  }

  private summarizeFriend(
    currentPlayerId: string,
    row: {
      id: string;
      requesterPlayerId: string;
      addresseePlayerId: string;
      status: string;
      note: string | null;
      createdAt: Date;
      updatedAt: Date;
      respondedAt: Date | null;
      requester: { id: string; displayName: string; avatarSeed: string | null; isGuest: boolean };
      addressee: { id: string; displayName: string; avatarSeed: string | null; isGuest: boolean };
    }
  ): FriendRow {
    const isRequester = row.requesterPlayerId === currentPlayerId;
    const friend = isRequester ? row.addressee : row.requester;
    const relation = row.status === "accepted"
      ? "accepted"
      : isRequester
        ? "outgoing"
        : "incoming";

    return {
      id: row.id,
      status: row.status,
      note: row.note ?? null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      respondedAt: row.respondedAt ? row.respondedAt.toISOString() : null,
      relation,
      friend: this.summarizePlayer(friend)
    };
  }

  private summarizeInvite(
    row: {
      id: string;
      roomId: string;
      roomCode: string | null;
      roomMode: string;
      stakeKey: string | null;
      stakeAmount: number;
      humanSeats: number;
      totalPlayers: number;
      isTeamMode: boolean;
      status: string;
      note: string | null;
      createdAt: Date;
      updatedAt: Date;
      respondedAt: Date | null;
      expiresAt: Date | null;
      inviter: { id: string; displayName: string; avatarSeed: string | null; isGuest: boolean };
      invitee: { id: string; displayName: string; avatarSeed: string | null; isGuest: boolean };
    }
  ): RoomInviteRow {
    return {
      id: row.id,
      status: row.status,
      roomId: row.roomId,
      roomCode: row.roomCode,
      roomMode: row.roomMode,
      stakeKey: row.stakeKey ?? null,
      stakeAmount: row.stakeAmount,
      humanSeats: row.humanSeats,
      totalPlayers: row.totalPlayers,
      isTeamMode: row.isTeamMode,
      note: row.note ?? null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      respondedAt: row.respondedAt ? row.respondedAt.toISOString() : null,
      expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
      inviter: this.summarizePlayer(row.inviter),
      invitee: this.summarizePlayer(row.invitee)
    };
  }

  private summarizePlayInvite(
    row: {
      id: string;
      roomId: string | null;
      roomCode: string | null;
      payloadJson?: Prisma.JsonValue | null;
      status: string;
      note: string | null;
      createdAt: Date;
      updatedAt: Date;
      respondedAt: Date | null;
      expiresAt: Date | null;
      inviter: { id: string; displayName: string; avatarSeed: string | null; isGuest: boolean };
      invitee: { id: string; displayName: string; avatarSeed: string | null; isGuest: boolean };
    }
  ): PlayInviteRow {
    const roomContext = this.extractPlayInviteRoomContext(row);
    return {
      id: row.id,
      roomId: roomContext.roomId,
      roomCode: roomContext.roomCode,
      gameMode: roomContext.gameMode,
      stakeKey: roomContext.stakeKey,
      stakeAmount: roomContext.stakeAmount,
      humanSeats: roomContext.humanSeats,
      totalPlayers: roomContext.totalPlayers,
      isTeamMode: roomContext.isTeamMode,
      status: row.status,
      kind: "play",
      note: row.note ?? null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      respondedAt: row.respondedAt ? row.respondedAt.toISOString() : null,
      expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
      inviter: this.summarizePlayer(row.inviter),
      invitee: this.summarizePlayer(row.invitee)
    };
  }

  private extractPlayInviteRoomContext(
    row: {
      roomId: string | null;
      roomCode: string | null;
      payloadJson?: Prisma.JsonValue | null;
    }
  ) {
    const payloadJson = row.payloadJson;
    const normalizedPayloadJson = payloadJson && typeof payloadJson === "object" && !Array.isArray(payloadJson)
      ? payloadJson as Record<string, unknown>
      : null;
    const payloadRoomContext = normalizedPayloadJson?.roomContext && typeof normalizedPayloadJson.roomContext === "object" && !Array.isArray(normalizedPayloadJson.roomContext)
      ? normalizedPayloadJson.roomContext as Record<string, unknown>
      : null;
    const roomId = String(
      row.roomId
      || payloadRoomContext?.roomId
      || normalizedPayloadJson?.roomId
      || ""
    ).trim() || null;
    const roomCode = String(
      row.roomCode
      || payloadRoomContext?.roomCode
      || normalizedPayloadJson?.roomCode
      || ""
    ).trim().toUpperCase() || null;
    const stakeKey = String(
      payloadRoomContext?.stakeKey
      || normalizedPayloadJson?.stakeKey
      || ""
    ).trim() || null;
    const stakeAmount = Math.max(0, Math.trunc(Number(
      payloadRoomContext?.stakeAmount
      ?? normalizedPayloadJson?.stakeAmount
      ?? 0
    )));
    const humanSeats = Math.max(0, Math.trunc(Number(
      payloadRoomContext?.humanSeats
      ?? normalizedPayloadJson?.humanSeats
      ?? 0
    )));
    const totalPlayers = Math.max(0, Math.trunc(Number(
      payloadRoomContext?.totalPlayers
      ?? normalizedPayloadJson?.totalPlayers
      ?? 0
    )));
    const isTeamMode = Boolean(
      payloadRoomContext?.isTeamMode
      ?? normalizedPayloadJson?.isTeamMode
      ?? false
    );
    const modeHint = String(payloadRoomContext?.gameMode || normalizedPayloadJson?.gameMode || "").trim();
    const gameMode = ["telefon", "classic101"].includes(modeHint) ? modeHint : null;
    return { roomId, roomCode, gameMode, stakeKey, stakeAmount, humanSeats, totalPlayers, isTeamMode };
  }

  async getFriends(headers: IncomingHttpHeaders) {
    const currentPlayer = await this.getCurrentPlayer(headers);
    const currentPlayerId = currentPlayer.id;
    const rows = await this.prisma.friendConnection.findMany({
      where: {
        OR: [
          { requesterPlayerId: currentPlayerId },
          { addresseePlayerId: currentPlayerId }
        ]
      },
      include: {
        requester: { select: this.playerSelect() },
        addressee: { select: this.playerSelect() }
      },
      orderBy: [
        { updatedAt: "desc" },
        { createdAt: "desc" }
      ]
    });

    const peer = (row: typeof rows[number]) => row.requesterPlayerId === currentPlayerId ? row.addresseePlayerId : row.requesterPlayerId;
    const blocked = new Set(rows.filter(row => row.status === "blocked").map(peer));
    const visibleRows = rows.filter(row => row.status !== "blocked" && !blocked.has(peer(row)));
    const accepted = visibleRows
      .filter((row) => row.status === "accepted")
      .map((row) => {
        const item = this.summarizeFriend(currentPlayerId, row);
        return { ...item, friend: { ...item.friend, presenceStatus: this.friendPresenceStatusHandler?.(item.friend.id) } };
      });
    const incoming = visibleRows
      .filter((row) => row.status === "pending" && row.addresseePlayerId === currentPlayerId)
      .map((row) => this.summarizeFriend(currentPlayerId, row));
    const outgoing = visibleRows
      .filter((row) => row.status === "pending" && row.requesterPlayerId === currentPlayerId)
      .map((row) => this.summarizeFriend(currentPlayerId, row));

    return {
      accepted,
      incoming,
      outgoing,
      items: visibleRows.map((row) => this.summarizeFriend(currentPlayerId, row))
    };
  }

  async getInbox(
    headers: IncomingHttpHeaders,
    query: { status?: string | null; limit?: string | number | null } = {}
  ) {
    const currentPlayer = await this.getCurrentPlayer(headers);
    const status = String(query?.status || "").trim().toLowerCase();
    const limit = Math.max(1, Math.min(100, Math.trunc(Number(query?.limit ?? 30)) || 30));
    const where: Prisma.InboxMessageWhereInput = {
      playerId: currentPlayer.id,
      type: {
        not: "direct_message"
      }
    };
    if (status && status !== "all") {
      where.status = status;
    } else {
      where.status = {
        not: "deleted"
      };
    }

    const [rows, unreadCount] = await Promise.all([
      this.prisma.inboxMessage.findMany({
        where,
        orderBy: [{ createdAt: "desc" }],
        take: limit
      }),
      this.prisma.inboxMessage.count({
        where: {
          playerId: currentPlayer.id,
          status: "unread",
          type: {
            not: "direct_message"
          }
        }
      })
    ]);

    return {
      items: rows.map((row) => this.summarizeInboxMessage(row as unknown as InboxMessageRow)),
      unreadCount
    };
  }

  async markInboxRead(headers: IncomingHttpHeaders, id: string) {
    const { row } = await this.getInboxMessageForCurrentPlayer(headers, id);
    if (row.status === "deleted") {
      throw new NotFoundException("Inbox message not found");
    }
    if (row.status === "read" || row.status === "claimed" || row.status === "expired") {
      return { item: this.summarizeInboxMessage(row as InboxMessageRow) };
    }

    const updated = await this.prisma.inboxMessage.update({
      where: { id: row.id },
      data: {
        status: "read",
        readAt: row.readAt || new Date()
      }
    });

    if (row.type === "direct_message" && row.payloadJson && typeof row.payloadJson === "object" && !Array.isArray(row.payloadJson)) {
      const messageId = typeof (row.payloadJson as Record<string, unknown>).messageId === "string"
        ? String((row.payloadJson as Record<string, unknown>).messageId || "").trim()
        : "";
      if (messageId) {
        await this.prisma.directMessage.updateMany({
          where: {
            id: messageId,
            receiverPlayerId: updated.playerId,
            readAt: null
          },
          data: {
            readAt: new Date()
          }
        });
      }
    }

    return { item: this.summarizeInboxMessage(updated as unknown as InboxMessageRow) };
  }

  async markDirectMessageThreadRead(headers: IncomingHttpHeaders, playerId: string) {
    const currentPlayer = await this.getCurrentPlayer(headers);
    return this.markDirectMessageThreadReadForPlayer(currentPlayer, playerId);
  }

  async markDirectMessageThreadReadForPlayer(
    currentPlayer: { id: string; displayName?: string },
    playerId: string
  ) {
    const targetPlayerId = String(playerId || "").trim();
    if (!targetPlayerId || targetPlayerId === currentPlayer.id) {
      return { ok: true };
    }

    const now = new Date();
    const [playerAId, playerBId] = [currentPlayer.id, targetPlayerId].sort();
    const isPlayerA = currentPlayer.id === playerAId;

    // Serialize the read count reset on the same row that message creation increments.
    const read = await this.prisma.$transaction(async (tx) => {
      await tx.directMessageThread.updateMany({
        where: { playerAId, playerBId },
        data: isPlayerA ? { unreadCountA: 0 } : { unreadCountB: 0 }
      });
      return tx.directMessage.updateManyAndReturn({
        where: { senderPlayerId: targetPlayerId, receiverPlayerId: currentPlayer.id, readAt: null },
        data: { readAt: now },
        select: { id: true }
      });
    });
    if (read.length) {
      this.emitSseEvent(targetPlayerId, "message_read", {
        threadPlayerId: currentPlayer.id,
        readerPlayerId: currentPlayer.id,
        readAt: now.toISOString(),
        messageIds: read.map((row) => row.id)
      });
    }
    return { ok: true };
  }

  async claimInboxMessage(headers: IncomingHttpHeaders, id: string) {
    const { row } = await this.getInboxMessageForCurrentPlayer(headers, id);
    if (row.status === "deleted") {
      throw new NotFoundException("Inbox message not found");
    }
    if (!this.isInboxClaimable(row as InboxMessageRow)) {
      return { ok: false, reason: "claim_not_available" };
    }
    if (row.status === "claimed") {
      return { item: this.summarizeInboxMessage(row as InboxMessageRow) };
    }

    const updated = await this.prisma.inboxMessage.update({
      where: { id: row.id },
      data: {
        status: "claimed",
        claimedAt: row.claimedAt || new Date(),
        readAt: row.readAt || new Date()
      }
    });

    return { item: this.summarizeInboxMessage(updated as unknown as InboxMessageRow) };
  }

  async deleteInboxMessage(headers: IncomingHttpHeaders, id: string) {
    const { row } = await this.getInboxMessageForCurrentPlayer(headers, id);
    if (row.status === "deleted") {
      return { item: this.summarizeInboxMessage(row as InboxMessageRow) };
    }

    const updated = await this.prisma.inboxMessage.update({
      where: { id: row.id },
      data: {
        status: "deleted",
        readAt: row.readAt || new Date()
      }
    });

    return { item: this.summarizeInboxMessage(updated as unknown as InboxMessageRow) };
  }

  async getSocialSummary(headers: IncomingHttpHeaders) {
    const { currentPlayer, hiddenPlayerIds } = await this.getHiddenDirectMessageThreadPlayerIds(headers);
    const blockedPlayerIds = await this.getBlockedPeerIds(currentPlayer.id);
    const hiddenThreadPlayerIds = new Set<string>([...hiddenPlayerIds, ...blockedPlayerIds]);
    const hiddenArray = Array.from(hiddenThreadPlayerIds);
    const [inboxUnreadCount, directMessageUnreadCount, roomInviteUnreadCount, playInviteUnreadCount, friendRequestCount] = await Promise.all([
      this.prisma.inboxMessage.count({
        where: {
          playerId: currentPlayer.id,
          status: "unread",
          type: {
            not: "direct_message"
          }
        }
      }),
      this.prisma.directMessage.count({
        where: {
          receiverPlayerId: currentPlayer.id,
          readAt: null,
          ...(hiddenArray.length
            ? {
              senderPlayerId: {
                notIn: hiddenArray
              }
            }
            : {})
        }
      }),
      this.prisma.roomInvitation.count({
        where: {
          inviteePlayerId: currentPlayer.id,
          status: "pending"
        }
      }),
      this.prisma.playInvite.count({
        where: {
          inviteePlayerId: currentPlayer.id,
          status: "pending"
        }
      }),
      this.prisma.friendConnection.count({
        where: {
          addresseePlayerId: currentPlayer.id,
          status: "pending"
        }
      })
    ]);

    return {
      inboxUnreadCount,
      chatUnreadCount: directMessageUnreadCount,
      inviteUnreadCount: roomInviteUnreadCount + playInviteUnreadCount,
      friendRequestCount,
      totalUnreadCount: inboxUnreadCount + directMessageUnreadCount + roomInviteUnreadCount + playInviteUnreadCount + friendRequestCount
    } satisfies SocialSummaryRow;
  }

  async searchPlayers(headers: IncomingHttpHeaders, query?: string) {
    const currentPlayer = await this.getCurrentPlayer(headers);
    const raw = String(query || "").trim();
    const exactOnly = raw.startsWith("#");
    const search = exactOnly ? raw.slice(1).trim() : raw;
    if (!search || search.length > 128) {
      return { items: [] };
    }

    const [exact, nameMatches] = await Promise.all([
      this.prisma.player.findUnique({
        where: { id: search },
        select: this.playerSelect()
      }),
      exactOnly ? Promise.resolve([]) : this.prisma.player.findMany({
        where: {
          isGuest: false,
          displayName: { contains: search, mode: "insensitive" }
        },
        select: this.playerSelect(),
        orderBy: [{ displayName: "asc" }],
        take: 12
      })
    ]);
    const players = [
      ...(exact && !exact.isGuest ? [exact] : []),
      ...nameMatches.filter((player) => player.id !== exact?.id)
    ].slice(0, 12);

    const playerIds = players.map((player) => String(player.id || "").trim()).filter(Boolean);
    const relationRows = playerIds.length
      ? await this.prisma.friendConnection.findMany({
          where: {
            status: {
              in: ["accepted", "pending", "blocked"]
            },
            OR: [
              {
                requesterPlayerId: currentPlayer.id,
                addresseePlayerId: { in: playerIds }
              },
              {
                requesterPlayerId: { in: playerIds },
                addresseePlayerId: currentPlayer.id
              }
            ]
          },
          select: {
            id: true,
            requesterPlayerId: true,
            addresseePlayerId: true,
            status: true
          }
        })
      : [];
    const relationByPlayerId = new Map<string, Array<{ id: string; requesterPlayerId: string; addresseePlayerId: string; status: string }>>();
    relationRows.forEach((row) => {
      const partnerId = row.requesterPlayerId === currentPlayer.id ? row.addresseePlayerId : row.requesterPlayerId;
      if (!partnerId) return;
      const list = relationByPlayerId.get(partnerId) || [];
      list.push(row);
      relationByPlayerId.set(partnerId, list);
    });

    const pickRelation = (rows: Array<{ id: string; requesterPlayerId: string; addresseePlayerId: string; status: string }> = [], status: string) => {
      return rows.find((row) => row.status === status) || null;
    };

    return {
      items: players.map((player) => {
        const playerId = String(player.id || "").trim();
        const relations = relationByPlayerId.get(playerId) || [];
        const friendship = pickRelation(relations, "accepted") || pickRelation(relations, "pending");
        const blockedByCurrent = relations.some((row) => row.status === "blocked" && row.requesterPlayerId === currentPlayer.id);
        const blockedByTarget = relations.some((row) => row.status === "blocked" && row.requesterPlayerId === playerId);
        let friendshipStatus: "self" | "none" | "pending_incoming" | "pending_outgoing" | "accepted" = "none";
        if (playerId === currentPlayer.id) {
          friendshipStatus = "self";
        } else {
          if (friendship?.status === "accepted") {
            friendshipStatus = "accepted";
          } else if (friendship?.status === "pending") {
            friendshipStatus = friendship.requesterPlayerId === currentPlayer.id ? "pending_outgoing" : "pending_incoming";
          }
        }
        const blockStatus = blockedByCurrent && blockedByTarget
          ? "blocked_both"
          : blockedByCurrent
            ? "blocked_by_you"
            : blockedByTarget
              ? "blocked_you"
              : "none";
        if (blockStatus !== "none") {
          friendshipStatus = "none";
        }

        return {
          ...this.summarizePlayer(player),
          friendshipId: blockStatus !== "none" ? null : friendship?.id || null,
          friendshipStatus,
          blockStatus
        };
      })
    };
  }

  async getPlayerProfile(headers: IncomingHttpHeaders, id: string) {
    const currentPlayer = await this.getCurrentPlayer(headers);
    const playerId = String(id || "").trim();
    if (!playerId) {
      throw new NotFoundException("Player not found");
    }

    const player = await this.prisma.player.findFirst({
      where: {
        OR: [
          { id: playerId },
          { userId: playerId }
        ]
      },
      select: this.playerProfileSelect()
    });
    if (!player) {
      throw new NotFoundException("Player not found");
    }

    const stats = player.stats || { rating: 1000, matchesPlayed: 0, wins: 0, losses: 0 };
    const moderation = await this.getModerationState(currentPlayer.id, player.id);
    const friendship = await this.prisma.friendConnection.findFirst({
      where: {
        OR: [
          { requesterPlayerId: currentPlayer.id, addresseePlayerId: player.id },
          { requesterPlayerId: player.id, addresseePlayerId: currentPlayer.id }
        ]
      },
      select: {
        id: true,
        requesterPlayerId: true,
        addresseePlayerId: true,
        status: true
      }
    });

    let friendshipStatus: "self" | "none" | "pending_incoming" | "pending_outgoing" | "accepted" = "none";
    if (player.id === currentPlayer.id) {
      friendshipStatus = "self";
    } else if (friendship?.status === "accepted") {
      friendshipStatus = "accepted";
    } else if (friendship?.status === "pending") {
      friendshipStatus = friendship.requesterPlayerId === currentPlayer.id ? "pending_outgoing" : "pending_incoming";
    }
    if (moderation.blockStatus !== "none") {
      friendshipStatus = "none";
    }

    return {
      item: {
        id: player.id,
        displayName: player.displayName,
        avatarSeed: player.avatarSeed ?? null,
        avatarUrl: player.avatarUrl ?? null,
        friendshipId: moderation.blockStatus !== "none" ? null : friendship?.id || null,
        stats: {
          rating: Number(stats.rating ?? 1000),
          matchesPlayed: Number(stats.matchesPlayed ?? 0),
          wins: Number(stats.wins ?? 0),
          losses: Number(stats.losses ?? 0)
        },
        friendshipStatus,
        blockStatus: moderation.blockStatus,
        moderation
      }
    };
  }

  async getMessageThreads(headers: IncomingHttpHeaders) {
    const { currentPlayer, hiddenPlayerIds } = await this.getHiddenDirectMessageThreadPlayerIds(headers);
    const blockedPlayerIds = await this.getBlockedPeerIds(currentPlayer.id);
    const hiddenArray = Array.from(new Set<string>([...hiddenPlayerIds, ...blockedPlayerIds]));

    const where: Prisma.DirectMessageThreadWhereInput = {
      OR: [
        { playerAId: currentPlayer.id },
        { playerBId: currentPlayer.id }
      ]
    };
    if (hiddenArray.length > 0) {
      where.NOT = {
        OR: [
          { playerAId: { in: hiddenArray } },
          { playerBId: { in: hiddenArray } }
        ]
      };
    }

    const threads = await this.prisma.directMessageThread.findMany({
      where,
      include: {
        playerA: { select: this.playerSelect() },
        playerB: { select: this.playerSelect() },
        lastMessage: {
          include: {
            sender: { select: this.playerSelect() },
            receiver: { select: this.playerSelect() }
          }
        }
      },
      orderBy: { lastMessageAt: "desc" }
    });

    const items = threads.map((thread) => {
      const partner = thread.playerAId === currentPlayer.id ? thread.playerB : thread.playerA;
      const unreadCount = thread.playerAId === currentPlayer.id ? thread.unreadCountA : thread.unreadCountB;
      const lastMessage = thread.lastMessage
        ? this.summarizeDirectMessage(thread.lastMessage as unknown as DirectMessageRow)
        : null;

      return {
        player: this.summarizePlayer(partner || { id: "", displayName: "Player", isGuest: false, avatarSeed: null, avatarUrl: null }),
        lastMessage,
        unreadCount,
        messageCount: 0
      };
    });

    return { items };
  }

  async deleteMessageThread(headers: IncomingHttpHeaders, playerId: string) {
    const currentPlayer = await this.getCurrentPlayer(headers);
    const targetPlayerId = String(playerId || "").trim();
    if (!targetPlayerId) {
      throw new NotFoundException("Player not found");
    }
    if (targetPlayerId === currentPlayer.id) {
      return { ok: true };
    }

    const targetPlayer = await this.prisma.player.findUnique({
      where: { id: targetPlayerId },
      select: this.playerSelect()
    });
    if (!targetPlayer) {
      throw new NotFoundException("Player not found");
    }

    const now = new Date();
    await this.clearHiddenDirectMessageThreadMarkers([currentPlayer.id], targetPlayerId);
    await this.prisma.inboxMessage.create({
      data: {
        playerId: currentPlayer.id,
        type: "direct_message_thread_hidden",
        title: `Thread hidden with ${targetPlayer.displayName}`,
        body: null,
        status: "deleted",
        payloadJson: {
          relatedPlayerId: targetPlayerId
        },
        readAt: now
      }
    });

    return { ok: true };
  }

  async requestFriend(headers: IncomingHttpHeaders, body: { playerId?: string; note?: string }) {
    const currentPlayer = await this.getCurrentPlayer(headers);
    const targetPlayerId = String(body?.playerId || "").trim();
    const note = String(body?.note || "").trim() || null;
    if (!targetPlayerId) {
      throw new NotFoundException("Player not found");
    }
    if (targetPlayerId === currentPlayer.id) {
      throw new ForbiddenException("You cannot add yourself");
    }

    const targetPlayer = await this.prisma.player.findUnique({
      where: { id: targetPlayerId },
      select: this.playerSelect()
    });
    if (!targetPlayer) {
      throw new NotFoundException("Player not found");
    }
    if (targetPlayer.isGuest) {
      throw new ForbiddenException("Guest players cannot be added as friends");
    }
    await this.ensureInteractionAllowed(currentPlayer.id, targetPlayerId);

    const acceptedFriendship = await this.prisma.friendConnection.findFirst({
      where: {
        status: "accepted",
        OR: [
          { requesterPlayerId: currentPlayer.id, addresseePlayerId: targetPlayerId },
          { requesterPlayerId: targetPlayerId, addresseePlayerId: currentPlayer.id }
        ]
      },
      include: {
        requester: { select: this.playerSelect() },
        addressee: { select: this.playerSelect() }
      }
    });
    if (acceptedFriendship) {
      return {
        item: this.summarizeFriend(currentPlayer.id, acceptedFriendship)
      };
    }

    const reversePending = await this.prisma.friendConnection.findFirst({
      where: {
        status: "pending",
        requesterPlayerId: targetPlayerId,
        addresseePlayerId: currentPlayer.id
      },
      include: {
        requester: { select: this.playerSelect() },
        addressee: { select: this.playerSelect() }
      }
    });
    if (reversePending) {
      const accepted = await this.prisma.friendConnection.update({
        where: { id: reversePending.id },
        data: {
          status: "accepted",
          respondedAt: new Date(),
          note
        },
        include: {
          requester: { select: this.playerSelect() },
          addressee: { select: this.playerSelect() }
        }
      });
      this.emitSseEvent(targetPlayerId, "friend_update", { type: "friend_accepted", id: accepted.id });
      this.emitSseEvent(currentPlayer.id, "friend_update", { type: "friend_accepted", id: accepted.id });
      return {
        item: this.summarizeFriend(currentPlayer.id, accepted)
      };
    }

    const pending = await this.prisma.friendConnection.upsert({
      where: {
        requesterPlayerId_addresseePlayerId: {
          requesterPlayerId: currentPlayer.id,
          addresseePlayerId: targetPlayerId
        }
      },
      create: {
        requesterPlayerId: currentPlayer.id,
        addresseePlayerId: targetPlayerId,
        status: "pending",
        note
      },
      update: {
        status: "pending",
        note
      },
      include: {
        requester: { select: this.playerSelect() },
        addressee: { select: this.playerSelect() }
      }
    });

    this.emitSseEvent(targetPlayerId, "friend_update", { type: "friend_request", id: pending.id });

    return {
      item: this.summarizeFriend(currentPlayer.id, pending)
    };
  }

  async getDirectMessages(
    headers: IncomingHttpHeaders,
    playerId: string,
    options: { limit?: string | number; before?: string | null; afterMessageId?: string | null } = {}
  ) {
    const currentPlayer = await this.getCurrentPlayer(headers);
    const targetPlayerId = String(playerId || "").trim();
    if (!targetPlayerId) {
      throw new NotFoundException("Player not found");
    }
    if (targetPlayerId === currentPlayer.id) {
      return { items: [] };
    }
    const blockedPlayerIds = await this.getBlockedPeerIds(currentPlayer.id);
    if (blockedPlayerIds.has(targetPlayerId)) {
      return { items: [], nextCursor: null, hasMore: false };
    }

    const cleanLimit = Math.max(1, Math.min(100, Math.trunc(Number(options?.limit || 50) || 50)));
    const before = String(options?.before || "").trim();
    const afterMessageId = String(options?.afterMessageId || "").trim();

    let beforeCreatedAt: Date | null = null;
    if (before) {
      const byId = await this.prisma.directMessage.findUnique({
        where: { id: before },
        select: { createdAt: true }
      }).catch(() => null);
      if (byId?.createdAt instanceof Date) {
        beforeCreatedAt = byId.createdAt;
      } else {
        const parsed = new Date(before);
        if (!Number.isNaN(parsed.getTime())) {
          beforeCreatedAt = parsed;
        }
      }
    }

    let afterCreatedAt: Date | null = null;
    if (afterMessageId) {
      const byId = await this.prisma.directMessage.findUnique({
        where: { id: afterMessageId },
        select: { createdAt: true }
      }).catch(() => null);
      if (byId?.createdAt instanceof Date) {
        afterCreatedAt = byId.createdAt;
      }
    }

    const where: Prisma.DirectMessageWhereInput = {
      OR: [
        { senderPlayerId: currentPlayer.id, receiverPlayerId: targetPlayerId },
        { senderPlayerId: targetPlayerId, receiverPlayerId: currentPlayer.id }
      ]
    };

    if (beforeCreatedAt || afterCreatedAt) {
      where.createdAt = {};
      if (beforeCreatedAt) {
        where.createdAt.lt = beforeCreatedAt;
      }
      if (afterCreatedAt) {
        where.createdAt.gt = afterCreatedAt;
      }
    }

    const rows = await this.prisma.directMessage.findMany({
      where,
      include: {
        sender: { select: this.playerSelect() },
        receiver: { select: this.playerSelect() }
      },
      orderBy: { createdAt: "desc" },
      take: cleanLimit + 1
    });

    const hasMore = rows.length > cleanLimit;
    const sliced = hasMore ? rows.slice(0, cleanLimit) : rows;
    const ordered = [...sliced].reverse();
    const nextCursorRow = hasMore ? sliced[sliced.length - 1] || null : null;
    const nextCursor = hasMore && nextCursorRow?.createdAt ? nextCursorRow.createdAt.toISOString() : null;

    return {
      items: ordered.map((row) => this.summarizeDirectMessage(row as unknown as DirectMessageRow)),
      nextCursor,
      hasMore
    };
  }


  async sendDirectMessage(headers: IncomingHttpHeaders, playerId: string, body: { text?: string; clientMessageId?: string }) {
    const currentPlayer = await this.getCurrentPlayer(headers);
    return this.sendDirectMessageForPlayer(currentPlayer, playerId, body);
  }

  async sendDirectMessageForPlayer(
    currentPlayer: { id: string; displayName?: string },
    playerId: string,
    body: { text?: string; clientMessageId?: string },
    options: SocialRealtimeEmitOptions = {}
  ) {
    const targetPlayerId = String(playerId || "").trim();
    if (!targetPlayerId) {
      throw new NotFoundException("Player not found");
    }
    if (targetPlayerId === currentPlayer.id) {
      throw new BadRequestException("You cannot message yourself");
    }

    const targetPlayer = await this.prisma.player.findUnique({
      where: { id: targetPlayerId },
      select: this.playerSelect()
    });
    if (!targetPlayer) {
      throw new NotFoundException("Player not found");
    }
    await this.ensureInteractionAllowed(currentPlayer.id, targetPlayerId);

    const text = String(body?.text || "").trim();
    if (!text) {
      throw new BadRequestException("Message cannot be empty");
    }
    let media: any = null;
    if (text.startsWith("{") && text.endsWith("}") && text.length <= 1_000_000) {
      try { media = JSON.parse(text); } catch {}
    }
    const isMedia = media?.type === "image" || media?.type === "voice";
    const dataType = media?.type === "image" ? "image/(?:jpeg|png|webp)" : "audio/(?:webm|ogg|mp4|wav|mpeg|aac|x-m4a|3gpp)(?:;codecs=[a-z0-9._,-]+)?";
    if (isMedia && (typeof media.data !== "string" || !new RegExp(`^data:${dataType};base64,[a-z0-9+/]+={0,2}$`, "i").test(media.data))) {
      throw new BadRequestException("Unsupported media attachment");
    }
    if (!isMedia && text.length > 500) {
      throw new BadRequestException("Message is too long");
    }
    const normalizedText = isMedia ? text : maskProfanity(text).text;
    const clientMessageId = String(body.clientMessageId || "").trim() || null;
    if (clientMessageId && clientMessageId.length > 128) throw new BadRequestException("Message ID is too long");

    const findRetry = async () => {
      if (!clientMessageId) return null;
      const existing = await this.prisma.directMessage.findUnique({
        where: {
          senderPlayerId_clientMessageId: { senderPlayerId: currentPlayer.id, clientMessageId }
        },
        include: {
          sender: { select: this.playerSelect() },
          receiver: { select: this.playerSelect() }
        }
      });
      if (!existing) return null;
      if (existing.receiverPlayerId !== targetPlayerId) throw new BadRequestException("Message ID belongs to another conversation");
      return { item: this.summarizeDirectMessage(existing as unknown as DirectMessageRow), duplicate: true };
    };
    const retry = await findRetry();
    if (retry) return retry;

    this.enforceChatFloodLimit(currentPlayer.id);

    await this.clearHiddenDirectMessageThreadMarkers([currentPlayer.id], targetPlayerId);
    await this.clearHiddenDirectMessageThreadMarkers([targetPlayerId], currentPlayer.id);

    const [playerAId, playerBId] = [currentPlayer.id, targetPlayerId].sort();
    const isReceiverA = targetPlayerId === playerAId;

    const persisted = await this.prisma.$transaction(async (tx) => {
      const msg = await tx.directMessage.create({
        data: {
          senderPlayerId: currentPlayer.id,
          receiverPlayerId: targetPlayerId,
          text: normalizedText,
          clientMessageId
        },
        include: {
          sender: { select: this.playerSelect() },
          receiver: { select: this.playerSelect() }
        }
      });

      await tx.directMessageThread.upsert({
        where: {
          playerAId_playerBId: { playerAId, playerBId }
        },
        create: {
          playerAId,
          playerBId,
          lastMessageId: msg.id,
          lastMessageAt: msg.createdAt,
          unreadCountA: isReceiverA ? 1 : 0,
          unreadCountB: !isReceiverA ? 1 : 0
        },
        update: {
          lastMessageId: msg.id,
          lastMessageAt: msg.createdAt,
          unreadCountA: isReceiverA ? { increment: 1 } : undefined,
          unreadCountB: !isReceiverA ? { increment: 1 } : undefined
        }
      });

      return { item: this.summarizeDirectMessage(msg as unknown as DirectMessageRow), duplicate: false };
    }).catch(async (error) => {
      if (error?.code === "P2002" && clientMessageId) {
        const duplicate = await findRetry();
        if (duplicate) return duplicate;
      }
      throw error;
    });
    if (persisted.duplicate) return persisted;
    const message = persisted.item;
    if (options.emitEvents !== false) {
      this.emitSseEvent(targetPlayerId, "message", {
        type: "direct_message_created",
        message,
        threadPlayerId: currentPlayer.id
      });
      this.emitSseEvent(currentPlayer.id, "message_sent", {
        type: "direct_message_created",
        message,
        threadPlayerId: targetPlayerId
      });
    }

    if (!this.isPlayerOnline(targetPlayerId)) {
      void this.sendFcmPushNotification(targetPlayerId, currentPlayer.displayName || "", normalizedText);
    }

    return persisted;
  }

  async acceptFriend(headers: IncomingHttpHeaders, id: string) {
    const currentPlayer = await this.getCurrentPlayer(headers);
    const row = await this.prisma.friendConnection.findUnique({
      where: { id },
      include: {
        requester: { select: this.playerSelect() },
        addressee: { select: this.playerSelect() }
      }
    });
    if (!row) {
      throw new NotFoundException("Friend request not found");
    }
    if (row.addresseePlayerId !== currentPlayer.id) {
      throw new ForbiddenException("Friend request not found");
    }
    await this.ensureInteractionAllowed(currentPlayer.id, row.requesterPlayerId);

    const accepted = await this.prisma.friendConnection.update({
      where: { id },
      data: {
        status: "accepted",
        respondedAt: new Date()
      },
      include: {
        requester: { select: this.playerSelect() },
        addressee: { select: this.playerSelect() }
      }
    });

    this.emitSseEvent(accepted.requesterPlayerId, "friend_update", { type: "friend_accepted", id: accepted.id });
    this.emitSseEvent(accepted.addresseePlayerId, "friend_update", { type: "friend_accepted", id: accepted.id });

    return { item: this.summarizeFriend(currentPlayer.id, accepted) };
  }

  async declineFriend(headers: IncomingHttpHeaders, id: string) {
    const currentPlayer = await this.getCurrentPlayer(headers);
    const row = await this.prisma.friendConnection.findUnique({ where: { id } });
    if (!row) {
      throw new NotFoundException("Friend request not found");
    }
    if (row.addresseePlayerId !== currentPlayer.id) {
      throw new ForbiddenException("Friend request not found");
    }

    const declined = await this.prisma.friendConnection.update({
      where: { id },
      data: {
        status: "rejected",
        respondedAt: new Date()
      },
      include: {
        requester: { select: this.playerSelect() },
        addressee: { select: this.playerSelect() }
      }
    });

    this.emitSseEvent(declined.requesterPlayerId, "friend_update", { type: "friend_declined", friend: this.summarizeFriend(declined.requesterPlayerId, declined) });
    this.emitSseEvent(declined.addresseePlayerId, "friend_update", { type: "friend_declined", friend: this.summarizeFriend(declined.addresseePlayerId, declined) });

    return { item: this.summarizeFriend(currentPlayer.id, declined) };
  }

  async cancelFriendRequest(headers: IncomingHttpHeaders, id: string) {
    const currentPlayer = await this.getCurrentPlayer(headers);
    const row = await this.prisma.friendConnection.findUnique({
      where: { id },
      include: {
        requester: { select: this.playerSelect() },
        addressee: { select: this.playerSelect() }
      }
    });
    if (!row) {
      throw new NotFoundException("Friend request not found");
    }
    if (row.requesterPlayerId !== currentPlayer.id) {
      throw new ForbiddenException("Friend request not found");
    }
    if (row.status === "rejected") {
      return { item: this.summarizeFriend(currentPlayer.id, row) };
    }
    if (row.status !== "pending") {
      throw new BadRequestException("Friend request already responded");
    }

    const cancelled = await this.prisma.friendConnection.update({
      where: { id },
      data: {
        status: "rejected",
        respondedAt: new Date()
      },
      include: {
        requester: { select: this.playerSelect() },
        addressee: { select: this.playerSelect() }
      }
    });

    this.emitSseEvent(cancelled.requesterPlayerId, "friend_update", { type: "friend_cancelled", friend: this.summarizeFriend(cancelled.requesterPlayerId, cancelled) });
    this.emitSseEvent(cancelled.addresseePlayerId, "friend_update", { type: "friend_cancelled", friend: this.summarizeFriend(cancelled.addresseePlayerId, cancelled) });

    return { item: this.summarizeFriend(currentPlayer.id, cancelled) };
  }

  async removeFriend(headers: IncomingHttpHeaders, id: string) {
    const currentPlayer = await this.getCurrentPlayer(headers);
    const row = await this.prisma.friendConnection.findUnique({ where: { id } });
    if (!row) {
      throw new NotFoundException("Friend relationship not found");
    }
    if (row.addresseePlayerId !== currentPlayer.id && row.requesterPlayerId !== currentPlayer.id) {
      throw new ForbiddenException("Friend relationship not found");
    }
    if (row.status === "blocked") {
      throw new ForbiddenException("Player is blocked. Unblock first.");
    }

    const partnerId = row.requesterPlayerId === currentPlayer.id ? row.addresseePlayerId : row.requesterPlayerId;

    await this.prisma.friendConnection.delete({ where: { id } });

    this.emitSseEvent(partnerId, "friend_update", { type: "friend_removed", id });
    this.emitSseEvent(currentPlayer.id, "friend_update", { type: "friend_removed", id });

    return { ok: true };
  }

  async blockPlayer(headers: IncomingHttpHeaders, targetPlayerIdInput: string) {
    const currentPlayer = await this.getCurrentPlayer(headers);
    const targetPlayerId = String(targetPlayerIdInput || "").trim();
    if (!targetPlayerId) {
      throw new NotFoundException("Player not found");
    }
    if (targetPlayerId === currentPlayer.id) {
      throw new ForbiddenException("You cannot block yourself");
    }
    if (await this.getActivePlayerBan(currentPlayer.id)) {
      throw new ForbiddenException("Your account is banned");
    }

    const targetPlayer = await this.prisma.player.findUnique({
      where: { id: targetPlayerId },
      select: this.playerSelect()
    });
    if (!targetPlayer) {
      throw new NotFoundException("Player not found");
    }

    const row = await this.prisma.friendConnection.upsert({
      where: {
        requesterPlayerId_addresseePlayerId: {
          requesterPlayerId: currentPlayer.id,
          addresseePlayerId: targetPlayerId
        }
      },
      create: {
        requesterPlayerId: currentPlayer.id,
        addresseePlayerId: targetPlayerId,
        status: "blocked"
      },
      update: {
        status: "blocked",
        note: null,
        respondedAt: null
      }
    });

    this.emitSseEvent(currentPlayer.id, "friend_update", { type: "friend_blocked", id: row.id, targetPlayerId });
    this.emitSseEvent(targetPlayerId, "friend_update", { type: "friend_blocked", id: row.id, requesterPlayerId: currentPlayer.id });

    return { item: { id: row.id, targetPlayerId, status: "blocked" } };
  }

  async unblockPlayer(headers: IncomingHttpHeaders, targetPlayerIdInput: string) {
    const currentPlayer = await this.getCurrentPlayer(headers);
    const targetPlayerId = String(targetPlayerIdInput || "").trim();
    if (!targetPlayerId) {
      throw new NotFoundException("Player not found");
    }
    if (targetPlayerId === currentPlayer.id) {
      return { ok: true };
    }

    const row = await this.prisma.friendConnection.findFirst({
      where: {
        requesterPlayerId: currentPlayer.id,
        addresseePlayerId: targetPlayerId,
        status: "blocked"
      }
    });
    if (row) {
      await this.prisma.friendConnection.delete({ where: { id: row.id } });
    }

    this.emitSseEvent(currentPlayer.id, "friend_update", { type: "friend_unblocked", targetPlayerId });
    this.emitSseEvent(targetPlayerId, "friend_update", { type: "friend_unblocked", requesterPlayerId: currentPlayer.id });

    return { ok: true };
  }

  async reportPlayer(headers: IncomingHttpHeaders, body: { targetPlayerId?: string; reason?: string; category?: string; matchId?: string }) {
    const currentPlayer = await this.getCurrentPlayer(headers);
    const targetPlayerId = String(body?.targetPlayerId || "").trim();
    const reasonText = String(body?.reason || "").trim();
    const category = String(body?.category || "").trim();
    const matchId = String(body?.matchId || "").trim() || null;
    if (!targetPlayerId) {
      throw new NotFoundException("Player not found");
    }
    if (!reasonText) {
      throw new BadRequestException("Reason is required");
    }
    if (targetPlayerId === currentPlayer.id) {
      throw new ForbiddenException("You cannot report yourself");
    }

    const targetPlayer = await this.prisma.player.findUnique({
      where: { id: targetPlayerId },
      select: this.playerSelect()
    });
    if (!targetPlayer) {
      throw new NotFoundException("Player not found");
    }

    const reason = [category ? `${category}:` : "", reasonText].join(" ").trim();
    const report = await this.prisma.playerReport.create({
      data: {
        reporterPlayerId: currentPlayer.id,
        targetPlayerId,
        matchId,
        reason
      },
      include: {
        reporter: { select: this.playerSelect() },
        target: { select: this.playerSelect() },
        match: true
      }
    });

    this.emitSseEvent(currentPlayer.id, "social_update", {
      type: "player_report_created",
      reportId: report.id,
      targetPlayerId
    });

    return {
      item: {
        id: report.id,
        targetPlayerId: report.targetPlayerId,
        reason: report.reason,
        category: category || null,
        matchId: report.matchId,
        status: report.status,
        createdAt: report.createdAt.toISOString()
      }
    };
  }

  async getPlayerModeration(headers: IncomingHttpHeaders, id: string) {
    const currentPlayer = await this.getCurrentPlayer(headers);
    const targetPlayerId = String(id || "").trim();
    if (!targetPlayerId) {
      throw new NotFoundException("Player not found");
    }
    const targetPlayer = await this.prisma.player.findUnique({
      where: { id: targetPlayerId },
      select: this.playerSelect()
    });
    if (!targetPlayer) {
      throw new NotFoundException("Player not found");
    }
    const moderation = await this.getModerationState(currentPlayer.id, targetPlayerId);
    return {
      item: {
        targetPlayerId,
        ...moderation
      }
    };
  }

  async getRoomInvitations(headers: IncomingHttpHeaders) {
    const currentPlayer = await this.getCurrentPlayer(headers);
    const now = new Date();
    await this.prisma.roomInvitation.updateMany({
      where: {
        status: "pending",
        expiresAt: { lt: now }
      },
      data: {
        status: "expired",
        respondedAt: now
      }
    });

    const rows = await this.prisma.roomInvitation.findMany({
      where: {
        OR: [
          { inviterPlayerId: currentPlayer.id },
          { inviteePlayerId: currentPlayer.id }
        ]
      },
      include: {
        inviter: { select: this.playerSelect() },
        invitee: { select: this.playerSelect() }
      },
      orderBy: [
        { updatedAt: "desc" },
        { createdAt: "desc" }
      ]
    });

    const incoming = rows
      .filter((row) => row.inviteePlayerId === currentPlayer.id)
      .map((row) => this.summarizeInvite(row));
    const sent = rows
      .filter((row) => row.inviterPlayerId === currentPlayer.id)
      .map((row) => this.summarizeInvite(row));

    return { incoming, sent, items: rows.map((row) => this.summarizeInvite(row)) };
  }

  async getPlayInvites(headers: IncomingHttpHeaders) {
    const currentPlayer = await this.getCurrentPlayer(headers);
    const now = new Date();
    await this.prisma.playInvite.updateMany({
      where: {
        status: "pending",
        expiresAt: { lt: now }
      },
      data: {
        status: "expired",
        respondedAt: now
      }
    });

    const rows = await this.prisma.playInvite.findMany({
      where: {
        OR: [
          { inviterPlayerId: currentPlayer.id },
          { inviteePlayerId: currentPlayer.id }
        ]
      },
      include: {
        inviter: { select: this.playerSelect() },
        invitee: { select: this.playerSelect() }
      },
      orderBy: [
        { updatedAt: "desc" },
        { createdAt: "desc" }
      ]
    });

    const incoming = rows
      .filter((row) => row.inviteePlayerId === currentPlayer.id)
      .map((row) => this.summarizePlayInvite(row as any));
    const outgoing = rows
      .filter((row) => row.inviterPlayerId === currentPlayer.id)
      .map((row) => this.summarizePlayInvite(row as any));
    const waiting = rows
      .filter((row) => row.status === "accepted" && !this.extractPlayInviteRoomContext(row as any).roomId)
      .map((row) => this.summarizePlayInvite(row as any));
    const acceptedWaiting = waiting;

    return { incoming, outgoing, waiting, acceptedWaiting, items: rows.map((row) => this.summarizePlayInvite(row as any)) };
  }

  async attachPlayInviteRoom(headers: IncomingHttpHeaders, body: {
    roomId?: string;
    roomCode?: string | null;
    inviteIds?: string[];
    roomSettings?: Record<string, unknown> | null;
  }) {
    const currentPlayer = await this.getCurrentPlayer(headers);
    return this.attachPlayInviteRoomForPlayer(currentPlayer, body);
  }

  async attachPlayInviteRoomForPlayer(
    currentPlayer: { id: string; displayName?: string },
    body: {
      roomId?: string;
      roomCode?: string | null;
      inviteIds?: string[];
      roomSettings?: Record<string, unknown> | null;
    },
    options: SocialRealtimeEmitOptions = {}
  ) {
    const roomId = String(body?.roomId || "").trim();
    const roomCode = String(body?.roomCode || "").trim().toUpperCase() || null;
    const inviteIds = Array.from(new Set((Array.isArray(body?.inviteIds) ? body.inviteIds : [])
      .map((value) => String(value || "").trim())
      .filter(Boolean)));
    const roomSettings = body?.roomSettings && typeof body.roomSettings === "object" && !Array.isArray(body.roomSettings)
      ? body.roomSettings
      : null;

    if (!roomId) {
      throw new BadRequestException("roomId is required");
    }

    const include = {
      inviter: { select: this.playerSelect() },
      invitee: { select: this.playerSelect() }
    } as const;

    const candidateRows = await this.prisma.playInvite.findMany({
      where: inviteIds.length > 0
        ? {
            id: { in: inviteIds },
            inviterPlayerId: currentPlayer.id
          }
        : {
            inviterPlayerId: currentPlayer.id,
            status: { in: ["accepted", "room_created"] }
          },
      include,
      orderBy: [{ updatedAt: "desc" }, { createdAt: "desc" }]
    });

    if (!candidateRows.length) {
      return { items: [], item: null, count: 0 };
    }

    const now = new Date();
    const roomCreatedRows = candidateRows.filter((row) => String(row.status || "").trim().toLowerCase() === "room_created");
    const readyRows = candidateRows.filter((row) => {
      const status = String(row.status || "").trim().toLowerCase();
      const currentRoomId = String(row.roomId || "").trim();
      if (status !== "accepted") {
        return false;
      }
      if (currentRoomId && currentRoomId !== roomId) {
        throw new BadRequestException("Invite already attached to another room");
      }
      return true;
    });

    const parsedMaxPlayers = Number(roomSettings?.maxPlayers || 0);
    const maxPlayers = Number.isFinite(parsedMaxPlayers) && parsedMaxPlayers > 0 ? Math.trunc(parsedMaxPlayers) : 4;
    const inviterSeats = 1;
    if (readyRows.length + inviterSeats > maxPlayers) {
      throw new BadRequestException("Room capacity is too small for accepted invites");
    }

    const updatedRows = await this.prisma.$transaction(async (tx) => {
      const rows: any[] = [];
      for (const row of readyRows) {
        const nextPayload = {
          ...(row.payloadJson && typeof row.payloadJson === "object" && !Array.isArray(row.payloadJson) ? row.payloadJson : {}),
          roomAttach: {
            roomId,
            roomCode,
            attachedAt: now.toISOString(),
            roomSettings
          }
        } as Prisma.InputJsonValue;
        const updated = await tx.playInvite.update({
          where: { id: row.id },
          data: {
            roomId,
            roomCode,
            status: "room_created",
            payloadJson: nextPayload
          },
          include
        });
        rows.push(updated);
      }
      return rows;
    });

    const roomReadyItems = updatedRows.map((row) => this.summarizePlayInvite(row as any));
    const existingRoomCreatedItems = roomCreatedRows.map((row) => this.summarizePlayInvite(row as any));
    const items = [...roomReadyItems, ...existingRoomCreatedItems];

    if (options.emitEvents !== false) {
      roomReadyItems.forEach((invite) => {
        const inviteePlayerId = String(invite.invitee?.id || "").trim();
        if (inviteePlayerId) {
          this.emitSseEvent(inviteePlayerId, "play_invite_update", {
            type: "play_invite_room_ready",
            invite,
            roomId,
            roomCode
          });
        }
      });
      this.emitSseEvent(currentPlayer.id, "play_invite_update", {
        type: "play_invite_room_created",
        invite: roomReadyItems[0] || existingRoomCreatedItems[0] || null,
        items,
        roomId,
        roomCode
      });
    }

    return {
      item: roomReadyItems[0] || existingRoomCreatedItems[0] || null,
      items,
      count: items.length
    };
  }

  async markPlayInviteJoined(headers: IncomingHttpHeaders, id: string, body: {
    roomId?: string | null;
    roomCode?: string | null;
    reason?: string | null;
  }) {
    const currentPlayer = await this.getCurrentPlayer(headers);
    return this.markPlayInviteJoinedForPlayer(currentPlayer, id, body);
  }

  async markPlayInviteJoinedForPlayer(
    currentPlayer: { id: string; displayName?: string },
    id: string,
    body: {
      roomId?: string | null;
      roomCode?: string | null;
      reason?: string | null;
    },
    options: SocialRealtimeEmitOptions = {}
  ) {
    const row = await this.prisma.playInvite.findUnique({
      where: { id },
      include: {
        inviter: { select: this.playerSelect() },
        invitee: { select: this.playerSelect() }
      }
    });
    if (!row) {
      throw new NotFoundException("Invitation not found");
    }
    if (row.inviteePlayerId !== currentPlayer.id) {
      throw new ForbiddenException("Invitation not found");
    }
    const currentStatus = String(row.status || "").trim().toLowerCase();
    if (!["accepted", "room_created", "failed_to_join", "joined"].includes(currentStatus)) {
      throw new BadRequestException("Invitation already responded");
    }
    const table = this.extractPlayInviteRoomContext(row);
    const roomId = table.roomId, roomCode = table.roomCode;
    const reportedId = String(body?.roomId || "").trim();
    const reportedCode = String(body?.roomCode || "").trim().toUpperCase();
    // A join receipt may acknowledge the assigned table only; the attach route
    // is responsible for binding previously unassigned reservations.
    if ((!roomId && !roomCode) || (reportedId && roomId && reportedId !== roomId)
        || (reportedCode && roomCode && reportedCode !== roomCode)) {
      throw new BadRequestException("Invitation is not bound to that table");
    }

    let joined = row;
    let changed = false;
    if (currentStatus !== "joined") {
      const mutation = await this.prisma.playInvite.updateMany({
        where: { id, roomId: row.roomId, roomCode: row.roomCode,
          status: { in: ["accepted", "room_created", "failed_to_join"] } },
        data: { roomId, roomCode, status: "joined" }
      });
      changed = mutation.count === 1;
      const latest = await this.prisma.playInvite.findUnique({
        where: { id }, include: {
          inviter: { select: this.playerSelect() }, invitee: { select: this.playerSelect() }
        }
      });
      if (!latest || latest.status !== "joined" || latest.roomId !== roomId || latest.roomCode !== roomCode) {
        throw new BadRequestException("Invitation changed before the table was confirmed");
      }
      joined = latest;
    }
    const invite = this.summarizePlayInvite(joined);
    if (options.emitEvents !== false && changed) {
      this.emitSseEvent(joined.inviterPlayerId, "play_invite_update", {
        type: "play_invite_joined",
        invite,
        roomId,
        roomCode,
        reason: String(body?.reason || "").trim() || null
      });
      this.emitSseEvent(joined.inviteePlayerId, "play_invite_update", {
        type: "play_invite_joined",
        invite,
        roomId,
        roomCode,
        reason: String(body?.reason || "").trim() || null
      });
    }

    return { item: invite };
  }

  async markPlayInviteFailedToJoin(headers: IncomingHttpHeaders, id: string, body: {
    roomId?: string | null;
    roomCode?: string | null;
    reason?: string | null;
  }) {
    const currentPlayer = await this.getCurrentPlayer(headers);
    return this.markPlayInviteFailedToJoinForPlayer(currentPlayer, id, body);
  }

  async markPlayInviteFailedToJoinForPlayer(
    currentPlayer: { id: string; displayName?: string },
    id: string,
    body: {
      roomId?: string | null;
      roomCode?: string | null;
      reason?: string | null;
    },
    options: SocialRealtimeEmitOptions = {}
  ) {
    const row = await this.prisma.playInvite.findUnique({
      where: { id },
      include: {
        inviter: { select: this.playerSelect() },
        invitee: { select: this.playerSelect() }
      }
    });
    if (!row) {
      throw new NotFoundException("Invitation not found");
    }
    if (row.inviteePlayerId !== currentPlayer.id) {
      throw new ForbiddenException("Invitation not found");
    }
    const currentStatus = String(row.status || "").trim().toLowerCase();
    if (!["accepted", "room_created", "failed_to_join"].includes(currentStatus)) {
      throw new BadRequestException("Invitation already responded");
    }
    const roomId = String(body?.roomId || row.roomId || "").trim() || null;
    const roomCode = String(body?.roomCode || row.roomCode || "").trim().toUpperCase() || null;

    const failed = currentStatus === "failed_to_join"
      ? row
      : await this.prisma.playInvite.update({
          where: { id },
          data: {
            roomId,
            roomCode,
            status: "failed_to_join"
          },
          include: {
            inviter: { select: this.playerSelect() },
            invitee: { select: this.playerSelect() }
          }
        });

    const invite = this.summarizePlayInvite(failed as any);
    if (options.emitEvents !== false) {
      this.emitSseEvent(failed.inviterPlayerId, "play_invite_update", {
        type: "play_invite_failed_to_join",
        invite,
        roomId,
        roomCode,
        reason: String(body?.reason || "").trim() || null
      });
      this.emitSseEvent(failed.inviteePlayerId, "play_invite_update", {
        type: "play_invite_failed_to_join",
        invite,
        roomId,
        roomCode,
        reason: String(body?.reason || "").trim() || null
      });
    }

    return { item: invite };
  }

  async getGiftCatalog(headers: IncomingHttpHeaders) {
    await this.getCurrentPlayer(headers);
    await this.ensureGiftCatalog();
    const rows = await this.prisma.giftCatalog.findMany({
      where: { isActive: true },
      orderBy: [{ sortOrder: "asc" }, { coinCost: "asc" }, { name: "asc" }]
    });

    return {
      items: rows.map((row) => this.summarizeGiftCatalog(row as GiftCatalogRow))
    };
  }

  async getGiftInventory(headers: IncomingHttpHeaders) {
    const currentPlayer = await this.getCurrentPlayer(headers);
    await this.ensureGiftCatalog();
    const rows = await this.prisma.playerGiftInventory.findMany({
      where: { playerId: currentPlayer.id },
      include: {
        catalog: true
      },
      orderBy: [{ updatedAt: "desc" }, { createdAt: "desc" }]
    });

    const items = rows
      .map((row) => this.summarizeGiftInventory(row as unknown as GiftInventoryRow))
      .filter((item) => Number(item.quantity || 0) > 0);
    const quantity = items.reduce((sum, item) => sum + Math.max(0, Number(item.quantity || 0)), 0);
    const totalValue = items.reduce((sum, item) => sum + Math.max(0, Number(item.quantity || 0)) * Math.max(0, Number(item.catalog.exchangeValue || 0)), 0);

    return {
      items,
      summary: {
        unique: items.length,
        quantity,
        exchangeValue: totalValue
      }
    };
  }

  async getGiftHistory(headers: IncomingHttpHeaders) {
    const currentPlayer = await this.getCurrentPlayer(headers);
    await this.ensureGiftCatalog();
    const [sent, received] = await Promise.all([
      this.prisma.giftTransaction.findMany({
        where: { senderPlayerId: currentPlayer.id },
        include: {
          sender: { select: this.playerSelect() },
          recipient: { select: this.playerSelect() }
        },
        orderBy: { createdAt: "desc" },
        take: 30
      }),
      this.prisma.giftTransaction.findMany({
        where: { recipientPlayerId: currentPlayer.id },
        include: {
          sender: { select: this.playerSelect() },
          recipient: { select: this.playerSelect() }
        },
        orderBy: { createdAt: "desc" },
        take: 30
      })
    ]);

    return {
      sent: sent.map((row) => this.summarizeGiftTransaction(row as unknown as GiftTransactionRow)),
      received: received.map((row) => this.summarizeGiftTransaction(row as unknown as GiftTransactionRow)),
      items: [...sent, ...received]
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        .slice(0, 30)
        .map((row) => this.summarizeGiftTransaction(row as unknown as GiftTransactionRow))
    };
  }

  async getGiftSendStatus(headers: IncomingHttpHeaders, operationId: string) {
    const player = await this.getCurrentPlayer(headers);
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(operationId)) throw new BadRequestException("Invalid gift operation");
    const [row] = await this.prisma.$queryRaw<Array<{giftId: string}>>`SELECT "result"->'gift'->>'id' AS "giftId" FROM "GiftSendReceipt"
      WHERE "senderPlayerId" = ${player.id} AND "operationId" = ${operationId}`;
    return row?.giftId ? { status: "committed", giftId: row.giftId } : { status: "unknown" };
  }

  async sendGift(
    headers: IncomingHttpHeaders,
    body: {
      operationId?: string;
      expectedSenderPlayerId?: string;
      expectedCoinCost?: number;
      recipientPlayerId?: string;
      giftKey?: string;
      contextType?: string;
      contextId?: string;
      note?: string;
      fromInventory?: boolean;
    }
  ) {
    const currentPlayer = await this.getCurrentPlayer(headers);
    if (body.expectedSenderPlayerId && body.expectedSenderPlayerId !== currentPlayer.id) throw new ForbiddenException("Gift sender changed");
    const recipientPlayerId = String(body?.recipientPlayerId || "").trim();
    const giftKey = String(body?.giftKey || "").trim();
    const contextType = String(body?.contextType || "match").trim() || "match";
    const contextId = String(body?.contextId || "").trim() || null;
    const note = String(body?.note || "").trim() || null;
    const fromInventory = Boolean(body?.fromInventory);

    if (!recipientPlayerId) {
      throw new BadRequestException("Recipient is required");
    }
    if (!giftKey) {
      throw new BadRequestException("Gift is required");
    }
    if (recipientPlayerId === currentPlayer.id) {
      throw new ForbiddenException("You cannot send a gift to yourself");
    }

    const operationId = body.operationId || null;
    const fingerprint = createHash("sha256").update(JSON.stringify([recipientPlayerId, giftKey, contextType, contextId, note, fromInventory, body.expectedCoinCost ?? null])).digest("hex");
    // A retry blocks on the PK of the uncommitted insert. Once the owning
    // transaction commits, PostgreSQL READ COMMITTED sees its complete receipt.
    // If it rolled back, this transaction wins the insert and does the work.
    return this.prisma.$transaction(async (tx) => {
      if (operationId) {
        const acquired = await tx.$executeRaw`INSERT INTO "GiftSendReceipt" ("senderPlayerId", "operationId", "fingerprint")
          VALUES (${currentPlayer.id}, ${operationId}, ${fingerprint}) ON CONFLICT ("senderPlayerId","operationId") DO NOTHING`;
        if (!acquired) {
          const [prior] = await tx.$queryRaw<Array<{ fingerprint: string; result: any }>>`SELECT "fingerprint", "result" FROM "GiftSendReceipt"
            WHERE "senderPlayerId" = ${currentPlayer.id} AND "operationId" = ${operationId}`;
          if (!prior || prior.fingerprint !== fingerprint || !prior.result) throw new ConflictException("Gift operation does not match its receipt");
          return prior.result;
        }
      }
      await this.ensureGiftCatalog(tx);
      const recipient = await tx.player.findUnique({ where: { id: recipientPlayerId }, select: this.playerSelect() });
      if (!recipient) throw new NotFoundException("Recipient not found");
      if (recipient.isGuest) throw new ForbiddenException("Guest players cannot receive gifts");
      const nextCatalog = await tx.giftCatalog.findUnique({ where: { key: giftKey } });
      if (!nextCatalog || !nextCatalog.isActive) throw new NotFoundException("Gift not found");
      if (body.expectedCoinCost != null && body.expectedCoinCost !== (fromInventory ? 0 : nextCatalog.coinCost)) {
        throw new ConflictException("Gift price changed. Review the current price");
      }
      const exchangeValue = this.giftExchangeValue(nextCatalog.coinCost, nextCatalog.exchangeRateBps);

      let wallet = null;

      if (fromInventory) {
        const consumed = await tx.playerGiftInventory.updateMany({
          where: { playerId: currentPlayer.id, giftCatalogId: nextCatalog.id, quantity: { gt: 0 } },
          data: { quantity: { decrement: 1 }, sentCount: { increment: 1 }, lastSentAt: new Date() }
        });
        if (consumed.count !== 1) throw new ForbiddenException("You do not have this gift in your inventory");
      } else {
        wallet = await this.debitWallet(
          tx,
          currentPlayer.id,
          nextCatalog.coinCost,
          "gift_send" as CoinLedgerType,
          "gift_send",
          nextCatalog.id,
          {
            note: note || `Gift ${nextCatalog.name}`,
            payloadJson: {
              recipientPlayerId,
              giftKey: nextCatalog.key,
              contextType,
              contextId
            }
          }
        );
      }

      const inventory = await tx.playerGiftInventory.upsert({
        where: {
          playerId_giftCatalogId: {
            playerId: recipientPlayerId,
            giftCatalogId: nextCatalog.id
          }
        },
        update: {
          quantity: { increment: 1 },
          receivedCount: { increment: 1 },
          lastReceivedAt: new Date()
        },
        create: {
          playerId: recipientPlayerId,
          giftCatalogId: nextCatalog.id,
          quantity: 1,
          receivedCount: 1,
          lastReceivedAt: new Date()
        },
        include: {
          catalog: true
        }
      });

      const gift = await tx.giftTransaction.create({
        data: {
          senderPlayerId: currentPlayer.id,
          recipientPlayerId,
          giftCatalogId: nextCatalog.id,
          giftKeySnapshot: nextCatalog.key,
          giftNameSnapshot: nextCatalog.name,
          assetKeySnapshot: nextCatalog.assetKey,
          coinCost: fromInventory ? 0 : nextCatalog.coinCost,
          exchangeValue,
          contextType,
          contextId,
          note: note || (fromInventory ? `Gift ${nextCatalog.name} (from inventory)` : `Gift ${nextCatalog.name}`),
          status: "sent"
        },
        include: {
          sender: { select: this.playerSelect() },
          recipient: { select: this.playerSelect() }
        }
      });

      const inbox = await tx.inboxMessage.create({
        data: {
          playerId: recipientPlayerId,
          type: "gift_received",
          title: `Gift from ${currentPlayer.displayName}`,
          body: `You received ${nextCatalog.name}`,
          status: "unread",
          payloadJson: {
            senderPlayerId: currentPlayer.id,
            giftKey: nextCatalog.key,
            giftName: nextCatalog.name,
            assetKey: nextCatalog.assetKey,
            transactionId: gift.id
          },
          rewardJson: {
            type: "gift",
            giftKey: nextCatalog.key,
            giftName: nextCatalog.name,
            assetKey: nextCatalog.assetKey,
            transactionId: gift.id
          }
        }
      });

      const result = {
        ok: true,
        wallet: wallet ? wallet : undefined,
        gift: this.summarizeGiftTransaction(gift as unknown as GiftTransactionRow),
        inventory: this.summarizeGiftInventory(inventory as unknown as GiftInventoryRow),
        inbox: this.summarizeInboxMessage(inbox as unknown as InboxMessageRow)
      };
      // The receipt is a transaction record, not a second profile-photo store.
      // Keep dates/results identical on replay, but never persist avatar data URLs.
      if (operationId) {
        for (const person of [result.gift.sender, result.gift.recipient]) {
          if (person) person.avatarUrl = null;
        }
        await tx.$executeRaw`UPDATE "GiftSendReceipt" SET "result" = CAST(${JSON.stringify(result)} AS jsonb)
        WHERE "senderPlayerId" = ${currentPlayer.id} AND "operationId" = ${operationId}`;
      }
      return result;
    });
  }

  async exchangeGift(
    headers: IncomingHttpHeaders,
    body: {
      giftKey?: string;
      quantity?: number;
      note?: string;
    }
  ) {
    const currentPlayer = await this.getCurrentPlayer(headers);
    const giftKey = String(body?.giftKey || "").trim();
    const quantity = Math.max(1, Math.trunc(Number(body?.quantity || 1)));
    const note = String(body?.note || "").trim() || null;

    if (!giftKey) {
      throw new BadRequestException("Gift is required");
    }

    const result = await this.prisma.$transaction(async (tx) => {
      await this.ensureGiftCatalog(tx);
      const catalog = await tx.giftCatalog.findUnique({ where: { key: giftKey } });
      if (!catalog || !catalog.isActive) {
        throw new NotFoundException("Gift not found");
      }

      const inventory = await tx.playerGiftInventory.findUnique({
        where: {
          playerId_giftCatalogId: {
            playerId: currentPlayer.id,
            giftCatalogId: catalog.id
          }
        },
        include: {
          catalog: true
        }
      });

      if (!inventory || inventory.quantity < quantity) {
        throw new BadRequestException("Not enough gifts");
      }

      const exchangeValue = this.giftExchangeValue(catalog.coinCost, catalog.exchangeRateBps) * quantity;
      const updatedInventory = await tx.playerGiftInventory.update({
        where: {
          playerId_giftCatalogId: {
            playerId: currentPlayer.id,
            giftCatalogId: catalog.id
          }
        },
        data: {
          quantity: {
            decrement: quantity
          },
          exchangedCount: {
            increment: quantity
          }
        },
        include: {
          catalog: true
        }
      });

      if (updatedInventory.quantity <= 0) {
        await tx.playerGiftInventory.delete({
          where: {
            playerId_giftCatalogId: {
              playerId: currentPlayer.id,
              giftCatalogId: catalog.id
            }
          }
        });
      }

      const wallet = await this.creditWallet(
        tx,
        currentPlayer.id,
        exchangeValue,
        "gift_exchange" as CoinLedgerType,
        "gift_exchange",
        catalog.id,
        {
          note: note || `Exchange ${catalog.name}`,
          payloadJson: {
            giftKey: catalog.key,
            quantity,
            exchangeValue
          }
        }
      );

      const gift = await tx.giftTransaction.create({
        data: {
          senderPlayerId: currentPlayer.id,
          recipientPlayerId: currentPlayer.id,
          giftCatalogId: catalog.id,
          giftKeySnapshot: catalog.key,
          giftNameSnapshot: catalog.name,
          assetKeySnapshot: catalog.assetKey,
          coinCost: catalog.coinCost * quantity,
          exchangeValue,
          contextType: "exchange",
          contextId: updatedInventory.id,
          note,
          status: "exchanged"
        },
        include: {
          sender: { select: this.playerSelect() },
          recipient: { select: this.playerSelect() }
        }
      });

      return {
        wallet,
        gift: this.summarizeGiftTransaction(gift as unknown as GiftTransactionRow),
        inventory: this.summarizeGiftInventory(updatedInventory as unknown as GiftInventoryRow)
      };
    });

    return {
      ok: true,
      ...result
    };
  }

  async createPlayInvite(
    headers: IncomingHttpHeaders,
    body: {
      inviteePlayerId?: string;
      note?: string;
      payloadJson?: unknown;
      expiresAt?: string | null;
    }
  ) {
    const currentPlayer = await this.getCurrentPlayer(headers);
    return this.createPlayInviteForPlayer(currentPlayer, body);
  }

  async createPlayInviteForPlayer(
    currentPlayer: { id: string; displayName?: string },
    body: {
      inviteePlayerId?: string;
      note?: string;
      payloadJson?: unknown;
      expiresAt?: string | null;
    },
    options: SocialRealtimeEmitOptions = {}
  ) {
    const inviteePlayerId = String(body?.inviteePlayerId || "").trim();
    if (!inviteePlayerId) {
      throw new NotFoundException("Invitee not found");
    }
    if (inviteePlayerId === currentPlayer.id) {
      throw new ForbiddenException("You cannot invite yourself");
    }

    const invitee = await this.prisma.player.findUnique({
      where: { id: inviteePlayerId },
      select: this.playerSelect()
    });
    if (!invitee) {
      throw new NotFoundException("Invitee not found");
    }
    if (invitee.isGuest) {
      throw new ForbiddenException("Guest players cannot receive play invitations");
    }
    await this.ensureInteractionAllowed(currentPlayer.id, inviteePlayerId);

    const isFriend = await this.prisma.friendConnection.findFirst({
      where: {
        status: "accepted",
        OR: [
          { requesterPlayerId: currentPlayer.id, addresseePlayerId: inviteePlayerId },
          { requesterPlayerId: inviteePlayerId, addresseePlayerId: currentPlayer.id }
        ]
      }
    });
    if (!isFriend) {
      throw new ForbiddenException("Invitee must be your friend");
    }

    this.enforceRateLimit(this.socialRateLimits.playInvite, `${currentPlayer.id}:${inviteePlayerId}:15s`, 1, 15_000);
    this.enforceRateLimit(this.socialRateLimits.playInvite, `${currentPlayer.id}:1h`, 20, 60 * 60_000);

    const expiresAt = body?.expiresAt ? new Date(body.expiresAt) : new Date(Date.now() + 1000 * 60 * 5);
    const note = String(body?.note || "").trim() || null;
    const payloadJson = body?.payloadJson === undefined ? null : body.payloadJson;
    const payloadRoomContext = this.extractPlayInviteRoomContext({
      roomId: null,
      roomCode: null,
      payloadJson: payloadJson as Prisma.JsonValue | null
    });
    const invitationInclude = {
      inviter: { select: this.playerSelect() },
      invitee: { select: this.playerSelect() }
    } as const;

    const row = await this.prisma
      .$transaction(async (tx) => {
        const data = {
          roomId: payloadRoomContext.roomId,
          roomCode: payloadRoomContext.roomCode,
          inviteePlayerId,
          inviterPlayerId: currentPlayer.id,
          status: "pending",
          note,
          expiresAt,
          ...(payloadJson === null ? {} : { payloadJson: payloadJson as Prisma.InputJsonValue })
        } satisfies Prisma.PlayInviteUncheckedCreateInput;

        const existing = await tx.playInvite.findFirst({
          where: {
            roomId: null,
            inviterPlayerId: currentPlayer.id,
            inviteePlayerId,
            status: {
              in: ["pending", "accepted"]
            }
          },
          orderBy: { updatedAt: "desc" }
        });

        if (existing) {
          const nextExpiresAt = body?.expiresAt ? expiresAt : existing.expiresAt || expiresAt;
          return tx.playInvite.update({
            where: { id: existing.id },
            data: {
              ...data,
              status: existing.status,
              expiresAt: nextExpiresAt,
              note: note ?? existing.note ?? null,
              ...(payloadJson === null ? {} : { payloadJson: payloadJson as Prisma.InputJsonValue })
            },
            include: invitationInclude
          });
        }

        return tx.playInvite.create({
          data,
          include: invitationInclude
        });
      })
      .catch(async (error) => {
        if (!this.isUniqueConstraintError(error)) {
          throw error;
        }

        const fallback = await this.prisma.playInvite.findFirst({
          where: {
            roomId: null,
            inviterPlayerId: currentPlayer.id,
            inviteePlayerId,
            status: {
              in: ["pending", "accepted"]
            }
          },
          orderBy: { updatedAt: "desc" }
        });

        if (!fallback) {
          throw error;
        }

        return this.prisma.playInvite.update({
          where: { id: fallback.id },
          data: {
            roomId: payloadRoomContext.roomId,
            roomCode: payloadRoomContext.roomCode,
            inviteePlayerId,
            inviterPlayerId: currentPlayer.id,
            status: "pending",
            note,
            expiresAt,
            ...(payloadJson === null ? {} : { payloadJson: payloadJson as Prisma.InputJsonValue })
          },
          include: invitationInclude
        });
      });

    const invite = this.summarizePlayInvite(row as any);
    if (options.emitEvents !== false) {
      this.emitSseEvent(inviteePlayerId, "play_invite_update", { type: "play_invite_created", invite });
    }
    return { item: invite };
  }

  async acceptPlayInvite(headers: IncomingHttpHeaders, id: string) {
    const currentPlayer = await this.getCurrentPlayer(headers);
    return this.acceptPlayInviteForPlayer(currentPlayer, id);
  }

  async acceptPlayInviteForPlayer(
    currentPlayer: { id: string; displayName?: string },
    id: string,
    options: SocialRealtimeEmitOptions = {}
  ) {
    const row = await this.prisma.playInvite.findUnique({
      where: { id },
      include: {
        inviter: { select: this.playerSelect() },
        invitee: { select: this.playerSelect() }
      }
    });
    if (!row) {
      throw new NotFoundException("Invitation not found");
    }
    if (row.inviteePlayerId !== currentPlayer.id) {
      throw new ForbiddenException("Invitation not found");
    }
    if (row.status === "expired") {
      return { ok: false, reason: "invite_not_available" };
    }
    if (row.expiresAt && row.expiresAt.getTime() <= Date.now()) {
      await this.prisma.playInvite.update({
        where: { id },
        data: {
          status: "expired",
          respondedAt: new Date()
        },
        include: {
          inviter: { select: this.playerSelect() },
          invitee: { select: this.playerSelect() }
        }
      });
      return { ok: false, reason: "invite_not_available" };
    }
    const roomContext = this.extractPlayInviteRoomContext(row);
    const walletGate = await this.assertRoomJoinWalletGate(
      currentPlayer.id,
      roomContext,
      roomContext.roomId ? roomContext : null
    );
    if (!walletGate.ok) {
      return walletGate;
    }
    if (row.status === "accepted") {
      const normalized = row.expiresAt
        ? await this.prisma.playInvite.update({
            where: { id },
            data: {
              expiresAt: null,
              ...(roomContext.roomId
                ? {
                    roomId: roomContext.roomId,
                    roomCode: roomContext.roomCode ?? null
                  }
                : {})
            },
            include: {
              inviter: { select: this.playerSelect() },
              invitee: { select: this.playerSelect() }
            }
          })
        : row;
      return { item: this.summarizePlayInvite(normalized as any) };
    }
    if (row.status !== "pending") {
      throw new BadRequestException("Invitation already responded");
    }

    const accepted = await this.prisma.playInvite.update({
      where: { id },
      data: {
        status: "accepted",
        respondedAt: new Date(),
        expiresAt: null,
        ...(roomContext.roomId
          ? {
              roomId: roomContext.roomId,
              roomCode: roomContext.roomCode ?? null
            }
          : {})
      },
      include: {
        inviter: { select: this.playerSelect() },
        invitee: { select: this.playerSelect() }
      }
    });

    const invite = this.summarizePlayInvite(accepted as any);
    if (options.emitEvents !== false) {
      this.emitSseEvent(accepted.inviterPlayerId, "play_invite_update", { type: "play_invite_accepted", invite });
      this.emitSseEvent(accepted.inviteePlayerId, "play_invite_update", { type: "play_invite_accepted", invite });
    }

    return { item: invite };
  }

  async declinePlayInvite(headers: IncomingHttpHeaders, id: string) {
    const currentPlayer = await this.getCurrentPlayer(headers);
    return this.declinePlayInviteForPlayer(currentPlayer, id);
  }

  async declinePlayInviteForPlayer(
    currentPlayer: { id: string; displayName?: string },
    id: string,
    options: SocialRealtimeEmitOptions = {}
  ) {
    const row = await this.prisma.playInvite.findUnique({
      where: { id },
      include: {
        inviter: { select: this.playerSelect() },
        invitee: { select: this.playerSelect() }
      }
    });
    if (!row) {
      throw new NotFoundException("Invitation not found");
    }
    if (row.inviteePlayerId !== currentPlayer.id) {
      throw new ForbiddenException("Invitation not found");
    }
    if (row.status === "expired") {
      throw new BadRequestException("Invitation expired");
    }
    if (row.expiresAt && row.expiresAt.getTime() <= Date.now()) {
      await this.prisma.playInvite.update({
        where: { id },
        data: {
          status: "expired",
          respondedAt: new Date()
        },
        include: {
          inviter: { select: this.playerSelect() },
          invitee: { select: this.playerSelect() }
        }
      });
      throw new BadRequestException(`Invitation expired`);
    }
    if (row.status === "declined") {
      return { item: this.summarizePlayInvite(row as any) };
    }
    if (row.status !== "pending") {
      throw new BadRequestException("Invitation already responded");
    }

    const declined = await this.prisma.playInvite.update({
      where: { id },
      data: {
        status: "declined",
        respondedAt: new Date()
      },
      include: {
        inviter: { select: this.playerSelect() },
        invitee: { select: this.playerSelect() }
      }
    });

    const invite = this.summarizePlayInvite(declined as any);
    if (options.emitEvents !== false) {
      this.emitSseEvent(declined.inviterPlayerId, "play_invite_update", { type: "play_invite_declined", invite });
      this.emitSseEvent(declined.inviteePlayerId, "play_invite_update", { type: "play_invite_declined", invite });
    }

    return { item: invite };
  }

  async cancelPlayInvite(headers: IncomingHttpHeaders, id: string) {
    const currentPlayer = await this.getCurrentPlayer(headers);
    return this.cancelPlayInviteForPlayer(currentPlayer, id);
  }

  async cancelPlayInviteForPlayer(
    currentPlayer: { id: string; displayName?: string },
    id: string,
    options: SocialRealtimeEmitOptions = {}
  ) {
    const row = await this.prisma.playInvite.findUnique({
      where: { id },
      include: {
        inviter: { select: this.playerSelect() },
        invitee: { select: this.playerSelect() }
      }
    });
    if (!row) {
      throw new NotFoundException("Invitation not found");
    }
    const isInviter = row.inviterPlayerId === currentPlayer.id;
    const isInvitee = row.inviteePlayerId === currentPlayer.id;
    if (!isInviter && !isInvitee) {
      throw new ForbiddenException("Invitation not found");
    }
    if (row.status === "cancelled") {
      return { item: this.summarizePlayInvite(row as any) };
    }
    if (row.status === "expired") {
      throw new BadRequestException("Invitation expired");
    }
    const currentStatus = String(row.status || "").trim().toLowerCase();
    const canInviterCancel = isInviter && ["pending", "accepted", "room_created"].includes(currentStatus);
    const canInviteeCancel = isInvitee && ["accepted", "room_created"].includes(currentStatus);
    if (!canInviterCancel && !canInviteeCancel) {
      if (currentStatus === "declined" || currentStatus === "joined" || currentStatus === "failed_to_join") {
        throw new BadRequestException("Invitation already responded");
      }
      throw new BadRequestException("Invitation already responded");
    }

    const cancelled = await this.prisma.playInvite.update({
      where: { id },
      data: {
        status: "cancelled",
        respondedAt: new Date()
      },
      include: {
        inviter: { select: this.playerSelect() },
        invitee: { select: this.playerSelect() }
      }
    });

    const invite = this.summarizePlayInvite(cancelled as any);
    if (options.emitEvents !== false) {
      this.emitSseEvent(cancelled.inviteePlayerId, "play_invite_update", { type: "play_invite_cancelled", invite });
      this.emitSseEvent(cancelled.inviterPlayerId, "play_invite_update", { type: "play_invite_cancelled", invite });
    }

    return { item: invite };
  }

  async inviteFriendToRoom(
    headers: IncomingHttpHeaders,
    roomId: string,
    body: {
      inviteePlayerId?: string;
      roomCode?: string | null;
      roomMode?: string;
      stakeKey?: string;
      stakeAmount?: number;
      humanSeats?: number;
      totalPlayers?: number;
      isTeamMode?: boolean;
      note?: string;
      payloadJson?: unknown;
      expiresAt?: string | null;
    }
  ) {
    const currentPlayer = await this.getCurrentPlayer(headers);
    return this.inviteFriendToRoomForPlayer(currentPlayer, roomId, body);
  }

  async inviteFriendToRoomForPlayer(
    currentPlayer: { id: string; displayName?: string },
    roomId: string,
    body: {
      inviteePlayerId?: string;
      roomCode?: string | null;
      roomMode?: string;
      stakeKey?: string;
      stakeAmount?: number;
      humanSeats?: number;
      totalPlayers?: number;
      isTeamMode?: boolean;
      note?: string;
      payloadJson?: unknown;
      expiresAt?: string | null;
    },
    options: SocialRealtimeEmitOptions = {}
  ) {
    const cleanRoomId = String(roomId || "").trim();
    if (!cleanRoomId) {
      throw new NotFoundException("Room not found");
    }
    const inviteePlayerId = String(body?.inviteePlayerId || "").trim();
    if (!inviteePlayerId) {
      throw new NotFoundException("Invitee not found");
    }
    if (inviteePlayerId === currentPlayer.id) {
      throw new ForbiddenException("You cannot invite yourself");
    }

    const invitee = await this.prisma.player.findUnique({
      where: { id: inviteePlayerId },
      select: this.playerSelect()
    });
    if (!invitee) {
      throw new NotFoundException("Invitee not found");
    }
    if (invitee.isGuest) {
      throw new ForbiddenException("Guest players cannot receive room invitations");
    }
    await this.ensureInteractionAllowed(currentPlayer.id, inviteePlayerId);

    const isFriend = await this.prisma.friendConnection.findFirst({
      where: {
        status: "accepted",
        OR: [
          { requesterPlayerId: currentPlayer.id, addresseePlayerId: inviteePlayerId },
          { requesterPlayerId: inviteePlayerId, addresseePlayerId: currentPlayer.id }
        ]
      }
    });
    if (!isFriend) {
      throw new ForbiddenException("Invitee must be your friend");
    }

    this.enforceRateLimit(this.socialRateLimits.roomInvite, `${currentPlayer.id}:${inviteePlayerId}:15s`, 1, 15_000);
    this.enforceRateLimit(this.socialRateLimits.roomInvite, `${currentPlayer.id}:1h`, 20, 60 * 60_000);

    const expiresAt = body?.expiresAt ? new Date(body.expiresAt) : new Date(Date.now() + 1000 * 60 * 5);
    const payloadJson = body?.payloadJson === undefined ? null : body.payloadJson;
    const payloadJsonData = payloadJson === null ? {} : { payloadJson: payloadJson as Prisma.InputJsonValue };
    const roomCode = String(body?.roomCode || "").trim() || null;
    const roomMode = String(body?.roomMode || (body?.isTeamMode ? "team" : "ffa") || "ffa").trim();
    const note = String(body?.note || "").trim() || null;
    const invitationData = {
      roomId: cleanRoomId,
      roomCode,
      roomMode,
      stakeKey: String(body?.stakeKey || "").trim() || null,
      stakeAmount: Math.max(0, Number(body?.stakeAmount || 0)),
      humanSeats: Math.max(0, Number(body?.humanSeats || 0)),
      totalPlayers: Math.max(0, Number(body?.totalPlayers || 0)),
      isTeamMode: Boolean(body?.isTeamMode),
      inviterPlayerId: currentPlayer.id,
      inviteePlayerId,
      note,
      ...payloadJsonData,
      expiresAt
    };

    const invitationInclude = {
      inviter: { select: this.playerSelect() },
      invitee: { select: this.playerSelect() }
    } as const;

    const row = await this.prisma
      .$transaction(async (tx) => {
        const existing = await tx.roomInvitation.findFirst({
          where: {
            roomId: cleanRoomId,
            inviterPlayerId: currentPlayer.id,
            inviteePlayerId,
            status: {
              in: ["pending", "accepted"]
            }
          },
          orderBy: { updatedAt: "desc" }
        });

        if (existing) {
          const nextRoomCode = roomCode || existing.roomCode || null;
          const nextRoomMode = roomMode || existing.roomMode || "ffa";
          const nextStakeKey = String(body?.stakeKey || "").trim() || existing.stakeKey || null;
          const nextStakeAmount = Math.max(0, Number(body?.stakeAmount ?? existing.stakeAmount ?? 0));
          const nextHumanSeats = Math.max(0, Number(body?.humanSeats ?? existing.humanSeats ?? 0));
          const nextTotalPlayers = Math.max(0, Number(body?.totalPlayers ?? existing.totalPlayers ?? 0));
          const nextIsTeamMode = body?.isTeamMode === undefined ? existing.isTeamMode : Boolean(body?.isTeamMode);
          const nextExpiresAt = body?.expiresAt ? expiresAt : existing.expiresAt || expiresAt;
          return tx.roomInvitation.update({
            where: { id: existing.id },
            data: {
              ...invitationData,
              roomCode: nextRoomCode,
              roomMode: nextRoomMode,
              stakeKey: nextStakeKey,
              stakeAmount: nextStakeAmount,
              humanSeats: nextHumanSeats,
              totalPlayers: nextTotalPlayers,
              isTeamMode: nextIsTeamMode,
              expiresAt: nextExpiresAt,
              note: note ?? existing.note ?? null
            },
            include: invitationInclude
          });
        }

        return tx.roomInvitation.create({
          data: invitationData,
          include: invitationInclude
        });
      })
      .catch(async (error) => {
        if (!this.isUniqueConstraintError(error)) {
          throw error;
        }

        const fallback = await this.prisma.roomInvitation.findFirst({
          where: {
            roomId: cleanRoomId,
            inviterPlayerId: currentPlayer.id,
            inviteePlayerId,
            status: {
              in: ["pending", "accepted"]
            }
          },
          orderBy: { updatedAt: "desc" }
        });

        if (!fallback) {
          throw error;
        }

        return this.prisma.roomInvitation.update({
          where: { id: fallback.id },
          data: invitationData,
          include: invitationInclude
        });
      });

    const invite = this.summarizeInvite(row as any);
    if (options.emitEvents !== false) {
      this.emitSseEvent(inviteePlayerId, "invite_update", { type: "invite_created", invite });
      this.emitSseEvent(currentPlayer.id, "invite_update", { type: "invite_created", invite });
    }

    return { item: invite };
  }

  async acceptRoomInvitation(headers: IncomingHttpHeaders, id: string) {
    const currentPlayer = await this.getCurrentPlayer(headers);
    return this.acceptRoomInvitationForPlayer(currentPlayer, id);
  }

  async acceptRoomInvitationForPlayer(
    currentPlayer: { id: string; displayName?: string },
    id: string,
    options: SocialRealtimeEmitOptions = {}
  ) {
    const row = await this.prisma.roomInvitation.findUnique({
      where: { id },
      include: {
        inviter: { select: this.playerSelect() },
        invitee: { select: this.playerSelect() }
      }
    });
    if (!row) {
      throw new NotFoundException("Invitation not found");
    }
    if (row.inviteePlayerId !== currentPlayer.id) {
      throw new ForbiddenException("Invitation not found");
    }
    const isExpired = row.status === "expired" || (row.expiresAt && row.expiresAt.getTime() <= Date.now());
    if (isExpired) {
      const expired = row.status === "expired"
        ? row
        : await this.prisma.roomInvitation.update({
            where: { id },
            data: {
              status: "expired",
              respondedAt: new Date()
            },
            include: {
              inviter: { select: this.playerSelect() },
              invitee: { select: this.playerSelect() }
            }
          });
      return {
        ok: false,
        reason: "room_not_available",
        item: this.summarizeInvite(expired as any)
      };
    }
    const walletGate = await this.assertRoomJoinWalletGate(
      currentPlayer.id,
      {
        stakeAmount: row.stakeAmount,
        stakeKey: row.stakeKey
      },
      {
        stakeAmount: row.stakeAmount,
        stakeKey: row.stakeKey
      }
    );
    if (!walletGate.ok) {
      return walletGate;
    }
    if (row.status === "accepted") {
      const accepted = this.summarizeInvite(row);
      const roomCode = String(accepted.roomCode || "").trim();
      if (!roomCode) {
        return {
          ok: false,
          reason: "room_not_available",
          item: accepted
        };
      }
      return {
        ok: true,
        item: accepted,
        join: {
          roomCode,
          roomId: String(accepted.roomId || "").trim(),
          roomMode: String(accepted.roomMode || "ffa").trim(),
          stakeKey: String(accepted.stakeKey || "").trim() || null,
          stakeAmount: Number(accepted.stakeAmount || 0) || 0,
          expiresAt: accepted.expiresAt
        }
      };
    }
    if (row.status !== "pending") {
      throw new BadRequestException("Invitation already responded");
    }

    const accepted = await this.prisma.roomInvitation.update({
      where: { id },
      data: {
        status: "accepted",
        respondedAt: new Date()
      },
      include: {
        inviter: { select: this.playerSelect() },
        invitee: { select: this.playerSelect() }
      }
    });

    const invite = this.summarizeInvite(accepted);
    if (options.emitEvents !== false) {
      this.emitSseEvent(accepted.inviterPlayerId, "invite_update", { type: "invite_accepted", invite });
      this.emitSseEvent(accepted.inviteePlayerId, "invite_update", { type: "invite_accepted", invite });
    }

    const roomCode = String(invite.roomCode || "").trim();
    if (!roomCode) {
      return {
        ok: false,
        reason: "room_not_available",
        item: invite
      };
    }

    return {
      ok: true,
      item: invite,
      join: {
        roomCode,
        roomId: String(invite.roomId || "").trim(),
        roomMode: String(invite.roomMode || "ffa").trim(),
        stakeKey: String(invite.stakeKey || "").trim() || null,
        stakeAmount: Number(invite.stakeAmount || 0) || 0,
        expiresAt: invite.expiresAt
      }
    };
  }

  async declineRoomInvitation(headers: IncomingHttpHeaders, id: string) {
    const currentPlayer = await this.getCurrentPlayer(headers);
    return this.declineRoomInvitationForPlayer(currentPlayer, id);
  }

  async declineRoomInvitationForPlayer(
    currentPlayer: { id: string; displayName?: string },
    id: string,
    options: SocialRealtimeEmitOptions = {}
  ) {
    const row = await this.prisma.roomInvitation.findUnique({ where: { id } });
    if (!row) {
      throw new NotFoundException("Invitation not found");
    }
    if (row.inviteePlayerId !== currentPlayer.id) {
      throw new ForbiddenException("Invitation not found");
    }
    if (row.status === "expired") {
      throw new BadRequestException("Invitation expired");
    }
    if (row.expiresAt && row.expiresAt.getTime() <= Date.now()) {
      await this.prisma.roomInvitation.update({
        where: { id },
        data: {
          status: "expired",
          respondedAt: new Date()
        },
        include: {
          inviter: { select: this.playerSelect() },
          invitee: { select: this.playerSelect() }
        }
      });
      throw new BadRequestException(`Invitation expired`);
    }
    if (row.status === "declined") {
      return { item: this.summarizeInvite(row as any) };
    }
    if (row.status !== "pending") {
      throw new BadRequestException("Invitation already responded");
    }

    const declined = await this.prisma.roomInvitation.update({
      where: { id },
      data: {
        status: "declined",
        respondedAt: new Date()
      },
      include: {
        inviter: { select: this.playerSelect() },
        invitee: { select: this.playerSelect() }
      }
    });

    const invite = this.summarizeInvite(declined);
    if (options.emitEvents !== false) {
      this.emitSseEvent(declined.inviterPlayerId, "invite_update", { type: "invite_declined", invite });
      this.emitSseEvent(declined.inviteePlayerId, "invite_update", { type: "invite_declined", invite });
    }

    return { item: invite };
  }

  async cancelRoomInvitation(headers: IncomingHttpHeaders, id: string) {
    const currentPlayer = await this.getCurrentPlayer(headers);
    return this.cancelRoomInvitationForPlayer(currentPlayer, id);
  }

  async cancelRoomInvitationForPlayer(
    currentPlayer: { id: string; displayName?: string },
    id: string,
    options: SocialRealtimeEmitOptions = {}
  ) {
    const row = await this.prisma.roomInvitation.findUnique({
      where: { id },
      include: {
        inviter: { select: this.playerSelect() },
        invitee: { select: this.playerSelect() }
      }
    });
    if (!row) {
      throw new NotFoundException("Invitation not found");
    }
    if (row.inviterPlayerId !== currentPlayer.id) {
      throw new ForbiddenException("Invitation not found");
    }
    if (row.status === "revoked") {
      return { item: this.summarizeInvite(row) };
    }
    if (row.status === "expired") {
      throw new BadRequestException("Invitation expired");
    }
    if (row.status !== "pending") {
      throw new BadRequestException("Invitation already responded");
    }

    const cancelled = await this.prisma.roomInvitation.update({
      where: { id },
      data: {
        status: "revoked",
        respondedAt: new Date()
      },
      include: {
        inviter: { select: this.playerSelect() },
        invitee: { select: this.playerSelect() }
      }
    });

    const invite = this.summarizeInvite(cancelled);
    if (options.emitEvents !== false) {
      this.emitSseEvent(cancelled.inviteePlayerId, "invite_update", { type: "invite_cancelled", invite });
      this.emitSseEvent(cancelled.inviterPlayerId, "invite_update", { type: "invite_cancelled", invite });
    }

    return { item: invite };
  }

  isPlayerOnline(playerId: string): boolean {
    if (this.sseEmitter.listenerCount(`player:${playerId}`) > 0) {
      return true;
    }
    if (this.isPlayerOnlineHandler) {
      return this.isPlayerOnlineHandler(playerId);
    }
    return false;
  }

  async sendFcmPushNotification(playerId: string, senderDisplayName: string, text: string) {
    if (!this.fcmAvailable) return;

    try {
      const tokens = await this.prisma.fcmToken.findMany({
        where: { playerId }
      });
      if (tokens.length === 0) return;

      const registrationTokens = tokens.map((t) => t.token);
      const title = "Yeni mesaj";
      const body = senderDisplayName ? `${senderDisplayName} size mesaj gönderdi` : "Yeni mesajınız var";

      const payload = {
        notification: {
          title,
          body
        },
        data: {
          click_action: "FLUTTER_NOTIFICATION_CLICK",
          type: "chat",
          senderName: senderDisplayName
        },
        tokens: registrationTokens
      };

      const response = await getMessaging().sendEachForMulticast(payload);
      
      const tokensToDelete: string[] = [];
      response.responses.forEach((res: any, idx: number) => {
        if (!res.success && res.error) {
          const code = res.error.code;
          if (
            code === "messaging/invalid-registration-token" ||
            code === "messaging/registration-token-not-registered"
          ) {
            tokensToDelete.push(registrationTokens[idx]);
          }
        }
      });

      if (tokensToDelete.length > 0) {
        await this.prisma.fcmToken.deleteMany({
          where: { token: { in: tokensToDelete } }
        });
      }
    } catch (err: any) {
      console.error("[SocialService] Failed to send FCM push notification:", err.message);
    }
  }

  async registerFcmToken(
    headers: IncomingHttpHeaders,
    body: { token: string }
  ) {
    const player = await this.getCurrentPlayer(headers);
    const token = String(body?.token || "").trim();
    if (!token) {
      throw new BadRequestException("Token is required");
    }

    await this.prisma.fcmToken.upsert({
      where: { token },
      update: { playerId: player.id },
      create: { token, playerId: player.id }
    });

    return { ok: true };
  }

  async unregisterFcmToken(
    headers: IncomingHttpHeaders,
    body: { token: string }
  ) {
    const token = String(body?.token || "").trim();
    if (token) {
      await this.prisma.fcmToken.deleteMany({
        where: { token }
      });
    }

    return { ok: true };
  }
}
