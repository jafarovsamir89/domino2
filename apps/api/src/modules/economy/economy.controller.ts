import { Body, Controller, Get, Headers, Param, Patch, Post, Query, Req } from "@nestjs/common";
import type { Request } from "express";

import { EconomyService } from "./economy.service.js";
import {
  AdminWalletAdjustDto,
  EconomyDailyBonusClaimDto,
  EconomyReserveMatchDto,
  EconomySettleMatchDto,
  EconomySoloReserveDto,
  EconomySoloSettleDto,
  PurchaseTableSkinDto
} from "../validation/validation.dto.js";

@Controller()
export class EconomyController {
  constructor(private readonly economyService: EconomyService) {}

  @Get("economy/config")
  async getPublicConfig() {
    return this.economyService.getPublicConfig();
  }

  @Get("economy/stakes")
  async listPublicStakes() {
    return this.economyService.listPublicStakes();
  }

  @Get("economy/cosmetics/tile-skins")
  async listTileSkins(@Req() req: Request) {
    return this.economyService.listTileSkins(req.headers);
  }

  @Post("economy/cosmetics/tile-skins/purchase")
  async purchaseTileSkin(@Req() req: Request, @Body() body: PurchaseTableSkinDto) {
    return this.economyService.purchaseTileSkin(req.headers, body?.key || "", body?.expectedCoinCost);
  }

  @Post("economy/cosmetics/tile-skins/equip")
  async equipTileSkin(@Req() req: Request, @Body() body: PurchaseTableSkinDto) {
    return this.economyService.equipTileSkin(req.headers, body?.key || "");
  }

  @Post("economy/cosmetics/tile-skins/equip-default")
  async equipDefaultTileSkin(@Req() req: Request) {
    return this.economyService.equipTileSkin(req.headers, null);
  }

  @Get("economy/cosmetics/table-skins")
  async listTableSkins(@Req() req: Request) {
    return this.economyService.listTableSkins(req.headers);
  }

  @Post("economy/cosmetics/table-skins/purchase")
  async purchaseTableSkin(@Req() req: Request, @Body() body: PurchaseTableSkinDto) {
    return this.economyService.purchaseTableSkin(req.headers, body?.key || "", body?.expectedCoinCost);
  }

  @Post("economy/cosmetics/table-skins/equip")
  async equipTableSkin(@Req() req: Request, @Body() body: PurchaseTableSkinDto) {
    return this.economyService.equipTableSkin(req.headers, body?.key || "");
  }

  @Post("economy/cosmetics/table-skins/equip-default")
  async equipDefaultTableSkin(@Req() req: Request) {
    return this.economyService.equipDefaultTableSkin(req.headers);
  }

  @Get("economy/coin-shop/status")
  async getCoinShopStatus(@Req() req: Request) {
    return this.economyService.getCoinShopStatus(req.headers);
  }

  @Post("economy/coin-shop/video-reward")
  async claimCoinShopVideoReward(@Req() req: Request) {
    return this.economyService.claimCoinShopVideoReward(req.headers);
  }

  @Get("economy/me/wallet")
  async getWallet(@Req() req: Request) {
    return this.economyService.getWallet(req.headers);
  }

  @Get("economy/daily-bonus/status")
  async getDailyBonusStatus(@Req() req: Request) {
    return this.economyService.getDailyBonusStatus(req.headers);
  }

  @Post("economy/daily-bonus/claim")
  async claimDailyBonus(@Req() req: Request, @Body() body: EconomyDailyBonusClaimDto) {
    const result = await this.economyService.claimDailyBonus(req.headers, body);
    return {
      ok: true,
      claimed: result.claimed,
      claimedToday: result.dailyBonus?.claimedToday ?? false,
      canClaim: result.dailyBonus?.canClaim ?? false,
      claimMode: result.claimMode,
      reward: result.reward,
      baseReward: result.baseReward,
      multiplier: result.multiplier,
      nextClaimAt: result.dailyBonus?.nextClaimAt ?? null,
      timezone: result.dailyBonus?.timezone ?? "Asia/Baku",
      reason: result.claimed ? undefined : "already_claimed",
      claim: result.claim,
      wallet: {
        balance: result.wallet.balance,
        availableBalance: result.wallet.balance,
        reservedBalance: result.wallet.reserved
      },
      dailyBonus: result.dailyBonus
    };
  }

