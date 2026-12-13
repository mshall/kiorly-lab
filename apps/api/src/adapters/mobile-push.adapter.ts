import { Inject, Injectable, Logger, Optional } from "@nestjs/common";
import { RAW_VALUE } from "./raw-value";
import { createHash } from "node:crypto";
import { providers } from "@kiorly/engines";
import { ProviderPortsService } from "../provider-ports/provider-ports.service";
import type { StaffRole } from "../generated/prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import type { Db } from "../common/db";
import { ProviderError, type FetchLike } from "../providers/http";
import { providerMode, validateProviderConfig } from "../providers/provider-env";
import { sendPush } from "../providers/push-provider";
import { CommsHubService } from "../comms-hub/comms-hub.service";
import type { NotificationPurpose } from "../generated/prisma/client";

export type MobileKind = "GENERAL" | "SAFETY" | "CLINICAL" | "OPS";

interface Template {
  kind: MobileKind;
  title: string;
  titleAr: string;
  body: string;
  bodyAr: string;
}

/** Bilingual templates. NO raw result values or clinical data (KLCRIT03): order numbers and ids only. TODO_NEEDS_HUMAN: final wording (NH-LB-018). */
export const MOBILE_TEMPLATES: Record<string, Template> = {
  CRITICAL_ALERT: { kind: "SAFETY", title: "Critical result needs acknowledgement", titleAr: "نتيجة حرجة تحتاج إلى إقرار", body: "Order {orderNumber} has a critical result. Acknowledge it now.", bodyAr: "الطلب {orderNumber} يحتوي على نتيجة حرجة. يرجى الإقرار الآن." },
  CRITICAL_ESCALATION: { kind: "SAFETY", title: "Critical result escalated", titleAr: "تصعيد نتيجة حرجة", body: "Order {orderNumber} was not acknowledged in time (level {level}).", bodyAr: "لم يتم الإقرار بالطلب {orderNumber} في الوقت المحدد (المستوى {level})." },
  SLA_ALERT: { kind: "OPS", title: "Turnaround time breached", titleAr: "تجاوز زمن إصدار النتيجة", body: "Order {orderNumber} ({test}) exceeded its target turnaround time.", bodyAr: "الطلب {orderNumber} ({test}) تجاوز الزمن المستهدف." },
  SAFETY_ALERT: { kind: "SAFETY", title: "Collector safety alert", titleAr: "تنبيه سلامة لأخصائي السحب", body: "A home-collection safety alert was raised. Check in with the collector.", bodyAr: "تم رفع تنبيه سلامة لزيارة سحب منزلية. تواصل مع أخصائي السحب." },
  RESULT_AWAITING_VALIDATION: { kind: "CLINICAL", title: "Results awaiting sign-off", titleAr: "نتائج بانتظار الاعتماد", body: "Order {orderNumber} is ready for medical validation.", bodyAr: "الطلب {orderNumber} جاهز للاعتماد الطبي." },
  REAGENT_LOW_STOCK: { kind: "OPS", title: "Reagent stock is low", titleAr: "مخزون كاشف منخفض", body: "{item} has no usable stock for the latest run.", bodyAr: "لا يوجد مخزون صالح من {item} للتشغيل الأخير." },
  UPGRADE_REQUEST: { kind: "OPS", title: "Staff asked to upgrade Kiorly", titleAr: "طلب موظف ترقية كيورلي", body: "A team member asked for the Kiorly staff app (Pro plan). Review your plan in Settings.", bodyAr: "طلب أحد أعضاء الفريق تطبيق كيورلي للموظفين (باقة Pro). راجع باقتك من الإعدادات." },
  CREDENTIAL_EXPIRING: { kind: "OPS", title: "A staff credential expires soon", titleAr: "اعتماد مهني لأحد الموظفين ينتهي قريبًا", body: "A licence or registration in the credential register expires in {days} days ({expiresOn}). Upload the renewal for verification.", bodyAr: "ترخيص أو قيد مهني في سجل الاعتمادات ينتهي خلال {days} يومًا ({expiresOn}). ارفع التجديد للتحقق منه." },
  CREDENTIAL_EXPIRED: { kind: "OPS", title: "A staff credential has expired", titleAr: "انتهى اعتماد مهني لأحد الموظفين", body: "A licence or registration expired on {expiresOn}. The acts it backs are paused until a renewal is verified.", bodyAr: "انتهى ترخيص أو قيد مهني في {expiresOn}. الأعمال المعتمدة عليه موقوفة حتى يتم التحقق من التجديد." },
  TEST: { kind: "GENERAL", title: "Kiorly test notification", titleAr: "إشعار تجريبي من كيورلي", body: "Push is working on this device.", bodyAr: "الإشعارات تعمل على هذا الجهاز." },
};

