import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException, UnprocessableEntityException } from "@nestjs/common";
import type { AuthUser } from "../../auth/auth.types";
import { AuditService } from "../../audit/audit.service";
import { MessagingAdapter } from "../../adapters/messaging.adapter";
import { PrismaService } from "../../prisma/prisma.service";
import { providerMode } from "../../providers/provider-env";

/** WhatsApp lets free-form replies go out only inside 24 hours of the customer's last message; after that an approved template is required (NH-LB-018, none built here). Pure. */
export const SERVICE_WINDOW_MS = 24 * 3_600_000;
export const inServiceWindow = (lastInboundAt: Date | null, now = new Date()) => Boolean(lastInboundAt && now.getTime() - lastInboundAt.getTime() < SERVICE_WINDOW_MS);
/** A report link or verification URL never travels through the chat inbox: results reach a patient only through the consent-checked release flow with its one-time code. */
export const REPORT_LINK = /https?:\/\/\S+\/(r|verify)\/\S+/i;

/** Conversation inbox model on the existing messaging adapter (ADR-090). Mock only: real inbound messages need the provider webhook and a WhatsApp Business account (NH-LB-018, D-L11). */
@Injectable()
export class InboxService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService, @Inject(AuditService) private readonly audit: AuditService, @Inject(MessagingAdapter) private readonly messaging: MessagingAdapter) {}

  /** Records a message that arrived from a contact. Today only the simulator calls it (mock mode); the real webhook will call the same method. */
  async receive(orgId: string, from: string, text: string, name?: string) {
    const conv = await this.prisma.conversation.upsert({ where: { orgId_channel_contactRef: { orgId, channel: "WHATSAPP", contactRef: from } }, create: { orgId, contactRef: from, contactName: name, lastInboundAt: new Date(), unread: 1 }, update: { lastInboundAt: new Date(), lastMessageAt: new Date(), unread: { increment: 1 }, status: "OPEN", ...(name ? { contactName: name } : {}) } });
    const patient = conv.patientId ? null : await this.prisma.patientRef.findFirst({ where: { orgId, phone: from }, select: { id: true } });
    if (patient) await this.prisma.conversation.update({ where: { id: conv.id }, data: { patientId: patient.id } });
    await this.prisma.conversationMessage.create({ data: { orgId, conversationId: conv.id, direction: "IN", body: text.slice(0, 2000) } });
    return conv.id;
  }
  async simulateInbound(u: AuthUser, b: { from: string; text: string; name?: string }) {
    if (providerMode("WHATSAPP") !== "mock") throw new ConflictException({ code: "SIMULATOR_ONLY_IN_MOCK_MODE" });
    const id = await this.receive(u.orgId, b.from, b.text, b.name);
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "inbox.simulated_inbound", entityType: "Conversation", entityId: id });
    return { conversationId: id };
  }
  list(u: AuthUser, status?: string) { return this.prisma.conversation.findMany({ where: { orgId: u.orgId, ...(status ? { status: status as never } : { status: { not: "CLOSED" } }) }, orderBy: { lastMessageAt: "desc" }, take: 100 }).then((rows) => rows.map((c) => ({ ...c, canReplyFreeForm: inServiceWindow(c.lastInboundAt) }))); }
  async get(u: AuthUser, id: string) {
    const c = await this.prisma.conversation.findFirst({ where: { id, orgId: u.orgId }, include: { messages: { orderBy: { at: "asc" }, take: 500 } } });
    if (!c) throw new NotFoundException({ code: "CONVERSATION_NOT_FOUND" });
    if (c.unread) await this.prisma.conversation.update({ where: { id }, data: { unread: 0 } });
    return { ...c, unread: 0, canReplyFreeForm: inServiceWindow(c.lastInboundAt) };
  }
  async update(u: AuthUser, id: string, b: { status?: "OPEN" | "SNOOZED" | "CLOSED"; assignedTo?: string | null; patientId?: string | null }) {
    const c = await this.prisma.conversation.findFirst({ where: { id, orgId: u.orgId } });
    if (!c) throw new NotFoundException({ code: "CONVERSATION_NOT_FOUND" });
    if (b.assignedTo && !(await this.prisma.staffUser.findFirst({ where: { id: b.assignedTo, orgId: u.orgId, active: true }, select: { id: true } }))) throw new NotFoundException({ code: "STAFF_NOT_FOUND" });
    if (b.patientId && !(await this.prisma.patientRef.findFirst({ where: { id: b.patientId, orgId: u.orgId }, select: { id: true } }))) throw new NotFoundException({ code: "PATIENT_NOT_FOUND" });
    const out = await this.prisma.conversation.update({ where: { id }, data: b });
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "inbox.update", entityType: "Conversation", entityId: id, meta: { fields: Object.keys(b) } });
    return out;
  }
  async reply(u: AuthUser, id: string, text: string) {
    const c = await this.prisma.conversation.findFirst({ where: { id, orgId: u.orgId } });
    if (!c) throw new NotFoundException({ code: "CONVERSATION_NOT_FOUND" });
    const body = text.trim();
    if (!body) throw new BadRequestException({ code: "EMPTY_MESSAGE" });
    if (REPORT_LINK.test(body)) throw new UnprocessableEntityException({ code: "NO_REPORT_LINKS_IN_CHAT", message: "results are released through the release flow, not typed into a chat" });
    if (!inServiceWindow(c.lastInboundAt)) throw new ConflictException({ code: "OUTSIDE_SERVICE_WINDOW", message: "the customer has not written in the last 24 hours; only an approved template may be sent (none is configured yet)" });
    let res: { id: string; status: "SENT" | "FAILED" };
    try { res = await this.messaging.send({ orgId: u.orgId, channel: "WHATSAPP", purpose: "CONVERSATION", recipientRef: c.contactRef, templateId: "CONVERSATION_REPLY", params: { text: body.slice(0, 1000) }, relatedType: "Conversation", relatedId: id }); }
    catch (e) { throw new UnprocessableEntityException({ code: "CONTAINS_CLINICAL_VALUE", message: (e as Error).message }); }
    const m = await this.prisma.conversationMessage.create({ data: { orgId: u.orgId, conversationId: id, direction: "OUT", body, attemptId: res.id, deliveryStatus: res.status, by: u.staffId } });
    await this.prisma.conversation.update({ where: { id }, data: { lastMessageAt: new Date() } });
    await this.audit.record({ orgId: u.orgId, actorId: u.staffId, action: "inbox.reply", entityType: "Conversation", entityId: id, meta: { status: res.status, length: body.length } });
    return m;
  }
}
