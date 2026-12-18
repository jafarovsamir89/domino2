import { Controller, Get, Header } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service.js";

@Controller("realtime/casual-bot-profiles")
export class CasualBotProfilesController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  @Header("Cache-Control", "no-store")
  async list() {
    if (process.env.DOMINO_CASUAL_BOTS_ENABLED !== "true") return { items: [] };
    // Public display data only; no credentials, social IDs, avatars or account fields.
    const items = await this.prisma.casualBotProfile.findMany({
      where: { isBot: true },
      orderBy: { id: "asc" },
      take: 3,
      select: { id: true, displayName: true, isBot: true }
    });
    return { items };
  }
}
