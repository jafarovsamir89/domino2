import { Module } from "@nestjs/common";

import { CasualBotProfilesController } from "./casual-bot-profiles.controller.js";
import { RealtimeController } from "./realtime.controller.js";
import { RealtimeService } from "./realtime.service.js";

@Module({
  controllers: [RealtimeController, CasualBotProfilesController],
  providers: [RealtimeService],
  exports: [RealtimeService]
})
export class RealtimeModule {}