const FORBIDDEN = /value|result|analyte|diagnosis|mmol|mg\/dl|g\/dl/i;
const fill = (s: string, p: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_m, k: string) => String(p[k] ?? ""));

const PURPOSE_TEMPLATE: Record<string, string> = { CRITICAL_ALERT: "CRITICAL_ALERT", CRITICAL_ESCALATION: "CRITICAL_ESCALATION", SLA_ALERT: "SLA_ALERT", SAFETY_ALERT: "SAFETY_ALERT" };

/**
 * Kiorly push sender. PUSH_MODE (legacy MOBILE_PUSH_MODE)=mock (default): stores the message (= the in-app inbox), marks it DELIVERED and, when the
 * recipient has registered devices with a push token, simulates the provider hand-off. real: Expo-compatible push gateway (PUSH_API_URL / PUSH_API_KEY).
 */
@Injectable()
export class MobilePushService {
  private readonly log = new Logger(MobilePushService.name);
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService, @Optional() @Inject(ProviderPortsService) private readonly ports?: ProviderPortsService, @Optional() @Inject(CommsHubService) private readonly hub?: CommsHubService) {}

  /** Test seam for the real push gateway. */
  static fetchImpl?: FetchLike;

  /** Android channel id (created by the app, see kiorly src/lib/notificationChannels.ts). */
  static channelFor(kind: MobileKind): string { return kind === "SAFETY" ? "safety" : kind === "CLINICAL" ? "clinical" : kind === "OPS" ? "ops" : "default"; }

  static mode(): "mock" | "real" {
    return providerMode("PUSH");
  }

  async send(input: { orgId: string; staffId: string; templateId: string; params?: Record<string, string | number>; data?: Record<string, unknown> }, db: Db = this.prisma) {
    const tpl = MOBILE_TEMPLATES[input.templateId];
    if (!tpl) throw new Error(`unknown mobile push template ${input.templateId}`);
    const params = input.params ?? {};
    for (const [k, v] of Object.entries(params)) {
      if (FORBIDDEN.test(k) || (typeof v === "string" && RAW_VALUE.test(v))) throw new Error(`mobile push param "${k}" looks like a raw result value`);
    }
    const real = MobilePushService.mode() === "real";
    if (real && validateProviderConfig(process.env, ["PUSH"]).length) throw new ProviderError("NOT_CONFIGURED", "push provider credentials are not set (PUSH_MODE=real: PUSH_FCM_SERVICE_ACCOUNT_JSON and/or PUSH_EXPO_ENABLED, or PUSH_API_URL)");
    const now = new Date();
    // The in-app inbox row is always written (it is the inbox). Real mode additionally hands the message to the push gateway for registered devices.
    const row = await db.mobilePush.create({
      data: { orgId: input.orgId, staffId: input.staffId, kind: tpl.kind, templateId: input.templateId, title: fill(tpl.title, params), titleAr: fill(tpl.titleAr, params), body: fill(tpl.body, params), bodyAr: fill(tpl.bodyAr, params), data: (input.data ?? {}) as never, status: real ? "SENT" : "DELIVERED", provider: real ? "push" : "mock", deliveredAt: real ? null : now },
    });
    // ADR-101 part D: the inbox row above is the local (INAPP) delivery and is always written. primary = device delivery goes to the hub (staff devices in
    // recipient.push, deviceRef = MobileDevice.id) and the gateway below is skipped; shadow = gateway unchanged plus a dryRun copy. OFF = unchanged.
    const hubMode = this.hub ? await this.hub.mode(input.orgId, db) : "off";
    if (hubMode !== "off") {
      const devices = await db.mobileDevice.findMany({ where: { orgId: input.orgId, staffId: input.staffId, status: "ACTIVE", pushToken: { not: null } }, select: { id: true, pushToken: true, platform: true } });
      const push = devices.filter((d) => d.pushToken && !d.pushToken.startsWith("mock-")).map((d) => ({ deviceRef: d.id, token: d.pushToken!, platform: d.platform }));
      const purpose = (input.templateId in { CRITICAL_ALERT: 1, CRITICAL_ESCALATION: 1, SAFETY_ALERT: 1 } ? input.templateId : "SLA_ALERT") as NotificationPurpose;
      let req: ReturnType<typeof CommsHubService.toRequest> = null;
      try {
        req = CommsHubService.toRequest({ orgId: input.orgId, orgName: await this.hub!.orgName(input.orgId, db), idempotencyKey: hubMode === "primary" ? `push.${row.id}` : `shadow.push.${row.id}`, purpose, channel: "PUSH", recipientRef: input.staffId, recipientKind: "STAFF", deepLink: { kind: "ALERT", ref: row.id }, push, ...(hubMode === "shadow" ? { dryRun: true } : {}) });
      } catch (e) { this.log.warn(`hub push request not built: ${(e as Error).message}`); }
      if (req && push.length) {
        try { await this.hub!.enqueue(req, db); } catch (e) { this.log.warn(`hub push request not queued: ${(e as Error).message}`); }
      }
      if (hubMode === "primary") return row; // the local inbox row stands; no second device delivery
    }
    const viaPort = !!this.ports?.enabled("push"); // E38: LAB_PROVIDER_PUSH=simulated routes delivery through the shared push port (fixture adapter, audited, idempotent); OFF = the path below, unchanged
    if (real || viaPort) {
      const tokens = (await db.mobileDevice.findMany({ where: { orgId: input.orgId, staffId: input.staffId, status: "ACTIVE", pushToken: { not: null } }, select: { pushToken: true } })).map((d) => d.pushToken!).filter((t) => t && !t.startsWith("mock-"));
      try {
        if (tokens.length && viaPort) {
          const invalid: string[] = [];
          for (const to of tokens) {
            const out = await this.ports!.run("push", providers.push.pushFamily, { tenantId: input.orgId, actor: input.staffId }, "send", { idempotencyKey: `${row.id}:${createHash("sha256").update(to).digest("hex").slice(0, 16)}` }, (p) => p.send({ idempotencyKey: `${row.id}:${createHash("sha256").update(to).digest("hex").slice(0, 16)}`, token: to, title: row.title, body: row.body, data: { ...(input.data ?? {}), pushId: row.id } }));
            if (out.value.invalidToken) invalid.push(to);
          }
          if (invalid.length) await db.mobileDevice.updateMany({ where: { orgId: input.orgId, staffId: input.staffId, pushToken: { in: invalid } }, data: { pushToken: null, pushProvider: null } });
        } else if (tokens.length) {
          const r = await sendPush(tokens.map((to) => ({ to, title: row.title, body: row.body, data: { ...(input.data ?? {}), pushId: row.id }, channelId: MobilePushService.channelFor(tpl.kind) })), process.env, MobilePushService.fetchImpl);
          if (r.invalid.length) await db.mobileDevice.updateMany({ where: { orgId: input.orgId, staffId: input.staffId, pushToken: { in: r.invalid } }, data: { pushToken: null, pushProvider: null } }); // dead token (uninstalled): stop pushing to it
        }
      } catch (e) {
        this.log.warn(`push gateway failed (${e instanceof ProviderError ? e.code : "UNEXPECTED"}) for inbox ${row.id}`);
        await db.mobilePush.update({ where: { id: row.id }, data: { status: "FAILED" } });
      }
    }
    return row;
  }

  /** Push to every active staff member holding one of the roles. Never throws (informational). */
  async notifyRoles(orgId: string, roles: StaffRole[], templateId: string, params: Record<string, string | number>, data: Record<string, unknown>, db: Db = this.prisma): Promise<number> {
    try {
      const staff = await db.staffUser.findMany({ where: { orgId, role: { in: roles }, active: true }, select: { id: true } });
      for (const s of staff) await this.send({ orgId, staffId: s.id, templateId, params, data }, db);
      return staff.length;
    } catch (e) {
      this.log.warn(`mobile push skipped: ${(e as Error).message}`);
      return 0;
    }
  }

  /** Called by MessagingAdapter for PUSH-channel sends so existing safety/ops notifications also land in the app inbox. */
  async mirror(input: { orgId: string; recipientRef: string; purpose: string; params?: Record<string, string | number>; relatedType?: string; relatedId?: string }, db: Db = this.prisma): Promise<void> {
    const templateId = PURPOSE_TEMPLATE[input.purpose];
    if (!templateId) return;
    try {
      const staff = await db.staffUser.findFirst({ where: { id: input.recipientRef, orgId: input.orgId, active: true }, select: { id: true } });
      if (!staff) return;
      const alertKey = input.relatedType === "CriticalAlert" ? `crit_${input.relatedId}` : input.relatedType === "OrderItem" ? `tat_${input.relatedId}` : undefined;
      await this.send({ orgId: input.orgId, staffId: staff.id, templateId, params: input.params, data: { relatedType: input.relatedType, relatedId: input.relatedId, alertKey, deepLink: alertKey ? `kiorlyteam://lab/alerts/${alertKey}` : undefined } }, db);
    } catch (e) {
      this.log.warn(`mobile push mirror skipped: ${(e as Error).message}`);
    }
  }
}