  @Post("economy/matches/reserve")
  async reserveMatchStake(
    @Headers("authorization") authorization: string | undefined,
    @Body() body: EconomyReserveMatchDto
  ) {
    const token = String(authorization || "").replace(/^Bearer\s+/i, "").trim();
    return this.economyService.reserveMatchStake(token, body || {});
  }

  @Post("economy/matches/settle")
  async settleMatchStake(
    @Headers("authorization") authorization: string | undefined,
    @Body() body: EconomySettleMatchDto
  ) {
    const token = String(authorization || "").replace(/^Bearer\s+/i, "").trim();
    return this.economyService.settleMatchStake(token, body || {});
  }

  @Post("economy/solo/reserve")
  async reserveSoloMatchStake(
    @Headers("authorization") authorization: string | undefined,
    @Body() body: EconomySoloReserveDto
  ) {
    const token = String(authorization || "").replace(/^Bearer\s+/i, "").trim();
    return this.economyService.reserveSoloMatchStake(token, body || {});
  }

  @Post("economy/solo/settle")
  async settleSoloMatchStake(
    @Headers("authorization") authorization: string | undefined,
    @Body() body: EconomySoloSettleDto
  ) {
    const token = String(authorization || "").replace(/^Bearer\s+/i, "").trim();
    return this.economyService.settleSoloMatchStake(token, body || {});
  }

  @Get("admin/economy/overview")
  async getAdminOverview(@Req() req: Request) {
    return this.economyService.getAdminOverview(req.headers);
  }

  @Post("admin/economy/stakes/reconcile-stale-reserved")
  async reconcileStaleReservedStakes(
    @Req() req: Request,
    @Body() body: Record<string, unknown>
  ) {
    return this.economyService.reconcileStaleReservedStakes(req.headers, body || {});
  }

  @Get("admin/economy/wallets")
  async listAdminWallets(
    @Req() req: Request,
    @Query("query") query?: string,
    @Query("limit") limit?: string,
    @Query("offset") offset?: string
  ) {
    return this.economyService.listAdminWallets(req.headers, query, limit, offset);
  }

  @Get("admin/economy/wallets/:playerId")
  async getAdminWallet(@Req() req: Request, @Param("playerId") playerId: string) {
    return this.economyService.getAdminWallet(req.headers, playerId);
  }

  @Post("admin/economy/wallets/:playerId/grant")
  async grantCoins(
    @Req() req: Request,
    @Param("playerId") playerId: string,
    @Body() body: AdminWalletAdjustDto
  ) {
    return this.economyService.grantCoins(req.headers, playerId, body);
  }

  @Post("admin/economy/wallets/:playerId/spend")
  async spendCoins(
    @Req() req: Request,
    @Param("playerId") playerId: string,
    @Body() body: AdminWalletAdjustDto
  ) {
    return this.economyService.spendCoins(req.headers, playerId, body);
  }

  @Get("admin/economy/stakes")
  async listAdminStakes(@Req() req: Request) {
    return this.economyService.getMatchStakeOverview(req.headers);
  }

  @Post("admin/economy/stakes")
  async createStake(@Req() req: Request, @Body() body: Record<string, unknown>) {
    return this.economyService.upsertStakeTable(req.headers, body as never);
  }

  @Patch("admin/economy/stakes/:id")
  async updateStake(
    @Req() req: Request,
    @Param("id") id: string,
    @Body() body: Record<string, unknown>
  ) {
    return this.economyService.upsertStakeTable(req.headers, { ...(body as Record<string, unknown>), id } as never);
  }

  @Patch("admin/economy/config")
  async updateConfig(@Req() req: Request, @Body() body: Record<string, unknown>) {
    return this.economyService.updateEconomyConfig(req.headers, body as never);
  }
}
