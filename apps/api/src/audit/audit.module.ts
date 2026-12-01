import { Global, Module } from "@nestjs/common";
import { AuditService } from "./audit.service";
import { AuditInterceptor } from "./audit.interceptor";
import { AuditIntegrityController } from "./audit-integrity.controller";
import { AuditIntegrityService } from "./audit-integrity.service";

@Global()
@Module({ controllers: [AuditIntegrityController], providers: [AuditService, AuditInterceptor, AuditIntegrityService], exports: [AuditService, AuditInterceptor, AuditIntegrityService] })
export class AuditModule {}
