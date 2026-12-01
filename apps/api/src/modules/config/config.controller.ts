import { Body, Controller, Delete, Get, Inject, Put, Query } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { CurrentUser, Perm } from "../../auth/decorators";
import type { AuthUser } from "../../auth/auth.types";
import { ZBody, z } from "../../common/zod";
import { ConfigService } from "./config.service";

const SetBody = z.object({ key: z.string().min(1).max(80), level: z.enum(["org", "branch"]), labId: z.string().optional(), value: z.union([z.boolean(), z.number(), z.string()]), lock: z.boolean().optional() }).strict();

/** E07 layered settings: global (code, may be locked) > organisation > lab, the most specific wins unless a broader level locked the key. Nothing reads these yet. */
@ApiTags("config")
@ApiBearerAuth()
@Controller("config")
export class ConfigController {
  constructor(@Inject(ConfigService) private readonly svc: ConfigService) {}
  @Get("keys") @Perm("dashboard.read") keys() { return this.svc.keys(); }
  @Get("resolve") @Perm("dashboard.read") resolve(@CurrentUser() u: AuthUser, @Query("key") key: string, @Query("labId") labId?: string) { return this.svc.resolve(u.orgId, key, labId); }
  @Put("entries") @Perm("settings.manage") @ZBody(SetBody) set(@CurrentUser() u: AuthUser, @Body() b: z.infer<typeof SetBody>) { return this.svc.set(u, b); }
  @Delete("entries") @Perm("settings.manage") unset(@CurrentUser() u: AuthUser, @Query("key") key: string, @Query("level") level: string, @Query("labId") labId?: string) { return this.svc.unset(u, key, level === "branch" ? "branch" : "org", labId); }
}
